import { beforeEach, describe, expect, it, vi } from 'vitest';
import { matchesMarketplaceProduct } from '../../src/utils/marketplaceSearch.js';

const FARMER_ID = '10000000-0000-4000-8000-000000000001';
const BUYER_ID = '20000000-0000-4000-8000-000000000001';
const PRODUCT_ID = '30000000-0000-4000-8000-000000000001';

const farmerProfile = {
  id: FARMER_ID,
  role: 'farmer',
  name: 'John Dominic Ibale Zanoria',
  farm_name: 'Mandaue Highland Farm',
  municipality: 'Mandaue City',
  verification_status: 'verified',
  account_status: 'active',
  gcash_account_name: 'Juan Dela Cruz',
  gcash_qr_url: 'https://storage.harvestlink.test/gcash/juan-qr.png',
};

const buyerProfile = {
  id: BUYER_ID,
  role: 'buyer',
  name: 'Jan Raymund Bugtai',
  municipality: 'Mandaue City',
  verification_status: 'verified',
  account_status: 'active',
};

const db = {
  products: [],
  profiles: [farmerProfile, buyerProfile],
  ratings: [{ farmer_id: FARMER_ID, rating: 5 }],
};

let activeProfile = farmerProfile;

function createQuery(table) {
  const filters = [];
  let operation = 'select';
  let insertPayload = null;

  const applyFilters = (rows) => rows.filter((row) => filters.every((fn) => fn(row)));

  const chain = {
    select() {
      if (operation !== 'insert') operation = 'select';
      return chain;
    },
    insert(payload) {
      operation = 'insert';
      insertPayload = payload;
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
    in(column, values) {
      filters.push((row) => values.includes(row[column]));
      return chain;
    },
    or() {
      return chain;
    },
    order() {
      return chain;
    },
    limit() {
      return chain;
    },
    single() {
      if (operation === 'insert' && table === 'products') {
        const saved = { id: PRODUCT_ID, ...insertPayload };
        db.products.push(saved);
        return Promise.resolve({ data: saved, error: null });
      }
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

vi.mock('../../backend/src/lib/supabaseClient.js', () => ({
  supabaseAdmin: {
    from: (table) => createQuery(table),
    rpc: vi.fn(),
  },
}));
vi.mock('../../backend/src/lib/catalogRepo.js', () => ({
  getCatalog: vi.fn(async () => ({
    categories: [{ name: 'Vegetables' }],
    units: [{ value: 'kg' }],
  })),
}));
vi.mock('../../backend/src/lib/effectiveMarketPrice.js', () => ({
  getServerPriceReviewReference: vi.fn(async () => null),
}));
vi.mock('../../backend/src/lib/priceReviewNotifications.js', () => ({
  notifyAdminsOfPriceReview: vi.fn(),
  notifyFarmerOfPriceDecision: vi.fn(),
}));
vi.mock('../../backend/src/middleware/requireAuth.js', () => ({
  invalidateAuthCacheForUser: vi.fn(),
}));

const { createProduct: createProductController, listMarketplaceProducts } = await import(
  '../../backend/src/controllers/products.controller.js'
);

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
    post: vi.fn((path, body) => {
      if (path === '/products') return invokeController(createProductController, { body });
      throw new Error(`Unexpected POST ${path}`);
    }),
    get: vi.fn((path) => {
      if (path === '/products/marketplace') return invokeController(listMarketplaceProducts);
      throw new Error(`Unexpected GET ${path}`);
    }),
  },
}));

const { createProduct, getMarketplaceProducts } = await import('../../src/services/productService.js');

describe('INT-001 – Product Listing and Marketplace', () => {
  beforeEach(() => {
    db.products = [];
    activeProfile = farmerProfile;
  });

  it('Farmer publishes a product and Buyer finds it in Marketplace with matching details', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      activeProfile = farmerProfile;
      const published = await createProduct({
        name: 'Cabbage',
        category: 'Vegetables',
        grade: 'A',
        sellingType: 'retail',
        price: 65,
        costPrice: 45,
        quantity: 25,
        unit: 'kg',
        location: 'Mandaue City',
        description: 'Freshly harvested morning cabbage',
        image: 'https://storage.harvestlink.test/products/cabbage-main.jpg',
        expirationDate: '2027-06-30',
      });

      activeProfile = buyerProfile;
      const marketplaceProducts = await getMarketplaceProducts();
      const searchResults = marketplaceProducts.filter((product) => (
        matchesMarketplaceProduct(product, 'Cabbage Mandaue')
      ));

      expect(searchResults).toHaveLength(1);
      const found = searchResults[0];
      expect(found.id).toBe(published.id);
      expect(found.name).toBe('Cabbage');
      expect(found.price).toBe(65);
      expect(found.quantity).toBe(25);
      expect(found.image).toBe('https://storage.harvestlink.test/products/cabbage-main.jpg');
      expect(found.farmerId).toBe(FARMER_ID);
      expect(found.farmerName).toBe('John Dominic Ibale Zanoria');
      expect(found.farmerFarmName).toBe('Mandaue Highland Farm');
      expect(found.farmerVerified).toBe(true);

      actualResult = `Published "${published.name}" (${published.id}); Buyer marketplace search returned 1 match with price ₱${found.price}, quantity ${found.quantity} ${found.unit}, image "${found.image}", and farmer "${found.farmerName}" (${found.farmerFarmName}).`;
      result = 'Passed';
    } catch (error) {
      actualResult = error?.message || String(error);
      result = 'Failed';
      throw error;
    } finally {
      const durationMs = Math.round(performance.now() - startedAt);
      console.log([
        'Proponent: Jeyward Orias',
        'Module Name: Farmer–Buyer Integration',
        'Unit Name: Product Listing and Marketplace',
        'Test Case ID: INT-001',
        'Test Case Description: Farmer publishes a product; buyer searches for it in Marketplace.',
        'Expected Result: Product appears with matching name, price, quantity, image, and farmer information.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
