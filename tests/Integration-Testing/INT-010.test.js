import { beforeEach, describe, expect, it, vi } from 'vitest';

const FARMER_ID = '10000000-0000-4000-8000-000000000010';
const BUYER_ID = '20000000-0000-4000-8000-000000000010';
const PRODUCT_ID = '30000000-0000-4000-8000-000000000010';
const ORDER_ID = '40000000-0000-4000-8000-000000000010';
const CHECKOUT_KEY = '50000000-0000-4000-8000-000000000010';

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

let activeProfile = buyerProfile;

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
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows[0] || null, error: rows[0] ? null : { message: 'Not found' } });
    },
    maybeSingle() {
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows[0] || null, error: null });
    },
    then(resolve, reject) {
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
    },
  };
  return chain;
}

const mockRpc = vi.fn(async (fnName, args) => {
  if (fnName === 'create_marketplace_order') {
    const product = db.products.find((entry) => entry.id === args.p_order.product_id);
    if (!product || Number(product.quantity) < Number(args.p_order.quantity)) {
      return { data: null, error: { code: '23514', message: 'Requested quantity is no longer available.' } };
    }
    product.quantity = Number(product.quantity) - Number(args.p_order.quantity);
    product.reserved_quantity = Number(product.reserved_quantity || 0) + Number(args.p_order.quantity);
    const saved = {
      id: ORDER_ID,
      ...args.p_order,
      stock_state: 'reserved',
    };
    db.orders.push(saved);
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
vi.mock('../../backend/src/lib/roadRouting.js', () => ({
  fetchRoadRoute: vi.fn(async () => ({ distanceKm: 1.5, durationMinutes: 8 })),
}));
vi.mock('../../backend/src/lib/notify.js', () => ({
  createNotification: vi.fn(async () => ({})),
}));
vi.mock('../../backend/src/lib/messageTraceability.js', () => ({
  linkProductConversationToOrder: vi.fn(async () => ({})),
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

const {
  listProducts: listProductsController,
  listMarketplaceProducts: listMarketplaceProductsController,
  getProduct: getProductController,
} = await import('../../backend/src/controllers/products.controller.js');
const {
  createOrder: createOrderController,
  getCheckoutQuote: getCheckoutQuoteController,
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
      if (path.startsWith('/products?')) {
        const [, qs] = path.split('?');
        const query = Object.fromEntries(new URLSearchParams(qs || ''));
        return invokeController(listProductsController, { query });
      }
      if (path === '/products') {
        return invokeController(listProductsController);
      }
      if (path.startsWith('/products/')) {
        return invokeController(getProductController, { params: { id: path.replace('/products/', '') } });
      }
      throw new Error(`Unexpected GET ${path}`);
    }),
    post: vi.fn((path, body) => {
      if (path === '/orders/quote') return invokeController(getCheckoutQuoteController, { body });
      if (path === '/orders') return invokeController(createOrderController, { body });
      throw new Error(`Unexpected POST ${path}`);
    }),
  },
}));

const {
  getMarketplaceProducts,
  getProductById,
  getProductsByFarmer,
} = await import('../../src/services/productService.js');
const { createOrder, getCheckoutQuote } = await import('../../src/services/orderService.js');

describe('INT-010 – Order and Inventory Management', () => {
  beforeEach(() => {
    db.products = [{
      id: PRODUCT_ID,
      farmer_id: FARMER_ID,
      name: 'Highland Potatoes',
      category: 'Vegetables',
      grade: 'A',
      selling_type: 'retail',
      price: 80,
      cost_price: 55,
      quantity: 50,
      reserved_quantity: 0,
      sold_quantity: 0,
      unit: 'kg',
      location: 'Mandaue City',
      description: 'Fresh highland potatoes harvested daily',
      image_url: 'https://storage.harvestlink.test/products/potatoes.jpg',
      image_urls: ['https://storage.harvestlink.test/products/potatoes.jpg'],
      status: 'active',
      price_review: null,
      expiration_date: '2027-06-30',
      created_at: '2026-12-01T08:00:00.000Z',
      updated_at: '2026-12-01T08:00:00.000Z',
    }];
    db.orders = [];
    activeProfile = buyerProfile;
    mockRpc.mockClear();
  });

  it('Deducts 5 kg from 50 kg stock at order placement, reflects 45 kg in both modules, and prevents double deduction on replay', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      activeProfile = buyerProfile;
      const quote = await getCheckoutQuote({
        productId: PRODUCT_ID,
        quantity: 5,
        deliveryMethod: 'farmer_delivery',
        deliveryMunicipality: buyerProfile.municipality,
      });

      const orderPayload = {
        productId: PRODUCT_ID,
        quantity: 5,
        paymentMethod: 'cod',
        deliveryMethod: 'farmer_delivery',
        deliveryMunicipality: buyerProfile.municipality,
        expectedTotal: quote.total,
        checkoutKey: CHECKOUT_KEY,
        message: 'Morning delivery please.',
      };

      const placedOrder = await createOrder(orderPayload);
      expect(placedOrder.id).toBe(ORDER_ID);
      expect(placedOrder.quantity).toBe(5);
      expect(placedOrder.stockState).toBe('reserved');

      // Farmer checks inventory.
      activeProfile = farmerProfile;
      const farmerInventory = await getProductsByFarmer(FARMER_ID);
      const farmerProduct = farmerInventory.find((item) => item.id === PRODUCT_ID);

      // Buyer checks Marketplace listing and product detail.
      activeProfile = buyerProfile;
      const marketplaceProducts = await getMarketplaceProducts();
      const marketplaceProduct = marketplaceProducts.find((item) => item.id === PRODUCT_ID);
      const productDetail = await getProductById(PRODUCT_ID, { fresh: true });

      expect(farmerProduct).toBeDefined();
      expect(marketplaceProduct).toBeDefined();
      expect(farmerProduct.quantity).toBe(45);
      expect(farmerProduct.reservedQuantity).toBe(5);
      expect(marketplaceProduct.quantity).toBe(45);
      expect(productDetail.quantity).toBe(45);

      // Replay the same checkoutKey request to confirm idempotency (no double deduction).
      const replayedOrder = await createOrder(orderPayload);
      expect(replayedOrder.id).toBe(placedOrder.id);
      expect(mockRpc).toHaveBeenCalledTimes(1);
      expect(db.orders).toHaveLength(1);

      activeProfile = farmerProfile;
      const farmerAfterReplay = (await getProductsByFarmer(FARMER_ID)).find((item) => item.id === PRODUCT_ID);
      activeProfile = buyerProfile;
      const marketplaceAfterReplay = (await getMarketplaceProducts()).find((item) => item.id === PRODUCT_ID);

      expect(farmerAfterReplay.quantity).toBe(45);
      expect(marketplaceAfterReplay.quantity).toBe(45);

      actualResult = `Placed 5 kg order (${placedOrder.id}) from 50 kg stock; Farmer inventory=${farmerProduct.quantity} kg (reserved=${farmerProduct.reservedQuantity} kg), Buyer Marketplace=${marketplaceProduct.quantity} kg, Product detail=${productDetail.quantity} kg. Replaying checkoutKey returned same order ${replayedOrder.id} with RPC calls=${mockRpc.mock.calls.length} and stock unchanged at ${marketplaceAfterReplay.quantity} kg.`;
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
        'Unit Name: Order and Inventory Management',
        'Test Case ID: INT-010',
        'Test Case Description: Buyer purchases 5 kg from a product with 50 kg stock.',
        'Expected Result: At the implemented stock deduction stage, both modules display 45 kg. No double deduction occurs.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
