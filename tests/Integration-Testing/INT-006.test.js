import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DELIVERY_STEP_LABELS } from '../../backend/shared/orderLifecycle.js';

const FARMER_ID = '10000000-0000-4000-8000-000000000006';
const BUYER_ID = '20000000-0000-4000-8000-000000000006';
const PRODUCT_ID = '30000000-0000-4000-8000-000000000006';
const ORDER_ID = '40000000-0000-4000-8000-000000000006';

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
  products: [{ id: PRODUCT_ID, image_url: 'https://storage.harvestlink.test/products/cabbage.jpg' }],
  orders: [],
  order_delivery_events: [],
};

let activeProfile = farmerProfile;
const notifications = [];

function createQuery(table) {
  const filters = [];
  let operation = 'select';
  let patchPayload = null;
  let insertPayload = null;

  const applyFilters = (rows) => rows.filter((row) => filters.every((fn) => fn(row)));

  const execute = () => {
    if (operation === 'insert') {
      const saved = { id: `evt-${(db[table] || []).length + 1}`, occurred_at: new Date().toISOString(), ...insertPayload };
      db[table].push(saved);
      return [saved];
    }
    if (operation === 'update') {
      const matched = applyFilters(db[table] || []);
      matched.forEach((row) => Object.assign(row, patchPayload, { updated_at: new Date().toISOString() }));
      return matched;
    }
    return applyFilters(db[table] || []);
  };

  const chain = {
    select() {
      return chain;
    },
    insert(payload) {
      operation = 'insert';
      insertPayload = payload;
      return chain;
    },
    update(payload) {
      operation = 'update';
      patchPayload = payload;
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

describe('INT-006 – Order Dispatch', () => {
  beforeEach(() => {
    notifications.length = 0;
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
      delivery_status: 'preparing',
      selling_type: 'retail',
      delivery_arrangement_status: null,
      origin_municipality: 'Mandaue City',
      delivery_municipality: 'Mandaue City',
      status: 'confirmed',
      created_at: '2026-12-01T08:00:00.000Z',
      updated_at: '2026-12-01T08:15:00.000Z',
    }];
    activeProfile = farmerProfile;
  });

  it('Farmer dispatches a preparing order through Packed to Out for Delivery and both accounts display Out for Delivery', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      // HarvestLink farmer_delivery lifecycle advances preparing -> packed -> out_for_delivery (with plate number).
      activeProfile = farmerProfile;
      const packed = await advanceDelivery(ORDER_ID);
      expect(packed.deliveryStatus).toBe('packed');

      await expect(advanceDelivery(ORDER_ID)).rejects.toThrow(
        'Enter a valid vehicle plate number before starting delivery.',
      );

      const dispatched = await advanceDelivery(ORDER_ID, 'cebu 1234');
      expect(dispatched.deliveryStatus).toBe('out_for_delivery');
      expect(dispatched.vehiclePlateNumber).toBe('CEBU 1234');
      expect(dispatched.transitStartedAt).toBeTruthy();

      const farmerOrder = (await getOrders()).find((entry) => entry.id === ORDER_ID);

      activeProfile = buyerProfile;
      const buyerOrder = (await getOrders()).find((entry) => entry.id === ORDER_ID);
      const buyerDetail = await getOrderById(ORDER_ID);

      expect(farmerOrder?.deliveryStatus).toBe('out_for_delivery');
      expect(buyerOrder?.deliveryStatus).toBe('out_for_delivery');
      expect(DELIVERY_STEP_LABELS[farmerOrder.deliveryStatus]).toBe('Out for delivery');
      expect(DELIVERY_STEP_LABELS[buyerOrder.deliveryStatus]).toBe('Out for delivery');
      expect(buyerDetail.vehiclePlateNumber).toBe('CEBU 1234');
      expect(buyerDetail.deliveryEvents.some((evt) => evt.status === 'out_for_delivery')).toBe(true);
      expect(notifications.some((note) => note.userId === BUYER_ID && note.title === 'Your order is on the way')).toBe(true);

      actualResult = `Order ${ORDER_ID} advanced preparing -> packed -> out_for_delivery (plate "${dispatched.vehiclePlateNumber}"); Farmer view="${DELIVERY_STEP_LABELS[farmerOrder.deliveryStatus]}", Buyer view="${DELIVERY_STEP_LABELS[buyerOrder.deliveryStatus]}".`;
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
        'Unit Name: Order Dispatch',
        'Test Case ID: INT-006',
        'Test Case Description: Farmer marks a preparing order as Out for Delivery.',
        'Expected Result: Both accounts display Out for Delivery.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
