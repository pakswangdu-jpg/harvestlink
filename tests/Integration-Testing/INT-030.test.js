import { beforeEach, describe, expect, it, vi } from 'vitest';

const ADMIN_ID = '90000000-0000-4000-8000-000000000030';
const FARMER_ID = '10000000-0000-4000-8000-000000000030';
const BUYER_ID = '20000000-0000-4000-8000-000000000030';
const COMMODITY_ID = '28'; // Built-in Cabbage
const CURRENT_YEAR = new Date().getFullYear();
const LAST_VALID_PRICE = 90;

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

const buyerProfile = {
  id: BUYER_ID,
  role: 'buyer',
  name: 'Maria Santos',
  municipality: 'Cebu City',
  verification_status: 'verified',
  account_status: 'active',
};

const HISTORICAL_SERIES = [
  { year: CURRENT_YEAR - 4, price: 55 },
  { year: CURRENT_YEAR - 3, price: 60 },
  { year: CURRENT_YEAR - 2, price: 65 },
  { year: CURRENT_YEAR - 1, price: 70 },
  { year: CURRENT_YEAR, price: 75 },
];

function buildPsaCsv(series) {
  const header = ['"Commodity"', '"Geolocation"', ...series.map((p) => `"${p.year}"`)].join(',');
  const row = ['"Cabbage"', '"Central Visayas"', ...series.map((p) => `"${p.price.toFixed(2)}"`)].join(',');
  return `${header}\n${row}`;
}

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

const mockRpc = vi.fn(async (fnName) => ({
  data: null,
  error: { message: `RPC ${fnName} should not be called on invalid price` },
}));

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
vi.mock('../../src/utils/pxwebCsv.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    postPxwebQueryOnce: vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => buildPsaCsv(HISTORICAL_SERIES),
    })),
  };
});

const {
  listOverrides: listOverridesController,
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
    get: vi.fn((path) => {
      if (path === '/market-price-overrides' || path.startsWith('/market-price-overrides?')) {
        const query = Object.fromEntries(new URLSearchParams(path.split('?')[1] || ''));
        return invokeController(listOverridesController, { query });
      }
      throw new Error(`Unexpected GET ${path}`);
    }),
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
  fetchAnnualPriceTrend,
  getAllPriceOverrides,
  getPriceOverride,
  getPriceRecommendation,
  invalidatePriceOverridesCache,
  setPriceOverride,
} = await import('../../src/services/marketPriceService.js');

describe('INT-030 – Market Price Data Validation', () => {
  beforeEach(() => {
    db.categories = [{ id: 'cat-veg', name: 'Vegetables', sort_order: 1, is_active: true }];
    db.units = [{ id: 'unit-kg', name: 'Kilogram', abbreviation: 'kg' }];
    db.commodity_catalog = [];
    db.market_price_overrides = [{
      id: 'ovr-valid-28',
      commodity_id: COMMODITY_ID,
      commodity_label: 'Cabbage',
      market_type: 'retail',
      reference_price: LAST_VALID_PRICE,
      reference_year: CURRENT_YEAR,
      baseline_price: 75,
      unit: 'kg',
      source: 'admin_entered',
      effective_date: `${CURRENT_YEAR}-01-20`,
      supporting_reference: 'Carbon Public Market Cebu verified bulletin',
      is_active: true,
      reason: 'Last valid verified retail reference price',
      updated_by: ADMIN_ID,
      updated_by_name: adminProfile.name,
      updated_at: `${CURRENT_YEAR}-01-20T08:00:00.000Z`,
    }];
    db.market_price_override_history = [];
    db.orders = [];
    db.products = [];
    activeProfile = adminProfile;
    invalidateCatalogCache();
    invalidatePriceOverridesCache();
    mockRpc.mockClear();
  });

  it('Admin submits a negative reference price; rejection occurs and Farmer and Buyer retain the last valid reference price', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      activeProfile = adminProfile;
      let validationError = null;
      try {
        await setPriceOverride(COMMODITY_ID, -70, {
          commodityLabel: 'Cabbage',
          marketType: 'retail',
          referenceYear: CURRENT_YEAR,
          baselinePrice: 75,
          unit: 'kg',
          source: 'admin_entered',
          effectiveDate: `${CURRENT_YEAR}-02-01`,
          supportingReference: 'Carbon Public Market Cebu survey',
          reason: 'Invalid negative entry test',
        });
      } catch (err) {
        validationError = err;
      }

      expect(validationError).not.toBeNull();
      expect(validationError.status).toBe(400);
      expect(validationError.message).toContain('greater than 0');
      expect(mockRpc).not.toHaveBeenCalled();

      // Farmer checks Price Monitoring and recommended pricing
      activeProfile = farmerProfile;
      invalidatePriceOverridesCache();
      const farmerOverride = await getPriceOverride(COMMODITY_ID, 'retail');
      const farmerRecommendation = await getPriceRecommendation(COMMODITY_ID, {
        unit: 'kg',
        quantity: '5',
        sellingType: 'retail',
      });

      expect(farmerOverride.referencePrice).toBe(LAST_VALID_PRICE);
      expect(farmerRecommendation.available).toBe(true);
      expect(farmerRecommendation.referencePrice).toBe(LAST_VALID_PRICE);
      expect(farmerRecommendation.recommendedUnitPrice).toBe(LAST_VALID_PRICE);

      // Buyer checks Market Insights
      activeProfile = buyerProfile;
      const buyerOverrides = await getAllPriceOverrides({ force: true });
      const buyerOverride = buyerOverrides.find((entry) => String(entry.commodityId) === COMMODITY_ID);
      const buyerTrend = await fetchAnnualPriceTrend(COMMODITY_ID, 5);
      const buyerLatest = buyerTrend[buyerTrend.length - 1];

      expect(buyerOverride.referencePrice).toBe(LAST_VALID_PRICE);
      expect(buyerLatest).toMatchObject({
        year: CURRENT_YEAR,
        price: LAST_VALID_PRICE,
        isOverride: true,
      });

      actualResult = `Negative price (-70) rejected with HTTP ${validationError.status} ("${validationError.message}"); Farmer Price Monitoring retained ₱${farmerOverride.referencePrice}/kg (recommended ₱${farmerRecommendation.recommendedUnitPrice}/kg) and Buyer Market Insights retained ₱${buyerLatest.price}/kg.`;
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
        'Unit Name: Market Price Data Validation',
        'Test Case ID: INT-030',
        'Test Case Description: Admin submits a negative reference price; farmer and buyer check price displays.',
        'Expected Result: Invalid price is rejected and both modules retain the last valid reference price.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
