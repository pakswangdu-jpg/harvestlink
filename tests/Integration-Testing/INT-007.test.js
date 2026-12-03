import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DELIVERY_STEP_LABELS,
  isFarmerDeliveryNotifyStep,
  isOrderAwaitingBuyerConfirmation,
} from '../../backend/shared/orderLifecycle.js';

const FARMER_ID = '10000000-0000-4000-8000-000000000007';
const BUYER_ID = '20000000-0000-4000-8000-000000000007';
const PRODUCT_ID = '30000000-0000-4000-8000-000000000007';
const ORDER_ID = '40000000-0000-4000-8000-000000000007';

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

describe('INT-007 – Order Delivery', () => {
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
      delivery_status: 'out_for_delivery',
      selling_type: 'retail',
      delivery_arrangement_status: null,
      origin_municipality: 'Mandaue City',
      delivery_municipality: 'Mandaue City',
      vehicle_plate_number: 'CEBU 1234',
      transit_started_at: '2026-12-01T08:25:00.000Z',
      current_lat: 10.3237,
      current_lng: 123.9224,
      location_updated_at: '2026-12-01T08:30:00.000Z',
      status: 'confirmed',
      created_at: '2026-12-01T08:00:00.000Z',
      updated_at: '2026-12-01T08:30:00.000Z',
    }];
    activeProfile = farmerProfile;
  });

  it('Farmer marks an out-for-delivery order as Delivered and both accounts display Delivered', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      expect(isFarmerDeliveryNotifyStep(db.orders[0])).toBe(true);

      // Buyer cannot advance before Farmer marks arrival / notifies Buyer.
      activeProfile = buyerProfile;
      await expect(advanceDelivery(ORDER_ID)).rejects.toThrow(
        'Wait for the farmer to notify you that your order has arrived before clicking "Got it".',
      );

      // Farmer marks the out-for-delivery order as Delivered (Notify Buyer arrival step).
      activeProfile = farmerProfile;
      const delivered = await advanceDelivery(ORDER_ID);
      expect(delivered.deliveryStatus).toBe('delivered');
      expect(delivered.currentLat).toBeNull();
      expect(delivered.currentLng).toBeNull();

      const farmerOrder = (await getOrders()).find((entry) => entry.id === ORDER_ID);

      activeProfile = buyerProfile;
      const buyerOrder = (await getOrders()).find((entry) => entry.id === ORDER_ID);
      const buyerDetail = await getOrderById(ORDER_ID);

      expect(farmerOrder?.deliveryStatus).toBe('delivered');
      expect(buyerOrder?.deliveryStatus).toBe('delivered');
      expect(DELIVERY_STEP_LABELS[farmerOrder.deliveryStatus]).toBe('Delivered');
      expect(DELIVERY_STEP_LABELS[buyerOrder.deliveryStatus]).toBe('Delivered');
      expect(isOrderAwaitingBuyerConfirmation(buyerOrder)).toBe(true);
      expect(buyerDetail.deliveryEvents.some((evt) => evt.status === 'delivered')).toBe(true);
      expect(notifications.some((note) => note.userId === BUYER_ID && note.title === 'Your order has arrived')).toBe(true);

      actualResult = `Order ${ORDER_ID} marked arrived/delivered by Farmer; Farmer view="${DELIVERY_STEP_LABELS[farmerOrder.deliveryStatus]}" (${farmerOrder.deliveryStatus}), Buyer view="${DELIVERY_STEP_LABELS[buyerOrder.deliveryStatus]}" (${buyerOrder.deliveryStatus}), awaiting Buyer receipt confirmation.`;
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
        'Unit Name: Order Delivery',
        'Test Case ID: INT-007',
        'Test Case Description: Farmer marks an out-for-delivery order as Delivered.',
        'Expected Result: Both accounts display Delivered for the same order.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
