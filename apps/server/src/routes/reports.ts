import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { changeBp, clampMargin, impliedCost, profitOf, schemas, sellingAtLoss, suggestedPrice } from '@voiceshop/core';
import { authenticate, inShop, parse, type Services } from '../context';
import { uuidv7 } from '../lib/crypto';
import { AppError, E } from '../lib/errors';

const IST_MS = 330 * 60_000;

/** [from, to) in UTC for an IST calendar period. */
export function periodRange(p: z.infer<typeof schemas.ReportQuery>, now: Date): { from: Date; to: Date } {
  const ist = new Date(now.getTime() + IST_MS);
  const day = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d) - IST_MS);
  const y = ist.getUTCFullYear(), m = ist.getUTCMonth(), d = ist.getUTCDate();
  const today = day(y, m, d);
  const tomorrow = day(y, m, d + 1);
  const dow = (ist.getUTCDay() + 6) % 7; // Monday = 0
  switch (p.period) {
    case 'today': return { from: today, to: tomorrow };
    case 'yesterday': return { from: day(y, m, d - 1), to: today };
    case '7d': return { from: day(y, m, d - 6), to: tomorrow };
    case '30d': return { from: day(y, m, d - 29), to: tomorrow };
    case 'this_week': return { from: day(y, m, d - dow), to: tomorrow };
    case 'last_week': return { from: day(y, m, d - dow - 7), to: day(y, m, d - dow) };
    case 'this_month': return { from: day(y, m, 1), to: tomorrow };
    case 'last_month': return { from: day(y, m - 1, 1), to: day(y, m, 1) };
    case 'fy': { const start = m >= 3 ? y : y - 1; return { from: day(start, 3, 1), to: tomorrow }; }
    case 'custom': {
      if (!p.from || !p.to) throw E.bad('VALIDATION', 'Give from and to dates.');
      const [fy, fm, fd] = p.from.split('-').map(Number) as [number, number, number];
      const [ty, tm, td] = p.to.split('-').map(Number) as [number, number, number];
      const from = day(fy, fm - 1, fd), to = day(ty, tm - 1, td + 1);
      if (to <= from) throw E.bad('VALIDATION', 'The end date is before the start date.');
      if (to.getTime() - from.getTime() > 400 * 86400_000) throw E.bad('VALIDATION', 'Choose at most 400 days.');
      return { from, to };
    }
  }
}

/** One day, week or month of the shop's own figures. Cost fields are absent for anyone without `cost.view`. */
interface TrendBucket {
  bucket: string;
  bills: number;
  net_sales_paise: number;
  returns_paise: number;
  discounts_paise: number;
  expenses_paise: number;
  average_bill_paise: number;
  sales_with_cost_paise?: number;
  cost_of_goods_paise?: number;
  /** what was earned less what was spent, as the period report's estimated_profit */
  profit_paise?: number;
  /** before expenses */
  gross_profit_paise?: number;
  margin_bp?: number | null;
  items_without_cost?: number;
  sales_change_bp?: number | null;
  profit_change_bp?: number | null;
}

/** How many buckets to show when none is asked for: about three months of each. */
const TREND_COUNT = { day: 14, week: 8, month: 6 } as const;

/**
 * The last `count` whole IST days, weeks (Monday start) or months, oldest first, with the UTC range
 * that covers them. The keys are generated here rather than read off the rows, so a day with no sales
 * is still a bucket with zero in it instead of a gap in the chart.
 */
export function trendBuckets(group: 'day' | 'week' | 'month', count: number, now: Date): { from: Date; to: Date; keys: string[] } {
  const ist = new Date(now.getTime() + IST_MS);
  const y = ist.getUTCFullYear(), m = ist.getUTCMonth(), d = ist.getUTCDate();
  const utc = (yy: number, mm: number, dd: number) => new Date(Date.UTC(yy, mm, dd) - IST_MS);
  const key = (yy: number, mm: number, dd: number) => new Date(Date.UTC(yy, mm, dd)).toISOString().slice(0, 10);
  const dow = (ist.getUTCDay() + 6) % 7; // Monday = 0
  const at = (i: number): [number, number, number] =>
    group === 'day' ? [y, m, d - i] : group === 'week' ? [y, m, d - dow - i * 7] : [y, m - i, 1];
  const keys: string[] = [];
  for (let i = count - 1; i >= 0; i--) keys.push(key(...at(i)));
  return { from: utc(...at(count - 1)), to: utc(y, m, d + 1), keys };
}

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  let s = v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v);
  // Neutralise spreadsheet formula injection.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) || s.startsWith("'") ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]!);
  return [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\r\n') + '\r\n';
}

const EXPORTS: Record<string, string> = {
  items: `select i.id, i.name, i.category, i.unit, i.price_paise, i.mrp_paise, i.avg_cost_paise, i.barcode, coalesce(s.qty_milli,0) as stock_milli, i.deleted_at
            from items i left join item_stock s on s.item_id = i.id order by i.name`,
  customers: `select id, name, nickname, area, phone_enc, credit_limit_paise, balance_paise, anonymised_at, created_at from customers order by name`,
  bills: `select id, doc, status, invoice_no, customer_id, original_bill_id, subtotal_paise, discount_paise, round_off_paise, total_paise, completed_at, voided_at, void_reason from bills order by completed_at`,
  bill_lines: `select l.bill_id, b.invoice_no, l.line_no, l.item_id, l.item_name, l.unit, l.qty_milli, l.unit_price_paise, l.line_discount_paise,
                      l.bill_discount_share_paise, l.net_paise, l.unit_cost_paise from bill_lines l join bills b on b.id = l.bill_id order by b.completed_at, l.line_no`,
  payments: `select id, bill_id, customer_id, mode, amount_paise, direction, status, upi_ref, received_at from payments order by received_at`,
  ledger: `select l.id, l.customer_id, c.name as customer, l.kind, l.amount_paise, l.bill_id, l.note, l.occurred_at from customer_ledger l join customers c on c.id = l.customer_id order by l.occurred_at`,
  supplier_bills: `select id, status, supplier_name, bill_no, bill_date::text as bill_date, total_paise, paid_paise, lines, purchase_id, saved_at from supplier_bills order by bill_date`,
  expenses: `select id, category, amount_paise, mode, note, occurred_at from expenses order by occurred_at`,
  stock_movements: `select m.id, m.item_id, i.name as item, m.delta_milli, m.reason, m.ref_type, m.ref_id, m.unit_cost_paise, m.occurred_at from stock_movements m join items i on i.id = m.item_id order by m.occurred_at`,
};

export default async function reportRoutes(app: FastifyInstance, svc: Services) {
  app.addHook('preHandler', async (req) => {
    await authenticate(svc, req);
  });

  /**
   * Profit per item for a period: what it sold for, what those goods cost, and the margin it came to.
   * Cost comes from `bill_lines.unit_cost_paise`, the purchase price as it stood when the item was sold,
   * so an item re-priced later does not rewrite old profit. Lines sold before anyone filled in a purchase
   * price have no cost: they are left out of the totals and listed instead, with the price they imply.
   */
  app.get('/reports/profit', async (req) => {
    const q = parse(schemas.ReportQuery, req.query);
    return inShop(svc, req, async (ctx) => {
      if (!ctx.can('report.full')) throw E.forbidden();
      if (!ctx.can('cost.view')) throw E.forbidden('You cannot see purchase prices.');
      const { from, to } = periodRange(q, svc.now());
      const marginBp = clampMargin(ctx.settings.profit_margin_bp as number);
      const r = await ctx.db.query(
        `select l.item_id, max(l.item_name) as name, max(l.unit::text) as unit,
                sum(l.qty_milli) as qty_milli,
                sum(l.net_paise) as sales_paise,
                coalesce(sum(l.net_paise) filter (where l.unit_cost_paise is not null), 0) as known_sales_paise,
                coalesce(sum(round(l.qty_milli * l.unit_cost_paise / 1000.0)) filter (where l.unit_cost_paise is not null), 0) as known_cost_paise,
                count(*) filter (where l.unit_cost_paise is null)::int as lines_no_cost,
                count(*)::int as lines,
                max(i.price_paise) as price_paise, max(i.avg_cost_paise) as item_cost_paise,
                bool_or(i.deleted_at is not null) as archived
           from bill_lines l join bills b on b.id = l.bill_id left join items i on i.id = l.item_id
          where b.completed_at >= $1 and b.completed_at < $2 and b.status = 'completed'
          group by l.item_id`,
        [from, to],
      );
      const items = r.rows.map((x) => {
        const knownSales = Number(x.known_sales_paise);
        const cost = Number(x.known_cost_paise);
        const { profit_paise, margin_bp } = profitOf(knownSales, cost);
        const price = x.price_paise === null ? null : Number(x.price_paise);
        const itemCost = x.item_cost_paise === null ? null : Number(x.item_cost_paise);
        return {
          item_id: x.item_id,
          name: x.name,
          unit: x.unit,
          qty_milli: Number(x.qty_milli),
          sales_paise: Number(x.sales_paise),
          /** the part of `sales_paise` whose cost is known; profit is worked out from this only */
          sales_with_cost_paise: knownSales,
          cost_paise: cost,
          profit_paise,
          margin_bp,
          cost_known: x.lines_no_cost === 0,
          /** some of this item sold before its purchase price was filled in */
          cost_partial: x.lines_no_cost > 0 && x.lines_no_cost < x.lines,
          price_paise: price,
          item_cost_paise: itemCost,
          suggested_price_paise: suggestedPrice(itemCost, marginBp),
          at_loss: price !== null && sellingAtLoss(price, itemCost),
          archived: !!x.archived,
        };
      });
      // Lines with no cost add 0 to both sides, so the totals only ever compare like with like.
      const sales = items.reduce((s2, i) => s2 + i.sales_with_cost_paise, 0);
      const cost = items.reduce((s2, i) => s2 + i.cost_paise, 0);
      const noCost = items.filter((i) => !i.cost_known);
      items.sort((a, z) => z.profit_paise - a.profit_paise || z.sales_paise - a.sales_paise);
      return {
        period: q.period, from, to, margin_bp: marginBp,
        totals: {
          ...profitOf(sales, cost),
          sales_with_cost_paise: sales,
          cost_paise: cost,
          items: items.length,
          items_without_cost: noCost.length,
          sales_without_cost_paise: noCost.reduce((s2, i) => s2 + (i.sales_paise - i.sales_with_cost_paise), 0),
        },
        items: items.slice(0, 500),
        truncated: items.length > 500,
        /** sold with no purchase price to compare against, biggest seller first */
        without_cost: noCost
          .sort((a, z) => z.sales_paise - a.sales_paise)
          .slice(0, 100)
          .map((i) => ({
            item_id: i.item_id, name: i.name, unit: i.unit, qty_milli: i.qty_milli, sales_paise: i.sales_paise,
            price_paise: i.price_paise, suggested_cost_paise: impliedCost(i.price_paise, marginBp),
          })),
        /** on the shelf right now at or below what the shop paid */
        at_loss: items.filter((i) => i.at_loss).map((i) => ({ item_id: i.item_id, name: i.name, price_paise: i.price_paise, item_cost_paise: i.item_cost_paise })),
      };
    });
  });

  /**
   * The same shop, day by day, week by week or month by month: how much was sold, what it earned, and
   * how each bucket compares with the one before it. Profit needs `cost.view`, like every other cost figure;
   * without it the buckets still show sales and bills.
   */
  app.get('/reports/trend', async (req) => {
    const q = parse(schemas.TrendQuery, req.query);
    return inShop(svc, req, async (ctx) => {
      if (!ctx.can('report.full')) throw E.forbidden();
      const count = q.count ?? TREND_COUNT[q.group];
      const { from, to, keys } = trendBuckets(q.group, count, svc.now());
      const showCost = ctx.can('cost.view');
      const bucket = (col: string) => `to_char(date_trunc($3, ${col} at time zone 'Asia/Kolkata'), 'YYYY-MM-DD')`;
      const args = [from, to, q.group];
      const [sales, cost, exp] = await Promise.all([
        ctx.db.query(
          `select ${bucket('b.completed_at')} as bucket,
                  count(*) filter (where b.doc <> 'credit_note')::int as bills,
                  coalesce(sum(b.total_paise), 0) as net_sales,
                  coalesce(-sum(b.total_paise) filter (where b.doc = 'credit_note'), 0) as returns,
                  coalesce(sum(b.discount_paise), 0) as discounts
             from bills b
            where b.status = 'completed' and b.completed_at >= $1 and b.completed_at < $2
            group by 1`,
          args,
        ),
        showCost
          ? ctx.db.query(
              `select ${bucket('b.completed_at')} as bucket,
                      coalesce(sum(l.net_paise) filter (where l.unit_cost_paise is not null), 0) as sales_with_cost,
                      coalesce(sum(round(l.qty_milli * l.unit_cost_paise / 1000.0)) filter (where l.unit_cost_paise is not null), 0) as cost,
                      count(distinct l.item_id) filter (where l.unit_cost_paise is null)::int as items_without_cost
                 from bill_lines l join bills b on b.id = l.bill_id
                where b.status = 'completed' and b.completed_at >= $1 and b.completed_at < $2
                group by 1`,
              args,
            )
          : Promise.resolve({ rows: [] as any[] }),
        ctx.db.query(
          `select ${bucket('occurred_at')} as bucket, coalesce(sum(amount_paise), 0) as amount
             from expenses where occurred_at >= $1 and occurred_at < $2 group by 1`,
          args,
        ),
      ]);
      const by = <T>(rows: T[]) => new Map(rows.map((r) => [(r as { bucket: string }).bucket, r]));
      const s2 = by(sales.rows), c2 = by(cost.rows), e2 = by(exp.rows);
      const buckets: TrendBucket[] = keys.map((k) => {
        const b = s2.get(k), c = c2.get(k), e = e2.get(k);
        const netSales = Number(b?.net_sales ?? 0);
        const expenses = Number(e?.amount ?? 0);
        const row: TrendBucket = {
          bucket: k,
          bills: b?.bills ?? 0,
          net_sales_paise: netSales,
          returns_paise: Number(b?.returns ?? 0),
          discounts_paise: Number(b?.discounts ?? 0),
          expenses_paise: expenses,
          average_bill_paise: b?.bills ? Math.round(netSales / b.bills) : 0,
        };
        if (showCost) {
          const sold = Number(c?.sales_with_cost ?? 0);
          const cogs = Number(c?.cost ?? 0);
          const { profit_paise, margin_bp } = profitOf(sold, cogs);
          row.sales_with_cost_paise = sold;
          row.cost_of_goods_paise = cogs;
          // the same figure the period report calls estimated_profit: what was earned, less what was spent
          row.profit_paise = profit_paise - expenses;
          row.gross_profit_paise = profit_paise;
          row.margin_bp = margin_bp;
          row.items_without_cost = c?.items_without_cost ?? 0;
        }
        return row;
      });
      // Each bucket against the one before it. The first has nothing to compare against, so it stays null.
      const change = (pick: (r: TrendBucket) => number) =>
        buckets.map((r, i) => (i === 0 ? null : changeBp(pick(r), pick(buckets[i - 1]!))));
      const salesChange = change((r) => r.net_sales_paise);
      const profitChange = showCost ? change((r) => r.profit_paise ?? 0) : buckets.map(() => null);
      const rows: TrendBucket[] = buckets.map((r, i) => ({ ...r, sales_change_bp: salesChange[i], ...(showCost ? { profit_change_bp: profitChange[i] } : {}) }));
      const totals = {
        bills: rows.reduce((t, r) => t + r.bills, 0),
        net_sales_paise: rows.reduce((t, r) => t + r.net_sales_paise, 0),
        expenses_paise: rows.reduce((t, r) => t + r.expenses_paise, 0),
        ...(showCost ? { profit_paise: rows.reduce((t, r) => t + (r.profit_paise ?? 0), 0) } : {}),
      };
      const best = rows.filter((r) => r.bills > 0).reduce<TrendBucket | null>((a, r) => (!a || r.net_sales_paise > a.net_sales_paise ? r : a), null);
      return {
        group: q.group, from, to, count,
        /** the bucket in progress: shorter than the rest, so it is not a fair comparison */
        current_bucket: keys[keys.length - 1],
        buckets: rows,
        totals,
        average_per_bucket_paise: rows.length ? Math.round(totals.net_sales_paise / rows.length) : 0,
        best_bucket: best ? { bucket: best.bucket, net_sales_paise: best.net_sales_paise } : null,
        shows_cost: showCost,
      };
    });
  });

  app.get('/reports/summary', async (req) => {
    const q = parse(schemas.ReportQuery, req.query);
    return inShop(svc, req, async (ctx) => {
      const { from, to } = periodRange(q, svc.now());
      const base = await ctx.db.query(
        `select count(*) filter (where doc <> 'credit_note' and status = 'completed')::int as bills,
                coalesce(sum(total_paise) filter (where status = 'completed'), 0) as net_sales,
                coalesce(sum(total_paise) filter (where doc <> 'credit_note' and status = 'completed'), 0) as gross_sales,
                coalesce(-sum(total_paise) filter (where doc = 'credit_note' and status = 'completed'), 0) as returns,
                coalesce(sum(discount_paise) filter (where status = 'completed'), 0) as bill_discounts
           from bills where completed_at >= $1 and completed_at < $2`,
        [from, to],
      );
      const b = base.rows[0];
      if (!ctx.can('report.full')) {
        if (!ctx.can('report.basic')) throw E.forbidden();
        if (q.period !== 'today') throw E.forbidden('You can only see today’s bill count.');
        return { period: q.period, from, to, bills: b.bills };
      }
      const [pay, voids, items, hours, exp, udh, lowStock, staff, lineDisc] = await Promise.all([
        ctx.db.query(
          `select p.mode, p.status, sum(p.amount_paise) as amount from payments p join bills b on b.id = p.bill_id
            where b.completed_at >= $1 and b.completed_at < $2 and b.status = 'completed' and p.direction = 'in' group by p.mode, p.status`,
          [from, to],
        ),
        ctx.db.query(`select count(*)::int as n, coalesce(sum(total_paise),0) as amount from bills where voided_at >= $1 and voided_at < $2`, [from, to]),
        ctx.db.query(
          `select l.item_id, max(l.item_name) as name, max(l.unit::text) as unit, sum(l.qty_milli) as qty_milli, sum(l.net_paise) as sales_paise,
                  sum(case when l.unit_cost_paise is null then null else round(l.qty_milli * l.unit_cost_paise / 1000.0) end) as cost_paise,
                  bool_or(l.unit_cost_paise is null) as cost_unknown
             from bill_lines l join bills b on b.id = l.bill_id
            where b.completed_at >= $1 and b.completed_at < $2 and b.status = 'completed' group by l.item_id`,
          [from, to],
        ),
        ctx.db.query(
          `select extract(hour from completed_at at time zone 'Asia/Kolkata')::int as hour, extract(isodow from completed_at at time zone 'Asia/Kolkata')::int as dow,
                  count(*)::int as bills, sum(total_paise) as sales
             from bills where completed_at >= $1 and completed_at < $2 and status = 'completed' and doc <> 'credit_note' group by 1, 2`,
          [from, to],
        ),
        ctx.db.query(`select category, sum(amount_paise) as amount from expenses where occurred_at >= $1 and occurred_at < $2 group by category`, [from, to]),
        ctx.db.query(
          `select coalesce(sum(balance_paise) filter (where balance_paise > 0), 0) as outstanding,
                  coalesce(json_agg(json_build_object('id', id, 'name', name, 'balance_paise', balance_paise) order by balance_paise desc)
                           filter (where balance_paise > 0), '[]') as debtors
             from (select id, name, balance_paise from customers where deleted_at is null order by balance_paise desc limit 1000) c`,
        ),
        ctx.db.query(`select count(*)::int n from items i left join item_stock s on s.item_id = i.id where i.deleted_at is null and coalesce(s.qty_milli,0) <= i.low_level_milli`),
        ctx.db.query(
          `select b.created_by as user_id, coalesce(m.display_name, m.role::text) as name,
                  count(*) filter (where b.doc <> 'credit_note')::int as bills,
                  count(*) filter (where b.status = 'void')::int as voids,
                  count(*) filter (where b.doc = 'credit_note')::int as returns,
                  coalesce(sum(b.discount_paise),0) as discounts
             from bills b left join shop_members m on m.user_id = b.created_by and m.shop_id = b.shop_id
            where b.completed_at >= $1 and b.completed_at < $2 group by 1, 2`,
          [from, to],
        ),
        ctx.db.query(
          `select coalesce(sum(l.line_discount_paise),0) as d from bill_lines l join bills b on b.id = l.bill_id
            where b.completed_at >= $1 and b.completed_at < $2 and b.status = 'completed'`,
          [from, to],
        ),
      ]);
      const buy = (
        await ctx.db.query(
          `select coalesce(sum(total_paise) filter (where bill_date >= ($1::timestamptz at time zone 'Asia/Kolkata')::date and bill_date < ($2::timestamptz at time zone 'Asia/Kolkata')::date), 0) as bought,
                  coalesce(sum(total_paise - paid_paise), 0) as due
             from supplier_bills where status = 'saved'`,
          [from, to],
        )
      ).rows[0];
      const itemRows = items.rows.map((r) => ({ ...r, qty_milli: Number(r.qty_milli), sales_paise: Number(r.sales_paise) }));
      const known = itemRows.filter((r) => !r.cost_unknown);
      const cogs = known.reduce((s, r) => s + Number(r.cost_paise), 0);
      const knownSales = known.reduce((s, r) => s + r.sales_paise, 0);
      const expenses = exp.rows.reduce((s, r) => s + Number(r.amount), 0);
      const byHour = Array.from({ length: 24 }, (_, h) => ({ hour: h, bills: 0, sales_paise: 0 }));
      const byDow = Array.from({ length: 7 }, (_, d) => ({ dow: d + 1, bills: 0, sales_paise: 0 }));
      for (const r of hours.rows) {
        byHour[r.hour]!.bills += r.bills; byHour[r.hour]!.sales_paise += Number(r.sales);
        byDow[r.dow - 1]!.bills += r.bills; byDow[r.dow - 1]!.sales_paise += Number(r.sales);
      }
      return {
        period: q.period, from, to,
        bills: b.bills,
        gross_sales_paise: b.gross_sales,
        returns_paise: b.returns,
        net_sales_paise: b.net_sales,
        average_bill_paise: b.bills ? Math.round(b.gross_sales / b.bills) : 0,
        discounts_paise: b.bill_discounts + Number(lineDisc.rows[0].d),
        payment_split: pay.rows.map((r) => ({ mode: r.mode, status: r.status, amount_paise: Number(r.amount) })),
        voids: { count: voids.rows[0].n, amount_paise: voids.rows[0].amount },
        ...(ctx.can('cost.view')
          ? {
              // not part of profit: profit already counts the cost of what was sold
              purchases_paise: Number(buy.bought),
              supplier_due_paise: Number(buy.due),
              profit: {
                sales_with_known_cost_paise: knownSales,
                cost_of_goods_paise: cogs,
                expenses_paise: expenses,
                estimated_profit_paise: knownSales - cogs - expenses,
                profit_unknown_items: itemRows.filter((r) => r.cost_unknown).map((r) => ({ item_id: r.item_id, name: r.name, sales_paise: r.sales_paise })),
              },
            }
          : {}),
        top_by_value: [...itemRows].sort((a, z) => z.sales_paise - a.sales_paise).slice(0, 10).map(({ cost_paise, cost_unknown, ...r }) => r),
        top_by_qty: [...itemRows].sort((a, z) => z.qty_milli - a.qty_milli).slice(0, 10).map(({ cost_paise, cost_unknown, ...r }) => r),
        by_hour: byHour,
        by_weekday: byDow,
        expenses_by_category: exp.rows.map((r) => ({ category: r.category, amount_paise: Number(r.amount) })),
        expenses_paise: expenses,
        udhaar_outstanding_paise: Number(udh.rows[0].outstanding),
        top_debtors: (udh.rows[0].debtors as any[]).slice(0, 10),
        low_stock_items: lowStock.rows[0].n,
        staff: staff.rows.map((r) => ({ ...r, discounts: Number(r.discounts) })),
      };
    });
  });

  // ---------------- Audit ----------------
  app.get('/audit', async (req) => {
    const q = parse(z.strictObject({ limit: z.coerce.number().int().min(1).max(200).default(50), before_id: z.coerce.number().int().positive().optional() }), req.query);
    return inShop(svc, req, async (ctx) => {
      await ctx.require('audit.view');
      const r = await ctx.db.query(
        `select id, actor_id, device_id, action, entity, entity_id, before, after, approved_by, at from audit_log
          where ($1::bigint is null or id < $1) order by id desc limit $2`,
        [q.before_id ?? null, q.limit],
      );
      return { entries: r.rows };
    });
  });

  app.get('/audit/verify', async (req) =>
    inShop(svc, req, async (ctx) => {
      await ctx.require('audit.view');
      const r = await ctx.db.query(
        `select id,
                hash = digest(coalesce(prev_hash, '\\x'::bytea) ||
                  convert_to(concat_ws('|', shop_id, actor_id, device_id, action, entity, entity_id, coalesce(before::text, ''), coalesce(after::text, ''),
                             approved_by, to_char(at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')), 'UTF8'), 'sha256') as hash_ok,
                prev_hash is not distinct from lag(hash) over (order by id) as link_ok
           from audit_log order by id`,
      );
      const bad = r.rows.find((x) => !x.hash_ok || !x.link_ok);
      return { ok: !bad, entries: r.rows.length, first_bad_id: bad?.id ?? null };
    }),
  );

  // ---------------- Exports (owner + PIN) ----------------
  app.get('/exports/:entity', async (req, reply) => {
    const { entity } = parse(z.strictObject({ entity: z.enum(Object.keys(EXPORTS) as [string, ...string[]]) }), req.params);
    return inShop(svc, req, async (ctx) => {
      await ctx.require('data.export');
      const rows = (await ctx.db.query(EXPORTS[entity]!)).rows.map((r) => {
        if (entity === 'customers') {
          const { phone_enc, ...rest } = r;
          return { ...rest, phone: phone_enc ? svc.cipher.decrypt(`customer:${ctx.shopId}`, phone_enc) : null };
        }
        return r;
      });
      await ctx.audit('data.export', 'export', null, null, { entity, rows: rows.length });
      reply.header('content-type', 'text/csv; charset=utf-8');
      reply.header('content-disposition', `attachment; filename="voiceshop-${entity}.csv"`);
      return toCsv(rows);
    });
  });

  // ---------------- Account deletion (notice + waiting period) ----------------
  app.post('/privacy/delete-account', async (req, reply) =>
    inShop(svc, req, async (ctx) => {
      await ctx.require('account.delete');
      const ex = await ctx.db.query(`select id, erase_after from data_requests where kind = 'erase_account' and status = 'received'`);
      if (ex.rowCount) return { request_id: ex.rows[0].id, erase_after: ex.rows[0].erase_after };
      const id = uuidv7();
      const r = await ctx.db.query(
        `insert into data_requests (id, shop_id, user_id, kind, erase_after) values ($1,$2,$3,'erase_account', now() + make_interval(days => $4)) returning erase_after`,
        [id, ctx.shopId, ctx.userId, svc.cfg.ACCOUNT_DELETE_WAIT_DAYS],
      );
      await ctx.audit('account.delete_requested', 'shop', ctx.shopId, null, { erase_after: r.rows[0].erase_after });
      reply.code(202);
      return { request_id: id, erase_after: r.rows[0].erase_after };
    }),
  );

  app.delete('/privacy/delete-account', async (req) =>
    inShop(svc, req, async (ctx) => {
      if (ctx.role !== 'owner') throw E.forbidden();
      const r = await ctx.db.query(`update data_requests set status = 'cancelled', done_at = now() where kind = 'erase_account' and status = 'received' returning id`);
      if (!r.rowCount) throw new AppError(404, 'NOT_FOUND', 'No deletion request is pending.');
      await ctx.audit('account.delete_cancelled', 'shop', ctx.shopId);
      return { ok: true };
    }),
  );
}
