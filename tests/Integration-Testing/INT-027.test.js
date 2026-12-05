import { beforeEach, describe, expect, it, vi } from 'vitest';

const ADMIN_ID = '90000000-0000-4000-8000-000000000027';
const BUYER_ID = '20000000-0000-4000-8000-000000000027';
const COMMODITY_ID = '28'; // Built-in Cabbage
const CURRENT_YEAR = new Date().getFullYear();

const adminProfile = {
  id: ADMIN_ID,
  role: 'admin',
  name: 'Admin Coordinator',
  email: 'admin@harvestlink.test',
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
  { year: CURRENT_YEAR - 5, price: 26.67 },
  { year: CURRENT_YEAR - 4, price: 40 },
  { year: CURRENT_YEAR - 3, price: 50 },
  { year: CURRENT_YEAR - 2, price: 60 },
  { year: CURRENT_YEAR - 1, price: 65 },
  { year: CURRENT_YEAR, price: 70 },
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
    order(column, { ascending = true } = {}) {
      const sortRows = (rows) => [...rows].sort((a, b) => {
        const av = String(a[column] || '');
        const bv = String(b[column] || '');
        return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
      });
      chain._sort = sortRows;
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
      let rows = applyFilters(db[table] || []);
      if (chain._sort) rows = chain._sort(rows);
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
  getOverrideHistory: getOverrideHistoryController,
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
      const histMatch = path.match(/^\/market-price-overrides\/([^/]+)\/history(?:\?(.*))?$/);
      if (histMatch) {
        const query = Object.fromEntries(new URLSearchParams(histMatch[2] || ''));
        return invokeController(getOverrideHistoryController, {
          params: { commodityId: decodeURIComponent(histMatch[1]) },
          query,
        });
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
  },
}));

const {
  fetchAnnualPriceTrend,
  getAllPriceOverrides,
  getOverrideHistory,
  invalidatePriceOverridesCache,
  isPriceOverrideEffective,
  setPriceOverride,
} = await import('../../src/services/marketPriceService.js');

function computeMarketInsightsStats(points) {
  const valid = (points || []).filter((point) => point.price != null);
  const latest = valid[valid.length - 1] || null;
  const previous = valid[valid.length - 2] || null;
  const earliest = valid[0] || null;
  const highest = valid.length ? valid.reduce((a, b) => (b.price > a.price ? b : a)) : null;
  const lowest = valid.length ? valid.reduce((a, b) => (b.price < a.price ? b : a)) : null;
  const average = valid.length
    ? Math.round((valid.reduce((sum, p) => sum + p.price, 0) / valid.length) * 100) / 100
    : null;
  const overallChange = latest && earliest && latest.year !== earliest.year
    ? Math.round((((latest.price - earliest.price) / earliest.price) * 100) * 10) / 10
    : null;
  const yoyChange = latest && previous
    ? Math.round((((latest.price - previous.price) / previous.price) * 100) * 10) / 10
    : null;
  return { latest, previous, earliest, highest, lowest, average, overallChange, yoyChange };
}

describe('INT-027 – Market Price Monitoring', () => {
  beforeEach(() => {
    db.categories = [{ id: 'cat-veg', name: 'Vegetables', sort_order: 1, is_active: true }];
    db.units = [{ id: 'unit-kg', name: 'Kilogram', abbreviation: 'kg' }];
    db.commodity_catalog = [];
    db.market_price_overrides = [{
      id: 'ovr-prev-28',
      commodity_id: COMMODITY_ID,
      commodity_label: 'Cabbage',
      market_type: 'retail',
      reference_price: 70,
      reference_year: CURRENT_YEAR,
      baseline_price: 70,
      unit: 'kg',
      source: 'admin_entered',
      effective_date: `${CURRENT_YEAR}-01-15`,
      supporting_reference: 'Carbon Public Market Cebu Q1 bulletin',
      is_active: true,
      reason: 'Initial annual baseline',
      updated_by: ADMIN_ID,
      updated_by_name: adminProfile.name,
      updated_at: `${CURRENT_YEAR}-01-15T08:00:00.000Z`,
    }];
    db.market_price_override_history = [];
    activeProfile = adminProfile;
    invalidateCatalogCache();
    invalidatePriceOverridesCache();
    mockRpc.mockClear();
  });

  it('Admin updates commodity price and Buyer Market Insights reflects latest price and affected statistics', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      activeProfile = buyerProfile;
      const beforePoints = await fetchAnnualPriceTrend(COMMODITY_ID, 6);
      const beforeStats = computeMarketInsightsStats(beforePoints);
      expect(beforePoints).toHaveLength(6);
      expect(beforeStats.latest.price).toBe(70);

      activeProfile = adminProfile;
      const updatedPrice = 90;
      await setPriceOverride(COMMODITY_ID, updatedPrice, {
        commodityLabel: 'Cabbage',
        marketType: 'retail',
        referenceYear: CURRENT_YEAR,
        baselinePrice: 70,
        unit: 'kg',
        source: 'admin_entered',
        effectiveDate: `${CURRENT_YEAR}-02-01`,
        supportingReference: 'Carbon Public Market Cebu verified survey',
        reason: 'Adjusted market price following peak harvest demand',
      });

      activeProfile = buyerProfile;
      const overrides = await getAllPriceOverrides({ force: true });
      const activeOverride = overrides.find(
        (ref) => String(ref.commodityId) === COMMODITY_ID && isPriceOverrideEffective(ref),
      );
      const history = await getOverrideHistory(COMMODITY_ID, 'retail');
      const afterPoints = await fetchAnnualPriceTrend(COMMODITY_ID, 6);
      const afterStats = computeMarketInsightsStats(afterPoints);

      expect(activeOverride).toBeDefined();
      expect(activeOverride.referencePrice).toBe(90);
      expect(history).toHaveLength(1);
      expect(history[0]).toMatchObject({ previousPrice: 70, newPrice: 90 });

      expect(afterPoints).toHaveLength(6);
      expect(afterStats.latest).toMatchObject({ year: CURRENT_YEAR, price: 90, isOverride: true });
      expect(afterStats.highest).toMatchObject({ year: CURRENT_YEAR, price: 90 });
      expect(afterStats.lowest).toMatchObject({ year: CURRENT_YEAR - 5, price: 26.67 });
      expect(afterStats.average).toBe(55.28); // (26.67 + 40 + 50 + 60 + 65 + 90) / 6
      expect(afterStats.overallChange).toBe(237.5); // ((90 - 26.67) / 26.67) * 100
      expect(afterStats.yoyChange).toBe(38.5); // ((90 - 65) / 65) * 100

      actualResult = `Admin updated Cabbage from ₱70 to ₱${updatedPrice.toFixed(2)}/kg; Buyer Market Insights displayed latest=₱${afterStats.latest.price.toFixed(2)}/kg (override=true), high=₱${afterStats.highest.price.toFixed(2)}, low=₱${afterStats.lowest.price.toFixed(2)}, avg=₱${afterStats.average.toFixed(2)} (${afterPoints.length} data points), overall change=+${afterStats.overallChange}%, YoY change=+${afterStats.yoyChange}%, and history recorded ₱${history[0].previousPrice} -> ₱${history[0].newPrice}.`;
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
        'Unit Name: Market Price Monitoring',
        'Test Case ID: INT-027',
        'Test Case Description: Admin updates a commodity price; buyer opens Market Insights.',
        'Expected Result: Latest price and affected statistics are correctly displayed by the relevant data and presentation logic.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
