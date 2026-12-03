import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getApplicableUnitPrice } from '../../backend/shared/pricing.js';

const FARMER_ID = '10000000-0000-4000-8000-000000000002';
const BUYER_ID = '20000000-0000-4000-8000-000000000002';
const PRODUCT_ID = '30000000-0000-4000-8000-000000000002';
const ORDER_ID = '40000000-0000-4000-8000-000000000002';
const CHECKOUT_KEY = '50000000-0000-4000-8000-000000000002';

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
  order_delivery_events: [],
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
    in(column, values) {
      filters.push((row) => values.includes(row[column]));
      return chain;
    },
    or(expr) {
      const clauses = String(expr || '').split(',').map((part) => {
        const [col, op, val] = part.split('.');
        return { col, op, val };
      });
      filters.push((row) => clauses.some(({ col, op, val }) => (op === 'eq' ? row[col] === val : true)));
      return chain;
    },
    order() {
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

const { getProduct: getProductController } = await import('../../backend/src/controllers/products.controller.js');
const {
  createOrder: createOrderController,
  getCheckoutQuote: getCheckoutQuoteController,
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
  };
  await handler({ profile: activeProfile, body, params, query }, res);
  return payload;
}

vi.mock('../../src/services/apiClient.js', () => ({
  apiClient: {
    get: vi.fn((path) => {
      if (path.startsWith('/products/')) {
        return invokeController(getProductController, { params: { id: path.replace('/products/', '') } });
      }
      if (path.startsWith('/orders')) {
        const [, qs] = path.split('?');
        const query = Object.fromEntries(new URLSearchParams(qs || ''));
        return invokeController(listOrdersController, { query });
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

const { getProductById } = await import('../../src/services/productService.js');
const { createOrder, getCheckoutQuote, getOrders } = await import('../../src/services/orderService.js');

describe('INT-002 – Order Placement and Management', () => {
  beforeEach(() => {
    db.products = [{
      id: PRODUCT_ID,
      farmer_id: FARMER_ID,
      name: 'Fresh Carrots',
      category: 'Vegetables',
      grade: 'A',
      selling_type: 'retail',
      price: 80,
      cost_price: 55,
      quantity: 20,
      reserved_quantity: 0,
      unit: 'kg',
      location: 'Mandaue City',
      description: 'Crunchy highland carrots',
      image_url: 'https://storage.harvestlink.test/products/carrots.jpg',
      image_urls: ['https://storage.harvestlink.test/products/carrots.jpg'],
      status: 'active',
      price_review: null,
      expiration_date: '2027-06-30',
      created_at: '2026-12-01T08:00:00.000Z',
      updated_at: '2026-12-01T08:00:00.000Z',
    }];
    db.orders = [];
    db.order_delivery_events = [];
    activeProfile = buyerProfile;
    mockRpc.mockClear();
  });

  it('Buyer adds a product to cart, checks out and places an order, and both accounts see Pending', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      // Simulate Buyer adding the active listing to their per-user cart (matching CartContext storage format).
      activeProfile = buyerProfile;
      const product = await getProductById(PRODUCT_ID, { fresh: true });
      const cartItems = [{ productId: product.id, quantity: Math.min(product.quantity, 4) }];
      const cartItem = cartItems[0];
      const cartSubtotal = getApplicableUnitPrice(product, cartItem.quantity) * cartItem.quantity;

      const quote = await getCheckoutQuote({
        productId: cartItem.productId,
        quantity: cartItem.quantity,
        deliveryMethod: 'farmer_delivery',
        deliveryMunicipality: buyerProfile.municipality,
      });
      expect(quote.subtotal).toBe(cartSubtotal);

      const placedOrder = await createOrder({
        productId: cartItem.productId,
        quantity: cartItem.quantity,
        paymentMethod: 'cod',
        deliveryMethod: 'farmer_delivery',
        deliveryMunicipality: buyerProfile.municipality,
        expectedTotal: quote.total,
        checkoutKey: CHECKOUT_KEY,
        message: 'Please deliver in the morning.',
      });

      // Buyer checks My Orders.
      activeProfile = buyerProfile;
      const buyerOrders = await getOrders();
      const buyerOrder = buyerOrders.find((entry) => entry.id === placedOrder.id);

      // Farmer opens Manage Orders.
      activeProfile = farmerProfile;
      const farmerOrders = await getOrders();
      const farmerOrder = farmerOrders.find((entry) => entry.id === placedOrder.id);

      expect(buyerOrder).toBeDefined();
      expect(farmerOrder).toBeDefined();
      expect(buyerOrder.id).toBe(farmerOrder.id);
      expect(buyerOrder.status).toBe('pending');
      expect(farmerOrder.status).toBe('pending');
      expect(buyerOrder.productName).toBe('Fresh Carrots');
      expect(farmerOrder.productName).toBe('Fresh Carrots');
      expect(buyerOrder.quantity).toBe(4);
      expect(farmerOrder.quantity).toBe(4);
      expect(buyerOrder.totalAmount).toBe(quote.total);
      expect(farmerOrder.totalAmount).toBe(quote.total);
      expect(db.products[0].quantity).toBe(16);

      actualResult = `Buyer checked out ${cartItem.quantity} ${product.unit} of "${product.name}" (order ${placedOrder.id}, total ₱${placedOrder.totalAmount}); Buyer orders status="${buyerOrder.status}", Farmer Manage Orders status="${farmerOrder.status}", remaining stock=${db.products[0].quantity}.`;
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
        'Unit Name: Order Placement and Management',
        'Test Case ID: INT-002',
        'Test Case Description: Buyer adds a product to cart, checks out and places an order; farmer opens Manage Orders.',
        'Expected Result: Matching order appears in both accounts with Pending status.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
