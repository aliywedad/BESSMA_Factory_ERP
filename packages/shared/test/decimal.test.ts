import { describe, expect, it } from 'vitest';
import { allocate, layerConsumptionValue, toBase, unitCost, normSearch, addDays } from '../src';

describe('decimal helpers', () => {
  it('golden fixture: 28,000 over 980 units, sell 80 then the rest', () => {
    const layer = { remainingQty: '980', remainingValue: '28000.00', unitCost: unitCost('28000').div(980).toDecimalPlaces(8) };
    expect(layer.unitCost.toString()).toBe('28.57142857');
    const sold = layerConsumptionValue(80, layer);
    expect(sold.toFixed(2)).toBe('2285.71');
    const rest = { remainingQty: '900', remainingValue: '25714.29', unitCost: layer.unitCost };
    expect(layerConsumptionValue(900, rest).toFixed(2)).toBe('25714.29');
    expect(layerConsumptionValue(5, rest).toFixed(2)).toBe('142.86');
  });

  it('allocate puts the residual on the last weighted line', () => {
    const parts = allocate('100', ['1', '1', '1']);
    expect(parts.map((p) => p.toFixed(2))).toEqual(['33.33', '33.33', '33.34']);
    expect(allocate('2000', ['30000', '0']).map((p) => p.toFixed(2))).toEqual(['2000.00', '0.00']);
  });

  it('100 cases x 24 = 2,400 pieces', () => {
    expect(toBase(100, 24, 1).toString()).toBe('2400');
    expect(toBase(3, 1, 4).toString()).toBe('0.75');
  });

  it('rejects over-consumption', () => {
    expect(() => layerConsumptionValue(10, { remainingQty: 5, remainingValue: 10, unitCost: 2 })).toThrow();
  });
});

describe('search normalisation', () => {
  it('folds Arabic letter variants and diacritics', () => {
    expect(normSearch('أحمد')).toBe(normSearch('احمد'));
    expect(normSearch('فاطمة')).toBe('فاطمه');
    expect(normSearch('مُحَمَّد')).toBe('محمد');
    expect(normSearch('  Épicerie  Nour ')).toBe('epicerie nour');
  });
});

describe('dates', () => {
  it('adds calendar days across month end', () => {
    expect(addDays('2026-12-28', 7)).toBe('2027-01-04');
  });
});
