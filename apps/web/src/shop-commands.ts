// What a spoken command about the shop (stock, items, khata, wholesalers, reports) does. Used by the Bill and the Stock mic.
// Nothing is saved here directly: a change comes back as `confirm`, and the screen runs it after the shopkeeper agrees.
import {
  bucketLabel, changeSpoken, costPerBaseUnit, groupName, groupOf, marginText, matchCustomer, matchItem, profitOf, resolveQty,
  sellingAtLoss, suggestedPrice, unitLooksMissing,
  type CatalogueEntry, type Command, type ItemPhrase, type Permission, type QtyResult, type Screen, type StockGroup,
} from '@voiceshop/core';
import { api, newId } from './api';
import type { Me } from './App';
import type { Customer, Item } from './types';
import { qtyText, rs, stockText } from './ui';

/** A screen to open, and what to show there. */
export interface Goal { screen: Screen; customer?: Customer; newCustomer?: { name: string; phone: string }; item?: Item }
export interface Ask { text: string; risk: 'medium' | 'high'; /** does it, and returns what to say */ run: () => Promise<string> }
export type Reply = { say: string } | { confirm: Ask } | { open: Goal };

export interface ShopData {
  shop: NonNullable<Me['current_shop']>;
  items: Item[];
  customers: () => Promise<Customer[]>;
  /** items from the server: another phone may have sold some since this screen loaded */
  fresh: () => Promise<Item[]>;
}

export const toCatalogue = (items: Item[]): CatalogueEntry[] => items.map((i) => ({ id: i.id, name: i.name, aliases: i.aliases.map((a) => a.alias) }));
/** Hindi speech arrives with long vowels spelled out: "chaadar" → "Chadar" */
export const properName = (s: string) => s.replace(/aa/g, 'a').replace(/\b[a-z]/g, (m) => m.toUpperCase());

/** Why a quantity cannot be used, in the shop's language. */
export function qtyProblem(code: Extract<QtyResult, { ok: false }>['code'], item: Item): string {
  const sold = { pcs: 'piece', kg: 'kilo', l: 'litre' }[item.unit];
  switch (code) {
    case 'UNIT_MISMATCH': return `Yeh ${sold} mein hai. ${sold} mein boliye.`;
    case 'NEED_PACK_SIZE': return `Ek peti ya packet mein kitna hai, pehle Saman mein likhiye.`;
    case 'WHOLE_PIECES': return 'Poora piece boliye, aadha nahi.';
    case 'QTY_TOO_LARGE': return 'Quantity bahut zyada hai.';
    case 'NO_PRICE': return 'Is item ka daam nahi likha hai.';
    case 'AMOUNT_TOO_SMALL': return 'Itne paise mein ek piece bhi nahi aata.';
    default: return 'Quantity samajh nahi aayi. Phir se boliye.';
  }
}

/** Stops the plan; the message is spoken. */
class Problem extends Error {}
const REASON = { damage: 'toota ya kharab', expiry: 'expire', theft: 'chori', self_use: 'ghar ke liye' } as const;
const GROUP: Record<StockGroup, [some: string, none: string]> = {
  out_of_stock: ['Khatam', 'Kuch khatam nahi hai.'],
  finishing_soon: ['Jaldi khatam honge', '7 din mein kuch khatam nahi hoga.'],
  below_low_level: ['Kam hain', 'Koi item kam nahi hai.'],
  not_sold_14d: ['14 din se nahi bike', 'Sab kuch bik raha hai.'],
  needs_count: ['Inki ginti karni hai', 'Kisi ki ginti baaki nahi.'],
};
/** "A, B, C aur 4 aur" */
const names = (list: string[], max = 5) => list.slice(0, max).join(', ') + (list.length > max ? ` aur ${list.length - max} aur` : '');
const per = (i: Item) => ({ pcs: 'piece', kg: 'kilo', l: 'litre' })[i.unit];

type Due = { supplier_name: string; due_paise: number };
const wholesalers = () => api<{ due: Due[] }>('GET', '/supplier-bills?limit=1').then((r) => r.due);
function findWholesaler(name: string, due: Due[]): Due | null {
  const m = matchItem(name, due.map((d, i) => ({ id: String(i), name: d.supplier_name })));
  return m.best && !m.ambiguous ? due[Number(m.best.id)]! : null;
}

/** Null when the command is about the bill, which only the Bill screen handles. */
export async function shopCommand(c: Command, s: ShopData): Promise<Reply | null> {
  try {
    return await plan(c, s);
  } catch (e) {
    if (e instanceof Problem) return { say: e.message };
    throw e;
  }
}

async function plan(c: Command, s: ShopData): Promise<Reply | null> {
  const allowed = (p: Permission) => s.shop.permissions.includes(p) || s.shop.pin_permissions.includes(p);
  const need = (...ps: Permission[]) => {
    if (!ps.every(allowed)) throw new Problem('Iski permission nahi hai. Malik se kahiye.');
  };
  const itemOf = (q: string, items = s.items): Item => {
    const m = matchItem(q, toCatalogue(items));
    if (m.best && !m.ambiguous) return items.find((i) => i.id === m.best!.id)!;
    throw new Problem(m.ambiguous ? `${q}: kaun sa? Poora naam boliye (${m.candidates.slice(0, 3).map((x) => x.name).join(', ')}).` : `${q} nahi mila.`);
  };
  const customerOf = async (q: string): Promise<Customer> => {
    const all = await s.customers();
    const m = matchCustomer(q, all);
    if (m.best && !m.ambiguous) return all.find((x) => x.id === m.best!.id)!;
    throw new Problem(m.ambiguous ? `${q}: kaun sa customer? Poora naam boliye (${m.candidates.slice(0, 3).map((x) => x.name).join(', ')}).` : `${q} nahi mila.`);
  };
  /** Item and amount for a stock change; every problem means nothing is changed. */
  const lines = (phrases: ItemPhrase[], items: Item[]) => {
    const out: Array<{ it: Item; milli: number; said: ItemPhrase }> = [];
    for (const p of phrases) {
      let it: Item;
      try {
        it = itemOf(p.query, items);
      } catch (e) {
        throw e instanceof Problem ? new Problem(`${e.message} Stock nahi badla.`) : e;
      }
      const before = out.find((x) => x.it.id === it.id);
      if (before && c.intent === 'STOCK_COUNT') throw new Problem(`${it.name} do baar bola. Ek baar boliye. Stock nahi badla.`);
      if (p.qty.milli === 0) { out.push({ it, milli: 0, said: p }); continue; } // "doodh khatam ho gaya"
      if (unitLooksMissing(p.qty, it)) throw new Problem(`${it.name}: kilo, gram ya litre bhi boliye. Stock nahi badla.`);
      const q = resolveQty(p.qty, it);
      if (!q.ok) throw new Problem(`${it.name}: ${qtyProblem(q.code, it)}`);
      if (before) before.milli += q.qty_milli; // "do ande toot gaye aur ek anda kharab"
      else out.push({ it, milli: q.qty_milli, said: p });
    }
    return out;
  };
  const patchItem = (it: Item, change: Record<string, unknown>) => api('PATCH', `/items/${it.id}`, { ...change, expected_version: it.version });

  switch (c.intent) {
    // ---------- stock ----------
    case 'STOCK_IN': {
      need('stock.in');
      const got = lines(c.items, s.items).map((x) => {
        const cost = c.unitCost ? costPerBaseUnit(c.unitCost.pricePaise, c.unitCost.unit ?? x.said.qty.unit, x.it) : undefined;
        return { ...x, cost: cost?.ok ? cost.cost_paise : undefined };
      });
      const client_id = newId();
      return { confirm: {
        risk: 'medium', text: `Maal aaya: ${got.map((x) => `${x.it.name} +${qtyText(x.milli, x.it.unit)}${x.cost ? ` @ ${rs(x.cost)}` : ''}`).join(', ')}`,
        run: async () => {
          await api('POST', '/stock/in', { client_id, lines: got.map((x) => ({ item_id: x.it.id, qty_milli: x.milli, ...(x.cost !== undefined ? { unit_cost_paise: x.cost } : {}) })) });
          return 'Stock badh gaya.';
        },
      } };
    }
    case 'STOCK_COUNT':
    case 'STOCK_REDUCE':
    case 'STOCK_ADJUST': {
      need('stock.adjust');
      const got = lines(c.items, await s.fresh());
      const show = (m: number, it: Item) => qtyText(m, it.unit);
      if (c.intent === 'STOCK_REDUCE') {
        const short = got.find((x) => x.milli > x.it.stock_milli);
        if (short) throw new Problem(`${short.it.name} sirf ${stockText(short.it.stock_milli, short.it.unit)} hai. Stock nahi badla.`);
      }
      const text = c.intent === 'STOCK_COUNT' ? `Stock badlein? ${got.map((x) => `${x.it.name}: ${show(x.it.stock_milli, x.it)} se ${show(x.milli, x.it)}`).join(', ')}.`
        : c.intent === 'STOCK_REDUCE' ? `Stock kam karein? ${got.map((x) => `${x.it.name}: ${show(x.it.stock_milli, x.it)} se ${show(x.it.stock_milli - x.milli, x.it)}`).join(', ')}.`
        : `${got.map((x) => `${x.it.name} ${show(x.milli, x.it)}`).join(', ')} kam karein (${REASON[c.reason]})?`;
      const client_id = newId();
      return { confirm: {
        risk: 'high', text,
        run: async () => {
          await api('POST', '/stock/changes', { client_id, lines: got.map((x) => ({
            item_id: x.it.id,
            ...(c.intent === 'STOCK_COUNT' ? { reason: 'count_adjust', counted_milli: x.milli } : c.intent === 'STOCK_REDUCE' ? { reason: 'count_adjust', less_milli: x.milli } : { reason: c.reason, qty_milli: x.milli }),
          })) });
          return 'Stock theek kar diya.';
        },
      } };
    }
    case 'STOCK_CHECK': {
      const now = await s.fresh();
      const m = matchItem(c.item, toCatalogue(now));
      const ids = m.best && !m.ambiguous ? [m.best.id] : m.candidates.filter((x) => x.score >= 0.75).slice(0, 4).map((x) => x.id);
      const hits = ids.map((id) => now.find((i) => i.id === id)!);
      return { say: hits.length ? `${hits.map((i) => `${i.name}: ${qtyText(i.stock_milli, i.unit)}`).join(', ')} bacha hai.` : `${c.item} nahi mila.` };
    }
    case 'STOCK_UPDATE':
    case 'REORDER': {
      const u = await api('GET', '/stock/update');
      const list = [...u.out_of_stock, ...u.finishing_soon, ...u.below_low_level].slice(0, 5).map((x: { name: string }) => x.name);
      return { say: `${u.out_of_stock.length} khatam, ${u.finishing_soon.length} khatam hone wale, ${u.below_low_level.length} kam.${list.length ? ` Mangwaiye: ${list.join(', ')}.` : ''}` };
    }
    case 'STOCK_LIST': {
      const rows: Array<{ name: string }> = (await api('GET', '/stock/update'))[c.group];
      const [some, none] = GROUP[c.group];
      return { say: rows.length ? `${some}: ${names(rows.map((x) => x.name))}.` : none };
    }
    case 'STOCK_VALUE': {
      need('cost.view');
      const held = (await s.fresh()).filter((i) => i.stock_milli > 0);
      const value = held.reduce((sum, i) => sum + Math.round((i.stock_milli * (i.cost_paise ?? 0)) / 1000), 0);
      const noCost = held.filter((i) => !i.cost_paise).length;
      return { say: `Stock ki keemat ${rs(value)}, kharid daam par.${noCost ? ` ${noCost} item ka kharid daam nahi likha hai.` : ''}` };
    }

    // ---------- item settings ----------
    case 'PRICE_ASK': {
      const it = itemOf(c.item);
      if (!c.cost) return { say: `${it.name} ${rs(it.price_paise)} ka ek ${per(it)}.` };
      need('cost.view');
      return { say: it.cost_paise ? `${it.name} ka kharid daam ${rs(it.cost_paise)} ka ek ${per(it)}.` : `${it.name} ka kharid daam nahi likha hai.` };
    }
    // ---------- day / week / month ----------
    case 'TREND': {
      if (!s.shop.permissions.includes('report.full')) return { say: `Aaj ${(await api('GET', '/reports/summary?period=today')).bills} bill.` };
      const r = await api<{
        count: number; current_bucket: string; shows_cost: boolean;
        buckets: Array<{ bucket: string; bills: number; net_sales_paise: number; profit_paise?: number; sales_change_bp: number | null }>;
        totals: { bills: number; net_sales_paise: number; profit_paise?: number };
        average_per_bucket_paise: number;
        best_bucket: { bucket: string; net_sales_paise: number } | null;
      }>('GET', `/reports/trend?group=${c.group}`);
      const one = groupOf[c.group];
      if (!r.totals.bills) return { say: `Pichhle ${r.count} ${one} mein koi bikri nahi hui.` };
      const earned = r.totals.profit_paise !== undefined ? ` Munafa ${rs(r.totals.profit_paise)}.` : '';
      // the bucket in progress is not a whole one, so the comparison uses the last complete pair
      const whole = r.buckets.filter((b) => b.bucket !== r.current_bucket);
      const last = whole[whole.length - 1];
      const moved = last ? changeSpoken(last.sales_change_bp) : null;
      const against = last && moved ? ` Pichhla poora ${groupName[c.group]} (${bucketLabel(last.bucket, c.group)}) ${rs(last.net_sales_paise)}, usse pehle se ${moved}.` : '';
      const best = r.best_bucket ? ` Sabse achha ${one}: ${bucketLabel(r.best_bucket.bucket, c.group)}, ${rs(r.best_bucket.net_sales_paise)}.` : '';
      return { say: `Pichhle ${r.count} ${one} mein ${rs(r.totals.net_sales_paise)} ki bikri, ek ${one} ka average ${rs(r.average_per_bucket_paise)}.${earned}${against}${best}` };
    }

    // ---------- profit ----------
    case 'ITEM_PROFIT': {
      need('cost.view');
      const it = itemOf(c.item, await s.fresh());
      if (!it.cost_paise) return { say: `${it.name} ka kharid daam nahi likha hai, isliye munafa nahi bata sakte. "Kharid daam" bol kar likhwaiye.` };
      const { profit_paise, margin_bp } = profitOf(it.price_paise, it.cost_paise);
      const how = margin_bp === null ? '' : ` Yaani ${marginText(margin_bp)} percent.`;
      if (profit_paise <= 0) return { say: `${it.name} par koi munafa nahi: ${rs(it.price_paise)} mein bechte hain aur ${rs(it.cost_paise)} ka aata hai.` };
      return { say: `${it.name} ${rs(it.price_paise)} mein bikta hai, ${rs(it.cost_paise)} ka aata hai. Ek ${per(it)} par ${rs(profit_paise)} munafa.${how}` };
    }
    case 'PRICE_SUGGEST': {
      need('cost.view');
      const it = itemOf(c.item, await s.fresh());
      if (!it.cost_paise) return { say: `${it.name} ka kharid daam pehle likhwaiye, phir daam bata sakte hain.` };
      const want = suggestedPrice(it.cost_paise, s.shop.profit_margin_bp);
      const earns = profitOf(it.price_paise, it.cost_paise).margin_bp;
      const now = sellingAtLoss(it.price_paise, it.cost_paise)
        ? ` Abhi ${rs(it.price_paise)} hai, jo kharid daam se bhi kam hai.`
        : it.price_paise === want ? ' Abhi yahi daam hai.'
        : it.price_paise > want ? ` Abhi ${rs(it.price_paise)} hai, usmein ${earns === null ? '' : marginText(earns) + ' percent '}munafa hai — isse kam karne ki zaroorat nahi.`
        : ` Abhi ${rs(it.price_paise)} hai.`;
      return { say: `${it.name}: ${rs(it.cost_paise)} ka aata hai, ${marginText(s.shop.profit_margin_bp)} percent margin par ${rs(want)} per ${per(it)} rakh sakte hain.${now} Daam Saman screen se badlein.` };
    }
    case 'PROFIT_TOP': {
      need('cost.view');
      if (!s.shop.permissions.includes('report.full')) throw new Problem('Iski permission nahi hai. Malik se kahiye.');
      const r = await api<{ items: Array<{ name: string; profit_paise: number }>; totals: { profit_paise: number; items_without_cost: number } }>(
        'GET', `/reports/profit?period=${c.period}`,
      );
      const best = r.items.filter((x) => x.profit_paise > 0).slice(0, 3);
      if (!best.length) return { say: 'Is waqt tak kisi item par munafa nahi dikh raha.' };
      const left = r.totals.items_without_cost ? ` ${r.totals.items_without_cost} item ka kharid daam nahi likha hai.` : '';
      return { say: `Sabse zyada munafa: ${best.map((x) => `${x.name} ${rs(x.profit_paise)}`).join(', ')}. Kul ${rs(r.totals.profit_paise)}.${left}` };
    }
    case 'MISSING_COST': {
      need('cost.view');
      const r = await api<{ total: number; items: Array<{ name: string }> }>('GET', '/items/without-cost');
      if (!r.total) return { say: 'Sab item ka kharid daam likha hua hai.' };
      return { say: `${r.total} item ka kharid daam nahi likha: ${names(r.items.map((x) => x.name))}. Hisaab screen par "Kharid daam bharein" se bhar sakte hain.` };
    }

    case 'PRICE_CHANGE': {
      need('item.edit', 'item.price');
      const it = itemOf(c.item);
      return { confirm: { risk: 'high', text: `${it.name} ka daam ${rs(it.price_paise)} se ${rs(c.pricePaise)}?`, run: async () => {
        await patchItem(it, { price_paise: c.pricePaise });
        return 'Daam badal diya.';
      } } };
    }
    case 'SET_COST': {
      need('item.edit', 'cost.view');
      const it = itemOf(c.item);
      const cost = c.unit ? costPerBaseUnit(c.pricePaise, c.unit, it) : undefined;
      if (cost && !cost.ok) throw new Problem(`${it.name}: ${qtyProblem(cost.code, it)}`);
      const paise = cost?.cost_paise ?? c.pricePaise;
      const loss = paise > it.price_paise ? ` Bikri daam ${rs(it.price_paise)} se zyada hai.` : '';
      return { confirm: { risk: 'high', text: `${it.name} ka kharid daam ${it.cost_paise ? `${rs(it.cost_paise)} se ` : ''}${rs(paise)} ka ek ${per(it)}?${loss}`, run: async () => {
        await patchItem(it, { cost_paise: paise });
        return 'Kharid daam badal diya.';
      } } };
    }
    case 'SET_LOW': {
      need('item.edit');
      const it = itemOf(c.item);
      if (unitLooksMissing(c.qty, it)) throw new Problem(`${it.name}: kilo, gram ya litre bhi boliye.`);
      const q = c.qty.milli === 0 ? { ok: true as const, qty_milli: 0 } : resolveQty(c.qty, it);
      if (!q.ok) throw new Problem(`${it.name}: ${qtyProblem(q.code, it)}`);
      return { confirm: { risk: 'medium', text: `${it.name} ${stockText(q.qty_milli, it.unit)} ya kam bachega to "Kam stock" mein dikhega.`, run: async () => {
        await patchItem(it, { low_level_milli: q.qty_milli });
        return `${it.name} ki limit set ho gayi.`;
      } } };
    }
    case 'RENAME_ITEM': {
      need('item.edit');
      const it = itemOf(c.item);
      const name = properName(c.name);
      return { confirm: { risk: 'high', text: `${it.name} ka naam "${name}" karein?`, run: async () => {
        await patchItem(it, { name });
        return `Naam ${name} kar diya. Purana naam bolne par bhi milega.`;
      } } };
    }
    case 'REMOVE_ITEM': {
      need('item.archive');
      const it = itemOf(c.item, await s.fresh());
      const left = it.stock_milli > 0 ? ` Abhi ${stockText(it.stock_milli, it.unit)} stock mein hai.` : '';
      return { confirm: { risk: 'high', text: `${it.name} ko saman ki list se hata dein?${left} Purane bill waise hi rahenge.`, run: async () => {
        await api('POST', `/items/${it.id}/archive`);
        return `${it.name} list se hata diya.`;
      } } };
    }
    case 'ITEM_OPEN':
      return { open: { screen: 'stock', item: itemOf(c.item, await s.fresh()) } };

    // ---------- khata ----------
    case 'CUSTOMER_ADD':
      need('customer.create');
      return { open: { screen: 'khata', newCustomer: { name: properName(c.name ?? ''), phone: c.phone ?? '' } } };
    case 'CUSTOMER_OPEN':
      return { open: { screen: 'khata', customer: await customerOf(c.customer) } };
    case 'CREDIT_BALANCE': {
      // the name can be a customer or a wholesaler
      const due = allowed('stock.in') && allowed('cost.view') ? findWholesaler(c.customer, await wholesalers()) : null;
      const owed = due ? `${due.supplier_name} ko ${rs(due.due_paise)} dena hai.` : '';
      try {
        const cu = await customerOf(c.customer);
        return { say: `${cu.name} ka ${rs(cu.balance_paise)} baaki hai.${owed ? ` Aur wholesaler ${owed}` : ''}` };
      } catch (e) {
        if (owed && e instanceof Problem) return { say: owed };
        throw e;
      }
    }
    case 'TOP_DEBTORS': {
      const owing = (await s.customers()).filter((x) => x.balance_paise > 0).sort((a, b) => b.balance_paise - a.balance_paise);
      if (!owing.length) return { say: 'Kisi ka udhaar baaki nahi hai.' };
      const total = owing.reduce((sum, x) => sum + x.balance_paise, 0);
      return { say: `Kul udhaar ${rs(total)}, ${owing.length} customer. Sabse zyada: ${owing.slice(0, 3).map((x) => `${x.name} ${rs(x.balance_paise)}`).join(', ')}.` };
    }
    case 'CREDIT_PAYMENT': {
      need('khata.payment');
      const cu = await customerOf(c.customer);
      const client_id = newId();
      return { confirm: {
        risk: 'high', text: `${cu.name} se ${rs(c.amountPaise)} mile? Purana ${rs(cu.balance_paise)}, naya ${rs(cu.balance_paise - c.amountPaise)}.`,
        run: async () => {
          const r = await api('POST', `/customers/${cu.id}/payments`, { client_id, amount_paise: c.amountPaise, mode: 'cash' });
          return `Jama ho gaya. ${cu.name} ka baaki ${rs(r.new_balance_paise)}.`;
        },
      } };
    }

    // ---------- wholesalers ----------
    case 'SUPPLIER_DUE': {
      need('stock.in', 'cost.view');
      const due = await wholesalers();
      if (c.supplier) {
        const d = findWholesaler(c.supplier, due);
        return { say: d ? `${d.supplier_name} ko ${rs(d.due_paise)} dena hai.` : `${c.supplier} ko kuch dena baaki nahi dikh raha.` };
      }
      if (!due.length) return { say: 'Kisi wholesaler ko kuch dena baaki nahi hai.' };
      return { say: `Wholesaler ko kul ${rs(due.reduce((sum, d) => sum + d.due_paise, 0))} dena hai: ${due.slice(0, 3).map((d) => `${d.supplier_name} ${rs(d.due_paise)}`).join(', ')}.` };
    }
    case 'SUPPLIER_PAID': {
      need('stock.in', 'cost.view');
      const d = findWholesaler(c.supplier, await wholesalers());
      if (!d) throw new Problem(`${c.supplier} naam ke wholesaler ka koi baaki bill nahi mila. Kuch nahi likha.`);
      if (c.amountPaise > d.due_paise) throw new Problem(`${d.supplier_name} ko sirf ${rs(d.due_paise)} dena hai. Kuch nahi likha.`);
      const client_id = newId();
      return { confirm: { risk: 'high', text: `Wholesaler ${d.supplier_name} ko ${rs(c.amountPaise)} diye? Baaki ${rs(d.due_paise)} se ${rs(d.due_paise - c.amountPaise)}.`, run: async () => {
        const r = await api('POST', '/supplier-bills/pay', { client_id, supplier_name: d.supplier_name, amount_paise: c.amountPaise });
        return `Likh liya. ${d.supplier_name} ko ab ${rs(r.due_paise)} dena hai.`;
      } } };
    }

    // ---------- the rest ----------
    case 'EXPENSE': {
      const client_id = newId();
      return { confirm: { risk: 'medium', text: `Kharcha: ${c.category} ${rs(c.amountPaise)}`, run: async () => {
        await api('POST', '/expenses', { client_id, category: c.category, amount_paise: c.amountPaise, note: c.note.slice(0, 120) });
        return 'Kharcha likh liya.';
      } } };
    }
    case 'REPORT':
    case 'TOP_ITEMS': {
      if (!s.shop.permissions.includes('report.full')) return { say: `Aaj ${(await api('GET', '/reports/summary?period=today')).bills} bill.` };
      const r = await api('GET', `/reports/summary?period=${c.period}`);
      if (c.intent === 'TOP_ITEMS') return { say: `Sabse zyada: ${r.top_by_value.slice(0, 3).map((x: { name: string }) => x.name).join(', ') || 'kuch nahi'}.` };
      if (c.metric === 'profit' && r.profit) return { say: `Andaazan munafa ${rs(r.profit.estimated_profit_paise)}.` };
      return { say: `${r.bills} bill, bikri ${rs(r.net_sales_paise)}.` };
    }
    case 'OPEN_SCREEN':
      return { open: { screen: c.screen } };
    default:
      return null;
  }
}
