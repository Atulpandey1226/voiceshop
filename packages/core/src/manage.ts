// Rules for running the shop by voice (not the current bill): stock, item settings, khata, wholesalers, opening screens.
// parseCommand() tries these first; they only match sentences that name what they are about ("stock", "naam", "khata"...).
import { isNumberWord, readNumber } from './numbers';
import { cleanName, parseCommand, parseItemPhrases, periodOf, unitOf, type Command, type ItemPhrase, type ParseResult } from './parser';
import { normalise } from './normalize';
import { joinHeard, splitRunOn } from './spoken-list';
import type { CatalogueEntry } from './match';
import type { TrendGroup } from './trend';

export type Screen = 'bill' | 'items' | 'khata' | 'stock' | 'wholesalers' | 'reports' | 'more';
/** Same groups as GET /stock/update. */
export type StockGroup = 'out_of_stock' | 'finishing_soon' | 'below_low_level' | 'not_sold_14d' | 'needs_count';

const SCREENS: Record<string, Screen> = {
  stock: 'stock', maal: 'stock', khata: 'khata', khaata: 'khata', khaate: 'khata', khate: 'khata', udhaar: 'khata', customer: 'khata',
  saman: 'items', 'saman ki list': 'items', item: 'items', items: 'items', 'item ki list': 'items', hisaab: 'reports', report: 'reports', reports: 'reports', billing: 'bill',
  wholesaler: 'wholesalers', 'wholesaler ka bill': 'wholesalers', 'wholesaler ke bill': 'wholesalers', more: 'more', settings: 'more', setting: 'more',
};

const OPEN = '(?:kholo|khol do|khol|open karo|open|dikhao|dikha do)';
const RATE = '(?:rate|bhav|daam|dam|price|mrp|keemat)';
const COST = '(?:kharid|khareed|kharida|cost|purchase)';
const DROP = '(?:hatao|hata do|hata|delete karo|delete|remove karo|remove|mita do|mitao|band karo|nikalo|nikal do)';
const PROFIT = '(?:munafa|munaafa|munafaa|munaffa|fayda|faayda|faida|faaida|profit|bachat|margin)';
const CHARGE = /\b(?:rakhu|rakhun|rakhoon|rakhe|rakhein|bechu|bechun|bechoon|bechein|lagau|lagaun|lagaaun)\b|\b(?:rakhna|bechna|lagana) chahiye\b/;
const WHO = /\b(?:kya|kaun|kaunsa|kaunse|kaunsi|konsa|konse|kis|kiska|kin|kinka|kitne)\b/;
/** Words that mark the thing being asked about as a person, not an item: "Gupta aunty ki detail". */
const PERSONISH = /\b(?:ji|aunty|auntie|uncle|bhaiya|didi|madam|sir)\b/;
const LESS = /\b(?:kam karo|kam kar|kam|ghatao|ghata do|ghata|minus|nikalo|nikal do|nikal|hatao|hata do|hata)\b/;

const RE = {
  goTo: /^(.+?)(?: (?:screen|page|tab))?(?: (?:par|pe|mein))? (?:jao|chalo|le chalo)$/,
  open: new RegExp(`^(.+?)(?: (?:screen|page|tab))? ${OPEN}$`),
  openEnglish: /^open (.+)$/,
  customerAdd: /\b(?:naya|nayi|new) (?:customer|khata|khaata)\b|^customer .+ (?:jodo|jod do|add karo|banao|bana do|likho|likh do)$|^customer (?:add karo|add|jodo|jod do|banao|bana do) .+$/,
  customerOpen: new RegExp(`^(.+?) k[aie] (?:purana |poora |pura |saara |sara )?(?:khata|khaata|khaate|khate|hisaab|udhaar|account|ledger) ${OPEN}$`),
  /** "cheeni ki detail kholo" opens the item; "Gupta aunty ki detail kholo" opens the person */
  detailOpen: new RegExp(`^(.+?) k[aie] (?:detail|details|ditel|ditail|record|rikord|page|item|jaankari|jankari) ${OPEN}$`),
  itemHistory: /^(.+?) k[aie] (?:purana hisaab|poora hisaab|pura hisaab|history)(?: .*)?$/,
  notAPerson: /^(?:aaj|kal|is|pichhle|pichhla|dukaan|stock|poora|pura|sab|maal|wholesaler|hafte|mahine)\b/,
  debtors: /\b(?:kis|kiska|kin|kinka|kaun|kis kis|kis kis ka)\b.*\b(?:udhaar|baaki)\b|^(?:kul|total|sab ka|sabka|poora|pura) (?:udhaar|baaki)\b|^udhaar (?:total )?kitna\b|\b(?:udhaar|udhar)\b[^.]*\b(?:kiska|kaun|kis|list|sabse)\b|^(?:top|sabse zyada|sabse jyada) (?:udhaar|udhar)\b|^kitn[aie] (?:udhaar|udhar)\b/,
  supplierDue: /^(.+?) ko (?:kitn[aie]|kya|total) (?:paise |paisa |rs )?(?:dena|dene|deni|baaki)\b/,
  supplierDueAll: /^(?:wholesaler|supplier|dukaandar) k[aie] (?:kitna |total |kul )?(?:baaki|udhaar|hisaab)\b/,
  /** the same question with the words the other way round: "kitna udhaar hai wholesaler ka" */
  supplierAsk: /\b(?:wholesaler|supplier|dukaandar|traders)\b/,
  supplierPaid: /^(.+?) ko (.+?) (?:de diye|de diya|diye|diya|payment|bheje|bhej diye|bhej diya|chukaye|chukaya|chukta|chuka diya)\b/,
  /** "supplier ka 4000 chukta kar diya" — "ka" only counts when a supplier is named */
  supplierPaidKa: /^([a-z ]*\b(?:wholesaler|supplier|dukaandar|traders)\b[a-z ]*?) ka (.+?) (?:de diye|de diya|diye|diya|payment|bheje|bhej diye|bhej diya|chukaye|chukaya|chukta|chuka diya)\b/,
  value: /\b(?:stock|maal|saman|inventory) k[aie] (?:kul |total )?(?:keemat|value|daam|dam)\b|\b(?:stock|inventory|total|kul) value\b|\bkitne (?:paise |rs )?k[aie] (?:stock|maal|saman)\b/,
  low: /^(.+?) (?:k[aie] )?(?:(?:low|lo|kam|minimum) (?:stock )?(?:limit|level|alert)|kam stock|low stock|minimum(?: stock)?|limit|alert)(?: ko| par| pe)? (.+?)(?: (?:karo|rakho|lagao|set|hai|do))*$/,
  lowWhen: /^(?:jab )?(.+?) se kam (?:ho|hone|hua|bache|rahe|reh)\b.*\b(?:batana|batao|bata|bolna|alert|yaad|dena)\b/,
  costAsk: new RegExp(`^(.+?) (?:k[aie] )?${COST}(?: k[aie])? ${RATE}(?: (?:kya|kitn[aie]))?(?: (?:hai|batao))*$`),
  cost: new RegExp(`^(.+?) (?:k[aie] )?${COST}(?: k[aie])? ${RATE} (.+)$`),
  rename: /^(.+?) k[aie] naam (?:badal kar |badal ke |change karke |badlo )?(.+?)(?: (?:rakho|rakh do|karo|likho|likh do|badlo))+$/,
  /** the same thing said the other way round: "maggi ko noodles naam do" */
  renameTo: /^(.+?) ko (.+?) naam (?:do|de do|dedo|rakho|rakh do|dijiye)$/,
  removeItem: new RegExp(`^item (.+?)(?: ko)? ${DROP}$|^(.+?) item(?: ko)? ${DROP}(?: (?:saman|list|dukaan) se)?$|^(.+?)(?: ko)? (?:saman|dukaan|saman ki list) se ${DROP}$|^(?:saman|dukaan|saman ki list) se (.+?)(?: ko)? ${DROP}$`),
  priceAsk: new RegExp(`^(.+?) k[aie] ${RATE}(?: (?:kya|kitn[aie]))?(?: (?:hai|batao|chal raha hai))*$|^(.+?) kitne (?:rs )?k[aie] (?:hai|hain|kg|l|packet|milta hai|milti hai)$`),
  unsold: /\bnahi (?:bika|bike|biki|bik|bikta|bikte|bikti|chal)\b/,
  itemProfit: new RegExp(`^(.+?) (?:mein|me|pe|par|per|k[aie]) (?:kitn[aie] |kya |kaisa )?${PROFIT}(?: (?:kitn[aie]|kya|hai|hota|milta|hua|hoga|batao|bata do|bata|per|par|pe))*$`),
  profitTop: new RegExp(`\\bsabse (?:zyada|jyada|adhik|achha|achcha) ${PROFIT}\\b|${PROFIT}\\b[^.]*\\bsabse (?:zyada|jyada|adhik)\\b|\\bkis (?:cheez |item |saman |maal )?(?:mein|me|pe|par) (?:sabse |zyada |jyada )*${PROFIT}\\b`),
  missingCost: new RegExp(`${COST}(?: k[aie])? ${RATE}|${RATE}[^.]*${COST}`),
  /** "hafte ke hisaab se" asks for a week-by-week breakdown; "is hafte ka hisaab" asks for one week's total */
  trend: /\b(din|roz|rozana|daily|hafte|hafta|weekly|mahine|mahina|monthly)\s+ke hisaab se\b|\b(daily|weekly|monthly|rozana|roz)\s+(?:k[aie] )?(?:report|hisaab|analysis)\b/,
  /** a whole-shop question, so the name in front of it is a period, not an item */
  notAnItem: /^(?:aaj|kal|is|us|parso|pichhle|pichhla|pichhli|pichle|dukaan|dukan|poora|pura|sab|sabka|sab ka|kul|total|saal|hafte|hafta|mahine|mahina|month|week|year|galla|bikri|sale|sales|dhanda)\b/,
};

const words = (s: string) => s.split(' ').filter(Boolean);
const hasNumber = (s: string) => words(s).some(isNumberWord);
/** One name, not a list and not a question word. */
const single = (s: string | undefined): string => {
  const n = (s ?? '').replace(/\b(?:ko|abhi)$/, '').trim();
  return n && !/,|\baur\b/.test(n) && !WHO.test(n) ? n : '';
};
const strip = (t: string, re: RegExp) => t.replace(re, ' ').replace(/\s+/g, ' ').trim();
const counted = (items: ItemPhrase[]) => items.length > 0 && items.every((p) => p.qty.milli !== undefined);

function reduced(t: string): Command | null {
  const items = parseItemPhrases(strip(t, /\b(?:stock|mein|se|kam|kar|karo|ghatao|ghata|minus|nikalo|nikal|hatao|hata|do$|k[aie](?= stock))\b/g));
  return counted(items) ? { intent: 'STOCK_REDUCE', items } : null;
}

/** `t` is already normalised. Null when the sentence is not about any of this. */
export function parseManage(t: string): Command | null {
  let m: RegExpExecArray | null;

  if (!/^(?:poora |pura |aaj ka )?stock (?:dikhao|dikha do)$/.test(t)) { // "stock dikhao" reads the stock out
    const place = (RE.goTo.exec(t) ?? RE.open.exec(t) ?? RE.openEnglish.exec(t))?.[1] ?? '';
    const screen = SCREENS[place] ?? (/^bill$/.test(place) && /\b(?:jao|chalo|screen|page|tab)\b/.test(t) ? 'bill' : undefined); // "bill kholo" resumes a held bill
    if (screen) return { intent: 'OPEN_SCREEN', screen };
  }

  if (RE.customerAdd.test(t)) {
    const digits = t.replace(/(\d) (?=\d)/g, '$1');
    const phone = /\b\d{10}\b/.exec(digits)?.[0];
    const name = cleanName(strip(digits, /\b(?:naya|nayi|new|customer|khata|khaata|jodo|jod|add|banao|bana|kholo|khol|naam|number|phone|liye|se|hai|likho)\b/g));
    return { intent: 'CUSTOMER_ADD', ...(name ? { name } : {}), ...(phone ? { phone } : {}) };
  }
  if ((m = RE.itemHistory.exec(t)) && single(m[1]) && !RE.notAPerson.test(t) && !PERSONISH.test(t)) return { intent: 'ITEM_OPEN', item: single(m[1]) };
  if ((m = RE.customerOpen.exec(t)) && !RE.notAPerson.test(t)) {
    const customer = cleanName(m[1]!);
    if (customer) return { intent: 'CUSTOMER_OPEN', customer };
  }
  if ((m = RE.detailOpen.exec(t)) && !RE.notAPerson.test(t)) {
    const who = cleanName(m[1]!);
    if (who) return PERSONISH.test(m[1]!) ? { intent: 'CUSTOMER_OPEN', customer: who } : { intent: 'ITEM_OPEN', item: who };
  }

  if (/^kis(?:ko| ko)\b.*\b(?:dena|dene)\b/.test(t) || RE.supplierDueAll.test(t)) return { intent: 'SUPPLIER_DUE' };
  // "kitna udhaar hai wholesaler ka", "gupta traders ka hisaab kitna": a question with a supplier word in it
  if (RE.supplierAsk.test(t) && (WHO.test(t) || /\bkitn[aie]\b/.test(t)) && /\b(?:udhaar|udhar|baaki|baki|dena|hisaab|kitn[aie])\b/.test(t) && !hasNumber(t)) {
    const who = cleanName(strip(t, /\b(?:kitn[aie]|kya|kaun|kis|ko|ka|ki|ke|hai|hain|udhaar|udhar|baaki|baki|dena|dene|hisaab|total|kul|paisa|paise|rs|wholesaler|supplier|dukaandar)\b/g));
    return { intent: 'SUPPLIER_DUE', ...(who ? { supplier: who } : {}) };
  }
  if ((m = RE.supplierDue.exec(t))) {
    const supplier = /^(?:wholesaler|supplier|sab|dukaandar)$/.test(m[1]!) ? '' : cleanName(m[1]!);
    return { intent: 'SUPPLIER_DUE', ...(supplier ? { supplier } : {}) };
  }
  if (RE.debtors.test(t) && !RE.supplierAsk.test(t)) return { intent: 'TOP_DEBTORS' };
  if ((m = RE.supplierPaid.exec(t) ?? RE.supplierPaidKa.exec(t)) && !/\b(?:udhaar|udhar|salary|tankhwah|tankha|pagaar|kiraya|rent)\b/.test(t)) {
    const toks = words(m[2]!);
    const at = toks.findIndex(isNumberWord);
    const n = at >= 0 ? readNumber(toks, at) : null;
    const after = toks.slice(at + (n?.length ?? 0)).filter((w) => !/^(?:rs|cash|upi|online|ka|ke|se|mein|me|par|pe|paise|ka payment|kar)$/.test(w));
    const supplier = cleanName(m[1]!);
    // "Sharma ji ko 2 kilo cheeni diya" is goods, not money
    if (n && n.milli > 0 && !after.length && supplier) return { intent: 'SUPPLIER_PAID', supplier, amountPaise: Math.round(n.milli / 10) };
  }

  if (RE.value.test(t) && !hasNumber(t)) return { intent: 'STOCK_VALUE' };

  const low = RE.low.exec(t);
  const limit = low && single(low[1]) && isNumberWord(words(low[2]!)[0] ?? '') ? `${single(low[1])} ${low[2]}` : RE.lowWhen.exec(t)?.[1];
  if (limit) {
    const items = parseItemPhrases(limit);
    if (items.length === 1 && items[0]!.qty.milli !== undefined) return { intent: 'SET_LOW', item: items[0]!.query, qty: items[0]!.qty };
  }

  // ---- day / week / month breakdown ----
  if ((m = RE.trend.exec(t))) {
    const w = (m[1] ?? m[2])!;
    const group: TrendGroup = /^(?:din|roz|rozana|daily)$/.test(w) ? 'day' : /^(?:hafte|hafta|weekly)$/.test(w) ? 'week' : 'month';
    return { intent: 'TREND', group };
  }

  // ---- profit ----
  // "kiska kharid daam nahi likha hai" lists the items whose purchase price is still missing.
  if ((WHO.test(t) || /\b(?:kahan|kaha|kis kis|missing|nahi daala|nahi dala|nahi likha)\b/.test(t)) && /\b(?:nahi|missing)\b/.test(t) && RE.missingCost.test(t) && !hasNumber(t))
    return { intent: 'MISSING_COST' };
  if (RE.profitTop.test(t) && !hasNumber(t)) return { intent: 'PROFIT_TOP', period: periodOf(t) };
  // One item: the answer is the margin on the shelf right now, so no period is needed.
  if ((m = RE.itemProfit.exec(t)) && single(m[1]) && !RE.notAnItem.test(t) && !hasNumber(t)) return { intent: 'ITEM_PROFIT', item: single(m[1]) };
  // "atta ka rate kya rakhun" asks what to charge: purchase price + the shop's margin.
  if (CHARGE.test(t) && !hasNumber(t)) {
    const name = single(strip(t, new RegExp(`\\b(?:${RATE}|${COST}|${PROFIT}|kya|kitn[aie]|kaun sa|konsa|kaunsa|mein|me|ka|ki|ke|ko|par|pe|per|wala|wali|rakhu|rakhun|rakhoon|rakhe|rakhein|rakhna|bechu|bechun|bechoon|bechein|bechna|lagau|lagaun|lagaaun|lagana|chahiye|hai|karu|karun|main|mai|hum|batao|bata)\\b`, 'g')));
    if (name) return { intent: 'PRICE_SUGGEST', item: name };
  }

  if ((m = RE.costAsk.exec(t)) && single(m[1]) && !hasNumber(t)) return { intent: 'PRICE_ASK', item: single(m[1]), cost: true };
  if ((m = RE.cost.exec(t)) && single(m[1])) {
    const toks = words(m[2]!);
    const n = isNumberWord(toks[0]!) ? readNumber(toks, 0) : null;
    if (n) {
      const unit = toks.slice(n.length).map(unitOf).find(Boolean);
      return { intent: 'SET_COST', item: single(m[1]), pricePaise: Math.round(n.milli / 10), ...(unit ? { unit } : {}) };
    }
  }
  if ((m = RE.rename.exec(t)) && single(m[1]) && !WHO.test(m[2]!)) return { intent: 'RENAME_ITEM', item: single(m[1]), name: m[2]!.slice(0, 60) };
  if ((m = RE.renameTo.exec(t)) && single(m[1]) && !WHO.test(m[2]!)) return { intent: 'RENAME_ITEM', item: single(m[1]), name: m[2]!.slice(0, 60) };
  if (!/\b(?:naya|nayi|new|bill)\b/.test(t) && (m = RE.removeItem.exec(t))) {
    const item = single(m[1] ?? m[2] ?? m[3] ?? m[4]);
    if (item && !counted(parseItemPhrases(item))) return { intent: 'REMOVE_ITEM', item };
  }

  if (/\bstock\b/.test(t) && LESS.test(t) && hasNumber(t)) {
    const r = reduced(t);
    if (r) return r;
  }

  if (WHO.test(t) && !hasNumber(t)) {
    if (/\bkhatam\b/.test(t)) return { intent: 'STOCK_LIST', group: /\bkhatam (?:hone|ho raha|ho rahe|ho rahi|hoga|honge)\b/.test(t) ? 'finishing_soon' : 'out_of_stock' };
    if (RE.unsold.test(t)) return { intent: 'STOCK_LIST', group: 'not_sold_14d' };
    if (/\bginti\b/.test(t)) return { intent: 'STOCK_LIST', group: 'needs_count' };
    if (/\bkam (?:hai|hain|bacha|bache|bachi|pad|ho)\b/.test(t)) return { intent: 'STOCK_LIST', group: 'below_low_level' };
  }

  if ((m = RE.priceAsk.exec(t)) && !hasNumber(t)) {
    const item = single(m[1] ?? m[2]);
    if (item) return { intent: 'PRICE_ASK', item };
  }
  return null;
}

/**
 * The same sentence on the Stock screen, where goods are never meant for a bill:
 * "cheeni 20 kilo" is the counted amount, "10 kilo cheeni jodo" is goods in, "cheeni 5 kilo kam karo" takes stock out.
 */
export function parseStockCommand(raw: string): ParseResult {
  const r = parseCommand(raw);
  const t = r.normalized;
  const commands = r.commands.flatMap((c): Command[] => {
    if (['DISCOUNT', 'ADD_TO_BILL', 'REMOVE_LINE', 'SET_QTY', 'CUSTOM_PRICE'].includes(c.intent) && LESS.test(t) && hasNumber(t)) {
      const less = reduced(t);
      if (less) return [less];
    }
    if (c.intent === 'ADD_TO_BILL') {
      if (/\b(?:jodo|jod|add|badhao|badha)\b/.test(t)) {
        const items = parseItemPhrases(strip(t, /\b(?:jodo|jod|add|badhao|badha|karo|do$)\b/g));
        if (counted(items)) return [{ intent: 'STOCK_IN', items }];
      }
      return [{ intent: 'STOCK_COUNT', items: c.items }];
    }
    if (c.intent === 'SET_QTY') return [{ intent: 'STOCK_COUNT', items: [{ query: c.item, qty: c.qty }] }];
    return [c];
  });
  // "... ho gaya" at the end of a sentence about goods does not mean "finish the bill" here
  const real = commands.filter((c) => c.intent !== 'COMPLETE_BILL');
  return { ...r, commands: real.length ? real : commands };
}

/** Ends a spoken stock count, said on its own or after the last item. */
const COUNT_DONE = /(?:^|\s)(?:done|dan|list ho gayi|list khatam|ginti ho gayi|ginti ho gaee|ginti khatam|ginti poori|save karo|likh lo|likh do)$|^(?:bas|bas itna|ho gaya|complete karo|complete)$/;
/** Null when the phrase does not end the count; otherwise what was said before the ending words. */
export function countDone(raw: string): string | null {
  const t = normalise(raw);
  const m = COUNT_DONE.exec(t);
  return m ? t.slice(0, m.index).replace(/[\s,]+$/, '') : null;
}

/** Every item of a count spoken in several phrases: "atta" + "50 kilo", "maggi 30", "doodh khatam". */
export function readCount(parts: string[], cat: CatalogueEntry[]): ItemPhrase[] {
  const out: ItemPhrase[] = [];
  let group: string[] = [];
  const flush = () => {
    if (group.length) for (const c of parseStockCommand(joinHeard(group, cat)).commands) if (c.intent === 'STOCK_COUNT') out.push(...c.items);
    group = [];
  };
  for (const p of parts) {
    const [c] = parseCommand(p).commands;
    if (c?.intent === 'STOCK_COUNT') {
      flush();
      out.push(...c.items);
    } else group.push(p);
  }
  flush();
  return out.flatMap((p) => splitRunOn(p, cat));
}
