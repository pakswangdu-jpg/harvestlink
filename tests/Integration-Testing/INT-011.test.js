import { beforeEach, describe, expect, it, vi } from 'vitest';

const FARMER_ID = '10000000-0000-4000-8000-000000000011';
const BUYER_ID = '20000000-0000-4000-8000-000000000011';
const PRODUCT_ID = '30000000-0000-4000-8000-000000000011';
const ORDER_ID = '40000000-0000-4000-8000-000000000011';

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
  gcash_number: '09171234567',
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
  orders: [],
  order_delivery_events: [],
};

let activeProfile = buyerProfile;

function createQuery(table) {
  const filters = [];
  let operation = 'select';
  let updatePayload = null;
  let insertPayload = null;

  const applyFilters = (rows) => rows.filter((row) => filters.every((fn) => fn(row)));

  const executeMutation = () => {
    if (operation === 'update') {
      const matches = applyFilters(db[table] || []);
      matches.forEach((row) => Object.assign(row, updatePayload));
      return matches;
    }
    if (operation === 'insert') {
      const saved = {
        id: `evt-${(db[table] || []).length + 1}`,
        occurred_at: new Date().toISOString(),
        ...insertPayload,
      };
      db[table].push(saved);
      return [saved];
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
    insert(payload) {
      operation = 'insert';
      insertPayload = payload;
      return chain;
    },
    eq(column, value) {
      filters.push((row) => row[column] === value);
      return chain;
    },
    is(column, value) {
      filters.push((row) => (value === null ? row[column] == null : row[column] === value));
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
      const rows = executeMutation();
      return Promise.resolve({ data: rows[0] || null, error: rows[0] ? null : { message: 'Not found' } });
    },
    maybeSingle() {
      const rows = executeMutation();
      return Promise.resolve({ data: rows[0] || null, error: null });
    },
    then(resolve, reject) {
      const rows = executeMutation();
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
  createNotification: vi.fn(async () => ({})),
}));
vi.mock('../../backend/src/lib/roadRouting.js', () => ({
  fetchRoadRoute: vi.fn(async () => ({ distanceKm: 1.5, durationMinutes: 8 })),
}));
vi.mock('../../backend/src/lib/messageTraceability.js', () => ({
  linkProductConversationToOrder: vi.fn(async () => ({})),
}));

const {
  getGcashCheckout: getGcashCheckoutController,
  submitPaymentProof: submitPaymentProofController,
  approvePaymentVerification: approvePaymentVerificationController,
} = await import('../../backend/src/controllers/payments.controller.js');
const {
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
      if (path.startsWith('/payments/gcash/')) {
        const orderId = path.replace('/payments/gcash/', '');
        return invokeController(getGcashCheckoutController, { params: { orderId } });
      }
      if (path === '/orders') {
        return invokeController(listOrdersController);
      }
      if (path.startsWith('/orders/')) {
        const id = path.replace('/orders/', '');
        return invokeController(getOrderController, { params: { id } });
      }
      throw new Error(`Unexpected GET ${path}`);
    }),
    post: vi.fn((path, body) => {
      const match = path.match(/^\/payments\/gcash\/([^/]+)\/confirm$/);
      if (match) {
        return invokeController(submitPaymentProofController, { params: { orderId: match[1] }, body });
      }
      throw new Error(`Unexpected POST ${path}`);
    }),
    patch: vi.fn((path, body = {}) => {
      const match = path.match(/^\/payments\/gcash\/([^/]+)\/approve$/);
      if (match) {
        return invokeController(approvePaymentVerificationController, { params: { orderId: match[1] }, body });
      }
      throw new Error(`Unexpected PATCH ${path}`);
    }),
  },
}));

const {
  getGcashCheckout,
  submitPaymentProof,
  approvePaymentVerification,
} = await import('../../src/services/paymentService.js');
const { getOrderById, getOrders } = await import('../../src/services/orderService.js');

describe('INT-011 – Online Payment and Order Management', () => {
  beforeEach(() => {
    db.products = [{
      id: PRODUCT_ID,
      farmer_id: FARMER_ID,
      name: 'Fresh Carrots',
      image_url: 'https://storage.harvestlink.test/products/carrots.jpg',
    }];
    db.orders = [{
      id: ORDER_ID,
      product_id: PRODUCT_ID,
      product_id_snapshot: PRODUCT_ID,
      product_name: 'Fresh Carrots',
      product_image_url: 'https://storage.harvestlink.test/products/carrots.jpg',
      unit: 'kg',
      unit_price: 90,
      farmer_id: FARMER_ID,
      farmer_name: farmerProfile.name,
      farmer_farm_name: farmerProfile.farm_name,
      farmer_verification_status: 'verified',
      buyer_id: BUYER_ID,
      buyer_name: buyerProfile.name,
      quantity: 3,
      delivery_fee: 30,
      total_amount: 300,
      payment_method: 'gcash',
      payment_status: 'pending',
      payment_verification_status: null,
      transaction_id: null,
      paid_at: null,
      delivery_method: 'farmer_delivery',
      delivery_status: 'pending',
      status: 'pending',
      origin_municipality: 'Mandaue City',
      delivery_municipality: 'Mandaue City',
      created_at: '2026-12-02T09:00:00.000Z',
      updated_at: '2026-12-02T09:00:00.000Z',
    }];
    db.order_delivery_events = [];
    activeProfile = buyerProfile;
  });

  it('Completes GCash QR payment proof and farmer approval with matching status in both accounts and no duplicate transactions', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      // Buyer opens GCash QR checkout details.
      activeProfile = buyerProfile;
      const checkout = await getGcashCheckout(ORDER_ID);
      expect(checkout.gcash.qrUrl).toBe(farmerProfile.gcash_qr_url);
      expect(checkout.gcash.accountName).toBe(farmerProfile.gcash_account_name);
      expect(checkout.order.paymentStatus).toBe('pending');

      // External GCash QR transfer is simulated in test env; Buyer submits receipt proof via HarvestLink payment handler.
      const proofPayload = {
        receiptUrl: 'https://storage.harvestlink.test/receipts/gcash-int011.png',
        referenceNumber: '9012345678901',
        senderName: 'Maria Santos',
        paymentDatetime: '2026-12-02T09:05:00.000Z',
        notes: 'Paid via farmer GCash QR',
      };
      const submitted = await submitPaymentProof(ORDER_ID, proofPayload);
      expect(submitted.paymentVerificationStatus).toBe('pending');
      expect(submitted.paymentReferenceNumber).toBe('9012345678901');

      // Duplicate proof submission while pending must be rejected.
      await expect(submitPaymentProof(ORDER_ID, proofPayload)).rejects.toThrow(
        'Your payment is already awaiting verification.',
      );

      // Farmer verifies and approves the GCash payment.
      activeProfile = farmerProfile;
      const approved = await approvePaymentVerification(ORDER_ID);
      expect(approved.paymentStatus).toBe('paid');
      expect(approved.paymentVerificationStatus).toBe('approved');
      expect(approved.transactionId).toMatch(/^GC/);
      expect(approved.paidAt).toBeTruthy();

      const recordedTransactionId = approved.transactionId;
      const recordedPaidAt = approved.paidAt;

      // Duplicate approval and duplicate proof submission after payment must be blocked without altering transactionId/paidAt.
      await expect(approvePaymentVerification(ORDER_ID)).rejects.toThrow(
        'There is no pending payment verification for this order.',
      );
      activeProfile = buyerProfile;
      await expect(submitPaymentProof(ORDER_ID, proofPayload)).rejects.toThrow(
        'This order has already been paid.',
      );

      // Both Buyer and Farmer check the updated order payment status.
      activeProfile = buyerProfile;
      const buyerOrder = await getOrderById(ORDER_ID);
      const buyerOrders = await getOrders();

      activeProfile = farmerProfile;
      const farmerOrder = await getOrderById(ORDER_ID);
      const farmerOrders = await getOrders();

      expect(buyerOrder.paymentStatus).toBe('paid');
      expect(buyerOrder.paymentVerificationStatus).toBe('approved');
      expect(buyerOrder.transactionId).toBe(recordedTransactionId);
      expect(buyerOrder.paidAt).toBe(recordedPaidAt);

      expect(farmerOrder.paymentStatus).toBe('paid');
      expect(farmerOrder.paymentVerificationStatus).toBe('approved');
      expect(farmerOrder.transactionId).toBe(recordedTransactionId);
      expect(farmerOrder.paidAt).toBe(recordedPaidAt);

      expect(buyerOrders).toHaveLength(1);
      expect(farmerOrders).toHaveLength(1);
      expect(db.order_delivery_events.filter((evt) => evt.status === 'payment_confirmed')).toHaveLength(1);

      actualResult = `External GCash QR transfer simulated in test env; HarvestLink payment handlers executed: QR loaded (${checkout.gcash.qrUrl}), receipt ref ${proofPayload.referenceNumber} submitted, Farmer approved (tx ${recordedTransactionId}). Buyer and Farmer both display paymentStatus="${buyerOrder.paymentStatus}" and paymentVerificationStatus="${farmerOrder.paymentVerificationStatus}". Duplicate proof and duplicate approval were rejected; transactionId/paidAt unchanged with 1 payment_confirmed event.`;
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
        'Unit Name: Online Payment and Order Management',
        'Test Case ID: INT-011',
        'Test Case Description: Buyer completes GCash payment using a QR code; farmer checks the updated payment status.',
        'Expected Result: Payment is recorded successfully within the test environment. Both accounts display the updated payment status without duplicate transactions.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
