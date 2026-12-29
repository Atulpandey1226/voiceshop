// The mic shared by the tabs that have none of their own (Saman, Khata, Hisaab, More):
// the same spoken commands work there, the screen on view updates, and only one mic ever listens.
import { chat, expect, mic, tab, test, typeCommand } from './fixtures';
import type { Page } from '@playwright/test';

const sure = (page: Page) => page.getByRole('dialog', { name: 'Pakka?' });
const listening = (page: Page) => page.evaluate(() => (window as any).__mic.active as boolean);

async function sellCash(page: Page, text: string) {
  await typeCommand(page, text);
  await page.getByRole('button', { name: 'Complete' }).click();
  await page.getByRole('dialog', { name: /Payment/ }).getByRole('button', { name: 'Bill pakka karo' }).click();
  await page.getByRole('button', { name: 'Naya bill' }).click();
}

test.describe('the mic on every tab', () => {
  test('Saman: a spoken price change is confirmed, saved, and the list shows it', async ({ app: page, seed }) => {
    await tab(page, 'Saman');
    const row = page.locator('.list-row', { hasText: 'Doodh' });
    await expect(row).toContainText('₹56');
    await typeCommand(page, 'doodh ka rate 68 karo');
    await expect(sure(page)).toContainText('Doodh ka daam ₹56 se ₹68?');
    await sure(page).getByRole('button', { name: 'Haan' }).click();
    await expect(chat(page)).toContainText('Daam badal diya');
    await expect(row).toContainText('₹68'); // the screen re-read its items by itself
    const items = (await seed.call('GET', '/items')).items as any[];
    expect(items.find((i) => i.name === 'Doodh').price_paise).toBe(6800);
  });

  test('Khata: a customer question is answered without leaving the screen', async ({ app: page, seed }) => {
    await seed.customer('Sharma ji', { opening_balance_paise: 25_000 });
    await tab(page, 'Khata');
    await typeCommand(page, 'Sharma ji ka kitna baaki hai');
    await expect(chat(page)).toContainText('Sharma ji ka ₹250 baaki hai');
  });

  test('Hisaab: the day\u2019s takings read out, and the stock question too', async ({ app: page }) => {
    await sellCash(page, 'ek surf');
    await tab(page, 'Hisaab');
    await typeCommand(page, 'aaj kitna bika');
    await expect(chat(page)).toContainText('1 bill, bikri ₹120');
    await typeCommand(page, 'cheeni kitni bachi hai');
    await expect(chat(page)).toContainText('Cheeni: 50 kg bacha hai');
  });

  test('More: a bill sentence is not guessed at, it points at the Bill screen', async ({ app: page }) => {
    await tab(page, 'More');
    await typeCommand(page, 'do kilo atta');
    await expect(chat(page)).toContainText('Bill ke liye "bill par jao", ginti ke liye "stock par jao"');
    expect(await page.locator('.heard-row').count()).toBe(0); // nothing was collected anywhere
  });

  test('a spoken screen change carries the answer to that screen', async ({ app: page, seed }) => {
    await seed.customer('Verma ji', { opening_balance_paise: 40_000 });
    await tab(page, 'Saman');
    await typeCommand(page, 'Verma ji ka khata kholo');
    await expect(page.getByRole('dialog', { name: 'Verma ji' })).toContainText('₹400');
  });

  test('a khata asked for while already on the Khata tab still opens', async ({ app: page, seed }) => {
    await seed.customer('Verma ji', { opening_balance_paise: 40_000 });
    await tab(page, 'Khata');
    await typeCommand(page, 'Verma ji ka khata kholo'); // the screen is already open: only the goal changes
    await expect(page.getByRole('dialog', { name: 'Verma ji' })).toContainText('₹400');
    await page.getByRole('dialog', { name: 'Verma ji' }).getByRole('button', { name: 'Band karo' }).click();
    await typeCommand(page, 'naya customer Ramesh jodo');
    await expect(page.getByRole('dialog', { name: 'Naya customer' }).getByLabel('Naam', { exact: true })).toHaveValue('Ramesh');
  });

  test('the mic keeps listening from one tab to the next, and stops on the Bill tab', async ({ app: page }) => {
    await tab(page, 'Saman');
    const m = await mic(page);
    await m.start();
    await m.say('cheeni ka rate kitna hai');
    await expect(chat(page)).toContainText('Cheeni ₹44 ka ek kilo');
    await tab(page, 'Khata');
    expect(await listening(page)).toBe(true); // the same mic, still on
    await expect(chat(page)).toContainText('Cheeni ₹44 ka ek kilo'); // and the same conversation
    await m.say('kul udhaar kitna hai');
    await expect(chat(page)).toContainText('udhaar baaki nahi hai');
    await tab(page, 'Bill');
    await expect.poll(() => listening(page)).toBe(false); // the Bill screen has its own mic; two must never listen at once
  });
});
