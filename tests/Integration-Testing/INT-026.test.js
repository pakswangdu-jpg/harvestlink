import { beforeEach, describe, expect, it, vi } from 'vitest';

const ADMIN_ID = '90000000-0000-4000-8000-000000000026';
const FARMER_ID = '10000000-0000-4000-8000-000000000026';
const COMMODITY_ID = '28'; // Built-in Cabbage

const adminProfile = {
  id: ADMIN_ID,
  role: 'admin',
  name: 'Admin Coordinator',
  email: 'admin@harvestlink.test',
  account_status: 'active',
};

const farmerProfile = {
  id: FARMER_ID,
  role: 'farmer',
  name: 'Juan Dela Cruz',
  farm_name: 'Mandaue Highland Farm',
  municipality: 'Mandaue City',
  verification_status: 'verified',
  account_status: 'active',
};

const db = {
  categories: [],
  units: [],
  commodity_catalog: [],
  market_price_overrides: [],
  market_price_override_history: [],
  orders: [],
  products: [],
};

let activeProfile = adminProfile;

function createQuery(table) {
  const filters = [];

  const applyFilters = (rows) => rows.filter((row) => filters.every((fn) => fn(row)));

  const chain = {
    select() {
      return chain;
    },
    eq(column, value) {
      filters.push((row) => row[column] === value);
      return chain;
    },
    gt(column, value) {
      filters.push((row) => Number(row[column]) > Number(value));
      return chain;
    },
    gte(column, value) {
      filters.push((row) => String(row[column] || '') >= String(value));
      return chain;
    },
    order() {
      return chain;
    },
    limit() {
      return chain;
    },
    maybeSingle() {
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows[0] || null, error: null });
    },
    single() {
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows[0] || null, error: rows[0] ? null : { message: 'Not found' } });
    },
    then(resolve, reject) {
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
    },
  };
  return chain;
}

const mockRpc = vi.fn(async (fnName, args) => {
  if (fnName === 'set_market_price_override') {
    const existingIndex = db.market_price_overrides.findIndex(
      (row) => row.commodity_id === args.p_commodity_id && row.market_type === args.p_market_type,
    );
    const previous = existingIndex >= 0 ? db.market_price_overrides[existingIndex] : null;
    const now = new Date().toISOString();
    const saved = {
      id: previous?.id || `ovr-${db.market_price_overrides.length + 1}`,
      commodity_id: args.p_commodity_id,
      commodity_label: args.p_commodity_label,
      market_type: args.p_market_type,
      reference_price: args.p_reference_price,
      reference_year: args.p_reference_year,
      baseline_price: args.p_baseline_price,
      unit: args.p_unit,
      source: args.p_source,
      effective_date: args.p_effective_date,
      supporting_reference: args.p_supporting_reference,
      is_active: true,
      reason: args.p_reason,
      updated_by: args.p_updated_by,
      updated_by_name: args.p_updated_by_name,
      updated_at: now,
    };
    if (existingIndex >= 0) db.market_price_overrides[existingIndex] = saved;
    else db.market_price_overrides.push(saved);

    db.market_price_override_history.push({
      id: `hist-${db.market_price_override_history.length + 1}`,
      commodity_id: args.p_commodity_id,
      commodity_label: args.p_commodity_label,
      market_type: args.p_market_type,
      previous_price: previous ? previous.reference_price : null,
      new_price: args.p_reference_price,
      effective_date: args.p_effective_date,
      reason: args.p_reason,
      updated_by: args.p_updated_by,
      updated_by_name: args.p_updated_by_name,
      created_at: now,
    });
    return { data: saved, error: null };
  }
  return { data: null, error: { message: `Unhandled RPC ${fnName}` } };
});

vi.mock('../../backend/src/lib/supabaseClient.js', () => ({
  supabaseAdmin: {
    from: (table) => createQuery(table),
    rpc: mockRpc,
  },
}));
vi.mock('../../backend/src/lib/geminiService.js', () => ({
  generateProductPriceInsight: vi.fn(async () => null),
}));
vi.mock('../../backend/src/lib/psaPriceService.js', () => ({
  fetchAnnualPriceTrend: vi.fn(async () => []),
}));

const {
  setOverride: setOverrideController,
  getRecommendation: getRecommendationController,
} = await import('../../backend/src/controllers/marketPriceOverrides.controller.js');
const { invalidateCatalogCache } = await import('../../backend/src/lib/catalogRepo.js');

async function invokeController(handler, { body = {}, params = {}, query = {} } = {}) {
  let payload;
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      payload = data;
      return this;
    },
  };
  await handler({ profile: activeProfile, body, params, query }, res);
  return payload;
}

vi.mock('../../src/services/apiClient.js', () => ({
  apiClient: {
    patch: vi.fn((path, body) => {
      const match = path.match(/^\/market-price-overrides\/([^/]+)$/);
      if (match) {
        return invokeController(setOverrideController, {
          params: { commodityId: decodeURIComponent(match[1]) },
          body,
        });
      }
      throw new Error(`Unexpected PATCH ${path}`);
    }),
    post: vi.fn((path, body) => {
      const match = path.match(/^\/market-price-overrides\/([^/]+)\/recommendation$/);
      if (match) {
        return invokeController(getRecommendationController, {
          params: { commodityId: decodeURIComponent(match[1]) },
          body,
        });
      }
      throw new Error(`Unexpected POST ${path}`);
    }),
  },
}));

const {
  getPriceRecommendation,
  invalidatePriceOverridesCache,
  setPriceOverride,
} = await import('../../src/services/marketPriceService.js');

function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

describe('INT-026 – Recommended Product Pricing', () => {
  beforeEach(() => {
    db.categories = [{ id: 'cat-veg', name: 'Vegetables', sort_order: 1, is_active: true }];
    db.units = [{ id: 'unit-kg', name: 'Kilogram', abbreviation: 'kg' }];
    db.commodity_catalog = [];
    db.market_price_overrides = [{
      id: 'ovr-initial-28',
      commodity_id: COMMODITY_ID,
      commodity_label: 'Cabbage',
      market_type: 'retail',
      reference_price: 60,
      reference_year: 2026,
      baseline_price: 55,
      unit: 'kg',
      source: 'admin_entered',
      effective_date: '2026-11-01',
      supporting_reference: 'Carbon Public Market Cebu initial survey',
      is_active: true,
      reason: 'Initial reference price',
      updated_by: ADMIN_ID,
      updated_by_name: adminProfile.name,
      updated_at: '2026-11-01T08:00:00.000Z',
    }];
    db.market_price_override_history = [];
    db.orders = [];
    db.products = [];
    activeProfile = adminProfile;
    invalidateCatalogCache();
    invalidatePriceOverridesCache();
    mockRpc.mockClear();
  });

  it('Admin updates reference price and Farmer product listing recommendation applies latest reference and formula', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      const updatedReferencePrice = 120;
      const historicalAverage = 112;
      const costPrice = 70;
      const quantity = 10;

      activeProfile = adminProfile;
      const updatedOverride = await setPriceOverride(COMMODITY_ID, updatedReferencePrice, {
        commodityLabel: 'Cabbage',
        marketType: 'retail',
        referenceYear: 2026,
        baselinePrice: 60,
        unit: 'kg',
        source: 'admin_entered',
        effectiveDate: '2026-12-01',
        supportingReference: 'Carbon Public Market Cebu updated survey',
        reason: 'Updated reference price reflecting highland supply tightening',
      });
      expect(updatedOverride.referencePrice).toBe(updatedReferencePrice);

      // Independent calculation matching calculateDynamicRecommendation in marketPriceOverrides.controller.js
      const expectedBlendedRef = roundMoney((updatedReferencePrice * 0.75) + (historicalAverage * 0.25));
      const expectedTrendAdjustment = 3; // historicalTrend === 'rising' with no PSA trendPoints
      const expectedBoundedAdjustment = clamp(expectedTrendAdjustment, -15, 20);
      const expectedRecommended = roundMoney(
        clamp(
          roundMoney(expectedBlendedRef * (1 + expectedBoundedAdjustment / 100)),
          roundMoney(updatedReferencePrice * 0.85),
          roundMoney(updatedReferencePrice * 1.20),
        ),
      );
      const expectedProfit = roundMoney(expectedRecommended - costPrice);
      const expectedMargin = roundMoney((expectedProfit / expectedRecommended) * 100);
      const expectedTotal = roundMoney(expectedRecommended * quantity);

      activeProfile = farmerProfile;
      const recommendation = await getPriceRecommendation(COMMODITY_ID, {
        unit: 'kg',
        quantity: String(quantity),
        costPrice,
        productName: 'Cabbage',
        sellingType: 'retail',
        historicalAverage,
        historicalTrend: 'rising',
      });

      const baseRecommendation = await getPriceRecommendation(COMMODITY_ID, {
        unit: 'kg',
        quantity: String(quantity),
        sellingType: 'retail',
      });

      expect(recommendation.available).toBe(true);
      expect(recommendation.referencePrice).toBe(updatedReferencePrice);
      expect(recommendation.recommendedUnitPrice).toBe(expectedRecommended);
      expect(recommendation.estimatedProfit).toBe(expectedProfit);
      expect(recommendation.profitMargin).toBe(expectedMargin);
      expect(recommendation.estimatedTotal).toBe(expectedTotal);
      expect(recommendation.priceRange).toEqual({
        minimumPrice: roundMoney(expectedRecommended * 0.95),
        maximumPrice: roundMoney(expectedRecommended * 1.05),
        percent: 5,
      });

      expect(baseRecommendation.available).toBe(true);
      expect(baseRecommendation.referencePrice).toBe(updatedReferencePrice);
      expect(baseRecommendation.recommendedUnitPrice).toBe(updatedReferencePrice);

      actualResult = `Updated Cabbage reference from ₱60 to ₱${updatedReferencePrice}/kg; Farmer listing recommendation returned ₱${recommendation.recommendedUnitPrice}/kg (expected ₱${expectedRecommended}/kg from blended ref ₱${expectedBlendedRef} + ${expectedBoundedAdjustment}% rising trend), profit ₱${recommendation.estimatedProfit}/kg (${recommendation.profitMargin}% margin), total ₱${recommendation.estimatedTotal}; unadjusted base recommendation = ₱${baseRecommendation.recommendedUnitPrice}/kg.`;
      result = 'Passed';
    } catch (error) {
      actualResult = error?.message || String(error);
      result = 'Failed';
      throw error;
    } finally {
      const durationMs = Math.round(performance.now() - startedAt);
      console.log([
        'Proponent: John Dominique Zanoria',
        'Module Name: Admin Integration',
        'Unit Name: Recommended Product Pricing',
        'Test Case ID: INT-026',
        'Test Case Description: Admin updates a reference price; farmer selects the matching commodity when listing a product.',
        'Expected Result: Recommended price uses the latest reference price and implemented formula.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
