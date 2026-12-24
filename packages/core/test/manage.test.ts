import { describe, expect, it } from 'vitest';
import { countDone, parseStockCommand, readCount, STARTER_ITEMS, parseCommand, parseItemPhrases, splitRunOn } from '../src';

const cat = ['Cheeni', 'Atta', 'Maggi', 'Doodh', 'Sarson Tel'].map((name) => ({ id: name, name }));
const read = (...parts: string[]) => readCount(parts, cat).map((p) => [p.query, p.qty.milli, p.qty.unit]);

describe('the Stock screen', () => {
  it.each([
    ['cheeni 20 kilo', 'STOCK_COUNT', 20000], ['cheeni 20 kilo karo', 'STOCK_COUNT', 20000], ['maggi 30', 'STOCK_COUNT', 30000],
    ['cheeni 5 kilo kam karo', 'STOCK_REDUCE', 5000], ['चीनी पांच किलो घटाओ', 'STOCK_REDUCE', 5000], ['5 kilo cheeni hatao', 'STOCK_REDUCE', 5000],
    ['10 kilo cheeni jodo', 'STOCK_IN', 10000], ['10 kilo cheeni add karo', 'STOCK_IN', 10000], ['10 kilo cheeni aayi', 'STOCK_IN', 10000],
    ['doodh khatam ho gaya', 'STOCK_COUNT', 0], ['do maggi toot gaye', 'STOCK_ADJUST', 2000],
  ])('%s → %s', (text, intent, milli) => {
    const { commands } = parseStockCommand(text);
    expect(commands).toHaveLength(1);
    expect(commands[0]).toMatchObject({ intent, items: [{ qty: { milli } }] });
  });

  it('never makes a bill line or a discount out of goods', () => {
    for (const t of ['cheeni 20 kilo', 'cheeni 5 kilo kam karo', 'maggi 30 kar do', 'atta 50 kilo ho gaya'])
      expect(parseStockCommand(t).commands.map((c) => c.intent).filter((i) => ['ADD_TO_BILL', 'DISCOUNT', 'COMPLETE_BILL', 'SET_QTY'].includes(i)), t).toEqual([]);
  });

  it('knows when the count is finished', () => {
    expect(countDone('done')).toBe('');
    expect(countDone('डन')).toBe('');
    expect(countDone('maggi 30 done')).toBe('maggi 30');
    expect(countDone('ginti ho gayi')).toBe('');
    for (const t of ['doodh khatam ho gaya', '10 kilo cheeni add karo', 'maggi 30']) expect(countDone(t), t).toBeNull();
  });

  it('reads a count said in pieces', () => {
    expect(read('cheeni 20 kilo', 'maggi 30')).toEqual([['cheeni', 20000, 'kg'], ['maggi', 30000, undefined]]);
    expect(read('atta', '50 kilo', 'cheeni 20 kilo')).toEqual([['atta', 50000, 'kg'], ['cheeni', 20000, 'kg']]);
    expect(read('cheeni 20 kilo', 'doodh khatam ho gaya', 'maggi 30')).toEqual([['cheeni', 20000, 'kg'], ['doodh', 0, undefined], ['maggi', 30000, undefined]]);
    expect(read('atta')).toEqual([['atta', undefined, undefined]]);
  });
});

it('ordering any ready-list item still goes on the bill', () => {
  const wrong = STARTER_ITEMS.filter((i) => {
    const c = parseCommand(`do ${i.name}`).commands[0]!;
    return c.intent !== 'ADD_TO_BILL';
  }).map((i) => `${i.name}: ${parseCommand(`do ${i.name}`).commands[0]!.intent}`);
  expect(wrong).toEqual([]);
});

describe('many items in one breath', () => {
  const starter = STARTER_ITEMS.filter((i) => i.shop_type === 'kirana').map((i) => ({ id: i.key, name: i.name, aliases: i.aliases }));
  const split = (t: string) => parseCommand(t).commands.flatMap((c) => (c.intent === 'ADD_TO_BILL' ? c.items.flatMap((p) => splitRunOn(p, starter)) : [])).map((p) => [p.query, p.qty.milli]);

  it('names without amounts become one item each', () => {
    expect(split('atta maggi surf doodh cheeni namak').map((x) => x[0])).toEqual(['atta', 'maggi', 'surf', 'doodh', 'cheeni', 'namak']);
    expect(split('आटा मैगी सर्फ दूध चीनी')).toHaveLength(5);
    expect(split('sarson tel maggi').map((x) => x[0])).toEqual(['sarson tel', 'maggi']);
    expect(split('sarson tel')).toHaveLength(1);
    expect(split('atta zzqx maggi')).toHaveLength(1); // an unknown word: ask, do not guess
  });

  it('dal in the middle of a list keeps its place and its amount', () => {
    expect(split('chawal das kilo dal do kilo namak teen packet maggi das')).toEqual([['chawal', 10000], ['dal', 2000], ['namak', 3000], ['maggi', 10000]]);
    expect(parseItemPhrases('2 kg chana dal').map((p) => p.query)).toEqual(['chana dal']);
    for (const t of ['cheeni daal do', 'cheeni 2 kg dal do']) expect(parseItemPhrases(t).map((p) => p.query), t).toEqual(['cheeni']);
  });
});
