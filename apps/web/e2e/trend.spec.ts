import { chat, expect, tab, test, typeCommand } from './fixtures';

async function sellCash(page: any, text: string) {
  await typeCommand(page, text);
  await page.getByRole('button', { name: 'Complete' }).click();
  await page.getByRole('dialog', { name: /Payment/ }).getByRole('button', { name: 'Bill pakka karo' }).click();
  await page.getByRole('button', { name: 'Naya bill' }).click();
}

const trend = (page: any) => page.getByRole('region', { name: 'Din, hafta, mahina' });
/** The bucket in progress: today, this week or this month. */
const current = (page: any) => trend(page).locator('.line').filter({ hasText: 'abhi chalu' });

test.describe('day / week / month', () => {
  test('today stands in its own bucket, with sales and profit', async ({ app: page }) => {
    // atta ₹45/kg bought at ₹30, maggi ₹14 bought at ₹10 → ₹132 sold, ₹42 earned
    await sellCash(page, 'do kilo atta');
    await sellCash(page, 'teen maggi');
    await tab(page, 'Hisaab');
    const s = trend(page);
    await expect(s.getByRole('heading', { name: 'Din ke hisaab se' })).toBeVisible();
    await expect(s).toContainText('Pichhle 14 din');
    await expect(current(page)).toContainText('₹132');
    await expect(current(page)).toContainText('2 bill');
    await expect(current(page)).toContainText('munafa ₹42');
    await expect(s.locator('.line').filter({ hasText: 'Kul 14 din mein' })).toContainText('₹132');
    await expect(s.locator('.line').filter({ hasText: 'Sabse achha din' })).toContainText('₹132');
  });

  test('the quiet days are still buckets, so the chart has no gaps', async ({ app: page }) => {
    await sellCash(page, 'ek surf');
    await tab(page, 'Hisaab');
    await expect(trend(page).getByRole('img', { name: 'din ke hisaab se bikri' }).locator('.bar-col')).toHaveCount(14);
    // only the day that sold gets a row; the empty ones are not listed
    await expect(trend(page).locator('.line').filter({ hasText: 'abhi chalu' })).toHaveCount(1);
  });

  test('switching to weeks and months changes the buckets and the heading', async ({ app: page }) => {
    await sellCash(page, 'do kilo atta');
    await tab(page, 'Hisaab');
    const s = trend(page);
    await s.getByRole('button', { name: 'Hafta' }).click();
    await expect(s.getByRole('heading', { name: 'Hafte ke hisaab se' })).toBeVisible();
    await expect(s).toContainText('Pichhle 8 hafte');
    await expect(s.getByRole('img', { name: 'hafte ke hisaab se bikri' }).locator('.bar-col')).toHaveCount(8);
    await expect(current(page)).toContainText('₹90');

    await s.getByRole('button', { name: 'Mahina' }).click();
    await expect(s.getByRole('heading', { name: 'Mahine ke hisaab se' })).toBeVisible();
    await expect(s).toContainText('Pichhle 6 mahine');
    await expect(s.getByRole('img', { name: 'mahine ke hisaab se bikri' }).locator('.bar-col')).toHaveCount(6);
    await expect(current(page)).toContainText('₹90');
  });

  test('expenses come off the profit of the day they fall on', async ({ app: page }) => {
    await sellCash(page, 'do kilo atta'); // ₹90 sold, ₹30 earned
    await tab(page, 'More');
    await page.getByRole('button', { name: 'Kharcha', exact: true }).click();
    await page.getByLabel('Category').selectOption('transport');
    await page.getByLabel('Amount').fill('10');
    await page.getByRole('button', { name: 'Add' }).click();
    await expect(page.locator('.line', { hasText: 'transport' })).toContainText('₹10');
    await tab(page, 'Hisaab');
    await expect(current(page)).toContainText('kharcha ₹10');
    await expect(current(page)).toContainText('munafa ₹20'); // ₹30 earned less ₹10 spent
  });

  test('voice: "hafte ke hisaab se dikhao" reads the breakdown out', async ({ app: page }) => {
    await sellCash(page, 'do kilo atta');
    await typeCommand(page, 'hafte ke hisaab se dikhao');
    await expect(chat(page)).toContainText('Pichhle 8 hafte mein ₹90 ki bikri');
    await expect(chat(page)).toContainText('Munafa ₹30');
  });

  test('voice: a single period is still that period on its own', async ({ app: page }) => {
    await sellCash(page, 'do kilo atta');
    await typeCommand(page, 'is hafte kitna bika');
    await expect(chat(page)).toContainText('1 bill, bikri ₹90');
  });
});
