// Profit maths: what the shop paid, what it sold for, and the selling price suggested from the purchase price.
// All money is integer paise (money.ts). "Margin" here is markup on the purchase price, the way a shopkeeper
// says it: 1000 bp = "kharid daam + 10%", the shop's default.
import { MAX_PRICE_PAISE, mulDivRound } from './money';

export const DEFAULT_MARGIN_BP = 1000;
export const MAX_MARGIN_BP = 20000;

export function clampMargin(bp: number | null | undefined): number {
  return typeof bp !== 'number' || !Number.isFinite(bp) ? DEFAULT_MARGIN_BP : Math.min(Math.max(Math.round(bp), 0), MAX_MARGIN_BP);
}

/** What qtyMilli of goods cost, at unitCostPaise per whole unit. */
export function costOfQty(qtyMilli: number, unitCostPaise: number): number {
  return mulDivRound(qtyMilli, unitCostPaise, 1000);
}

/** Up to a price a shopkeeper would actually write on the shelf: whole rupees from ₹10 up, 50 paise below that. */
export function roundUpPrice(paise: number): number {
  const step = paise >= 1000 ? 100 : 50;
  return Math.ceil(paise / step) * step;
}

/**
 * Selling price suggested from the purchase price: CP + margin, rounded up.
 * 0 means "no suggestion" (no purchase price to go on). It is only ever a suggestion:
 * nothing in VoiceShop changes a price by itself.
 */
export function suggestedPrice(costPaise: number | null | undefined, marginBp: number = DEFAULT_MARGIN_BP): number {
  if (!costPaise || costPaise <= 0) return 0;
  return Math.min(roundUpPrice(mulDivRound(costPaise, 10000 + clampMargin(marginBp), 10000)), MAX_PRICE_PAISE);
}

/** The purchase price a selling price implies, to fill in a cost nobody wrote down. 0 when there is no price. */
export function impliedCost(pricePaise: number | null | undefined, marginBp: number = DEFAULT_MARGIN_BP): number {
  if (!pricePaise || pricePaise <= 0) return 0;
  return mulDivRound(pricePaise, 10000, 10000 + clampMargin(marginBp));
}

/** Profit on what was sold, and the markup it worked out to. margin_bp is null when the goods cost nothing. */
export function profitOf(salesPaise: number, costPaise: number): { profit_paise: number; margin_bp: number | null } {
  const profit = salesPaise - costPaise;
  return { profit_paise: profit, margin_bp: costPaise > 0 ? mulDivRound(profit, 10000, costPaise) : null };
}

/** True when the shelf price is at or below what the shop paid: selling at a loss. */
export function sellingAtLoss(pricePaise: number, costPaise: number | null | undefined): boolean {
  return typeof costPaise === 'number' && costPaise > 0 && pricePaise <= costPaise;
}

/** Markup as a percentage for display: 1050 bp → "10.5". */
export function marginText(bp: number): string {
  return (Math.round(bp / 10) / 10).toString();
}
