import { chat, expect, tab, test, typeCommand } from './fixtures';

async function sellCash(page: any, text: string) {
  await typeCommand(page, text);
  await page.getByRole('button', { name: 'Complete' }).click();
  await page.getByRole('dialog', { name: /Payment/ }).getByRole('button', { name: 'Bill pakka karo' }).click();
  await page.getByRole('button', { name: 'Naya bill' }).click();
}

/** A new item the page does not know about yet: reload so its catalogue (and the mic) pick it up. */
async function addItem(page: any, seed: any, name: string, unit: 'pcs' | 'kg' | 'l', rupees: number, costPaise?: number) {
  const it = await seed.item(name, unit, rupees);
  if (costPaise) await seed.stockIn(it.id, 20_000, costPaise);
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  return it;
}

const profitSection = (page: any) => page.getByRole('region', { name: 'Munafa' });
const itemLine = (page: any, name: string) => profitSection(page).locator('.line').filter({ hasText: name });

test.describe('profit per item', () => {
  test('shows what each item earned, and the total, from the cost on the bill', async ({ app: page }) => {
    // kirana seed: atta ₹45/kg bought at ₹30, maggi ₹14 bought at ₹10
    await sellCash(page, 'do kilo atta');
    await sellCash(page, 'teen maggi');
    await tab(page, 'Hisaab');
    const s = profitSection(page);
    await expect(s).toBeVisible();
    // atta: ₹90 sold, ₹60 of goods → ₹30 (50%)
    await expect(itemLine(page, 'Atta')).toContainText('₹30');
    await expect(itemLine(page, 'Atta')).toContainText('50%');
    await expect(itemLine(page, 'Maggi')).toContainText('₹12');
    // total: ₹132 sold, ₹90 of goods → ₹42
    await expect(s.locator('.line.total')).toContainText('₹42');
    await expect(s.locator('.line.total')).toContainText('₹132');
  });

  test('does not push a lower price on an item that already earns more than the margin', async ({ app: page }) => {
    await sellCash(page, 'do kilo atta'); // ₹45 on a ₹30 cost: well past CP + 10%
    await tab(page, 'Hisaab');
    await expect(itemLine(page, 'Atta')).toBeVisible();
    await expect(itemLine(page, 'Atta')).not.toContainText('Yahi daam rakho');
  });

  test('offers the margin price when the item earns less, and sets it on a tap', async ({ app: page, seed }) => {
    // bought at ₹40, sold at ₹41: under the shop's 10%
    await addItem(page, seed, 'Besan', 'kg', 41, 4000);
    await sellCash(page, 'ek kilo besan');
    await tab(page, 'Hisaab');
    const row = itemLine(page, 'Besan');
    await expect(row).toContainText('₹44'); // ₹40 + 10%
    await row.getByRole('button', { name: 'Yahi daam rakho' }).click();
    await expect.poll(async () => ((await seed.call('GET', '/items')).items as any[]).find((i) => i.name === 'Besan').price_paise).toBe(4400);
  });

  test('warns when an item is sold at or below what it cost', async ({ app: page, seed }) => {
    await addItem(page, seed, 'Namkeen', 'pcs', 20, 2500); // ₹25 cost, ₹20 price
    await sellCash(page, 'ek namkeen');
    await tab(page, 'Hisaab');
    await expect(profitSection(page).getByRole('alert')).toContainText('Ghaate mein bik raha hai');
    await expect(profitSection(page).getByRole('alert')).toContainText('Namkeen');
  });

  test('fills in the purchase prices that are missing, and leaves the rest alone', async ({ app: page, seed }) => {
    const plain = await addItem(page, seed, 'Agarbatti', 'pcs', 10); // no cost at all
    await sellCash(page, 'do agarbatti');
    await tab(page, 'Hisaab');
    const s = profitSection(page);
    await expect(s).toContainText('Agarbatti');
    await expect(s).toContainText('1 item');
    await s.getByRole('button', { name: 'Kharid daam bharein' }).click();
    const sheet = page.getByRole('dialog', { name: 'Kharid daam bharein' });
    // the box only suggests; nothing is saved until the shopkeeper writes a figure
    await expect(sheet.getByLabel('Agarbatti ka kharid daam')).toHaveValue('');
    await expect(sheet.getByLabel('Agarbatti ka kharid daam')).toHaveAttribute('placeholder', '9.09');
    await expect(sheet.getByRole('button', { name: 'Save' })).toBeDisabled(); // nothing written, nothing to save
    await sheet.getByLabel('Agarbatti ka kharid daam').fill('7');
    await sheet.getByRole('button', { name: '1 item save karo' }).click();
    await expect(sheet.getByRole('status')).toContainText('1 item ka kharid daam likh diya');
    expect(((await seed.call('GET', '/items')).items as any[]).find((i) => i.id === plain.id).cost_paise).toBe(700);
  });

  test('a suggestion button fills the box but still needs a save', async ({ app: page, seed }) => {
    await seed.item('Chimti', 'pcs', 30); // never sold: still fillable
    await tab(page, 'Hisaab');
    await profitSection(page).getByRole('button', { name: 'Kharid daam bharein' }).click();
    const sheet = page.getByRole('dialog', { name: 'Kharid daam bharein' });
    await sheet.getByRole('button', { name: 'Chimti: andaaza bhar do' }).click();
    await expect(sheet.getByLabel('Chimti ka kharid daam')).toHaveValue('27.27');
    expect(((await seed.call('GET', '/items')).items as any[]).find((i) => i.name === 'Chimti').cost_paise).toBeNull();
  });
});

test.describe('profit by voice', () => {
  test('"atta mein kitna munafa hai" answers with the margin on the shelf', async ({ app: page }) => {
    await typeCommand(page, 'atta mein kitna munafa hai');
    await expect(chat(page)).toContainText('Atta ₹45 mein bikta hai, ₹30 ka aata hai');
    await expect(chat(page)).toContainText('₹15 munafa');
  });

  test('"atta ka rate kya rakhun" does not talk the shop down', async ({ app: page }) => {
    await typeCommand(page, 'atta ka rate kya rakhun');
    await expect(chat(page)).toContainText('isse kam karne ki zaroorat nahi');
  });

  test('"sabse zyada munafa kis mein hai" names the best items', async ({ app: page }) => {
    await sellCash(page, 'do kilo atta');
    await typeCommand(page, 'sabse zyada munafa kis mein hai');
    await expect(chat(page)).toContainText('Sabse zyada munafa: Atta ₹30');
  });

  test('"kiska kharid daam nahi likha hai" lists them', async ({ app: page, seed }) => {
    await addItem(page, seed, 'Rakhi', 'pcs', 50);
    await typeCommand(page, 'kiska kharid daam nahi likha hai');
    await expect(chat(page)).toContainText('Rakhi');
    await expect(chat(page)).toContainText('kharid daam nahi likha');
  });

  test('an item with no purchase price says so instead of guessing', async ({ app: page, seed }) => {
    await addItem(page, seed, 'Kajal', 'pcs', 40);
    await typeCommand(page, 'kajal mein kitna munafa hai');
    await expect(chat(page)).toContainText('kharid daam nahi likha hai');
  });

  test('a whole-shop profit question is still the shop report, not a customer', async ({ app: page }) => {
    await sellCash(page, 'do kilo atta');
    await typeCommand(page, 'aaj ka munafa kitna hai');
    await expect(chat(page)).toContainText('Andaazan munafa ₹30');
  });
});
