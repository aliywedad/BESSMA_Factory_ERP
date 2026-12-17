import Decimal from 'decimal.js';

/** Isolated Decimal constructor: 40 significant digits, banker-free half-up rounding. */
export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof D>;

export const QTY_DP = 6;
export const UNIT_COST_DP = 8;
export const MONEY_DP = 2;

export const dec = (v: Decimal.Value): Dec => new D(v);
export const money = (v: Decimal.Value): Dec => new D(v).toDecimalPlaces(MONEY_DP);
export const qty = (v: Decimal.Value): Dec => new D(v).toDecimalPlaces(QTY_DP);
export const unitCost = (v: Decimal.Value): Dec => new D(v).toDecimalPlaces(UNIT_COST_DP);

/**
 * Split `total` across `weights` proportionally, rounded to `dp`, with the
 * rounding residual placed on the last non-zero-weight line so the parts sum exactly to total.
 */
export function allocate(total: Decimal.Value, weights: Decimal.Value[], dp = MONEY_DP): Dec[] {
  const t = new D(total);
  const w = weights.map((x) => new D(x));
  const sum = w.reduce((a, b) => a.plus(b), new D(0));
  if (w.length === 0) return [];
  if (sum.isZero()) throw new Error('allocate: weights sum to zero');
  let lastIdx = -1;
  w.forEach((x, i) => {
    if (!x.isZero()) lastIdx = i;
  });
  const parts = w.map((x) => t.times(x).div(sum).toDecimalPlaces(dp));
  const allocated = parts.reduce((a, b) => a.plus(b), new D(0));
  parts[lastIdx] = parts[lastIdx]!.plus(t.minus(allocated));
  return parts;
}

/**
 * Value of consuming `q` units from a cost layer. Taking everything that remains
 * returns exactly the remaining value, so residuals never strand on a layer.
 */
export function layerConsumptionValue(
  q: Decimal.Value,
  layer: { remainingQty: Decimal.Value; remainingValue: Decimal.Value; unitCost: Decimal.Value },
): Dec {
  const take = new D(q);
  const rq = new D(layer.remainingQty);
  if (take.greaterThan(rq)) throw new Error('layerConsumptionValue: exceeds remaining quantity');
  if (take.equals(rq)) return new D(layer.remainingValue);
  return take.times(layer.unitCost).toDecimalPlaces(MONEY_DP);
}

/** Exact unit conversion: qty in `unit` → base quantity, via numerator/denominator. */
export function toBase(q: Decimal.Value, numerator: Decimal.Value, denominator: Decimal.Value): Dec {
  return new D(q).times(numerator).div(denominator).toDecimalPlaces(QTY_DP);
}
