import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DELIVERY_STEP_LABELS } from '../../backend/shared/orderLifecycle.js';

const FARMER_ID = '10000000-0000-4000-8000-000000000009';
const BUYER_ID = '20000000-0000-4000-8000-000000000009';
const PRODUCT_ID = '30000000-0000-4000-8000-000000000009';
const PENDING_ORDER_ID = '40000000-0000-4000-8000-000000000009';
const CONFIRMED_ORDER_ID = '40000000-0000-4000-8000-000000000099';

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
  products: [],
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
  if (fnName === 'transition_marketplace_order') {
    const order = db.orders.find((entry) => entry.id === args.p_order);
    if (!order) return { data: null, error: { code: 'P0002', message: 'Order was not found.' } };
    if (args.p_action === 'cancelled') {
      if (order.buyer_id !== args.p_actor) return { data: null, error: { code: '42501', message: 'Only the buyer can cancel this order.' } };
      if (order.status !== 'pending') {
        return { data: null, error: { code: '23514', message: 'Only pending orders can be cancelled. Contact the farmer if you need help.' } };
      }
      if (order.stock_state === 'reserved') {
        const product = db.products.find((entry) => entry.id === order.product_id);
        if (product) {
          product.quantity = Number(product.quantity) + Number(order.quantity);
          product.reserved_quantity = Math.max(0, Number(product.reserved_quantity) - Number(order.quantity));
          if (product.status === 'inactive' && product.quantity > 0) {
            product.status = 'active';
          }
        }
        order.stock_state = 'released';
      }
      const now = new Date().toISOString();
      order.status = 'cancelled';
      order.delivery_status = 'cancelled';
      order.cancellation_reason = args.p_reason || null;
      order.updated_at = now;
      db.order_delivery_events.push({
        id: `evt-${db.order_delivery_events.length + 1}`,
        order_id: order.id,
        status: 'cancelled',
        title: 'Order cancelled',
        description: args.p_reason || 'The buyer cancelled this order.',
        source: 'buyer',
        occurred_at: now,
      });
      return { data: { ...order }, error: null };
    }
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
  cancelOrder: cancelOrderController,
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
      const match = path.match(/^\/orders\/([^/]+)\/cancel$/);
      if (match) return invokeController(cancelOrderController, { params: { id: match[1] }, body });
      throw new Error(`Unexpected PATCH ${path}`);
    }),
  },
}));

const {
  cancelOrder,
  getOrderById,
  getOrders,
  isCancellable,
} = await import('../../src/services/orderService.js');

describe('INT-009 – Order Cancellation', () => {
  beforeEach(() => {
    notifications.length = 0;
    db.order_delivery_events = [];
    db.products = [{
      id: PRODUCT_ID,
      quantity: 14,
      reserved_quantity: 6,
      status: 'active',
      image_url: 'https://storage.harvestlink.test/products/garlic.jpg',
    }];
    db.orders = [
      {
        id: PENDING_ORDER_ID,
        product_id: PRODUCT_ID,
        product_name: 'Native Garlic',
        product_image_url: 'https://storage.harvestlink.test/products/garlic.jpg',
        unit: 'kg',
        unit_price: 120,
        farmer_id: FARMER_ID,
        farmer_name: farmerProfile.name,
        buyer_id: BUYER_ID,
        buyer_name: buyerProfile.name,
        quantity: 6,
        stock_state: 'reserved',
        delivery_fee: 30,
        total_amount: 750,
        payment_method: 'cod',
        payment_status: 'pending',
        delivery_method: 'farmer_delivery',
        delivery_status: 'pending',
        selling_type: 'retail',
        delivery_arrangement_status: null,
        origin_municipality: 'Mandaue City',
        delivery_municipality: 'Mandaue City',
        status: 'pending',
        created_at: '2026-12-01T10:00:00.000Z',
        updated_at: '2026-12-01T10:00:00.000Z',
      },
      {
        id: CONFIRMED_ORDER_ID,
        product_id: PRODUCT_ID,
        product_name: 'Native Garlic',
        product_image_url: 'https://storage.harvestlink.test/products/garlic.jpg',
        unit: 'kg',
        unit_price: 120,
        farmer_id: FARMER_ID,
        farmer_name: farmerProfile.name,
        buyer_id: BUYER_ID,
        buyer_name: buyerProfile.name,
        quantity: 2,
        stock_state: 'reserved',
        delivery_fee: 30,
        total_amount: 270,
        payment_method: 'cod',
        payment_status: 'pending',
        delivery_method: 'farmer_delivery',
        delivery_status: 'pending',
        selling_type: 'retail',
        delivery_arrangement_status: null,
        origin_municipality: 'Mandaue City',
        delivery_municipality: 'Mandaue City',
        status: 'confirmed',
        created_at: '2026-12-01T09:00:00.000Z',
        updated_at: '2026-12-01T09:10:00.000Z',
      },
    ];
    activeProfile = buyerProfile;
    mockRpc.mockClear();
  });

  it('Buyer cancels an eligible pending order, both accounts display Cancelled, and reserved stock is restored', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      expect(isCancellable(db.orders[0])).toBe(true);
      expect(isCancellable(db.orders[1])).toBe(false);

      // Farmer cannot cancel a Buyer's order.
      activeProfile = farmerProfile;
      await expect(cancelOrder(PENDING_ORDER_ID)).rejects.toThrow(
        'You do not have permission to cancel this order.',
      );

      // Buyer cannot cancel an already confirmed order.
      activeProfile = buyerProfile;
      await expect(cancelOrder(CONFIRMED_ORDER_ID)).rejects.toThrow(
        'This order can no longer be cancelled.',
      );

      // Buyer cancels the eligible pending order.
      const stockBefore = db.products[0].quantity;
      const cancelled = await cancelOrder(PENDING_ORDER_ID, 'Need to change delivery date');
      expect(cancelled.status).toBe('cancelled');
      expect(cancelled.deliveryStatus).toBe('cancelled');
      expect(cancelled.cancellationReason).toBe('Need to change delivery date');

      const buyerOrder = (await getOrders()).find((entry) => entry.id === PENDING_ORDER_ID);
      const buyerDetail = await getOrderById(PENDING_ORDER_ID);

      // Farmer opens Manage Orders.
      activeProfile = farmerProfile;
      const farmerOrder = (await getOrders()).find((entry) => entry.id === PENDING_ORDER_ID);

      expect(buyerOrder?.status).toBe('cancelled');
      expect(farmerOrder?.status).toBe('cancelled');
      expect(DELIVERY_STEP_LABELS[buyerOrder.status]).toBe('Cancelled');
      expect(DELIVERY_STEP_LABELS[farmerOrder.status]).toBe('Cancelled');
      expect(db.products[0].quantity).toBe(20);
      expect(db.products[0].reserved_quantity).toBe(0);
      expect(buyerDetail.deliveryEvents.some((evt) => evt.status === 'cancelled')).toBe(true);
      expect(notifications.some((note) => note.userId === FARMER_ID && note.title === 'Order cancelled')).toBe(true);

      actualResult = `Buyer cancelled pending order ${PENDING_ORDER_ID}; Buyer view="${DELIVERY_STEP_LABELS[buyerOrder.status]}" (${buyerOrder.status}), Farmer Manage Orders="${DELIVERY_STEP_LABELS[farmerOrder.status]}" (${farmerOrder.status}), reserved stock restored ${stockBefore} -> ${db.products[0].quantity} kg.`;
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
        'Unit Name: Order Cancellation',
        'Test Case ID: INT-009',
        'Test Case Description: Buyer cancels an eligible order; farmer checks Manage Orders.',
        'Expected Result: Both accounts display Cancelled; reserved stock is restored if applicable.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
