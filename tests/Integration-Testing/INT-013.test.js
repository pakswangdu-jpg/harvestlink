import { beforeEach, describe, expect, it, vi } from 'vitest';

const FARMER_ID = '10000000-0000-4000-8000-000000000013';
const BUYER_ID = '20000000-0000-4000-8000-000000000013';
const PRODUCT_ID = '30000000-0000-4000-8000-000000000013';

const farmerProfile = {
  id: FARMER_ID,
  role: 'farmer',
  name: 'Juan Dela Cruz',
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
  name: 'Maria Santos',
  municipality: 'Mandaue City',
  verification_status: 'verified',
  account_status: 'active',
};

const db = {
  products: [],
  profiles: [farmerProfile, buyerProfile],
  ratings: [],
};

let activeProfile = farmerProfile;

function createQuery(table) {
  const filters = [];
  let operation = 'select';
  let updatePayload = null;

  const applyFilters = (rows) => rows.filter((row) => filters.every((fn) => fn(row)));

  const execute = () => {
    if (operation === 'update') {
      const matches = applyFilters(db[table] || []);
      matches.forEach((row) => Object.assign(row, updatePayload, { updated_at: new Date().toISOString() }));
      return matches;
    }
    return applyFilters(db[table] || []);
  };

  const chain = {
    select() {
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
    single() {
      const rows = execute();
      return Promise.resolve({ data: rows[0] || null, error: rows[0] ? null : { message: 'Not found' } });
    },
    then(resolve, reject) {
      const rows = execute();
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

const {
  updateProduct: updateProductController,
  listMarketplaceProducts: listMarketplaceProductsController,
  getProduct: getProductController,
} = await import('../../backend/src/controllers/products.controller.js');

async function invokeController(handler, { body = {}, params = {}, query = {} } = {}) {
  let payload;
  const res = {
    statusCode: 200,
    setHeader: vi.fn(),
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
      if (path === '/products/marketplace') {
        return invokeController(listMarketplaceProductsController);
      }
      if (path.startsWith('/products/')) {
        return invokeController(getProductController, { params: { id: path.replace('/products/', '') } });
      }
      throw new Error(`Unexpected GET ${path}`);
    }),
    patch: vi.fn((path, body) => {
      if (path.startsWith('/products/')) {
        return invokeController(updateProductController, { params: { id: path.replace('/products/', '') }, body });
      }
      throw new Error(`Unexpected PATCH ${path}`);
    }),
  },
}));

const {
  updateProduct,
  getMarketplaceProducts,
  getProductById,
} = await import('../../src/services/productService.js');

describe('INT-013 – Product Information Update', () => {
  beforeEach(() => {
    db.products = [{
      id: PRODUCT_ID,
      farmer_id: FARMER_ID,
      name: 'Cabbage',
      category: 'Vegetables',
      grade: 'A',
      selling_type: 'retail',
      moq: null,
      price: 65,
      original_price: null,
      discount_percent: null,
      wholesale_price: null,
      wholesale_min_quantity: null,
      cost_price: 45,
      quantity: 25,
      unit: 'kg',
      kg_per_unit: null,
      location: 'Mandaue City',
      description: 'Freshly harvested morning cabbage',
      image_url: 'https://storage.harvestlink.test/products/cabbage-main.jpg',
      image_urls: ['https://storage.harvestlink.test/products/cabbage-main.jpg'],
      status: 'active',
      price_review: null,
      expiration_date: '2027-06-30',
      created_at: '2026-12-01T08:00:00.000Z',
      updated_at: '2026-12-01T08:00:00.000Z',
    }];
    activeProfile = farmerProfile;
  });

  it('Updates an active listing in place and displays updated details in Marketplace without duplicating it', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      activeProfile = farmerProfile;
      const updated = await updateProduct(PRODUCT_ID, {
        name: 'Organic Highland Cabbage',
        price: 78,
        quantity: 40,
        description: 'Pesticide-free organic cabbage harvested at dawn',
      });

      expect(updated.id).toBe(PRODUCT_ID);
      expect(updated.name).toBe('Organic Highland Cabbage');
      expect(updated.price).toBe(78);
      expect(updated.quantity).toBe(40);
      expect(updated.description).toBe('Pesticide-free organic cabbage harvested at dawn');

      activeProfile = buyerProfile;
      const marketplaceProducts = await getMarketplaceProducts();
      const productDetail = await getProductById(PRODUCT_ID, { fresh: true });

      expect(marketplaceProducts).toHaveLength(1);
      expect(db.products).toHaveLength(1);

      const listed = marketplaceProducts[0];
      expect(listed.id).toBe(PRODUCT_ID);
      expect(listed.name).toBe('Organic Highland Cabbage');
      expect(listed.price).toBe(78);
      expect(listed.quantity).toBe(40);
      expect(listed.description).toBe('Pesticide-free organic cabbage harvested at dawn');

      expect(productDetail.id).toBe(PRODUCT_ID);
      expect(productDetail.name).toBe('Organic Highland Cabbage');
      expect(productDetail.price).toBe(78);
      expect(productDetail.quantity).toBe(40);
      expect(productDetail.description).toBe('Pesticide-free organic cabbage harvested at dawn');

      actualResult = `Farmer updated listing ${PRODUCT_ID} to "${listed.name}" (₱${listed.price}/${listed.unit}, qty ${listed.quantity} ${listed.unit}, description="${listed.description}"). Buyer Marketplace and product detail show updated values with same ID and total listing count=${marketplaceProducts.length} (no duplicate).`;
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
        'Unit Name: Product Information Update',
        'Test Case ID: INT-013',
        'Test Case Description: Farmer edits an active listing; buyer opens the product in Marketplace.',
        'Expected Result: Updated details appear without creating a duplicate listing.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
