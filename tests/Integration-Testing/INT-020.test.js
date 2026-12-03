import { beforeEach, describe, expect, it, vi } from 'vitest';

const FARMER_ID = '10000000-0000-4000-8000-000000000020';
const STAKEHOLDER_ID = '20000000-0000-4000-8000-000000000020';
const PRODUCT_ID = '30000000-0000-4000-8000-000000000020';
const DONATION_ID = '40000000-0000-4000-8000-000000000020';
const CLAIM_ID = '50000000-0000-4000-8000-000000000020';

const farmerProfile = {
  id: FARMER_ID,
  role: 'farmer',
  name: 'Pedro Reyes',
  farm_name: 'Cebu Upland Harvest Farm',
  municipality: 'Balamban',
  verification_status: 'verified',
  account_status: 'active',
};

const stakeholderProfile = {
  id: STAKEHOLDER_ID,
  role: 'stakeholder',
  name: 'Cebu Community Food Bank',
  organization_name: 'Cebu Community Food Bank',
  municipality: 'Cebu City',
  verification_status: 'verified',
  account_status: 'active',
};

const db = {
  profiles: [farmerProfile, stakeholderProfile],
  donations: [],
  donation_claims: [],
};

let activeProfile = stakeholderProfile;
const notifications = [];
const trackingEvents = [];

function splitOrClauses(expr) {
  const parts = [];
  let current = '';
  let depth = 0;
  for (const ch of String(expr || '')) {
    if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function matchesOrClause(row, clause) {
  const inMatch = /^([^.]+)\.in\.\((.*)\)$/.exec(clause);
  if (inMatch) {
    const [, col, list] = inMatch;
    const values = list.split(',').map((v) => v.trim()).filter(Boolean);
    return values.includes(String(row[col]));
  }
  const [col, op, ...rest] = clause.split('.');
  const val = rest.join('.');
  if (op === 'eq') return String(row[col]) === val;
  if (op === 'is' && val === 'null') return row[col] == null;
  if (op === 'gte') return row[col] != null && String(row[col]) >= val;
  return true;
}

function createQuery(table) {
  const filters = [];
  let operation = 'select';
  let updatePayload = null;

  const applyFilters = (rows) => rows.filter((row) => filters.every((fn) => fn(row)));

  const execute = () => {
    const rows = applyFilters(db[table] || []);
    if (operation === 'update') {
      const updated = rows.map((row) => {
        Object.assign(row, updatePayload);
        return { ...row };
      });
      return updated;
    }
    return rows;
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
      const clauses = splitOrClauses(expr);
      filters.push((row) => clauses.some((clause) => matchesOrClause(row, clause)));
      return chain;
    },
    order() {
      return chain;
    },
    maybeSingle() {
      const rows = execute();
      return Promise.resolve({ data: rows[0] || null, error: null });
    },
    single() {
      const rows = execute();
      return Promise.resolve({ data: rows[0] || null, error: rows[0] ? null : { message: 'Not found' } });
    },
    then(resolve, reject) {
      const rows = execute();
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
    },
  };
  return chain;
}

const mockRpc = vi.fn(async (fnName, args) => {
  if (fnName === 'expire_donations') {
    return { data: null, error: null };
  }
  if (fnName === 'confirm_surplus_donation_handover') {
    const actor = db.profiles.find((p) => p.id === args.actor_id);
    const claim = db.donation_claims.find((c) => c.id === args.target_claim_id);
    const donation = db.donations.find((d) => d.id === (claim ? claim.donation_id : args.target_donation_id));
    if (!actor || actor.role !== 'farmer' || !donation || donation.farmer_id !== actor.id) {
      return { data: null, error: { code: '42501', message: 'Only the donating farmer can confirm donation handover.' } };
    }
    if (!claim) return { data: null, error: { code: 'P0002', message: 'Donation claim was not found.' } };
    if (claim.status !== 'scheduled') {
      return { data: null, error: { code: '23514', message: 'Only accepted and scheduled donations can be confirmed.' } };
    }
    if (!claim.arrival_notified_at) {
      return { data: null, error: { code: '23514', message: 'The Stakeholder must poke the farmer to request handover confirmation first.' } };
    }
    const confirmedAt = new Date().toISOString();
    claim.status = 'completed';
    claim.pickup_status = 'confirmed';
    claim.confirmed_at = confirmedAt;
    claim.updated_at = confirmedAt;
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
vi.mock('../../backend/src/lib/notify.js', () => ({
  createNotification: vi.fn(async (payload) => {
    notifications.push(payload);
    return payload;
  }),
}));
vi.mock('../../backend/src/lib/webPushService.js', () => ({
  sendPushToUser: vi.fn(async () => ({ sent: 0 })),
}));
vi.mock('../../backend/src/realtime/orderTracking.js', () => ({
  emitDonationTrackingUpdate: vi.fn((targetId, eventName, payload) => {
    trackingEvents.push({ targetId, eventName, payload });
  }),
}));

const {
  confirmDonationHandover: confirmDonationHandoverController,
  getDonation: getDonationController,
  listDonations: listDonationsController,
  notifyFarmerOfDonationArrival: notifyFarmerOfDonationArrivalController,
} = await import('../../backend/src/controllers/donations.controller.js');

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
      const arrivalMatch = path.match(/^\/donations\/claims\/([^/]+)\/notify-arrival$/);
      if (arrivalMatch) {
        return invokeController(notifyFarmerOfDonationArrivalController, { params: { claimId: arrivalMatch[1] }, body });
      }
      const handoverMatch = path.match(/^\/donations\/claims\/([^/]+)\/confirm-handover$/);
      if (handoverMatch) {
        return invokeController(confirmDonationHandoverController, { params: { claimId: handoverMatch[1] }, body });
      }
      throw new Error(`Unexpected POST ${path}`);
    }),
    get: vi.fn((path) => {
      const [base, qs = ''] = path.split('?');
      const query = Object.fromEntries(new URLSearchParams(qs).entries());
      if (base === '/donations') return invokeController(listDonationsController, { query });
      const detailMatch = base.match(/^\/donations\/([^/]+)$/);
      if (detailMatch) return invokeController(getDonationController, { params: { id: detailMatch[1] } });
      throw new Error(`Unexpected GET ${path}`);
    }),
  },
}));

const {
  confirmDonationHandover,
  getDonationById,
  getDonations,
  getDonationsForStakeholder,
  notifyFarmerOfDonationArrival,
} = await import('../../src/services/donationService.js');

describe('INT-020 – Donation Completion', () => {
  beforeEach(() => {
    notifications.length = 0;
    trackingEvents.length = 0;
    db.donations = [{
      id: DONATION_ID,
      product_id: PRODUCT_ID,
      product_name: 'Bitter Gourd (Ampalaya)',
      unit: 'kg',
      quantity: 12,
      available_quantity: 4,
      claimed_quantity: 8,
      location: 'Balamban',
      description: 'Surplus highland ampalaya',
      image_url: 'https://storage.harvestlink.test/products/ampalaya.jpg',
      expiration_date: '2027-06-30',
      expiration_at: '2027-06-30T10:00:00.000Z',
      farmer_id: FARMER_ID,
      farmer_name: farmerProfile.farm_name,
      status: 'available',
      pickup_status: 'none',
      requested_by_id: null,
      requested_by_name: null,
      pickup_date: null,
      rated: false,
      created_at: '2026-12-01T08:00:00.000Z',
      updated_at: '2026-12-01T08:00:00.000Z',
    }];
    db.donation_claims = [{
      id: CLAIM_ID,
      donation_id: DONATION_ID,
      stakeholder_id: STAKEHOLDER_ID,
      stakeholder_name: stakeholderProfile.organization_name,
      quantity: 8,
      status: 'scheduled',
      pickup_status: 'awaiting_pickup',
      pickup_date: '2027-06-25',
      arrival_notified_at: null,
      confirmed_at: null,
      rated: false,
      created_at: '2026-12-01T09:00:00.000Z',
      updated_at: '2026-12-01T09:30:00.000Z',
    }];
    activeProfile = stakeholderProfile;
    mockRpc.mockClear();
  });

  it('Stakeholder notifies arrival and Farmer confirms handover so both records display matching completed donation details', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      activeProfile = stakeholderProfile;
      const arrivalNotice = await notifyFarmerOfDonationArrival(DONATION_ID, CLAIM_ID);
      expect(arrivalNotice.notified).toBe(true);
      expect(notifications.some((n) => n.userId === FARMER_ID && n.type === 'donation')).toBe(true);

      activeProfile = farmerProfile;
      const completed = await confirmDonationHandover(DONATION_ID, CLAIM_ID);
      expect(completed.status).toBe('completed');
      expect(completed.pickupStatus).toBe('confirmed');
      expect(completed.confirmedAt).toBeTruthy();

      const farmerDonations = await getDonations();
      const farmerClaim = farmerDonations.find((d) => d.id === DONATION_ID)?.claims?.find((c) => c.id === CLAIM_ID);

      activeProfile = stakeholderProfile;
      const stakeholderDonations = await getDonationsForStakeholder(STAKEHOLDER_ID);
      const stakeholderClaim = stakeholderDonations.find((d) => d.id === DONATION_ID)?.myClaim;
      const stakeholderDetail = await getDonationById(DONATION_ID);

      expect(farmerClaim).toBeDefined();
      expect(stakeholderClaim).toBeDefined();
      expect(farmerClaim.status).toBe('completed');
      expect(stakeholderClaim.status).toBe('completed');
      expect(stakeholderDetail.myClaim.status).toBe('completed');
      expect(farmerClaim.pickupStatus).toBe('confirmed');
      expect(stakeholderClaim.pickupStatus).toBe('confirmed');
      expect(farmerClaim.donationId).toBe(DONATION_ID);
      expect(stakeholderClaim.donationId).toBe(DONATION_ID);
      expect(farmerClaim.quantity).toBe(8);
      expect(stakeholderClaim.quantity).toBe(8);

      actualResult = `Handover confirmed for claim ${CLAIM_ID} (donation ${DONATION_ID}, ${farmerClaim.quantity} kg); Farmer view status="${farmerClaim.status}" (pickupStatus="${farmerClaim.pickupStatus}"), Stakeholder view status="${stakeholderClaim.status}" (pickupStatus="${stakeholderClaim.pickupStatus}").`;
      result = 'Passed';
    } catch (error) {
      actualResult = error?.message || String(error);
      result = 'Failed';
      throw error;
    } finally {
      const durationMs = Math.round(performance.now() - startedAt);
      console.log([
        'Proponent: Chad Cyril Lagada',
        'Module Name: Farmer–Stakeholder Integration',
        'Unit Name: Donation Completion',
        'Test Case ID: INT-020',
        'Test Case Description: Authorized user completes an approved donation after handover.',
        'Expected Result: Farmer and stakeholder records display matching completed donation details.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
