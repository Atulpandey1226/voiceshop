import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { trendBuckets } from '../src/routes/reports';
import { addMember, approval, caller, cashBill, makeItem, ownerWithShop, setupApp, uuid, type Ctx } from './helpers';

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
const trend = async (group: string, s: any = O, extra = '') => (await as(s)('GET', `/v1/reports/trend?group=${group}${extra}`)).json();

// Thursday 2026-12-24, 15:00 IST (09:30 UTC)
const THU = new Date('2026-12-24T09:30:00Z');

describe('trendBuckets', () => {
  it('counts back whole IST days, newest last', () => {
    const { keys, to } = trendBuckets('day', 3, THU);
    expect(keys).toEqual(['2026-12-22', '2026-12-23', '2026-12-24']);
    expect(to.toISOString()).toBe('2026-12-24T18:30:00.000Z'); // midnight IST tonight
  });

  it('starts weeks on Monday, so the current week is the last bucket', () => {
    const { keys } = trendBuckets('week', 3, THU);
    expect(keys).toEqual(['2026-12-07', '2026-12-14', '2026-12-21']); // Mondays
  });

  it('counts back calendar months, and crosses the year', () => {
    expect(trendBuckets('month', 3, THU).keys).toEqual(['2026-10-01', '2026-11-01', '2026-12-01']);
    expect(trendBuckets('month', 2, new Date('2027-01-05T09:30:00Z')).keys).toEqual(['2026-12-01', '2027-01-01']);
  });

  it('covers every bucket it names', () => {
    for (const g of ['day', 'week', 'month'] as const) {
      const { from, to, keys } = trendBuckets(g, 5, THU);
      expect(keys).toHaveLength(5);
      expect(from.getTime()).toBeLessThan(to.getTime());
      // the first bucket's IST midnight is exactly `from`
      expect(new Date(from.getTime() + 330 * 60_000).toISOString().slice(0, 10)).toBe(keys[0]);
    }
  });

  it('an IST morning before 05:30 UTC still belongs to the same IST day', () => {
    expect(trendBuckets('day', 1, new Date('2026-12-24T02:00:00Z')).keys).toEqual(['2026-12-24']);
  });
});

describe('GET /v1/reports/trend', () => {
  it('gives one bucket per day with sales, profit and how it compares', async () => {
    const own = await ownerWithShop(c, { settings: { round_off: false } });
    const atta = await makeItem(as(own), { name: 'Atta T', unit: 'kg', price_paise: 4500, cost_paise: 3000, opening_stock_milli: 50_000 });
    await as(own)('POST', '/v1/bills', cashBill([{ id: atta.id, qty: 2000 }], 9000)); // ₹90, ₹60 of goods
    const j = await trend('day', own);

    expect(j.group).toBe('day');
    expect(j.buckets).toHaveLength(14);
    expect(j.shows_cost).toBe(true);
    const today = j.buckets.at(-1);
    expect(j.current_bucket).toBe(today.bucket);
    expect(today).toMatchObject({ bills: 1, net_sales_paise: 9000, cost_of_goods_paise: 6000, gross_profit_paise: 3000, profit_paise: 3000 });
    expect(today.margin_bp).toBe(5000);
    // the quiet days before it are buckets of zero, not gaps
    expect(j.buckets.slice(0, 13).every((b: any) => b.bills === 0 && b.net_sales_paise === 0)).toBe(true);
    expect(j.totals).toMatchObject({ bills: 1, net_sales_paise: 9000, profit_paise: 3000 });
    expect(j.best_bucket).toEqual({ bucket: today.bucket, net_sales_paise: 9000 });
  });

  it('counts expenses against the profit of the day they fall in', async () => {
    const own = await ownerWithShop(c, { settings: { round_off: false } });
    const it = await makeItem(as(own), { name: 'Tel T', unit: 'l', price_paise: 20000, cost_paise: 15000, opening_stock_milli: 20_000 });
    await as(own)('POST', '/v1/bills', cashBill([{ id: it.id, qty: 1000 }], 20000)); // ₹50 earned
    await as(own)('POST', '/v1/expenses', { client_id: uuid(), category: 'transport', amount_paise: 2000 });
    const today = (await trend('day', own)).buckets.at(-1);
    expect(today).toMatchObject({ gross_profit_paise: 5000, expenses_paise: 2000, profit_paise: 3000 });
  });

  it('says how each bucket compares with the one before, and nothing for the first', async () => {
    const own = await ownerWithShop(c, { settings: { round_off: false } });
    const it = await makeItem(as(own), { name: 'Maggi T', price_paise: 1000, cost_paise: 500, opening_stock_milli: 100_000 });
    await as(own)('POST', '/v1/bills', cashBill([{ id: it.id, qty: 1000 }], 1000));
    const j = await trend('day', own);
    expect(j.buckets[0].sales_change_bp).toBeNull(); // nothing before it
    // yesterday sold nothing, so today's jump has no baseline to measure from
    expect(j.buckets.at(-1).sales_change_bp).toBeNull();
    expect(j.buckets[5].sales_change_bp).toBeNull(); // zero to zero is not "no change"
  });

  it('groups by week and by month, and takes a count', async () => {
    const own = await ownerWithShop(c);
    expect((await trend('week', own)).buckets).toHaveLength(8);
    expect((await trend('month', own)).buckets).toHaveLength(6);
    expect((await trend('day', own, '&count=3')).buckets).toHaveLength(3);
    const weeks = (await trend('week', own)).buckets.map((b: any) => b.bucket);
    expect(new Set(weeks).size).toBe(8); // every bucket is its own week
    expect(weeks).toEqual([...weeks].sort()); // oldest first
  });

  it('refuses a group it does not know and a silly count', async () => {
    expect((await as(O)('GET', '/v1/reports/trend?group=hour')).statusCode).toBe(400);
    expect((await as(O)('GET', '/v1/reports/trend?count=500')).statusCode).toBe(400);
    expect((await as(O)('GET', '/v1/reports/trend?count=1')).statusCode).toBe(400);
  });

  it('shows a helper sales but never cost or profit', async () => {
    const r = await as(S)('GET', '/v1/reports/trend?group=day');
    expect(r.statusCode).toBe(403); // staff have no report.full at all
    const m = await addMember(c, O, 'manager');
    const ap = await approval(c, O, O.pin);
    await as(O)('PATCH', `/v1/members/${m.userId}`, { permissions: { 'cost.view': false } }, { 'x-owner-approval': ap });
    const j = await trend('day', m);
    expect(j.shows_cost).toBe(false);
    expect(j.buckets[0].net_sales_paise).toBeDefined();
    expect(j.buckets[0].profit_paise).toBeUndefined();
    expect(j.buckets[0].cost_of_goods_paise).toBeUndefined();
    expect(j.totals.profit_paise).toBeUndefined();
    expect(JSON.stringify(j)).not.toMatch(/cost_of_goods|gross_profit/);
  });

  it('counts nothing from another shop, and leaves voided bills out', async () => {
    const own = await ownerWithShop(c, { settings: { round_off: false } });
    const it = await makeItem(as(own), { name: 'Dal T', unit: 'kg', price_paise: 10000, cost_paise: 8000, opening_stock_milli: 20_000 });
    const bill = (await as(own)('POST', '/v1/bills', cashBill([{ id: it.id, qty: 1000 }], 10000))).json().bill;
    expect((await trend('day', own)).buckets.at(-1).net_sales_paise).toBe(10000);
    const v = await as(own)('POST', `/v1/bills/${bill.id}/void`, { reason: 'galat bill' }, { 'x-owner-approval': await approval(c, own, own.pin) });
    expect(v.statusCode).toBe(200);
    const after = await trend('day', own);
    expect(after.buckets.at(-1)).toMatchObject({ bills: 0, net_sales_paise: 0, profit_paise: 0 });
    // and a different shop's figures never appear here
    expect((await trend('day', O)).buckets.at(-1).net_sales_paise).not.toBe(10000);
  });
});
