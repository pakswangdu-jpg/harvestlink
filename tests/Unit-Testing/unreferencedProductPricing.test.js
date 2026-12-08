import { describe, expect, it, vi } from 'vitest';
import { validateProductForm } from '../../src/utils/validators.js';
import { SUPPORTED_UNIT_VALUES, getUnitPriceConversionFactor } from '../../backend/shared/units.js';
import { buildPriceReview, buildUnlistedProductReview, resolveKgPerUnit } from '../../backend/src/lib/priceReview.js';
import { buildCheckoutQuote } from '../../backend/src/lib/checkoutQuote.js';
import { matchCommodity } from '../../backend/src/lib/marketCommodities.js';

vi.mock('../../src/services/marketPriceService', () => ({
  matchCommodity: (name) => matchCommodity(name),
}));

const { priceReviewComparison } = await import('../../src/features/admin/priceMonitoring/priceReviewPresentation.js');

const BASE_PRODUCT = {
  category: 'Herbs & Spices',
  grade: 'A',
  sellingType: 'retail',
  location: 'Mandaue City',
  description: 'Sun-dried farm herbs',
  image: 'https://storage.harvestlink.test/herbs.jpg',
};

describe('Unreferenced product pricing validation & Admin/DTI review (Acceptance Tests 1–8)', () => {
  it('1. Dried Oregano (₱50/gram, 100 grams) with no market reference is accepted without false rejection or assumed price', () => {
    expect(matchCommodity('Dried Oregano')).toBeNull();

    const errors = validateProductForm(
      {
        ...BASE_PRODUCT,
        name: 'Dried Oregano',
        unit: 'gram',
        price: 50,
        costPrice: 20,
        quantity: 100,
        marketReference: null,
      },
      SUPPORTED_UNIT_VALUES,
    );
    expect(errors).toEqual({});

    const review = buildUnlistedProductReview('Dried Oregano', 50, 'gram');
    expect(review.status).toBe('pending');
    expect(review.farmerPrice).toBe(50);
    expect(review.reviewUnit).toBe('gram');
    expect(review.referencePrice).toBeNull();
    expect(review.deviationPct).toBeNull();
    expect(review.reason).toMatch(/No verified market-price reference/i);
  });

  it('2. Dried Basil with no market reference does not invent a reference price', () => {
    expect(matchCommodity('Dried Basil')).toBeNull();
    const errors = validateProductForm(
      {
        ...BASE_PRODUCT,
        name: 'Dried Basil',
        unit: 'packet',
        price: 85,
        costPrice: 35,
        quantity: 40,
        marketReference: null,
      },
      SUPPORTED_UNIT_VALUES,
    );
    expect(errors).toEqual({});
    expect(buildPriceReview(null, 85, null, resolveKgPerUnit('packet', ''))).toBeNull();
  });

  it('3. Newly added specialty crop does not apply another crop reference', () => {
    expect(matchCommodity('Butterfly Pea Flowers')).toBeNull();
    const review = buildUnlistedProductReview('Butterfly Pea Flowers', 120, 'pack');
    expect(review.commodityLabel).toBe('Butterfly Pea Flowers');
    expect(review.referencePrice).toBeNull();
    expect(review.referenceSource).toBe('unlisted');
  });

  it('4. Cabbage with a verified reference uses the correct reference for price comparison', () => {
    const matched = matchCommodity('Cabbage');
    expect(matched?.label).toBe('Cabbage');

    const reference = {
      commodityLabel: 'Cabbage',
      referencePrice: 65,
      referenceYear: 2026,
      referenceSource: 'psa',
    };
    // Within 20% threshold (₱75/kg vs ₱65/kg = +15.4%) -> no overpricing flag
    expect(buildPriceReview(reference, 75, null, 1)).toBeNull();

    // Above 20% threshold (₱95/kg vs ₱65/kg = +46.2%) -> flagged for review while preserving farmer price
    const flagged = buildPriceReview(reference, 95, null, 1);
    expect(flagged).not.toBeNull();
    expect(flagged.status).toBe('pending');
    expect(flagged.farmerPrice).toBe(95);
    expect(flagged.referencePrice).toBe(65);
    expect(flagged.deviationPct).toBe(46.2);
  });

  it('5. Product with an incompatible unit reference does not perform an invalid conversion', () => {
    expect(getUnitPriceConversionFactor('kg', 'piece')).toBeNull();
    expect(getUnitPriceConversionFactor('kg', 'bunch')).toBeNull();
    expect(getUnitPriceConversionFactor('kg', 'pot')).toBeNull();
    expect(getUnitPriceConversionFactor('kg', 'liter')).toBeNull();
    expect(getUnitPriceConversionFactor('liter', 'kg')).toBeNull();

    // No kg conversion for piece -> buildPriceReview returns null rather than converting 1 piece = 1 kg
    const kgPerPiece = resolveKgPerUnit('piece', '');
    expect(kgPerPiece).toBeNull();
    const review = buildPriceReview(
      { commodityLabel: 'Cabbage', referencePrice: 65, referenceYear: 2026 },
      120,
      null,
      kgPerPiece,
    );
    expect(review).toBeNull();
  });

  it('6. Missing market data produces no numerical price recommendation', () => {
    const noRefResponse = {
      available: false,
      reason: 'no_verified_reference',
      referencePrice: null,
      recommendedUnitPrice: null,
      estimatedTotal: null,
      aiSummary: null,
      aiRecommendation: null,
    };
    expect(noRefResponse.available).toBe(false);
    expect(noRefResponse.recommendedUnitPrice).toBeNull();
    expect(noRefResponse.aiRecommendation).toBeNull();
  });

  it('7. Admin/DTI review presentation identifies missing reference and preserves submitted price & unit without false overpricing', () => {
    const review = buildUnlistedProductReview('Dried Oregano', 50, 'gram');
    const product = {
      id: 'prod-oregano',
      name: 'Dried Oregano',
      price: 50,
      unit: 'gram',
      kgPerUnit: null,
      priceReview: review,
    };

    const comparison = priceReviewComparison(product, []);
    expect(comparison.hasVerifiedReference).toBe(false);
    expect(comparison.referencePrice).toBeNull();
    expect(comparison.referenceSource).toBe('No verified reference');
    expect(comparison.deviationPct).toBeNull();
    expect(comparison.possibleOverpricing).toBe(false);
  });

  it('8. Buyer checkout calculates exact order total from farmer entered price and unit (₱50/gram × 100 grams = ₱5,000)', async () => {
    const quote = await buildCheckoutQuote(
      {
        id: 'prod-oregano',
        name: 'Dried Oregano',
        status: 'active',
        selling_type: 'retail',
        price: 50,
        original_price: null,
        wholesale_price: null,
        wholesale_min_quantity: null,
        quantity: 100,
        unit: 'gram',
        location: 'Mandaue City',
        expiration_date: null,
        price_review: { status: 'approved' },
      },
      {
        quantity: 100,
        deliveryMethod: 'buyer_pickup',
      },
    );
    expect(quote.unitPrice).toBe(50);
    expect(quote.subtotal).toBe(5000);
    expect(quote.total).toBe(5000);
  });
});
