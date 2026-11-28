import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';

let orders = [];
let activeOrder = null;
const notifications = [];
const rpcCalls = [];

mock.module('../src/lib/supabaseClient.js', {
  namedExports: {
    supabaseAdmin: {
      from(table) {
        let patch = null;
        const eqFilters = [];
        return {
          select() { return this; },
          eq(column, value) { eqFilters.push([column, value]); return this; },
          or() { return this; },
          order() { return this; },
          in: async () => ({ data: [], error: null }),
          update(value) { patch = value; return this; },
          insert: async () => ({ error: null }),
          single: async () => {
            if (table === 'products') {
              return {
                data: {
                  id: 'product-1',
                  farmer_id: 'farmer-1',
                  status: 'active',
                  quantity: 10,
                  price: 50,
                  name: 'Tomatoes',
                  unit: 'kg',
                  location: 'Cebu City',
                  selling_type: 'retail',
                },
                error: null,
              };
            }
            if (table === 'profiles') {
              return {
                data: {
                  name: 'Farmer One',
                  account_status: 'active',
                  gcash_account_name: 'Farmer One',
                  gcash_qr_url: '/qr.png',
                },
                error: null,
              };
            }
            return { data: activeOrder, error: null };
          },
          maybeSingle: async () => {
            if (table === 'orders' && patch && activeOrder) {
              activeOrder = { ...activeOrder, ...patch };
              orders = orders.map((row) => (row.id === activeOrder.id ? activeOrder : row));
              return { data: activeOrder, error: null };
            }
            return { data: null, error: null };
          },
          then(resolve) {
            const rows = table === 'orders'
              ? orders.filter((row) => eqFilters.every(([col, val]) => row[col] === val))
              : [];
            return Promise.resolve({ data: rows, error: null }).then(resolve);
          },
        };
      },
      async rpc(name, args) {
        rpcCalls.push({ name, args });
        if (name === 'complete_marketplace_order') {
          activeOrder = {
            ...activeOrder,
            status: 'completed',
            delivery_status: args.p_delivery_status,
            payment_status: args.p_payment_status,
          };
          orders = orders.map((row) => (row.id === activeOrder.id ? activeOrder : row));
          return { data: activeOrder, error: null };
        }
        if (name === 'create_marketplace_order') {
          return { data: { ...args.p_order, id: 'new-order-1' }, error: null };
        }
        return { data: null, error: null };
      },
    },
  },
});

mock.module('../src/lib/notify.js', {
  namedExports: {
    createNotification: async (notice) => { notifications.push(notice); },
  },
});
mock.module('../src/lib/messageTraceability.js', {
  namedExports: {
    linkProductConversationToOrder: async () => {},
  },
});
mock.module('../src/lib/deliveryFee.js', {
  namedExports: {
    calculateDeliveryFee: async () => ({ fee: 30, distanceKm: 3, durationMinutes: 10, tierLabel: 'Local' }),
  },
});

const { advanceDelivery, createOrder } = await import('../src/controllers/orders.controller.js');

const farmer = { id: 'farmer-1', role: 'farmer', name: 'Farmer One', municipality: 'Cebu City' };
const buyer = { id: 'buyer-1', role: 'buyer', name: 'Buyer One', municipality: 'Cebu City' };
const stakeholder = { id: 'stakeholder-1', role: 'stakeholder', name: 'Partner Org', municipality: 'Cebu City' };

async function invoke(handler, body, profile, params = { id: activeOrder?.id || 'order-1' }) {
  const res = {
    code: 200,
    body: null,
    status(value) { this.code = value; return this; },
    json(data) { this.body = data; },
  };
  await handler({ params, query: {}, body, profile }, res);
  return res;
}

beforeEach(() => {
  notifications.length = 0;
  rpcCalls.length = 0;
  activeOrder = {
    id: 'order-1',
    product_id: 'product-1',
    product_name: 'Tomatoes',
    farmer_id: 'farmer-1',
    farmer_name: 'Farmer One',
    buyer_id: 'buyer-1',
    buyer_name: 'Buyer One',
    delivery_method: 'farmer_delivery',
    delivery_status: 'out_for_delivery',
    status: 'confirmed',
    payment_method: 'cod',
    payment_status: 'pending',
    quantity: 2,
    unit: 'kg',
    unit_price: 50,
    total_amount: 130,
  };
  orders = [activeOrder];
});

test('farmer delivery blocks buyer Got it until farmer clicks Notify Buyer, then allows buyer completion', async () => {
  // Buyer cannot click Got it while farmer is still out_for_delivery
  await assert.rejects(
    invoke(advanceDelivery, {}, buyer),
    (err) => err.status === 403 && err.code === 'AWAITING_FARMER_NOTIFICATION',
  );

  // Farmer clicks Notify Buyer -> delivery_status becomes delivered while order stays confirmed
  const notified = await invoke(advanceDelivery, {}, farmer);
  assert.equal(notified.body.deliveryStatus, 'delivered');
  assert.equal(notified.body.status, 'confirmed');
  assert.ok(notifications.some((n) => n.userId === 'buyer-1' && n.title === 'Your order has arrived'));

  // Farmer cannot click Got it on the buyer's behalf
  await assert.rejects(
    invoke(advanceDelivery, {}, farmer),
    (err) => err.status === 403,
  );

  // Buyer clicks Got it -> completes order with delivery_status = delivered & COD paid
  const completed = await invoke(advanceDelivery, {}, buyer);
  assert.equal(completed.body.status, 'completed');
  assert.equal(completed.body.deliveryStatus, 'delivered');
  assert.equal(completed.body.paymentStatus, 'paid');
  assert.equal(rpcCalls.at(-1).name, 'complete_marketplace_order');
  assert.equal(rpcCalls.at(-1).args.p_delivery_status, 'delivered');
});

test('buyers and stakeholders cannot place a new order while a delivered order awaits Got it, and are unblocked once confirmed', async () => {
  // While still out_for_delivery (before farmer notifies), buyer CAN place another order
  const orderBody = {
    productId: 'product-1',
    quantity: 1,
    paymentMethod: 'cod',
    deliveryMethod: 'farmer_delivery',
    deliveryMunicipality: 'Cebu City',
  };
  const allowedBeforeNotify = await invoke(createOrder, orderBody, buyer);
  assert.equal(allowedBeforeNotify.code, 201);

  // Once farmer notifies (delivered, confirmed), buyer is BLOCKED from ordering
  await invoke(advanceDelivery, {}, farmer);
  await assert.rejects(
    invoke(createOrder, orderBody, buyer),
    (err) => err.status === 409 && err.code === 'PENDING_ORDER_CONFIRMATION' && err.pendingConfirmationOrderId === 'order-1',
  );

  // Another buyer's unconfirmed order does NOT block an unrelated stakeholder
  const unrelatedAllowed = await invoke(createOrder, orderBody, stakeholder);
  assert.equal(unrelatedAllowed.code, 201);

  // Stakeholder with a delivered wholesale/arranged order awaiting receipt confirmation is ALSO blocked
  orders = [{
    ...activeOrder,
    id: 'stakeholder-order-1',
    buyer_id: 'stakeholder-1',
    delivery_method: 'farmer_arranged',
    delivery_status: 'delivered',
    status: 'confirmed',
  }];
  await assert.rejects(
    invoke(createOrder, orderBody, stakeholder),
    (err) => err.status === 409 && err.code === 'PENDING_ORDER_CONFIRMATION' && err.pendingConfirmationOrderId === 'stakeholder-order-1',
  );

  // Buyer with a buyer_pickup order ready for pickup is also blocked until confirmed
  orders = [{
    ...activeOrder,
    id: 'pickup-order-1',
    buyer_id: 'buyer-1',
    delivery_method: 'buyer_pickup',
    delivery_status: 'ready_for_pickup',
    status: 'confirmed',
  }];
  await assert.rejects(
    invoke(createOrder, orderBody, buyer),
    (err) => err.status === 409 && err.code === 'PENDING_ORDER_CONFIRMATION' && err.pendingConfirmationOrderId === 'pickup-order-1',
  );

  // Once buyer clicks Got it, ordering is unblocked again
  orders = [activeOrder];
  await invoke(advanceDelivery, {}, buyer);
  const allowedAfterConfirm = await invoke(createOrder, orderBody, buyer);
  assert.equal(allowedAfterConfirm.code, 201);
});
