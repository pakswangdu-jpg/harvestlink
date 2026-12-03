import { beforeEach, describe, expect, it, vi } from 'vitest';

const FARMER_ID = '10000000-0000-4000-8000-000000000021';
const STAKEHOLDER_ID = '20000000-0000-4000-8000-000000000021';
const PRODUCT_ID = '30000000-0000-4000-8000-000000000021';
const DONATION_ID = '40000000-0000-4000-8000-000000000021';
const CLAIM_ID = '50000000-0000-4000-8000-000000000021';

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
    const donation = db.donations.find((d) => d.id === args.target_donation_id);
    if (!donation) return { data: null, error: { code: 'P0002', message: 'Donation was not found.' } };
    if (args.p_claim_key) {
      const existing = db.donation_claims.find(
        (c) => c.stakeholder_id === actor.id && c.claim_key === args.p_claim_key,
      );
      if (existing) return { data: { ...existing }, error: null };
    }
    const duplicate = db.donation_claims.some(
      (c) => c.donation_id === donation.id && c.stakeholder_id === actor.id && ['pending', 'scheduled'].includes(c.status),
    );
    if (duplicate) {
      return { data: null, error: { code: '23505', message: 'DUPLICATE_DONATION_CLAIM' } };
    }
    const qty = Number(args.requested_quantity);
    if (qty > Number(donation.available_quantity)) {
      return { data: null, error: { code: '23514', message: 'INSUFFICIENT_DONATION_STOCK' } };
    }
    donation.available_quantity = Number(donation.available_quantity) - qty;
    donation.claimed_quantity = Number(donation.claimed_quantity || 0) + qty;
    donation.status = donation.available_quantity <= 0 ? 'fully_claimed' : 'available';
    const now = new Date().toISOString();
    donation.updated_at = now;
    const claim = {
      id: CLAIM_ID,
      donation_id: donation.id,
      stakeholder_id: actor.id,
      stakeholder_name: actor.organization_name || actor.name,
      quantity: qty,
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
  emitDonationTrackingUpdate: vi.fn(),
}));

const {
  createDonationClaim: createDonationClaimController,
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
      const claimCreateMatch = path.match(/^\/donations\/([^/]+)\/claims$/);
      if (claimCreateMatch) {
        return invokeController(createDonationClaimController, { params: { id: claimCreateMatch[1] }, body });
      }
      const claimActionMatch = path.match(/^\/donations\/claims\/([^/]+)\/([^/]+)$/);
      if (claimActionMatch) {
        return invokeController(transitionDonationClaimController, {
          params: { claimId: claimActionMatch[1], action: claimActionMatch[2] },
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
  requestDonation,
  scheduleDonationClaim,
} = await import('../../src/services/donationService.js');

describe('INT-021 – Surplus Inventory Management', () => {
  beforeEach(() => {
    db.donation_claims = [];
    db.donations = [{
      id: DONATION_ID,
      product_id: PRODUCT_ID,
      product_name: 'Carrots',
      unit: 'kg',
      quantity: 20,
      available_quantity: 20,
      claimed_quantity: 0,
      location: 'Dalaguete',
      description: '20 kg highland surplus carrots',
      image_url: 'https://storage.harvestlink.test/products/carrots.jpg',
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

  it('Deducts 5 kg from 20 kg surplus leaving 15 kg and prevents double allocation on repeated claim or approval', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      activeProfile = stakeholderProfile;
      const claim = await requestDonation(DONATION_ID, 5, 'claim-key-021');
      expect(claim.quantity).toBe(5);
      expect(claim.status).toBe('pending');

      const afterClaim = await getDonationById(DONATION_ID);
      expect(afterClaim.availableQuantity).toBe(15);
      expect(afterClaim.claimedQuantity).toBe(5);

      // Idempotent replay with the same claim key does not double-deduct
      const replayedClaim = await requestDonation(DONATION_ID, 5, 'claim-key-021');
      expect(replayedClaim.id).toBe(claim.id);

      activeProfile = farmerProfile;
      const approved = await scheduleDonationClaim(claim.id, '2027-06-25');
      expect(approved.status).toBe('scheduled');

      const afterApproval = await getDonationById(DONATION_ID);
      expect(afterApproval.availableQuantity).toBe(15);
      expect(afterApproval.claimedQuantity).toBe(5);

      // Repeated approval attempt is rejected and does not double-deduct
      await expect(scheduleDonationClaim(claim.id, '2027-06-25')).rejects.toThrow(
        'Only the donating farmer can review this claim.',
      );

      const finalDonation = await getDonationById(DONATION_ID);
      expect(finalDonation.availableQuantity).toBe(15);
      expect(finalDonation.claimedQuantity).toBe(5);
      expect(finalDonation.quantity).toBe(20);

      actualResult = `20 kg surplus had 5 kg claimed and approved; remaining availableQuantity=${finalDonation.availableQuantity} kg (claimedQuantity=${finalDonation.claimedQuantity} kg). Idempotent replay and repeated approval did not double-deduct.`;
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
        'Unit Name: Surplus Inventory Management',
        'Test Case ID: INT-021',
        'Test Case Description: Stakeholder requests 5 kg from a 20 kg surplus; farmer approves.',
        'Expected Result: 15 kg remains after the deduction stage. No double allocation occurs.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
