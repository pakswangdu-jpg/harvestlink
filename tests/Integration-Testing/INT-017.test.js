import { beforeEach, describe, expect, it, vi } from 'vitest';

const FARMER_ID = '10000000-0000-4000-8000-000000000017';
const STAKEHOLDER_ID = '20000000-0000-4000-8000-000000000017';
const PRODUCT_ID = '30000000-0000-4000-8000-000000000017';
const DONATION_ID = '40000000-0000-4000-8000-000000000017';
const CLAIM_ID = '50000000-0000-4000-8000-000000000017';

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
const pushNotifications = [];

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
      const clauses = splitOrClauses(expr);
      filters.push((row) => clauses.some((clause) => matchesOrClause(row, clause)));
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
  if (fnName === 'expire_donations') {
    return { data: null, error: null };
  }
  if (fnName === 'claim_surplus_donation') {
    const actor = db.profiles.find((p) => p.id === args.actor_id);
    if (!actor || actor.role !== 'stakeholder' || actor.verification_status !== 'verified' || actor.account_status !== 'active') {
      return { data: null, error: { code: '42501', message: 'Your active, verified organization is required to claim donations.' } };
    }
    const donation = db.donations.find((d) => d.id === args.target_donation_id);
    if (!donation) return { data: null, error: { code: 'P0002', message: 'Donation was not found.' } };
    if (donation.status !== 'available' || Number(donation.available_quantity) <= 0) {
      return { data: null, error: { code: '23514', message: 'DONATION_NO_LONGER_AVAILABLE' } };
    }
    const requestedQty = Number(args.requested_quantity);
    if (requestedQty > Number(donation.available_quantity)) {
      return { data: null, error: { code: '23514', message: 'INSUFFICIENT_DONATION_STOCK' } };
    }
    const duplicate = db.donation_claims.some(
      (c) => c.donation_id === donation.id && c.stakeholder_id === actor.id && ['pending', 'scheduled'].includes(c.status),
    );
    if (duplicate) {
      return { data: null, error: { code: '23505', message: 'DUPLICATE_DONATION_CLAIM' } };
    }

    donation.available_quantity = Number(donation.available_quantity) - requestedQty;
    donation.claimed_quantity = Number(donation.claimed_quantity || 0) + requestedQty;
    donation.status = donation.available_quantity <= 0 ? 'fully_claimed' : 'available';
    const now = new Date().toISOString();
    donation.updated_at = now;

    const claim = {
      id: CLAIM_ID,
      donation_id: donation.id,
      stakeholder_id: actor.id,
      stakeholder_name: actor.organization_name || actor.name,
      quantity: requestedQty,
      status: 'pending',
      pickup_status: 'requested',
      pickup_date: null,
      claim_key: args.p_claim_key || null,
      rated: false,
      created_at: now,
      updated_at: now,
    };
    db.donation_claims.push(claim);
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
  sendPushToUser: vi.fn(async (userId, payload) => {
    pushNotifications.push({ userId, ...payload });
    return { sent: 1 };
  }),
}));
vi.mock('../../backend/src/realtime/orderTracking.js', () => ({
  emitDonationTrackingUpdate: vi.fn(),
}));

const {
  createDonationClaim: createDonationClaimController,
  getDonation: getDonationController,
  listDonations: listDonationsController,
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
      const claimMatch = path.match(/^\/donations\/([^/]+)\/claims$/);
      if (claimMatch) {
        return invokeController(createDonationClaimController, { params: { id: claimMatch[1] }, body });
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

const { getDonationById, getDonations, requestDonation } = await import('../../src/services/donationService.js');

describe('INT-017 – Donation Request', () => {
  beforeEach(() => {
    pushNotifications.length = 0;
    db.donation_claims = [];
    db.donations = [{
      id: DONATION_ID,
      product_id: PRODUCT_ID,
      product_name: 'Organic Highland Cabbage (Cabbage)',
      unit: 'kg',
      quantity: 20,
      available_quantity: 20,
      claimed_quantity: 0,
      location: 'B. Ceniza St., Mantuyong, Mandaue City',
      description: 'Freshly harvested surplus organic highland cabbage',
      image_url: 'https://storage.harvestlink.test/products/cabbage.jpg',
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
    activeProfile = stakeholderProfile;
    mockRpc.mockClear();
  });

  it('Stakeholder submits a donation request and Farmer receives it linked to the correct stakeholder and donation', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      activeProfile = stakeholderProfile;
      const submitted = await requestDonation(DONATION_ID, 8, 'claim-key-017');

      expect(submitted.id).toBe(CLAIM_ID);
      expect(submitted.donationId).toBe(DONATION_ID);
      expect(submitted.stakeholderId).toBe(STAKEHOLDER_ID);
      expect(submitted.stakeholderName).toBe('Cebu Community Food Bank');
      expect(submitted.quantity).toBe(8);
      expect(submitted.status).toBe('pending');

      activeProfile = farmerProfile;
      const farmerDonations = await getDonations();
      const farmerDonation = farmerDonations.find((entry) => entry.id === DONATION_ID);
      const farmerDetail = await getDonationById(DONATION_ID);

      expect(farmerDonation).toBeDefined();
      expect(farmerDonation.productName).toBe('Organic Highland Cabbage (Cabbage)');
      expect(farmerDonation.location).toBe('B. Ceniza St., Mantuyong, Mandaue City');
      expect(farmerDonation.claims).toHaveLength(1);
      expect(farmerDetail.claims).toHaveLength(1);
      const receivedRequest = farmerDetail.claims[0];
      expect(receivedRequest.id).toBe(CLAIM_ID);
      expect(receivedRequest.donationId).toBe(DONATION_ID);
      expect(receivedRequest.stakeholderId).toBe(STAKEHOLDER_ID);
      expect(receivedRequest.stakeholderName).toBe('Cebu Community Food Bank');
      expect(receivedRequest.quantity).toBe(8);
      expect(receivedRequest.status).toBe('pending');
      expect(receivedRequest.pickupStatus).toBe('requested');

      actualResult = `Stakeholder "${receivedRequest.stakeholderName}" (${receivedRequest.stakeholderId}) submitted claim ${receivedRequest.id} for ${receivedRequest.quantity} kg of "${farmerDonation.productName}" (20 kg total at "${farmerDonation.location}", donation ${receivedRequest.donationId}); Farmer view shows status="${receivedRequest.status}" and pickupStatus="${receivedRequest.pickupStatus}".`;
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
        'Unit Name: Donation Request',
        'Test Case ID: INT-017',
        'Test Case Description: Stakeholder submits a request for a farmer\'s posted surplus donation.',
        'Expected Result: Farmer receives the request linked to the correct stakeholder and donation.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
