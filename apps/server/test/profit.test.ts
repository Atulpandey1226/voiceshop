import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addMember, caller, cashBill, makeItem, ownerWithShop, setupApp, uuid, type Ctx } from './helpers';

let c: Ctx;
let O: Awaited<ReturnType<typeof ownerWithShop>>;
let S: Awaited<ReturnType<typeof addMember>>;

beforeAll(async () => {
  c = await setupApp();
  O = await ownerWithShop(c, { settings: { round_off: false } });
  S = await addMember(c, O, 'staff');
});
afterAll(async () => c.close());
beforeEach(() => c.svc.limiter.reset());

const as = (s: any) => caller(c, s);
const profit = async (s: any = O, period = 'today') => (await as(s)('GET', `/v1/reports/profit?period=${period}`)).json();
const rowFor = (j: any, id: string) => j.items.find((i: any) => i.item_id === id);

describe('GET /v1/reports/profit', () => {
  it('works out profit per item from the cost stored on the bill', async () => {
    const atta = await makeItem(as(O), { name: 'Atta P1', unit: 'kg', price_paise: 4000, cost_paise: 3400, opening_stock_milli: 25000 });
    const maggi = await makeItem(as(O), { name: 'Maggi P1', price_paise: 1400, cost_paise: 1150 });
    // 2.5 kg atta: ₹100 for ₹85 of goods. 3 maggi: ₹42 for ₹34.50.
    const r = await as(O)('POST', '/v1/bills', cashBill([{ id: atta.id, qty: 2500 }, { id: maggi.id, qty: 3000 }], 14200));
    expect(r.statusCode).toBe(201);

    const j = await profit();
    const a = rowFor(j, atta.id);
    expect(a).toMatchObject({ name: 'Atta P1', qty_milli: 2500, sales_paise: 10000, cost_paise: 8500, profit_paise: 1500, cost_known: true });
    expect(a.margin_bp).toBe(1765); // ₹15 on ₹85
    expect(rowFor(j, maggi.id)).toMatchObject({ sales_paise: 4200, cost_paise: 3450, profit_paise: 750 });
    expect(j.totals).toMatchObject({ profit_paise: 2250, cost_paise: 11950, items_without_cost: 0 });
    expect(j.margin_bp).toBe(1000);
  });

  it('suggests a selling price from the purchase price, and never changes one', async () => {
    const it = await makeItem(as(O), { name: 'Sabun P2', price_paise: 3000, cost_paise: 3000 });
    await as(O)('POST', '/v1/bills', cashBill([{ id: it.id }], 3000));
    const row = rowFor(await profit(), it.id);
    expect(row.suggested_price_paise).toBe(3300); // ₹30 + 10%
    expect(row.at_loss).toBe(true); // selling at exactly cost
    // the suggestion is advice only: the price on the item is untouched
    expect((await as(O)('GET', `/v1/items/${it.id}`)).json().item.price_paise).toBe(3000);
    const j = await profit();
    expect(j.at_loss.map((x: any) => x.item_id)).toContain(it.id);
  });

  it('follows the shop’s own margin', async () => {
    const other = await ownerWithShop(c, { settings: { profit_margin_bp: 2500 } });
    const it = await makeItem(as(other), { name: 'Tel', unit: 'l', price_paise: 10000, cost_paise: 10000 });
    await as(other)('POST', '/v1/bills', cashBill([{ id: it.id }], 10000));
    const j = await profit(other);
    expect(j.margin_bp).toBe(2500);
    expect(rowFor(j, it.id).suggested_price_paise).toBe(12500);
  });

  it('leaves items with no purchase price out of the total and lists them instead', async () => {
    const noCost = await makeItem(as(O), { name: 'Bindi P3', price_paise: 2000 });
    const before = await profit();
    await as(O)('POST', '/v1/bills', cashBill([{ id: noCost.id, qty: 2000 }], 4000));
    const j = await profit();
    expect(j.totals.profit_paise).toBe(before.totals.profit_paise); // sales with no cost cannot be profit
    expect(j.totals.items_without_cost).toBe(1);
    expect(j.totals.sales_without_cost_paise).toBe(4000);
    const miss = j.without_cost.find((x: any) => x.item_id === noCost.id);
    expect(miss).toMatchObject({ name: 'Bindi P3', sales_paise: 4000, price_paise: 2000 });
    expect(miss.suggested_cost_paise).toBe(1818); // ₹20 less a 10% markup
    expect(rowFor(j, noCost.id)).toMatchObject({ cost_known: false, profit_paise: 0, suggested_price_paise: 0 });
  });

  it('counts only part of an item when it sold before its cost was filled in', async () => {
    const it = await makeItem(as(O), { name: 'Chai P4', price_paise: 5000 });
    await as(O)('POST', '/v1/bills', cashBill([{ id: it.id }], 5000)); // sold with no cost
    await as(O)('PATCH', `/v1/items/${it.id}`, { cost_paise: 4000 });
    await as(O)('POST', '/v1/bills', cashBill([{ id: it.id }], 5000)); // sold with a cost
    const row = rowFor(await profit(), it.id);
    expect(row).toMatchObject({ sales_paise: 10000, sales_with_cost_paise: 5000, cost_paise: 4000, profit_paise: 1000, cost_known: false, cost_partial: true });
  });

  it('takes a return off both the sales and the cost', async () => {
    const it = await makeItem(as(O), { name: 'Dal P5', unit: 'kg', price_paise: 10000, cost_paise: 8000, opening_stock_milli: 10000 });
    const bill = (await as(O)('POST', '/v1/bills', cashBill([{ id: it.id, qty: 2000 }], 20000))).json().bill;
    const back = await as(O)('POST', `/v1/bills/${bill.id}/returns`, {
      client_id: uuid(), refund_mode: 'cash', lines: [{ bill_line_id: bill.lines[0].id, qty_milli: 1000 }],
    });
    expect(back.statusCode).toBe(201);
    expect(rowFor(await profit(), it.id)).toMatchObject({ qty_milli: 1000, sales_paise: 10000, cost_paise: 8000, profit_paise: 2000 });
  });

  it('is for the owner’s eyes: staff cannot open it', async () => {
    expect((await as(S)('GET', '/v1/reports/profit?period=today')).statusCode).toBe(403);
    expect((await as(undefined)('GET', '/v1/reports/profit?period=today')).statusCode).toBe(401);
  });

  it('shows nothing from another shop', async () => {
    const other = await ownerWithShop(c);
    const mine = await makeItem(as(O), { name: 'Private P6', price_paise: 100, cost_paise: 50 });
    await as(O)('POST', '/v1/bills', cashBill([{ id: mine.id }], 100));
    expect(rowFor(await profit(other), mine.id)).toBeUndefined();
  });
});

describe('filling in the purchase prices that are missing', () => {
  it('lists the items without one, busiest first, with a starting figure', async () => {
    const own = await ownerWithShop(c);
    const quiet = await makeItem(as(own), { name: 'Agarbatti', price_paise: 1000 });
    const busy = await makeItem(as(own), { name: 'Biscuit', price_paise: 2000 });
    const priced = await makeItem(as(own), { name: 'Namak', price_paise: 2500, cost_paise: 2000 });
    await as(own)('POST', '/v1/bills', cashBill([{ id: busy.id, qty: 5000 }], 10000));

    const j = (await as(own)('GET', '/v1/items/without-cost')).json();
    expect(j.items.map((x: any) => x.name)).toEqual(['Biscuit', 'Agarbatti']);
    expect(j.items.map((x: any) => x.id)).not.toContain(priced.id);
    expect(j.total).toBe(2);
    expect(j.items[0]).toMatchObject({ sales_paise: 10000, price_paise: 2000, suggested_cost_paise: 1818 });
    expect(j.items[1]).toMatchObject({ name: 'Agarbatti', sales_paise: 0, suggested_cost_paise: 909 });
    expect(quiet.id).toBeTruthy();
  });

  it('saves many at once, and says which are now sold at a loss', async () => {
    const own = await ownerWithShop(c);
    const a = await makeItem(as(own), { name: 'Chawal', unit: 'kg', price_paise: 5000 });
    const b = await makeItem(as(own), { name: 'Shakkar', unit: 'kg', price_paise: 4000 });
    const client_id = uuid();
    const body = { client_id, items: [{ item_id: a.id, cost_paise: 4000 }, { item_id: b.id, cost_paise: 4200 }] };
    const r = await as(own)('POST', '/v1/items/costs', body);
    expect(r.statusCode).toBe(200);
    expect(r.json().saved).toBe(2);
    expect(r.json().items.find((x: any) => x.id === a.id)).toMatchObject({ cost_paise: 4000, suggested_price_paise: 4400, at_loss: false });
    expect(r.json().items.find((x: any) => x.id === b.id)).toMatchObject({ at_loss: true }); // ₹42 cost, ₹40 price

    expect((await as(own)('GET', `/v1/items/${a.id}`)).json().item.cost_paise).toBe(4000);
    expect((await as(own)('GET', '/v1/items/without-cost')).json().total).toBe(0);
    // a repeat of the same request is applied once
    const again = await as(own)('POST', '/v1/items/costs', body);
    expect(again.statusCode).toBe(200);
    expect(again.json().saved).toBe(2);
  });

  it('refuses the same item twice, an unknown item, and staff', async () => {
    const own = await ownerWithShop(c);
    const it = await makeItem(as(own), { name: 'Sarson', unit: 'l', price_paise: 15000 });
    const dup = await as(own)('POST', '/v1/items/costs', { client_id: uuid(), items: [{ item_id: it.id, cost_paise: 100 }, { item_id: it.id, cost_paise: 200 }] });
    expect(dup.statusCode).toBe(400);
    const gone = await as(own)('POST', '/v1/items/costs', { client_id: uuid(), items: [{ item_id: uuid(), cost_paise: 100 }] });
    expect(gone.json().not_found).toHaveLength(1);
    expect((await as(S)('POST', '/v1/items/costs', { client_id: uuid(), items: [{ item_id: it.id, cost_paise: 100 }] })).statusCode).toBe(403);
    expect((await as(S)('GET', '/v1/items/without-cost')).statusCode).toBe(403);
  });

  it('writes every purchase price it changed into the audit log', async () => {
    const own = await ownerWithShop(c);
    const it = await makeItem(as(own), { name: 'Haldi', price_paise: 3000 });
    await as(own)('POST', '/v1/items/costs', { client_id: uuid(), items: [{ item_id: it.id, cost_paise: 2500 }] });
    const log = (await as(own)('GET', '/v1/audit?limit=20')).json().entries;
    expect(log.some((e: any) => e.action === 'item.cost_change' && e.entity_id === it.id)).toBe(true);
  });
});
