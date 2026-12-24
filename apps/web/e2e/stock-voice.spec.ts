// The Stock tab's mic, and shop commands spoken on the Bill tab.
import { chat, billLines, control, enterPin, expect, fakeSpeech, kirana, mic, newPhone, openApp, Seed, tab, test, typeCommand } from './fixtures';
import type { Page } from '@playwright/test';

const byName = async (seed: Seed) => Object.fromEntries((await seed.call('GET', '/items')).items.map((i: any) => [i.name, i]));
const sure = (page: Page) => page.getByRole('dialog', { name: 'Pakka?' });
const yes = (page: Page) => sure(page).getByRole('button', { name: 'Haan' }).click();

test.describe('stock by voice', () => {
  test('count a shelf in pieces, check once, save once', async ({ app: page, seed }) => {
    await tab(page, 'Stock');
    const m = await mic(page);
    await m.start();
    await m.say('चीनी बीस किलो');
    await m.say('atta');
    await m.say('45 kilo');
    await m.say('doodh khatam ho gaya');
    await expect(page.locator('.heard-row')).toHaveCount(4);
    expect((await byName(seed))['Cheeni'].stock_milli).toBe(50_000); // nothing saved yet
    await m.say('done');
    const sheet = page.getByRole('dialog', { name: 'Ginti: 3 item' });
    await expect(sheet.locator('.review-row')).toHaveCount(3);
    await expect(sheet.locator('.review-row').first()).toContainText('App mein abhi: 50 kg');
    await sheet.getByRole('button', { name: 'Stock save karo' }).dblclick();
    await expect(sheet).toBeHidden();
    await expect(chat(page)).toContainText('3 item ka stock save ho gaya');
    const now = await byName(seed);
    expect([now['Cheeni'].stock_milli, now['Atta'].stock_milli, now['Doodh'].stock_milli]).toEqual([20_000, 45_000, 0]);
    await expect(page.locator('.heard-row')).toHaveCount(0);
  });

  test('a count waits through another tab; unclear and repeated items must be settled first', async ({ app: page, seed }) => {
    await tab(page, 'Stock');
    await typeCommand(page, 'cheeni 20 kilo');
    await tab(page, 'Khata');
    await tab(page, 'Stock');
    await typeCommand(page, '500 atta');
    await typeCommand(page, 'cheeni 5 kilo');
    await typeCommand(page, 'zzqx 4');
    await typeCommand(page, 'done');
    const sheet = page.getByRole('dialog', { name: 'Ginti: 3 item' });
    await expect(sheet).toContainText('Do baar bola: 20 kg, phir 5 kg');
    await sheet.getByRole('button', { name: 'Stock save karo' }).click();
    await expect(sheet.getByRole('alert')).toContainText('Atta: kitna kg?');
    await sheet.getByLabel('atta: kitna').fill('40');
    await sheet.getByRole('button', { name: 'Stock save karo' }).click();
    await expect(sheet.getByRole('alert')).toContainText('"zzqx" ka item chuniye');
    await sheet.getByLabel('zzqx: item').selectOption({ label: 'Maggi' });
    await sheet.getByRole('button', { name: 'Stock save karo' }).click();
    await expect(sheet).toBeHidden();
    const now = await byName(seed);
    expect([now['Cheeni'].stock_milli, now['Atta'].stock_milli, now['Maggi'].stock_milli]).toEqual([5000, 40_000, 4000]);
    expect(now['Maggi'].aliases.map((a: any) => a.alias)).toContain('zzqx'); // learned
  });

  test('AI reads the count first; the rules check it; an unclear soap offers the soaps', async ({ page, seed }) => {
    await seed.ownerWithShop({ settings: { ai_enabled: true } });
    await kirana(seed);
    await seed.item('Neem Sabun', 'pcs', 30);
    await seed.item('Chandan Sabun', 'pcs', 40);
    await seed.item('Paneer', 'kg', 300);
    await openApp(page, seed);
    await tab(page, 'Stock');
    const names = (await seed.call('GET', '/items')).items.map((i: any) => i.name) as string[];
    const no = (n: string) => names.indexOf(n) + 1;
    await control('/ai', { when: 'meetha', answer: { items: [
      { said: 'meetha daana', number: no('Cheeni'), qty: 20, unit: 'kg' }, { said: 'atta', number: no('Atta'), qty: 500, unit: 'kg' },
      { said: 'maggi', number: no('Maggi'), qty: 13, unit: null }, { said: 'sabun', number: null, qty: 1, unit: null },
      { said: 'पनीर', number: null, qty: 2, unit: 'kg' }] } });
    for (const t of ['meetha daana 20 kilo', '500 atta', 'maggi 30', 'sabun 1', 'paneer 2 kilo', 'surf 9']) await typeCommand(page, t);
    await typeCommand(page, 'done');
    const sheet = page.getByRole('dialog', { name: 'Ginti: 6 item' }); // surf, which the AI missed, is still there
    await expect(chat(page)).toContainText('AI ne padha: 6 item');
    const row = (t: string) => sheet.locator('.review-row', { hasText: `“${t}”` });
    await expect(row('meetha daana')).toContainText('AI ka andaaza');
    await expect(sheet.getByLabel('atta: kitna')).toHaveValue(''); // the AI added a unit nobody said
    await expect(row('maggi')).toContainText('AI: 13, app: 30');
    await expect(row('sabun').locator('optgroup').first()).toContainText('Neem Sabun');
    await sheet.getByLabel('sabun: item').selectOption({ label: 'Neem Sabun' });
    await expect(sheet.getByLabel('sabun: kitna')).toHaveValue('1');
    await sheet.getByLabel('atta: kitna').fill('40');
    await sheet.getByLabel('maggi: kitna').fill('30');
    await sheet.getByRole('button', { name: 'Stock save karo' }).click();
    await expect(sheet).toBeHidden();
    const now = await byName(seed);
    expect(['Cheeni', 'Atta', 'Maggi', 'Neem Sabun', 'Surf Excel'].map((n) => now[n].stock_milli)).toEqual([20_000, 40_000, 30_000, 1000, 9000]);
    expect(now['Paneer'].stock_milli).toBe(2000); // the AI did not place it, the rules did

    await typeCommand(page, 'cheeni 7 kilo'); // no scripted answer: the AI is down
    await typeCommand(page, 'done');
    await expect(chat(page)).toContainText('AI abhi nahi mila, app ne khud padha: 1 item');
    await expect(page.getByRole('dialog', { name: 'Ginti: 1 item' }).getByLabel('cheeni: kitna')).toHaveValue('7');
  });

  test('take out, goods in, limit, purchase price, rename, remove', async ({ app: page, seed }) => {
    await tab(page, 'Stock');
    await typeCommand(page, 'चीनी पांच किलो कम करो');
    await expect(sure(page)).toContainText('Cheeni: 50 kg se 45 kg');
    await yes(page);
    await expect.poll(async () => (await byName(seed))['Cheeni'].stock_milli).toBe(45_000);
    await typeCommand(page, 'cheeni 500 gram ghatao aur 60 kilo atta ghatao');
    await expect(chat(page)).toContainText('Atta sirf 50 kg hai');

    await typeCommand(page, '10 kilo cheeni jodo');
    await expect(page.getByRole('dialog', { name: 'Theek hai?' })).toContainText('Cheeni +10 kg');
    await expect.poll(async () => (await byName(seed))['Cheeni'].stock_milli).toBe(55_000); // by itself after 2 s

    await typeCommand(page, 'cheeni ki low limit 60 kilo karo');
    await expect.poll(async () => (await byName(seed))['Cheeni'].low_level_milli).toBe(60_000);
    await typeCommand(page, 'kaun sa saman kam hai');
    await expect(chat(page)).toContainText('Kam hain: Cheeni.');

    await typeCommand(page, 'cheeni ka kharid daam 41 karo');
    await yes(page);
    await expect.poll(async () => (await byName(seed))['Cheeni'].cost_paise).toBe(4100);
    await typeCommand(page, 'maggi ka naam maggi masala rakho');
    await yes(page);
    await expect.poll(async () => Object.keys(await byName(seed))).toContain('Maggi Masala');
    await typeCommand(page, 'surf item hatao');
    await expect(sure(page)).toContainText('Abhi 100 pcs stock mein hai');
    await yes(page);
    await expect.poll(async () => Object.keys(await byName(seed))).not.toContain('Surf Excel');
    await tab(page, 'Bill');
    await expect(billLines(page)).toHaveCount(0);
  });

  test('questions are answered; "nahi" changes nothing; bill work is sent to the bill', async ({ app: page, seed }) => {
    await tab(page, 'Stock');
    await typeCommand(page, 'doodh ka rate kitna hai');
    await expect(chat(page)).toContainText('Doodh ₹56 ka ek litre');
    await typeCommand(page, 'kya khatam hai');
    await expect(chat(page)).toContainText('Kuch khatam nahi hai');
    await typeCommand(page, 'stock ki keemat kitni hai');
    await expect(chat(page)).toContainText('₹9,500'); // 5 × 50 × ₹30 + 2 × 100 × ₹10
    await typeCommand(page, 'do maggi toot gaye');
    await expect(sure(page)).toBeVisible();
    await sure(page).getByRole('button', { name: 'Nahi' }).click();
    expect((await byName(seed))['Maggi'].stock_milli).toBe(100_000);
    await typeCommand(page, 'total');
    await expect(chat(page)).toContainText('Yeh bill ka kaam hai');
    await typeCommand(page, 'cheeni ka purana hisaab dikhao');
    await expect(page.getByRole('dialog', { name: 'Cheeni' })).toBeVisible();
  });

  test('a new item with its price and pieces', async ({ app: page, seed }) => {
    await tab(page, 'Stock');
    await typeCommand(page, 'naya item zeera goli 5 rupaye 30 piece');
    const form = page.getByRole('dialog', { name: 'Naya item' });
    await expect(form.getByLabel(/Daam/)).toHaveValue('5');
    await form.getByRole('button', { name: 'Banao' }).click();
    await expect.poll(async () => Object.values(await byName(seed)).find((i: any) => /goli/i.test(i.name)) as any).toMatchObject({ price_paise: 500, stock_milli: 30_000 });
  });

  test('staff: a whole count needs the owner PIN only once; settings are refused', async ({ seed, browser }) => {
    await seed.ownerWithShop();
    await kirana(seed);
    const phone = newPhone();
    await seed.call('POST', '/members', { phone, role: 'staff' }, { 'x-owner-approval': await seed.approval() });
    const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL! });
    const page = await ctx.newPage();
    await page.addInitScript(fakeSpeech);
    const staff = new Seed(ctx.request, phone);
    await staff.login(false);
    await staff.call('POST', '/auth/pin', { pin: '7391' });
    await staff.refresh(seed.shopId);
    await openApp(page, staff);
    await tab(page, 'Stock');
    await typeCommand(page, 'cheeni ka kharid daam 1 karo');
    await expect(chat(page)).toContainText('Iski permission nahi hai');
    await typeCommand(page, 'cheeni 20 kilo, atta 30 kilo, maggi 5');
    await typeCommand(page, 'done');
    await page.getByRole('button', { name: 'Stock save karo' }).click();
    await enterPin(page);
    await expect(chat(page)).toContainText('3 item ka stock save ho gaya');
    const now = await byName(seed);
    expect([now['Cheeni'].stock_milli, now['Atta'].stock_milli, now['Maggi'].stock_milli]).toEqual([20_000, 30_000, 5000]);
    await ctx.close();
  });
});

test.describe('shop commands on the Bill tab', () => {
  test('reducing stock is not a discount, and the bill stays', async ({ app: page, seed }) => {
    await typeCommand(page, 'do kilo atta');
    await typeCommand(page, 'cheeni ka stock 5 kilo kam karo');
    await expect(sure(page)).toContainText('Cheeni: 50 kg se 45 kg');
    await yes(page);
    await expect.poll(async () => (await byName(seed))['Cheeni'].stock_milli).toBe(45_000);
    await typeCommand(page, 'ek kilo cheeni jodo');
    await expect(billLines(page)).toHaveCount(2);
  });

  test('khata: open a customer, start a new one, who owes most', async ({ app: page, seed }) => {
    await seed.customer('Sharma ji', { opening_balance_paise: 90000 });
    await seed.customer('Verma', { opening_balance_paise: 20000 });
    await page.reload();
    await typeCommand(page, 'kiska udhaar sabse zyada hai');
    await expect(chat(page)).toContainText('Kul udhaar ₹1,100, 2 customer. Sabse zyada: Sharma ji ₹900');
    await typeCommand(page, 'शर्मा जी का खाता खोलो');
    await expect(page.getByRole('dialog', { name: 'Sharma ji' })).toContainText('Baaki: ₹900');
    await page.getByRole('button', { name: 'Band karo' }).click();
    await tab(page, 'Bill');
    await typeCommand(page, 'naya customer Ramesh 98765 43210');
    const form = page.getByRole('dialog', { name: 'Naya customer' });
    await expect(form.getByLabel('Naam', { exact: true })).toHaveValue('Ramesh');
    await expect(form.getByLabel('Phone (optional)')).toHaveValue('9876543210');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page.locator('.list-row', { hasText: 'Ramesh' })).toBeVisible();
  });

  test('wholesaler: what is owed, a payment, never too much', async ({ app: page, seed }) => {
    const image = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]).toString('base64');
    const { id } = await seed.call('POST', '/supplier-bills', { image });
    await seed.call('POST', `/supplier-bills/${id}/save`, { client_id: crypto.randomUUID(), supplier_name: 'Gupta Traders', bill_date: '2026-11-20', total_paise: 800000, paid_paise: 0, add_stock: false, lines: [] });
    await typeCommand(page, 'gupta traders ka kitna baaki hai');
    await expect(chat(page)).toContainText('Gupta Traders ko ₹8,000 dena hai');
    await typeCommand(page, 'gupta traders ko 9000 diye');
    await expect(chat(page)).toContainText('sirf ₹8,000 dena hai. Kuch nahi likha');
    await typeCommand(page, 'गुप्ता ट्रेडर्स को पांच हजार दिए');
    await yes(page);
    await expect(chat(page)).toContainText('Gupta Traders ko ab ₹3,000 dena hai');
  });

  test('screens open by voice, and tapping a tab starts it fresh', async ({ app: page }) => {
    await typeCommand(page, 'wholesaler ke bill dikhao');
    await expect(page.getByRole('heading', { name: 'Wholesaler ke bill' })).toBeVisible();
    await tab(page, 'Bill');
    await typeCommand(page, 'स्टॉक खोलो');
    await expect(page.getByRole('button', { name: 'Poora stock' })).toBeVisible();
    await typeCommand(page, 'hisaab dikhao');
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Hisaab' })).toHaveAttribute('aria-current', 'page');
  });
});

test('seven items in one breath all reach the bill, with and without amounts', async ({ app: page }) => {
  const m = await mic(page);
  await m.start();
  await m.say('आटा मैगी सर्फ दूध चीनी चावल सरसों तेल');
  await m.say('list ho gayi');
  await expect(billLines(page)).toHaveCount(7);
});

test.describe('AI first on the Bill tab', () => {
  test.beforeEach(async ({ page, seed }) => {
    await seed.ownerWithShop({ settings: { ai_enabled: true } });
    await kirana(seed);
    await openApp(page, seed);
  });
  const number = async (seed: Seed, n: string) => (await seed.call('GET', '/items')).items.findIndex((i: any) => i.name === n) + 1;

  test('same reading: straight onto the bill, no sheet', async ({ page, seed }) => {
    await control('/ai', { when: 'do kg atta', answer: { pay: 'none', items: [
      { said: 'atta', number: await number(seed, 'Atta'), qty: 2, unit: 'kg' }, { said: 'maggi', number: await number(seed, 'Maggi'), qty: 3, unit: null }] } });
    await typeCommand(page, 'do kilo atta aur teen maggi');
    await expect(billLines(page)).toHaveCount(2);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(chat(page)).not.toContainText('AI abhi nahi mila');
  });

  test('a different reading: the sheet shows both, nothing is added before', async ({ page, seed }) => {
    await control('/ai', { when: 'teen maggi', answer: { pay: 'none', items: [{ said: 'maggi', number: await number(seed, 'Maggi'), qty: 13, unit: null }] } });
    await typeCommand(page, 'teen maggi');
    const sheet = page.getByRole('dialog', { name: 'Yeh 1 item sahi hain?' });
    await expect(sheet).toContainText('AI: 13, app: 3 pcs');
    await expect(billLines(page)).toHaveCount(0);
    await sheet.getByRole('button', { name: 'Bill mein jodo' }).click();
    await expect(billLines(page)).toContainText(['3 × ₹14']);
  });

  test('payment words listed as an item are ignored: goods added, UPI opens', async ({ page, seed }) => {
    await control('/ai', { when: 'do kg chawal', answer: { pay: 'upi', items: [
      { said: 'chawal', number: await number(seed, 'Chawal'), qty: 2, unit: 'kg' }, { said: 'QR se payment karunga', number: null, qty: 1, unit: null }] } });
    await typeCommand(page, 'do kilo chawal QR se payment karunga');
    await expect(page.getByRole('dialog', { name: /Payment/ })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await expect(billLines(page)).toHaveCount(1);
  });

  test('AI down: the rules bill as before', async ({ page }) => {
    await typeCommand(page, 'do kilo atta');
    await expect(chat(page)).toContainText('AI abhi nahi mila');
    await expect(billLines(page)).toHaveCount(1);
  });
});
