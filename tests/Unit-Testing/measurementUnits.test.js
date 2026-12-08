import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRODUCT_UNIT,
  MEASUREMENT_UNIT_GROUPS,
  SUPPORTED_UNIT_VALUES,
  buildUnitOptionGroups,
  getFixedKgPerUnit,
  getFixedLiterPerUnit,
  getUnitPriceConversionFactor,
  hasFixedConversion,
  resolveCanonicalUnit,
} from '../../backend/shared/units.js';
import { calculateEstimatedTotal, calculateWholesalePricing } from '../../backend/shared/pricing.js';
import { buildPriceReview, resolveKgPerUnit } from '../../backend/src/lib/priceReview.js';
import { buildCheckoutQuote } from '../../backend/src/lib/checkoutQuote.js';
import { validateProductForm } from '../../src/utils/validators.js';

const EXPECTED_UNITS = [
  'kg', 'gram', 'piece', 'dozen', 'bunch', 'bundle', 'hand',
  'bag', 'bale', 'basket', 'bottle', 'bouquet', 'box', 'crate',
  'liter', 'mL', 'net bag', 'pack', 'packet', 'pot',
];

const NON_WEIGHT_UNITS = EXPECTED_UNITS.filter((unit) => !['kg', 'gram'].includes(unit));

const BASE_LISTING = {
  name: 'Cabbage',
  category: 'Vegetables',
  grade: 'A',
  sellingType: 'retail',
  price: 45,
  costPrice: 25,
  quantity: 12,
  location: 'Mandaue City',
  description: 'Fresh harvest',
  image: 'https://storage.harvestlink.test/cabbage.jpg',
};

describe('Measurement units catalog and defaults', () => {
  it('sets kg as the default unit and includes all 20 required units without duplicates', () => {
    expect(DEFAULT_PRODUCT_UNIT).toBe('kg');
    expect(SUPPORTED_UNIT_VALUES[0]).toBe('kg');
    expect(new Set(SUPPORTED_UNIT_VALUES).size).toBe(EXPECTED_UNITS.length);
    for (const unit of EXPECTED_UNITS) {
      expect(SUPPORTED_UNIT_VALUES).toContain(unit);
    }
    const groupedValues = MEASUREMENT_UNIT_GROUPS.flatMap((group) => group.units.map((u) => u.value));
    expect(groupedValues).toEqual(SUPPORTED_UNIT_VALUES);
  });

  it('deduplicates common aliases and preserves legacy saved units when editing', () => {
    expect(resolveCanonicalUnit('kilogram')).toBe('kg');
    expect(resolveCanonicalUnit('g')).toBe('gram');
    expect(resolveCanonicalUnit('pcs')).toBe('piece');
    expect(resolveCanonicalUnit('L')).toBe('liter');
    expect(resolveCanonicalUnit('ml')).toBe('mL');

    const withSupported = buildUnitOptionGroups('kg');
    expect(withSupported.some((group) => group.label === 'Saved unit')).toBe(false);

    const withLegacy = buildUnitOptionGroups('sack');
    const savedGroup = withLegacy.find((group) => group.label === 'Saved unit');
    expect(savedGroup?.units).toEqual([{ value: 'sack', label: 'sack' }]);
  });
});

describe('Unit conversions without false kilogram coercion', () => {
  it('applies exact weight conversions only for weight units and exact volume conversions only for volume units', () => {
    expect(getFixedKgPerUnit('kg')).toBe(1);
    expect(getFixedKgPerUnit('gram')).toBe(0.001);
    expect(hasFixedConversion('kg')).toBe(true);
    expect(hasFixedConversion('gram')).toBe(true);

    expect(getFixedLiterPerUnit('liter')).toBe(1);
    expect(getFixedLiterPerUnit('mL')).toBe(0.001);

    expect(getUnitPriceConversionFactor('kg', 'gram')).toBe(0.001);
    expect(getUnitPriceConversionFactor('gram', 'kg')).toBe(1000);
    expect(getUnitPriceConversionFactor('liter', 'mL')).toBe(0.001);
    expect(getUnitPriceConversionFactor('mL', 'liter')).toBe(1000);
  });

  it.each(NON_WEIGHT_UNITS)('does not convert "%s" into kilograms unless an explicit valid factor is provided', (unit) => {
    expect(getFixedKgPerUnit(unit)).toBeNull();
    expect(hasFixedConversion(unit)).toBe(false);
    expect(resolveKgPerUnit(unit, '')).toBeNull();
    expect(resolveKgPerUnit(unit, null)).toBeNull();
    expect(getUnitPriceConversionFactor('kg', unit)).toBeNull();
    expect(getUnitPriceConversionFactor(unit, unit)).toBe(1);

    // Explicit positive kgPerUnit is honored only when provided.
    expect(resolveKgPerUnit(unit, 2.5)).toBe(2.5);
    expect(getUnitPriceConversionFactor('kg', unit, 2.5)).toBe(2.5);

    // Price review must not falsely convert non-weight units into kg when kgPerUnit is absent.
    const review = buildPriceReview({ commodityLabel: 'Cabbage', referencePrice: 50, referenceYear: 2026 }, 500, null, null);
    expect(review).toBeNull();
  });
});

describe('Validation, total value, and checkout calculations across all 20 supported units', () => {
  it.each(EXPECTED_UNITS)('validates product form and calculates exact price × quantity for "%s"', async (unit) => {
    const isGram = unit === 'gram';
    const price = isGram ? 0.5 : 37.5;
    const costPrice = isGram ? 0.25 : 25;
    const quantity = isGram ? 500 : 8;
    const expectedTotal = isGram ? 250 : 300;
    const stockQuantity = isGram ? 1000 : 20;

    const errors = validateProductForm(
      { ...BASE_LISTING, unit, price, costPrice, quantity },
      SUPPORTED_UNIT_VALUES,
    );
    expect(errors).toEqual({});

    expect(calculateEstimatedTotal(price, quantity)).toBe(expectedTotal);

    const wholesale = calculateWholesalePricing({
      productionCost: isGram ? 0.2 : 20,
      handlingCostPerOrder: isGram ? 10 : 40,
      moq: isGram ? 100 : 4,
      availableQuantity: quantity,
      targetProfitMargin: 20,
      sellingPrice: price,
      unit,
    });
    expect(wholesale.unit).toBe(unit);
    expect(wholesale.estimatedStockValue).toBe(calculateEstimatedTotal(wholesale.recommendedPrice, quantity));

    const quote = await buildCheckoutQuote(
      {
        id: 'prod-1',
        name: 'Cabbage',
        status: 'active',
        selling_type: 'retail',
        price,
        original_price: null,
        wholesale_price: null,
        wholesale_min_quantity: null,
        quantity: stockQuantity,
        unit,
        location: 'Mandaue City',
        expiration_date: null,
        price_review: null,
      },
      {
        quantity,
        deliveryMethod: 'buyer_pickup',
      },
    );
    expect(quote.unitPrice).toBe(price);
    expect(quote.subtotal).toBe(expectedTotal);
    expect(quote.total).toBe(expectedTotal);
  });

  it('rejects unsupported units for new products while rejecting non-positive optional kgPerUnit', () => {
    const unsupportedErrors = validateProductForm(
      { ...BASE_LISTING, unit: 'invalid_unit' },
      SUPPORTED_UNIT_VALUES,
    );
    expect(unsupportedErrors.unit).toBeTruthy();

    const zeroWeightErrors = validateProductForm(
      { ...BASE_LISTING, unit: 'box', kgPerUnit: 0 },
      SUPPORTED_UNIT_VALUES,
    );
    expect(zeroWeightErrors.kgPerUnit).toMatch(/greater than 0/i);
  });
});
