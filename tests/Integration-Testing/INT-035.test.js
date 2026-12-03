import { beforeEach, describe, expect, it, vi } from 'vitest';

const FARMER_ID = '10000000-0000-4000-8000-000000000035';
const BUYER_ID = '20000000-0000-4000-8000-000000000035';
const STAKEHOLDER_ID = '30000000-0000-4000-8000-000000000035';
const UNRELATED_USER_ID = '40000000-0000-4000-8000-000000000035';
const PRODUCT_ID = '50000000-0000-4000-8000-000000000035';
const ORDER_ID = '60000000-0000-4000-8000-000000000035';
const DONATION_ID = '70000000-0000-4000-8000-000000000035';
const CLAIM_ID = '80000000-0000-4000-8000-000000000035';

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

const stakeholderProfile = {
  id: STAKEHOLDER_ID,
  role: 'stakeholder',
  name: 'Elena Reyes',
  organization_name: 'Cebu Relief Cooperative',
  municipality: 'Mandaue City',
  verification_status: 'verified',
  account_status: 'active',
  avatar_url: null,
};

const unrelatedUserProfile = {
  id: UNRELATED_USER_ID,
  role: 'buyer',
  name: 'Unrelated Observer',
  municipality: 'Cebu City',
  verification_status: 'verified',
  account_status: 'active',
  avatar_url: null,
};

const db = {
  profiles: [farmerProfile, buyerProfile, stakeholderProfile, unrelatedUserProfile],
  products: [],
  orders: [],
  order_delivery_events: [],
  donations: [],
  donation_claims: [],
  notifications: [],
};

let activeProfile = buyerProfile;
let notifSeq = 0;

function pushNotificationRow({ user_id, type, title, message, link }) {
  notifSeq += 1;
  const row = {
    id: `notif-035-${notifSeq}`,
    user_id,
    type,
    title,
    message,
    link,
    read: false,
    created_at: new Date(Date.UTC(2026, 11, 3, 9, 0, notifSeq)).toISOString(),
  };
  db.notifications.push(row);
  return row;
}

function createQuery(table) {
  const filters = [];
  let operation = 'select';
  let insertPayload = null;
  let updatePayload = null;

  const applyFilters = (rows) => rows.filter((row) => filters.every((fn) => fn(row)));

  const chain = {
    select() {
      if (!['insert', 'update'].includes(operation)) operation = 'select';
      return chain;
    },
    insert(payload) {
      operation = 'insert';
      insertPayload = payload;
      return chain;
    },
    update(payload) {
      operation = 'update';
      updatePayload = payload;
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
    order() {
      return chain;
    },
    maybeSingle() {
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows[0] || null, error: null });
    },
    single() {
      if (operation === 'insert' && table === 'notifications') {
        const saved = pushNotificationRow(insertPayload);
        return Promise.resolve({ data: { ...saved }, error: null });
      }
      if (operation === 'update') {
        const rows = applyFilters(db[table] || []);
        if (rows[0]) {
          Object.assign(rows[0], updatePayload);
          return Promise.resolve({ data: { ...rows[0] }, error: null });
        }
      }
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
  if (fnName === 'create_marketplace_order') {
    const product = db.products.find((p) => p.id === args.p_order.product_id);
    product.quantity -= Number(args.p_order.quantity);
    const savedOrder = {
      id: ORDER_ID,
      stock_state: 'reserved',
      ...args.p_order,
    };
    db.orders.push(savedOrder);
    return { data: { ...savedOrder }, error: null };
  }
  if (fnName === 'transition_marketplace_order') {
    const order = db.orders.find((o) => o.id === args.p_order);
    order.status = args.p_action;
    order.updated_at = new Date().toISOString();
    return { data: { ...order }, error: null };
  }
  if (fnName === 'claim_surplus_donation') {
    const donation = db.donations.find((d) => d.id === args.target_donation_id);
    const stakeholder = db.profiles.find((p) => p.id === args.actor_id);
    donation.available_quantity -= Number(args.requested_quantity);
    donation.claimed_quantity += Number(args.requested_quantity);
    const claim = {
      id: CLAIM_ID,
      donation_id: donation.id,
      stakeholder_id: stakeholder.id,
      stakeholder_name: stakeholder.organization_name || stakeholder.name,
      quantity: Number(args.requested_quantity),
      status: 'pending',
      pickup_status: 'requested',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    db.donation_claims.push(claim);
    pushNotificationRow({
      user_id: donation.farmer_id,
      type: 'donation',
      title: 'Donation claim received',
      message: `${claim.stakeholder_name} requested ${claim.quantity} ${donation.unit} of ${donation.product_name}.`,
      link: '/farmer-donations',
    });
    return { data: { ...claim }, error: null };
  }
  if (fnName === 'transition_surplus_donation_claim') {
    const claim = db.donation_claims.find((c) => c.id === args.target_claim_id);
    const donation = db.donations.find((d) => d.id === claim.donation_id);
    claim.status = args.action_name === 'schedule' ? 'scheduled' : args.action_name;
    claim.pickup_date = args.scheduled_date || null;
    claim.pickup_status = args.action_name === 'schedule' ? 'awaiting_pickup' : claim.pickup_status;
    claim.updated_at = new Date().toISOString();
    pushNotificationRow({
      user_id: claim.stakeholder_id,
      type: 'donation',
      title: 'Donation pickup scheduled',
      message: `${donation.farmer_name} approved and scheduled pickup for ${donation.product_name} on ${claim.pickup_date}.`,
      link: '/stakeholder-requests',
    });
    return { data: { ...claim }, error: null };
  }
  return { data: null, error: { message: `Unhandled RPC ${fnName}` } };
});

vi.mock('../../backend/src/lib/supabaseClient.js', () => ({
  supabaseAdmin: {
    from: (table) => createQuery(table),
    rpc: mockRpc,
  },
}));
vi.mock('../../backend/src/lib/webPushService.js', () => ({
  sendPushToUser: vi.fn(async () => {}),
}));
vi.mock('../../backend/src/lib/messageTraceability.js', () => ({
  linkProductConversationToOrder: vi.fn(async () => {}),
}));
vi.mock('../../backend/src/realtime/orderTracking.js', () => ({
  emitDonationTrackingUpdate: vi.fn(),
}));
vi.mock('../../backend/src/lib/checkoutQuote.js', () => ({
  buildCheckoutQuote: vi.fn(async (product, values) => {
    const subtotal = Number(product.price) * Number(values.quantity);
    const fee = 30;
    return {
      originMunicipality: product.location || 'Mandaue City',
      deliveryMunicipality: values.deliveryMunicipality || 'Mandaue City',
      unitPrice: Number(product.price),
      subtotal,
      total: subtotal + fee,
      estimate: { fee, distanceKm: 2.5, durationMinutes: 10, tierLabel: 'Same municipality' },
    };
  }),
}));

const {
  createOrder: createOrderController,
  updateOrderStatus: updateOrderStatusController,
} = await import('../../backend/src/controllers/orders.controller.js');
const {
  createDonationClaim: createDonationClaimController,
  transitionDonationClaim: transitionDonationClaimController,
} = await import('../../backend/src/controllers/donations.controller.js');
const {
  listMyNotifications: listMyNotificationsController,
  markRead: markReadController,
} = await import('../../backend/src/controllers/notifications.controller.js');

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
    post: vi.fn((path, body) => {
      if (path === '/orders') return invokeController(createOrderController, { body });
      const claimMatch = path.match(/^\/donations\/([^/]+)\/claims$/);
      if (claimMatch) return invokeController(createDonationClaimController, { params: { id: claimMatch[1] }, body });
      const transitionMatch = path.match(/^\/donations\/claims\/([^/]+)\/([^/]+)$/);
      if (transitionMatch) {
        return invokeController(transitionDonationClaimController, {
          params: { claimId: transitionMatch[1], action: transitionMatch[2] },
          body,
        });
      }
      throw new Error(`Unexpected POST ${path}`);
    }),
    patch: vi.fn((path, body) => {
      const orderStatusMatch = path.match(/^\/orders\/([^/]+)\/status$/);
      if (orderStatusMatch) {
        return invokeController(updateOrderStatusController, { params: { id: orderStatusMatch[1] }, body });
      }
      const notifReadMatch = path.match(/^\/notifications\/([^/]+)\/read$/);
      if (notifReadMatch) {
        return invokeController(markReadController, { params: { id: notifReadMatch[1] } });
      }
      throw new Error(`Unexpected PATCH ${path}`);
    }),
    get: vi.fn((path) => {
      if (path === '/notifications') return invokeController(listMyNotificationsController);
      throw new Error(`Unexpected GET ${path}`);
    }),
  },
}));

const { createOrder, updateOrderStatus } = await import('../../src/services/orderService.js');
const { requestDonation, scheduleDonationClaim } = await import('../../src/services/donationService.js');
const { getNotificationsForUser, markNotificationRead } = await import('../../src/services/notificationService.js');

describe('INT-035 – Transaction Notifications', () => {
  beforeEach(() => {
    notifSeq = 0;
    db.orders = [];
    db.order_delivery_events = [];
    db.donation_claims = [];
    db.notifications = [];
    db.products = [{
      id: PRODUCT_ID,
      farmer_id: FARMER_ID,
      name: 'Fresh Carrots',
      category: 'Vegetables',
      price: 80,
      cost_price: 55,
      quantity: 30,
      unit: 'kg',
      location: 'Mandaue City',
      selling_type: 'retail',
      status: 'active',
      expiration_date: '2027-06-30',
      image_url: 'https://storage.harvestlink.test/products/carrots.jpg',
    }];
    db.donations = [{
      id: DONATION_ID,
      product_id: PRODUCT_ID,
      product_name: 'Surplus Squash',
      unit: 'kg',
      quantity: 20,
      available_quantity: 20,
      claimed_quantity: 0,
      location: 'Mandaue City',
      farmer_id: FARMER_ID,
      farmer_name: farmerProfile.name,
      status: 'available',
      expiration_date: '2027-06-30',
      created_at: '2026-12-01T08:00:00.000Z',
    }];
    activeProfile = buyerProfile;
    mockRpc.mockClear();
  });

  it('Notifies only the appropriate recipients across order placement, donation claim, and farmer responses', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      // 1. Buyer places an order -> Farmer is notified
      activeProfile = buyerProfile;
      const order = await createOrder({
        productId: PRODUCT_ID,
        quantity: 4,
        paymentMethod: 'cod',
        deliveryMethod: 'farmer_delivery',
        deliveryMunicipality: 'Mandaue City',
      });
      expect(order.id).toBe(ORDER_ID);

      // 2. Stakeholder requests donation -> Farmer is notified
      activeProfile = stakeholderProfile;
      const claim = await requestDonation(DONATION_ID, 5);
      expect(claim.id).toBe(CLAIM_ID);

      activeProfile = farmerProfile;
      const farmerNotifications = await getNotificationsForUser();
      expect(farmerNotifications).toHaveLength(2);
      expect(farmerNotifications.every((n) => n.userId === FARMER_ID)).toBe(true);
      expect(farmerNotifications.some((n) => n.type === 'order' && n.title === 'New order received')).toBe(true);
      expect(farmerNotifications.some((n) => n.type === 'donation' && n.title === 'Donation claim received')).toBe(true);

      // 3. Farmer confirms order and approves/schedules donation claim
      const confirmedOrder = await updateOrderStatus(ORDER_ID, 'confirmed');
      expect(confirmedOrder.status).toBe('confirmed');

      const scheduledClaim = await scheduleDonationClaim(CLAIM_ID, '2026-12-10');
      expect(scheduledClaim.status).toBe('scheduled');

      // 4. Buyer receives only their order confirmation notification
      activeProfile = buyerProfile;
      const buyerNotifications = await getNotificationsForUser();
      expect(buyerNotifications).toHaveLength(1);
      expect(buyerNotifications[0].userId).toBe(BUYER_ID);
      expect(buyerNotifications[0].type).toBe('order');
      expect(buyerNotifications[0].title).toBe('Order confirmed');
      expect(buyerNotifications.some((n) => n.type === 'donation')).toBe(false);

      // 5. Stakeholder receives only their donation approval notification
      activeProfile = stakeholderProfile;
      const stakeholderNotifications = await getNotificationsForUser();
      expect(stakeholderNotifications).toHaveLength(1);
      expect(stakeholderNotifications[0].userId).toBe(STAKEHOLDER_ID);
      expect(stakeholderNotifications[0].type).toBe('donation');
      expect(stakeholderNotifications[0].title).toBe('Donation pickup scheduled');
      expect(stakeholderNotifications.some((n) => n.type === 'order')).toBe(false);

      // 6. Unrelated 4th user receives zero notifications and cannot mark another user's notification read
      activeProfile = unrelatedUserProfile;
      const unrelatedNotifications = await getNotificationsForUser();
      expect(unrelatedNotifications).toHaveLength(0);
      await expect(markNotificationRead(buyerNotifications[0].id)).rejects.toMatchObject({ status: 403 });

      actualResult = `Farmer received ${farmerNotifications.length} notifications (New order received, Donation claim received); Buyer received ${buyerNotifications.length} (Order confirmed); Stakeholder received ${stakeholderNotifications.length} (Donation pickup scheduled); Unrelated user received ${unrelatedNotifications.length} and cross-user markRead returned 403.`;
      result = 'Passed';
    } catch (error) {
      actualResult = error?.message || String(error);
      result = 'Failed';
      throw error;
    } finally {
      const durationMs = Math.round(performance.now() - startedAt);
      console.log([
        'Proponent: Jan Raymund Bugtai',
        'Module Name: Shared System Integration',
        'Unit Name: Transaction Notifications',
        'Test Case ID: INT-035',
        'Test Case Description: Buyer places an order and stakeholder requests donation; farmer responds.',
        'Expected Result: Supported events notify only the appropriate recipients without exposing other records.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
