import { beforeEach, describe, expect, it, vi } from 'vitest';
import { matchesMarketplaceProduct } from '../../src/utils/marketplaceSearch.js';

const FARMER_ID = '10000000-0000-4000-8000-000000000014';
const BUYER_ID = '20000000-0000-4000-8000-000000000014';
const PRODUCT_ID = '30000000-0000-4000-8000-000000000014';
const EXISTING_ORDER_ID = '40000000-0000-4000-8000-000000000014';

const farmerProfile = {
  id: FARMER_ID,
  role: 'farmer',
  name: 'Juan Dela Cruz',
  farm_name: 'Mandaue Highland Farm',
  municipality: 'Mandaue City',
  verification_status: 'verified',
  account_status: 'active',
  avatar_url: null,
  gcash_account_name: 'Juan Dela Cruz',
  gcash_qr_url: 'https://storage.harvestlink.test/gcash/juan-qr.png',
};

const buyerProfile = {
  id: BUYER_ID,
  role: 'buyer',
  name: 'Maria Santos',
  municipality: 'Mandaue City',
  address: 'Centro, Mandaue City',
  verification_status: 'verified',
  account_status: 'active',
  avatar_url: null,
};

const db = {
  products: [],
  profiles: [farmerProfile, buyerProfile],
  ratings: [],
  orders: [],
};

let activeProfile = farmerProfile;

function matchesOrExpression(row, expr) {
  const raw = String(expr || '');
  if (raw === 'and(status.eq.active,quantity.gt.0),and(status.eq.inactive,quantity.eq.0)') {
    return (row.status === 'active' && Number(row.quantity) > 0)
      || (row.status === 'inactive' && Number(row.quantity) === 0);
  }
  if (raw.startsWith('price_review.is.null')) {
    return row.price_review == null || row.price_review?.status === 'approved';
  }
  if (raw.startsWith('expiration_date.is.null')) {
    const [, gteClause] = raw.split(',');
    const minDate = gteClause?.split('.gte.')[1];
    return row.expiration_date == null || !minDate || row.expiration_date >= minDate;
  }
  const clauses = raw.split(',').map((part) => {
    const [col, op, val] = part.split('.');
    return { col, op, val };
  });
  return clauses.some(({ col, op, val }) => (op === 'eq' ? row[col] === val : true));
}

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
    if (operation === 'delete') {
      const matches = applyFilters(db[table] || []);
      const matchSet = new Set(matches);
      db[table] = (db[table] || []).filter((row) => !matchSet.has(row));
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
    delete() {
      operation = 'delete';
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
    or(expr) {
      filters.push((row) => matchesOrExpression(row, expr));
      return chain;
    },
    order() {
      return chain;
    },
    single() {
      const rows = execute();
      return Promise.resolve({ data: rows[0] || null, error: rows[0] ? null : { message: 'Not found' } });
    },
    maybeSingle() {
      const rows = execute();
      return Promise.resolve({ data: rows[0] || null, error: null });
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
  getCatalog: vi.fn(async () => ({ categories: [{ name: 'Vegetables' }], units: [{ value: 'kg' }] })),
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
vi.mock('../../backend/src/lib/roadRouting.js', () => ({
  fetchRoadRoute: vi.fn(async () => ({ distanceKm: 1.5, durationMinutes: 8 })),
}));
vi.mock('../../backend/src/lib/notify.js', () => ({
  createNotification: vi.fn(async () => ({})),
}));
vi.mock('../../backend/src/lib/messageTraceability.js', () => ({
  linkProductConversationToOrder: vi.fn(async () => ({})),
}));

const {
  listMarketplaceProducts: listMarketplaceProductsController,
  setProductStatus: setProductStatusController,
  deleteProduct: deleteProductController,
} = await import('../../backend/src/controllers/products.controller.js');
const {
  createOrder: createOrderController,
  listOrders: listOrdersController,
} = await import('../../backend/src/controllers/orders.controller.js');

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
    end() {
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
      if (path === '/orders') {
        return invokeController(listOrdersController);
      }
      throw new Error(`Unexpected GET ${path}`);
    }),
    post: vi.fn((path, body) => {
      if (path === '/orders') return invokeController(createOrderController, { body });
      throw new Error(`Unexpected POST ${path}`);
    }),
    patch: vi.fn((path, body) => {
      const match = path.match(/^\/products\/([^/]+)\/status$/);
      if (match) {
        return invokeController(setProductStatusController, { params: { id: match[1] }, body });
      }
      throw new Error(`Unexpected PATCH ${path}`);
    }),
    delete: vi.fn((path) => {
      if (path.startsWith('/products/')) {
        return invokeController(deleteProductController, { params: { id: path.replace('/products/', '') } });
      }
      throw new Error(`Unexpected DELETE ${path}`);
    }),
  },
}));

const {
  getMarketplaceProducts,
  setProductStatus,
  deleteProduct,
} = await import('../../src/services/productService.js');
const { createOrder, getOrders } = await import('../../src/services/orderService.js');

describe('INT-014 – Product Removal', () => {
  beforeEach(() => {
    db.products = [{
      id: PRODUCT_ID,
      farmer_id: FARMER_ID,
      name: 'Organic Highland Cabbage',
      category: 'Vegetables',
      grade: 'A',
      selling_type: 'retail',
      price: 55,
      cost_price: 35,
      quantity: 30,
      unit: 'kg',
      location: 'Mandaue City',
      description: 'Freshly harvested organic highland cabbage',
      image_url: 'https://storage.harvestlink.test/products/cabbage.jpg',
      image_urls: ['https://storage.harvestlink.test/products/cabbage.jpg'],
      status: 'active',
      price_review: null,
      expiration_date: '2027-06-30',
      created_at: '2026-12-01T08:00:00.000Z',
      updated_at: '2026-12-01T08:00:00.000Z',
    }];
    db.orders = [{
      id: EXISTING_ORDER_ID,
      product_id: PRODUCT_ID,
      product_id_snapshot: PRODUCT_ID,
      product_name: 'Organic Highland Cabbage',
      product_image_url: 'https://storage.harvestlink.test/products/cabbage.jpg',
      unit: 'kg',
      unit_price: 55,
      farmer_id: FARMER_ID,
      farmer_name: farmerProfile.name,
      farmer_farm_name: farmerProfile.farm_name,
      farmer_verification_status: 'verified',
      buyer_id: BUYER_ID,
      buyer_name: buyerProfile.name,
      quantity: 4,
      delivery_fee: 30,
      total_amount: 250,
      payment_method: 'cod',
      payment_status: 'paid',
      delivery_method: 'farmer_delivery',
      delivery_status: 'delivered',
      status: 'completed',
      origin_municipality: 'Mandaue City',
      delivery_municipality: 'Mandaue City',
      created_at: '2026-12-01T09:00:00.000Z',
      updated_at: '2026-12-01T11:00:00.000Z',
    }];
    activeProfile = farmerProfile;
  });

  it('Excludes deactivated/removed product from Marketplace and purchase while preserving existing orders', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      // Farmer deactivates the active listing.
      activeProfile = farmerProfile;
      const deactivated = await setProductStatus(PRODUCT_ID, 'inactive');
      expect(deactivated.status).toBe('inactive');

      // Buyer searches Marketplace for the deactivated listing -> excluded.
      activeProfile = buyerProfile;
      const afterDeactivateSearch = (await getMarketplaceProducts()).filter((p) => (
        matchesMarketplaceProduct(p, 'Organic Highland Cabbage')
      ));
      expect(afterDeactivateSearch).toHaveLength(0);

      // Attempting to purchase deactivated listing is rejected.
      await expect(createOrder({
        productId: PRODUCT_ID,
        quantity: 2,
        paymentMethod: 'cod',
        deliveryMethod: 'farmer_delivery',
        deliveryMunicipality: buyerProfile.municipality,
      })).rejects.toThrow('This product is no longer available.');

      // Farmer permanently deletes the listing.
      activeProfile = farmerProfile;
      await deleteProduct(PRODUCT_ID);
      expect(db.products).toHaveLength(0);

      // Buyer searches Marketplace again -> excluded; purchase attempt rejected as not found.
      activeProfile = buyerProfile;
      const afterDeleteSearch = (await getMarketplaceProducts()).filter((p) => (
        matchesMarketplaceProduct(p, 'Organic Highland Cabbage')
      ));
      expect(afterDeleteSearch).toHaveLength(0);

      await expect(createOrder({
        productId: PRODUCT_ID,
        quantity: 2,
        paymentMethod: 'cod',
        deliveryMethod: 'farmer_delivery',
        deliveryMunicipality: buyerProfile.municipality,
      })).rejects.toThrow('Product was not found.');

      // Existing order record remains preserved for both Buyer and Farmer.
      activeProfile = buyerProfile;
      const buyerOrders = await getOrders();
      const buyerOrder = buyerOrders.find((o) => o.id === EXISTING_ORDER_ID);

      activeProfile = farmerProfile;
      const farmerOrders = await getOrders();
      const farmerOrder = farmerOrders.find((o) => o.id === EXISTING_ORDER_ID);

      expect(buyerOrder).toBeDefined();
      expect(farmerOrder).toBeDefined();
      expect(buyerOrder.productId).toBe(PRODUCT_ID);
      expect(buyerOrder.productName).toBe('Organic Highland Cabbage');
      expect(buyerOrder.quantity).toBe(4);
      expect(buyerOrder.totalAmount).toBe(250);
      expect(buyerOrder.status).toBe('completed');
      expect(farmerOrder.id).toBe(EXISTING_ORDER_ID);
      expect(farmerOrder.productName).toBe('Organic Highland Cabbage');
      expect(farmerOrder.totalAmount).toBe(250);

      actualResult = `Deactivated then deleted "Organic Highland Cabbage" (${PRODUCT_ID}); Buyer Marketplace search returned 0 matches ("No matching products") in both states and purchase attempts were rejected. Existing order ${EXISTING_ORDER_ID} remained intact for both Buyer and Farmer (product="${buyerOrder.productName}", qty=${buyerOrder.quantity} kg, total=₱${buyerOrder.totalAmount}, status="${buyerOrder.status}").`;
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
        'Unit Name: Product Removal',
        'Test Case ID: INT-014',
        'Test Case Description: Farmer removes or deactivates a listing; buyer searches for it.',
        'Expected Result: Product is unavailable for purchase while existing order records are preserved.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
