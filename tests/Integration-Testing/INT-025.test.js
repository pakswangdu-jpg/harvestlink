import { beforeEach, describe, expect, it, vi } from 'vitest';

const ADMIN_ID = '90000000-0000-4000-8000-000000000025';
const FARMER_ID = '10000000-0000-4000-8000-000000000025';
const COMMODITY_ID = '50000000-0000-4000-8000-000000000025';
const OVERRIDE_ID = '60000000-0000-4000-8000-000000000025';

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
  name: 'Pedro Dela Cruz',
  farm_name: 'Dalaguete Highland Farm',
  municipality: 'Dalaguete',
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
  let operation = 'select';
  let insertPayload = null;
  let updatePayload = null;
  let selectClause = '*';

  const applyFilters = (rows) => rows.filter((row) => filters.every((fn) => fn(row)));

  const hydrateRow = (row) => {
    if (table === 'commodity_catalog' && selectClause.includes('categories(name)')) {
      const cat = db.categories.find((c) => c.id === row.category_id);
      return { ...row, categories: cat ? { name: cat.name } : null };
    }
    return { ...row };
  };

  const chain = {
    select(cols = '*') {
      selectClause = cols;
      if (operation !== 'insert' && operation !== 'update') operation = 'select';
      return chain;
    },
    insert(payload) {
      operation = 'insert';
      insertPayload = payload;
      return chain;
    },
    update(payload) {
      operation = 'update';
      updatePayload = payload;
      return chain;
    },
    eq(column, value) {
      filters.push((row) => row[column] === value);
      return chain;
    },
    ilike(column, value) {
      const target = String(value || '').toLowerCase();
      filters.push((row) => String(row[column] || '').toLowerCase() === target);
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
      const rows = applyFilters(db[table] || []).map(hydrateRow);
      return Promise.resolve({ data: rows[0] || null, error: null });
    },
    single() {
      if (operation === 'insert') {
        const saved = {
          id: table === 'commodity_catalog' ? COMMODITY_ID : `${table}-${(db[table] || []).length + 1}`,
          ...insertPayload,
        };
        db[table].push(saved);
        return Promise.resolve({ data: hydrateRow(saved), error: null });
      }
      if (operation === 'update') {
        const rows = applyFilters(db[table] || []);
        if (!rows.length) return Promise.resolve({ data: null, error: { message: 'Not found' } });
        Object.assign(rows[0], updatePayload);
        return Promise.resolve({ data: hydrateRow(rows[0]), error: null });
      }
      const rows = applyFilters(db[table] || []).map(hydrateRow);
      return Promise.resolve({ data: rows[0] || null, error: rows[0] ? null : { message: 'Not found' } });
    },
    then(resolve, reject) {
      const rows = applyFilters(db[table] || []).map(hydrateRow);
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
      id: previous?.id || OVERRIDE_ID,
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
      previous_unit: previous ? previous.unit : null,
      new_unit: args.p_unit,
      previous_source: previous ? previous.source : null,
      new_source: args.p_source,
      effective_date: args.p_effective_date,
      supporting_reference: args.p_supporting_reference,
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
  createCommodity: createCommodityController,
  getCatalogHandler,
} = await import('../../backend/src/controllers/catalog.controller.js');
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
      if (path === '/catalog' || path.startsWith('/catalog?')) {
        const query = Object.fromEntries(new URLSearchParams(path.split('?')[1] || ''));
        return invokeController(getCatalogHandler, { query });
      }
      if (path === '/market-price-overrides' || path.startsWith('/market-price-overrides?')) {
        const query = Object.fromEntries(new URLSearchParams(path.split('?')[1] || ''));
        return invokeController(listOverridesController, { query });
      }
      throw new Error(`Unexpected GET ${path}`);
    }),
    post: vi.fn((path, body) => {
      if (path === '/catalog/commodities') {
        return invokeController(createCommodityController, { body });
      }
      const recMatch = path.match(/^\/market-price-overrides\/([^/]+)\/recommendation$/);
      if (recMatch) {
        return invokeController(getRecommendationController, {
          params: { commodityId: decodeURIComponent(recMatch[1]) },
          body,
        });
      }
      throw new Error(`Unexpected POST ${path}`);
    }),
    patch: vi.fn((path, body) => {
      const overrideMatch = path.match(/^\/market-price-overrides\/([^/]+)$/);
      if (overrideMatch) {
        return invokeController(setOverrideController, {
          params: { commodityId: decodeURIComponent(overrideMatch[1]) },
          body,
        });
      }
      throw new Error(`Unexpected PATCH ${path}`);
    }),
  },
}));

const { getCatalog } = await import('../../src/services/catalogService.js');
const {
  createCommodity,
  fetchAnnualPriceTrend,
  getAllPriceOverrides,
  getPriceOverride,
  getPriceRecommendation,
  invalidatePriceOverridesCache,
  setPriceOverride,
} = await import('../../src/services/marketPriceService.js');

describe('INT-025 – Market Price Management', () => {
  beforeEach(() => {
    db.categories = [
      { id: 'cat-veg', name: 'Vegetables', sort_order: 1, is_active: true },
      { id: 'cat-fruits', name: 'Fruits', sort_order: 2, is_active: true },
    ];
    db.units = [
      { id: 'unit-kg', name: 'Kilogram', abbreviation: 'kg' },
      { id: 'unit-pcs', name: 'Piece', abbreviation: 'pcs' },
    ];
    db.commodity_catalog = [];
    db.market_price_overrides = [];
    db.market_price_override_history = [];
    db.orders = [];
    db.products = [];
    activeProfile = adminProfile;
    invalidateCatalogCache();
    invalidatePriceOverridesCache();
    mockRpc.mockClear();
  });

  it('Admin adds a commodity and reference market price and Farmer sees both in Price Monitoring', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      activeProfile = adminProfile;
      const createdCommodity = await createCommodity({
        name: 'Lemon',
        variety: '',
        category: 'Fruits',
        unit: 'pcs',
        description: 'Fresh local lemon',
      });

      expect(createdCommodity.id).toBe(COMMODITY_ID);
      expect(createdCommodity.label).toBe('Lemon');
      expect(createdCommodity.unit).toBe('pcs');

      const savedOverride = await setPriceOverride(createdCommodity.id, 30, {
        commodityLabel: createdCommodity.label,
        marketType: 'retail',
        referenceYear: 2026,
        unit: 'pcs',
        source: 'admin_entered',
        effectiveDate: '2026-12-01',
        supportingReference: 'Carbon Public Market Cebu price bulletin',
        reason: 'Initial reference market price for lemon',
      });

      expect(savedOverride.commodityId).toBe(createdCommodity.id);
      expect(savedOverride.referencePrice).toBe(30);

      activeProfile = farmerProfile;
      const farmerCatalog = await getCatalog();
      const catalogMatch = farmerCatalog.commodities.find((item) => item.id === createdCommodity.id);
      const overrides = await getAllPriceOverrides({ force: true });
      const farmerOverride = await getPriceOverride(createdCommodity.id, 'retail');
      const trendPoints = await fetchAnnualPriceTrend(createdCommodity.id, 5);
      const recommendation = await getPriceRecommendation(createdCommodity.id, {
        unit: 'pcs',
        quantity: '10',
        sellingType: 'retail',
      });

      expect(catalogMatch).toBeDefined();
      expect(catalogMatch.label).toBe('Lemon');
      expect(overrides.some((entry) => entry.commodityId === createdCommodity.id && entry.referencePrice === 30)).toBe(true);
      expect(farmerOverride).toMatchObject({
        commodityId: createdCommodity.id,
        commodityLabel: 'Lemon',
        referencePrice: 30,
        unit: 'pcs',
        isActive: true,
      });
      expect(trendPoints).toHaveLength(1);
      expect(trendPoints[0]).toMatchObject({
        year: 2026,
        price: 30,
        isOverride: true,
        unit: 'pcs',
      });
      expect(recommendation.available).toBe(true);
      expect(recommendation.commodityLabel).toBe('Lemon');
      expect(recommendation.referencePrice).toBe(30);
      expect(recommendation.recommendedUnitPrice).toBe(30);

      actualResult = `Admin created "${createdCommodity.label}" (${createdCommodity.id}) and set retail reference price ₱${savedOverride.referencePrice}/${savedOverride.unit}; Farmer Price Monitoring returned "${farmerOverride.commodityLabel}" at ₱${farmerOverride.referencePrice}/${farmerOverride.unit} with recommendation ₱${recommendation.recommendedUnitPrice}/${recommendation.referenceUnit}.`;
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
        'Unit Name: Market Price Management',
        'Test Case ID: INT-025',
        'Test Case Description: Admin adds a commodity and reference market price; farmer opens Price Monitoring.',
        'Expected Result: Farmer sees the new commodity and correct reference price.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
