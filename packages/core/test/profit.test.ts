import { describe, expect, it } from 'vitest';
import {
  clampMargin, costOfQty, DEFAULT_MARGIN_BP, impliedCost, marginText, parseCommand,
  profitOf, roundUpPrice, sellingAtLoss, suggestedPrice,
} from '../src';

describe('suggested selling price (CP + margin)', () => {
  it.each([
    // cost ₹, margin bp, suggested ₹ — rounded up to a price a shop would write
    [30_00, 1000, 33_00], // atta ₹30 → ₹33
    [45_00, 1000, 50_00], // ₹49.50 → ₹50
    [4_50, 1000, 5_00], // toffee ₹4.50 → ₹4.95 → ₹5
    [520_00, 1000, 572_00], // oil tin
    [100_00, 0, 100_00], // no margin: the cost itself
    [100_00, 2500, 125_00],
  ])('₹%d at %d bp → ₹%d', (cost, bp, want) => {
    expect(suggestedPrice(cost, bp)).toBe(want);
  });

  it('is 10% by default, and the shop can change it', () => {
    expect(DEFAULT_MARGIN_BP).toBe(1000);
    expect(suggestedPrice(200_00)).toBe(220_00);
    expect(suggestedPrice(200_00, 2000)).toBe(240_00);
  });

  it('says nothing when there is no purchase price to go on', () => {
    for (const c of [0, null, undefined, -5]) expect(suggestedPrice(c)).toBe(0);
  });

  it('never suggests less than the cost, whatever the rounding', () => {
    for (let cost = 1; cost < 5000; cost += 7) expect(suggestedPrice(cost, 1000)).toBeGreaterThanOrEqual(cost);
  });

  it('rounds up to whole rupees from ₹10, to 50 paise below that', () => {
    expect(roundUpPrice(1001)).toBe(1100);
    expect(roundUpPrice(1000)).toBe(1000);
    expect(roundUpPrice(451)).toBe(500);
    expect(roundUpPrice(450)).toBe(450);
  });

  it('clamps a silly margin instead of making a silly price', () => {
    expect(clampMargin(-5)).toBe(0);
    expect(clampMargin(999999)).toBe(20000);
    expect(clampMargin(Number.NaN)).toBe(DEFAULT_MARGIN_BP);
    expect(clampMargin(undefined)).toBe(DEFAULT_MARGIN_BP);
  });
});

describe('purchase price implied by a selling price', () => {
  it('undoes the margin, so the field can be pre-filled', () => {
    expect(impliedCost(33_00, 1000)).toBe(30_00);
    expect(impliedCost(110_00, 1000)).toBe(100_00);
    expect(impliedCost(0)).toBe(0);
  });

  it('never implies a cost above the price', () => {
    for (let p = 1; p < 5000; p += 11) expect(impliedCost(p, 1000)).toBeLessThanOrEqual(p);
  });
});

describe('profit on what was sold', () => {
  it('is sales minus cost, with the markup it worked out to', () => {
    expect(profitOf(90_00, 60_00)).toEqual({ profit_paise: 30_00, margin_bp: 5000 });
    expect(profitOf(33_00, 30_00)).toEqual({ profit_paise: 3_00, margin_bp: 1000 });
  });

  it('shows a loss as a loss', () => {
    expect(profitOf(25_00, 30_00)).toEqual({ profit_paise: -5_00, margin_bp: -1667 });
  });

  it('has no markup to report when the goods cost nothing', () => {
    expect(profitOf(50_00, 0)).toEqual({ profit_paise: 50_00, margin_bp: null });
  });

  it('counts the cost of a part-kilo', () => {
    expect(costOfQty(500, 60_00)).toBe(30_00); // half a kilo at ₹60
    expect(costOfQty(2500, 40_00)).toBe(100_00);
  });

  it('warns when the shelf price is at or below cost', () => {
    expect(sellingAtLoss(30_00, 32_00)).toBe(true);
    expect(sellingAtLoss(30_00, 30_00)).toBe(true);
    expect(sellingAtLoss(30_00, 25_00)).toBe(false);
    expect(sellingAtLoss(30_00, null)).toBe(false);
  });

  it('writes a margin the way a shopkeeper reads it', () => {
    expect(marginText(1000)).toBe('10');
    expect(marginText(1050)).toBe('10.5');
    expect(marginText(2500)).toBe('25');
  });
});

describe('asking about profit by voice', () => {
  const one = (text: string) => parseCommand(text).commands[0];

  it.each([
    'atta mein kitna munafa hai',
    'atta ka munafa kitna hai',
    'cheeni pe kitna fayda',
    'maggi ka margin kya hai',
    'doodh mein kitna profit hota hai',
  ])('%s → one item', (text) => {
    expect(one(text)).toMatchObject({ intent: 'ITEM_PROFIT' });
  });

  it('names the item it was asked about', () => {
    expect(one('atta mein kitna munafa hai')).toEqual({ intent: 'ITEM_PROFIT', item: 'atta' });
    expect(one('sarson tel ka munafa kitna hai')).toEqual({ intent: 'ITEM_PROFIT', item: 'sarson tel' });
  });

  it.each([
    ['sabse zyada munafa kis mein hai', 'today'],
    ['kis cheez mein sabse zyada munafa', 'today'],
    ['is mahine sabse zyada munafa kis mein', 'this_month'],
  ])('%s → the whole shop', (text, period) => {
    expect(one(text)).toEqual({ intent: 'PROFIT_TOP', period });
  });

  it.each([
    'kiska kharid daam nahi likha hai',
    'kaun se item ka kharid daam nahi hai',
    'kis kis ka purchase rate nahi likha',
  ])('%s → the missing purchase prices', (text) => {
    expect(one(text)).toEqual({ intent: 'MISSING_COST' });
  });

  it.each([
    ['atta ka rate kya rakhun', 'atta'],
    ['maggi kitne ka bechun', 'maggi'],
    ['cheeni ka daam kya rakhna chahiye', 'cheeni'],
  ])('%s → what to charge for %s', (text, item) => {
    expect(one(text)).toEqual({ intent: 'PRICE_SUGGEST', item });
  });

  it('still reads a whole-shop profit question as a report', () => {
    for (const t of ['aaj ka munafa kitna hai', 'is mahine kitna munafa hua', 'kal kitna fayda hua', 'kul munafa kitna hai'])
      expect(one(t), t).toMatchObject({ intent: 'REPORT', metric: 'profit' });
  });

  it('still sets a purchase price when one is spoken', () => {
    expect(one('atta ka kharid daam 30 rupaye')).toMatchObject({ intent: 'SET_COST', item: 'atta', pricePaise: 3000 });
    expect(one('atta ka kharid daam kitna hai')).toMatchObject({ intent: 'PRICE_ASK', item: 'atta', cost: true });
  });
});
