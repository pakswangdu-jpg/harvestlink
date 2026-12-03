import { beforeEach, describe, expect, it, vi } from 'vitest';

const FARMER_ID = '10000000-0000-4000-8000-000000000022';
const STAKEHOLDER_ID = '20000000-0000-4000-8000-000000000022';
const PRODUCT_ID = '30000000-0000-4000-8000-000000000022';
const DONATION_ID = '40000000-0000-4000-8000-000000000022';
const HISTORICAL_CLAIM_ID = '50000000-0000-4000-8000-000000000022';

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
  products: [],
  donations: [],
  donation_claims: [],
};

let activeProfile = farmerProfile;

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
  if (fnName === 'withdraw_surplus_donation') {
    const actor = db.profiles.find((p) => p.id === args.actor_id);
    const donation = db.donations.find((d) => d.id === args.target_donation_id);
    if (!actor || actor.role !== 'farmer' || actor.account_status !== 'active') {
      return { data: null, error: { code: '42501', message: 'Only active farmer accounts can withdraw donations.' } };
    }
    if (!donation) return { data: null, error: { code: 'P0002', message: 'Donation was not found.' } };
    if (donation.farmer_id !== actor.id) {
      return { data: null, error: { code: '42501', message: "You cannot withdraw another farmer's donation." } };
    }
    if (!['available', 'requested', 'scheduled'].includes(donation.status)) {
      return { data: null, error: { code: '23514', message: 'This donation can no longer be withdrawn.' } };
    }
    const hasActiveClaims = db.donation_claims.some(
      (c) => c.donation_id === donation.id && ['pending', 'scheduled'].includes(c.status),
    );
    if (hasActiveClaims) {
      return { data: null, error: { code: '23514', message: 'Resolve the active donation claims before withdrawing this offer.' } };
    }
    const product = db.products.find((p) => p.id === donation.product_id);
    if (product && Number(donation.available_quantity) > 0) {
      product.quantity = Number(product.quantity) + Number(donation.available_quantity);
    }
    donation.status = 'cancelled';
    donation.requested_by_id = null;
    donation.requested_by_name = null;
    donation.updated_at = new Date().toISOString();
    return { data: { ...donation }, error: null };
  }
  if (fnName === 'claim_surplus_donation') {
    const donation = db.donations.find((d) => d.id === args.target_donation_id);
    if (!donation) return { data: null, error: { code: 'P0002', message: 'Donation was not found.' } };
    if (donation.status !== 'available' || Number(donation.available_quantity) <= 0) {
      return { data: null, error: { code: '23514', message: 'DONATION_NO_LONGER_AVAILABLE' } };
    }
    return { data: null, error: { code: '23514', message: 'Unexpected claim state' } };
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
  sendPushToUser: vi.fn(async () => ({ sent: 0 })),
}));
vi.mock('../../backend/src/realtime/orderTracking.js', () => ({
  emitDonationTrackingUpdate: vi.fn(),
}));

const {
  createDonationClaim: createDonationClaimController,
  listDonations: listDonationsController,
  updateDonation: updateDonationController,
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
      const actionMatch = path.match(/^\/donations\/([^/]+)\/([^/]+)$/);
      if (actionMatch) {
        return invokeController(updateDonationController, {
          params: { id: actionMatch[1], action: actionMatch[2] },
          body,
        });
      }
      throw new Error(`Unexpected POST ${path}`);
    }),
    get: vi.fn((path) => {
      const [base, qs = ''] = path.split('?');
      const query = Object.fromEntries(new URLSearchParams(qs).entries());
      if (base === '/donations') return invokeController(listDonationsController, { query });
      throw new Error(`Unexpected GET ${path}`);
    }),
  },
}));

const {
  cancelDonation,
  getAvailableDonations,
  getDonations,
  getDonationsForStakeholder,
  requestDonation,
} = await import('../../src/services/donationService.js');

describe('INT-022 – Donation Removal', () => {
  beforeEach(() => {
    db.products = [{
      id: PRODUCT_ID,
      farmer_id: FARMER_ID,
      name: 'Green Beans (Baguio Beans)',
      unit: 'kg',
      quantity: 10,
      status: 'active',
    }];
    db.donations = [{
      id: DONATION_ID,
      product_id: PRODUCT_ID,
      product_name: 'Green Beans (Baguio Beans)',
      unit: 'kg',
      quantity: 20,
      available_quantity: 12,
      claimed_quantity: 8,
      location: 'Balamban',
      description: 'Surplus green beans',
      image_url: 'https://storage.harvestlink.test/products/beans.jpg',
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
      id: HISTORICAL_CLAIM_ID,
      donation_id: DONATION_ID,
      stakeholder_id: STAKEHOLDER_ID,
      stakeholder_name: stakeholderProfile.organization_name,
      quantity: 8,
      status: 'completed',
      pickup_status: 'confirmed',
      pickup_date: '2026-12-02',
      confirmed_at: '2026-12-02T10:00:00.000Z',
      rated: false,
      created_at: '2026-12-01T09:00:00.000Z',
      updated_at: '2026-12-02T10:00:00.000Z',
    }];
    activeProfile = farmerProfile;
    mockRpc.mockClear();
  });

  it('Farmer removes an available surplus donation; it is unavailable for new requests while donation history is retained', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      activeProfile = farmerProfile;
      const withdrawn = await cancelDonation(DONATION_ID);
      expect(withdrawn.status).toBe('cancelled');
      expect(db.products[0].quantity).toBe(22);

      activeProfile = stakeholderProfile;
      const availableDonations = await getAvailableDonations();
      expect(availableDonations.find((d) => d.id === DONATION_ID)).toBeUndefined();

      await expect(requestDonation(DONATION_ID, 4)).rejects.toMatchObject({
        status: 409,
        code: 'DONATION_NO_LONGER_AVAILABLE',
      });

      const stakeholderHistory = await getDonationsForStakeholder(STAKEHOLDER_ID);
      const retainedForStakeholder = stakeholderHistory.find((d) => d.id === DONATION_ID);
      expect(retainedForStakeholder).toBeDefined();
      expect(retainedForStakeholder.status).toBe('cancelled');
      expect(retainedForStakeholder.myClaim?.id).toBe(HISTORICAL_CLAIM_ID);
      expect(retainedForStakeholder.myClaim?.status).toBe('completed');

      activeProfile = farmerProfile;
      const farmerHistory = await getDonations();
      const retainedForFarmer = farmerHistory.find((d) => d.id === DONATION_ID);
      expect(retainedForFarmer).toBeDefined();
      expect(retainedForFarmer.status).toBe('cancelled');
      expect(retainedForFarmer.claims?.some((c) => c.id === HISTORICAL_CLAIM_ID && c.status === 'completed')).toBe(true);

      actualResult = `Donation ${DONATION_ID} withdrawn (status="${withdrawn.status}"); Stakeholder available search returned ${availableDonations.length} matches, new request rejected with DONATION_NO_LONGER_AVAILABLE (409), and historical claim ${HISTORICAL_CLAIM_ID} (status="completed") remained accessible to both Farmer and Stakeholder.`;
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
        'Unit Name: Donation Removal',
        'Test Case ID: INT-022',
        'Test Case Description: Farmer removes an available surplus donation; stakeholder searches for it.',
        'Expected Result: Donation is unavailable for new requests while donation history is retained.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
