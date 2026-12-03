import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DELIVERY_STEP_LABELS,
  isOrderAwaitingBuyerConfirmation,
} from '../../backend/shared/orderLifecycle.js';

const FARMER_ID = '10000000-0000-4000-8000-000000000008';
const BUYER_ID = '20000000-0000-4000-8000-000000000008';
const PRODUCT_ID = '30000000-0000-4000-8000-000000000008';
const ORDER_ID = '40000000-0000-4000-8000-000000000008';

const farmerProfile = {
  id: FARMER_ID,
  role: 'farmer',
  name: 'Juan Dela Cruz',
  farm_name: 'Mandaue Highland Farm',
  municipality: 'Mandaue City',
  verification_status: 'verified',
  account_status: 'active',
  avatar_url: null,
};

const buyerProfile = {
  id: BUYER_ID,
  role: 'buyer',
  name: 'Maria Santos',
  municipality: 'Mandaue City',
  verification_status: 'verified',
  account_status: 'active',
  avatar_url: null,
};

const db = {
  profiles: [farmerProfile, buyerProfile],
  products: [{
    id: PRODUCT_ID,
    quantity: 16,
    reserved_quantity: 4,
    image_url: 'https://storage.harvestlink.test/products/cabbage.jpg',
  }],
  orders: [],
  order_delivery_events: [],
};

let activeProfile = buyerProfile;
const notifications = [];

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
    then(resolve, reject) {
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
    },
  };
  return chain;
}

const mockRpc = vi.fn(async (fnName, args) => {
  if (fnName === 'complete_marketplace_order') {
    const order = db.orders.find((entry) => entry.id === args.p_order);
    if (!order) return { data: null, error: { code: 'P0002', message: 'Order was not found.' } };
    if (order.buyer_id !== args.p_actor) return { data: null, error: { code: '42501', message: 'Only the buyer can confirm receipt.' } };

    const product = db.products.find((entry) => entry.id === order.product_id);
    if (product && order.stock_state === 'reserved') {
      product.reserved_quantity = Math.max(0, Number(product.reserved_quantity) - Number(order.quantity));
    }

    const now = new Date().toISOString();
    order.status = 'completed';
    order.delivery_status = args.p_delivery_status;
    order.payment_status = args.p_payment_status;
    order.paid_at = order.paid_at || now;
    order.stock_state = 'consumed';
    order.completed_at = now;
    order.updated_at = now;

    db.order_delivery_events.push({
      id: `evt-${db.order_delivery_events.length + 1}`,
      order_id: order.id,
      status: 'completed',
      title: 'Order completed',
      description: 'The buyer confirmed receipt of this order.',
      source: 'buyer',
      occurred_at: now,
    });
    return { data: { ...order }, error: null };
  }
  return { data: null, error: { message: `Unhandled RPC ${fnName}` } };
});

vi.mock('../../backend/src/lib/supabaseClient.js', () => ({
  supabaseAdmin: {
    from: (table) => createQuery(table),
    rpc: mockRpc,
  },
}));
vi.mock('../../backend/src/lib/notify.js', () => ({
  createNotification: vi.fn(async (payload) => {
    notifications.push(payload);
    return payload;
  }),
}));

const {
  advanceDelivery: advanceDeliveryController,
  getOrder: getOrderController,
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
      if (path === '/orders') return invokeController(listOrdersController);
      if (path.startsWith('/orders/')) {
        return invokeController(getOrderController, { params: { id: path.replace('/orders/', '') } });
      }
      throw new Error(`Unexpected GET ${path}`);
    }),
    patch: vi.fn((path, body) => {
      const match = path.match(/^\/orders\/([^/]+)\/advance-delivery$/);
      if (match) return invokeController(advanceDeliveryController, { params: { id: match[1] }, body });
      throw new Error(`Unexpected PATCH ${path}`);
    }),
  },
}));

const { advanceDelivery, getOrderById, getOrders } = await import('../../src/services/orderService.js');

describe('INT-008 – Order Completion', () => {
  beforeEach(() => {
    notifications.length = 0;
    db.products[0].quantity = 16;
    db.products[0].reserved_quantity = 4;
    db.order_delivery_events = [];
    db.orders = [{
      id: ORDER_ID,
      product_id: PRODUCT_ID,
      product_name: 'Organic Cabbage',
      product_image_url: 'https://storage.harvestlink.test/products/cabbage.jpg',
      unit: 'kg',
      unit_price: 65,
      farmer_id: FARMER_ID,
      farmer_name: farmerProfile.name,
      buyer_id: BUYER_ID,
      buyer_name: buyerProfile.name,
      quantity: 4,
      stock_state: 'reserved',
      delivery_fee: 30,
      total_amount: 290,
      payment_method: 'cod',
      payment_status: 'pending',
      delivery_method: 'farmer_delivery',
      delivery_status: 'delivered',
      selling_type: 'retail',
      delivery_arrangement_status: null,
      origin_municipality: 'Mandaue City',
      delivery_municipality: 'Mandaue City',
      status: 'confirmed',
      created_at: '2026-12-01T08:00:00.000Z',
      updated_at: '2026-12-01T08:45:00.000Z',
    }];
    activeProfile = buyerProfile;
    mockRpc.mockClear();
  });

  it('Buyer confirms receipt of a delivered order and both accounts display Completed', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      expect(isOrderAwaitingBuyerConfirmation(db.orders[0])).toBe(true);

      // Farmer cannot complete the order on behalf of the Buyer.
      activeProfile = farmerProfile;
      await expect(advanceDelivery(ORDER_ID)).rejects.toThrow(
        'Only the buyer can confirm the order was received.',
      );

      // Buyer confirms receipt ("Got it").
      activeProfile = buyerProfile;
      const completed = await advanceDelivery(ORDER_ID);
      expect(completed.status).toBe('completed');
      expect(completed.deliveryStatus).toBe('delivered');
      expect(completed.paymentStatus).toBe('paid');

      const buyerOrder = (await getOrders()).find((entry) => entry.id === ORDER_ID);
      const buyerDetail = await getOrderById(ORDER_ID);

      activeProfile = farmerProfile;
      const farmerOrder = (await getOrders()).find((entry) => entry.id === ORDER_ID);

      expect(buyerOrder?.status).toBe('completed');
      expect(farmerOrder?.status).toBe('completed');
      expect(DELIVERY_STEP_LABELS[buyerOrder.status]).toBe('Completed');
      expect(DELIVERY_STEP_LABELS[farmerOrder.status]).toBe('Completed');
      expect(db.products[0].reserved_quantity).toBe(0);
      expect(buyerDetail.deliveryEvents.some((evt) => evt.status === 'completed')).toBe(true);
      expect(notifications.some((note) => note.userId === FARMER_ID && note.title === 'Order delivered')).toBe(true);

      actualResult = `Buyer confirmed receipt for order ${ORDER_ID}; Buyer view="${DELIVERY_STEP_LABELS[buyerOrder.status]}" (${buyerOrder.status}), Farmer view="${DELIVERY_STEP_LABELS[farmerOrder.status]}" (${farmerOrder.status}), COD paymentStatus="${completed.paymentStatus}".`;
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
        'Unit Name: Order Completion',
        'Test Case ID: INT-008',
        'Test Case Description: Buyer confirms receipt of a delivered order.',
        'Expected Result: Both accounts display Completed according to the completion workflow.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
