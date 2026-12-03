import { beforeEach, describe, expect, it, vi } from 'vitest';

const FARMER_ID = '10000000-0000-4000-8000-000000000004';
const BUYER_ID = '20000000-0000-4000-8000-000000000004';
const PRODUCT_ID = '30000000-0000-4000-8000-000000000004';
const ORDER_ID = '40000000-0000-4000-8000-000000000004';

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

let activeProfile = farmerProfile;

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
    if (order.farmer_id !== args.p_actor) return { data: null, error: { code: '42501', message: 'Only the farmer can review this order.' } };
    if (order.status !== 'pending') return { data: null, error: { code: '23514', message: 'This order has already been reviewed.' } };

    if (args.p_action === 'rejected' && order.stock_state === 'reserved') {
      const product = db.products.find((entry) => entry.id === order.product_id);
      if (product) {
        product.quantity = Number(product.quantity) + Number(order.quantity);
        product.reserved_quantity = Math.max(0, Number(product.reserved_quantity || 0) - Number(order.quantity));
      }
      order.stock_state = 'released';
    }
    order.status = args.p_action;
    order.rejection_reason = args.p_reason || null;
    order.updated_at = new Date().toISOString();
    db.order_delivery_events.push({
      id: `evt-${db.order_delivery_events.length + 1}`,
      order_id: order.id,
      status: args.p_action,
      title: 'Order rejected',
      description: args.p_reason || 'The farmer rejected this order.',
      source: 'farmer',
      occurred_at: order.updated_at,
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
  createNotification: vi.fn(async () => ({})),
}));

const {
  advanceDelivery: advanceDeliveryController,
  listOrders: listOrdersController,
  updateOrderStatus: updateOrderStatusController,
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
      throw new Error(`Unexpected GET ${path}`);
    }),
    patch: vi.fn((path, body) => {
      const statusMatch = path.match(/^\/orders\/([^/]+)\/status$/);
      if (statusMatch) return invokeController(updateOrderStatusController, { params: { id: statusMatch[1] }, body });
      const advanceMatch = path.match(/^\/orders\/([^/]+)\/advance-delivery$/);
      if (advanceMatch) return invokeController(advanceDeliveryController, { params: { id: advanceMatch[1] }, body });
      throw new Error(`Unexpected PATCH ${path}`);
    }),
  },
}));

const {
  advanceDelivery,
  getNextDeliveryStatus,
  getOrders,
  updateOrderStatus,
} = await import('../../src/services/orderService.js');

describe('INT-004 – Order Rejection', () => {
  beforeEach(() => {
    db.products = [{
      id: PRODUCT_ID,
      quantity: 10,
      reserved_quantity: 5,
      image_url: 'https://storage.harvestlink.test/products/eggplant.jpg',
    }];
    db.order_delivery_events = [];
    db.orders = [{
      id: ORDER_ID,
      product_id: PRODUCT_ID,
      product_name: 'Native Eggplant',
      product_image_url: 'https://storage.harvestlink.test/products/eggplant.jpg',
      unit: 'kg',
      unit_price: 55,
      farmer_id: FARMER_ID,
      farmer_name: farmerProfile.name,
      buyer_id: BUYER_ID,
      buyer_name: buyerProfile.name,
      quantity: 5,
      stock_state: 'reserved',
      delivery_fee: 30,
      total_amount: 305,
      payment_method: 'cod',
      payment_status: 'pending',
      delivery_method: 'farmer_delivery',
      delivery_status: 'pending',
      selling_type: 'retail',
      delivery_arrangement_status: null,
      origin_municipality: 'Mandaue City',
      delivery_municipality: 'Mandaue City',
      status: 'pending',
      created_at: '2026-12-01T09:00:00.000Z',
      updated_at: '2026-12-01T09:00:00.000Z',
    }];
    activeProfile = farmerProfile;
    mockRpc.mockClear();
  });

  it('Farmer rejects a pending order, both accounts display Rejected, and the rejected order cannot proceed', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      activeProfile = farmerProfile;
      const rejected = await updateOrderStatus(ORDER_ID, 'rejected', 'Harvest batch damaged by rain');
      expect(rejected.status).toBe('rejected');
      expect(rejected.rejectionReason).toBe('Harvest batch damaged by rain');

      const farmerOrder = (await getOrders()).find((entry) => entry.id === ORDER_ID);

      activeProfile = buyerProfile;
      const buyerOrder = (await getOrders()).find((entry) => entry.id === ORDER_ID);

      expect(farmerOrder?.status).toBe('rejected');
      expect(buyerOrder?.status).toBe('rejected');
      expect(getNextDeliveryStatus(farmerOrder)).toBeNull();
      expect(db.products[0].quantity).toBe(15);

      // Rejected order cannot proceed to delivery or be re-confirmed.
      activeProfile = farmerProfile;
      await expect(advanceDelivery(ORDER_ID)).rejects.toThrow('Only confirmed orders can be advanced.');
      await expect(updateOrderStatus(ORDER_ID, 'confirmed')).rejects.toThrow('This order has already been reviewed.');

      actualResult = `Order ${ORDER_ID} rejected by Farmer; Farmer status="${farmerOrder.status}", Buyer status="${buyerOrder.status}", reserved stock released (${db.products[0].quantity} available), and subsequent delivery/confirm transitions were blocked.`;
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
        'Unit Name: Order Rejection',
        'Test Case ID: INT-004',
        'Test Case Description: Farmer rejects a separate pending buyer order.',
        'Expected Result: Both accounts display Rejected; rejected order cannot proceed.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
