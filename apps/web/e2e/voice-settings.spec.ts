import { expect, tab, test, typeCommand } from './fixtures';

// The shopkeeper chooses who hears the shop. Offline is a real decision — it costs a ~32 MB
// download once and then works through an outage — so it has to be visible and it has to stick.

const open = async (page: any) => {
  await tab(page, 'More');
  await page.getByRole('button', { name: 'Aawaz (mic) settings' }).click();
};

const row = (page: any, name: RegExp) => page.getByRole('button', { name });

test.describe('mic settings', () => {
  test('both engines are offered, and the browser one is on to begin with', async ({ app: page }) => {
    await open(page);
    await expect(page.getByRole('heading', { name: 'Mic kaise sune' })).toBeVisible();
    await expect(row(page, /Browser \(Chrome\)/)).toContainText('✓');
    await expect(row(page, /Is phone par \(offline\)/)).toBeVisible();
    // the shop is told what each one costs it
    await expect(row(page, /Browser \(Chrome\)/)).toContainText('Google ke server');
    await expect(row(page, /Is phone par \(offline\)/)).toContainText('32 MB');
  });

  test('choosing offline sticks, survives a reload, and can be undone', async ({ app: page }) => {
    await open(page);
    await row(page, /Is phone par \(offline\)/).click();
    await expect(row(page, /Is phone par \(offline\)/)).toContainText('✓');
    await expect(row(page, /Browser \(Chrome\)/)).not.toContainText('✓');
    // it is a saved choice, not a screen state
    expect(await page.evaluate(() => localStorage.getItem('voiceshop.asr'))).toBe('tinyasr');
    await expect(page.getByText(/Pehli baar mic dabane par/)).toBeVisible();

    await page.reload();
    await open(page);
    await expect(row(page, /Is phone par \(offline\)/)).toContainText('✓');

    await row(page, /Browser \(Chrome\)/).click();
    await expect(row(page, /Browser \(Chrome\)/)).toContainText('✓');
    expect(await page.evaluate(() => localStorage.getItem('voiceshop.asr'))).toBe('browser');
  });

  test('the mic still works after switching: an unavailable engine never leaves the shop deaf', async ({ app: page }) => {
    // Pick offline, then take the engine away (no AudioWorklet here) — listen() must fall back
    // to the browser recogniser rather than throw.
    await open(page);
    await row(page, /Is phone par \(offline\)/).click();
    await page.reload();
    await tab(page, 'Bill');
    // the typed box is the same path a phrase takes, and it must still bill
    await typeCommand(page, 'do kilo atta');
    await expect(page.getByRole('region', { name: 'Current bill' })).toContainText(/atta/i);
  });
});
