// Turns a spoken shelf count into rows for the check sheet: read by the app's rules, and by the AI when it is on.
import { matchItem, matchPhrase, resolveQty, squash, unitLooksMissing, type ItemPhrase } from '@voiceshop/core';
import { toCatalogue } from '../shop-commands';
import type { Item } from '../types';
import { qtyText } from '../ui';
import type { ReviewRow } from './billing/ReviewSheet';

export type AiCount = Array<{ said: string; item_id: string | null; qty: ItemPhrase['qty'] | null }>;

const amount = (r: ReviewRow, item: Item) => (r.qty ? qtyText(Math.round(Number(r.qty) * 1000), item.unit) : '?');

/** What is not clear stays blank, with the reason. */
function toRow(said: string, item: Item | undefined, spoken: ItemPhrase['qty'] | undefined, items: Item[]): ReviewRow {
  const q = item && spoken && !unitLooksMissing(spoken, item) ? resolveQty(spoken, item) : undefined;
  const row: ReviewRow = { said, item_id: item?.id ?? '', qty: spoken?.milli === 0 ? '0' : q?.ok ? String(q.qty_milli / 1000) : '', ...(spoken ? { spoken } : {}) };
  const words = spoken ? `${(spoken.milli ?? 0) / 1000} ${spoken.unit ?? ''}`.trim() : '';
  if (!item) {
    row.options = matchItem(said, toCatalogue(items)).candidates.map((c) => c.id);
    row.note = `${row.options.length ? 'Kaun sa? Item chuniye.' : 'Yeh item nahi mila. Chuniye ya hataiye.'}${words ? ` Bola: ${words}` : ''}`;
  } else if (!row.qty) row.note = words ? `Bola: ${words}. Kitne ${item.unit}? Likhiye.` : 'Kitna hai, nahi suna. Likhiye.';
  return row;
}

/** One row per item: counted again, the last amount wins, but say so (it may be a second shelf). */
function oncePerItem(all: ReviewRow[], items: Item[]): ReviewRow[] {
  const rows: ReviewRow[] = [];
  for (const row of all) {
    const item = items.find((i) => i.id === row.item_id);
    const before = item && rows.findIndex((r) => r.item_id === item.id);
    if (item && before !== undefined && before >= 0) {
      row.note = `Do baar bola: ${amount(rows[before]!, item)}, phir ${amount(row, item)}. Aakhri wala liya.`;
      rows.splice(before, 1);
    }
    rows.push(row);
  }
  return rows;
}

export function countRows(phrases: ItemPhrase[], items: Item[]): ReviewRow[] {
  const cat = toCatalogue(items);
  return oncePerItem(phrases.map((p) => {
    const m = matchPhrase(p, cat);
    return toRow(p.query, m.kind === 'ok' ? items.find((i) => i.id === m.id) : undefined, p.qty.milli === undefined ? undefined : p.qty, items);
  }), items);
}

/**
 * The AI's reading leads; `own` (the rules' reading) checks it. Where they disagree the row says so,
 * an item only the AI recognised is marked as its guess, and nothing the rules heard is lost.
 */
export function mergeCounts(ai: AiCount, own: ReviewRow[], items: Item[]): ReviewRow[] {
  const read = oncePerItem(ai.map((x) => toRow(x.said, items.find((i) => i.id === x.item_id), x.qty ?? undefined, items)), items).map((row): ReviewRow => {
    const item = items.find((i) => i.id === row.item_id);
    // the rules may know the shop's own name for something the AI could not place
    if (!item) return own.find((o) => o.item_id && squash(o.said) === squash(row.said)) ?? row;
    const mine = own.find((o) => o.item_id === item.id);
    if (!mine) return { ...row, guess: true };
    if (mine.spoken && !mine.qty) return mine; // "500 atta": the AI must not make up the unit
    if (!mine.qty || mine.qty === row.qty) return row;
    if (!row.qty) return mine;
    return { ...row, guess: true, note: row.note ?? `AI: ${amount(row, item)}, app: ${amount(mine, item)}. Sahi wala likhiye.` };
  });
  const rows = read.filter((r, i) => !r.item_id || read.findIndex((x) => x.item_id === r.item_id) === i);
  for (const o of own) {
    if (o.item_id ? rows.some((r) => r.item_id === o.item_id) : rows.length >= own.length || rows.some((r) => r.said === o.said)) continue;
    rows.push(o);
  }
  return rows;
}
