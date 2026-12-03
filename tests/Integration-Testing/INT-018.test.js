import { beforeEach, describe, expect, it, vi } from 'vitest';

const FARMER_ID = '10000000-0000-4000-8000-000000000018';
const STAKEHOLDER_ID = '20000000-0000-4000-8000-000000000018';
const PRODUCT_ID = '30000000-0000-4000-8000-000000000018';
const DONATION_ID = '40000000-0000-4000-8000-000000000018';
const CLAIM_ID = '50000000-0000-4000-8000-000000000018';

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

let activeProfile = farmerProfile;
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
  if (fnName === 'transition_surplus_donation_claim') {
    const actor = db.profiles.find((p) => p.id === args.actor_id);
    const claim = db.donation_claims.find((c) => c.id === args.target_claim_id);
    if (!claim) return { data: null, error: { code: 'P0002', message: 'Donation claim was not found.' } };
    const donation = db.donations.find((d) => d.id === claim.donation_id);
    if (args.action_name === 'schedule') {
      if (!actor || actor.role !== 'farmer' || donation.farmer_id !== actor.id || claim.status !== 'pending') {
        return { data: null, error: { code: '42501', message: 'Only the donating farmer can review this claim.' } };
      }
      claim.status = 'scheduled';
      claim.pickup_status = 'awaiting_pickup';
      claim.pickup_date = args.scheduled_date;
      claim.updated_at = new Date().toISOString();
      return { data: { ...claim }, error: null };
    }
    return { data: null, error: { code: '23514', message: 'Unknown donation claim action.' } };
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
  emitDonationTrackingUpdate: vi.fn((targetId, eventName, payload) => {
    trackingEvents.push({ targetId, eventName, payload });
  }),
}));

const {
  getDonation: getDonationController,
  listDonations: listDonationsController,
  transitionDonationClaim: transitionDonationClaimController,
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
      const match = path.match(/^\/donations\/claims\/([^/]+)\/([^/]+)$/);
      if (match) {
        return invokeController(transitionDonationClaimController, {
          params: { claimId: match[1], action: match[2] },
          body,
        });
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
  getDonationById,
  getDonations,
  getDonationsForStakeholder,
  scheduleDonationClaim,
} = await import('../../src/services/donationService.js');

describe('INT-018 – Donation Approval', () => {
  beforeEach(() => {
    trackingEvents.length = 0;
    db.donations = [{
      id: DONATION_ID,
      product_id: PRODUCT_ID,
      product_name: 'Red Squash',
      unit: 'kg',
      quantity: 20,
      available_quantity: 12,
      claimed_quantity: 8,
      location: 'Balamban',
      description: 'Fresh surplus harvest squash',
      image_url: 'https://storage.harvestlink.test/products/squash.jpg',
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
      status: 'pending',
      pickup_status: 'requested',
      pickup_date: null,
      rated: false,
      created_at: '2026-12-01T09:00:00.000Z',
      updated_at: '2026-12-01T09:00:00.000Z',
    }];
    activeProfile = farmerProfile;
    mockRpc.mockClear();
  });

  it('Farmer approves a pending donation request and both Farmer and Stakeholder views show approved (scheduled) status', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      activeProfile = farmerProfile;
      const pickupDate = '2027-06-25';
      const approved = await scheduleDonationClaim(CLAIM_ID, pickupDate);
      expect(approved.status).toBe('scheduled');
      expect(approved.pickupStatus).toBe('awaiting_pickup');
      expect(approved.pickupDate).toBe(pickupDate);

      const farmerDonations = await getDonations();
      const farmerClaim = farmerDonations.find((d) => d.id === DONATION_ID)?.claims?.find((c) => c.id === CLAIM_ID);

      activeProfile = stakeholderProfile;
      const stakeholderDonations = await getDonationsForStakeholder(STAKEHOLDER_ID);
      const stakeholderClaim = stakeholderDonations.find((d) => d.id === DONATION_ID)?.myClaim;
      const stakeholderDetail = await getDonationById(DONATION_ID);

      expect(farmerClaim?.status).toBe('scheduled');
      expect(farmerClaim?.pickupDate).toBe(pickupDate);
      expect(stakeholderClaim?.status).toBe('scheduled');
      expect(stakeholderClaim?.pickupDate).toBe(pickupDate);
      expect(stakeholderDetail.myClaim?.status).toBe('scheduled');
      expect(trackingEvents.some((evt) => evt.targetId === CLAIM_ID && evt.eventName === 'donation-status-update')).toBe(true);

      actualResult = `Claim ${CLAIM_ID} approved by Farmer with pickupDate="${pickupDate}"; Farmer view status="${farmerClaim.status}", Stakeholder view status="${stakeholderClaim.status}" (pickupStatus="${stakeholderClaim.pickupStatus}").`;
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
        'Unit Name: Donation Approval',
        'Test Case ID: INT-018',
        'Test Case Description: Farmer approves a pending donation request.',
        'Expected Result: Both accounts display the corresponding approved status.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
