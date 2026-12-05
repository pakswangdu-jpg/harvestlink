import { beforeEach, describe, expect, it, vi } from 'vitest';

const FARMER_ID = '10000000-0000-4000-8000-000000000016';
const STAKEHOLDER_ID = '20000000-0000-4000-8000-000000000016';
const PRODUCT_ID = '30000000-0000-4000-8000-000000000016';
const DONATION_ID = '40000000-0000-4000-8000-000000000016';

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
  if (fnName === 'create_surplus_donation' || fnName === 'create_surplus_donation_with_quantity') {
    const actor = db.profiles.find((p) => p.id === args.actor_id);
    const product = db.products.find((p) => p.id === args.source_product_id);
    if (!actor || actor.role !== 'farmer') {
      return { data: null, error: { code: '42501', message: 'Only verified farmers can publish donations.' } };
    }
    if (!product || product.farmer_id !== actor.id) {
      return { data: null, error: { code: 'P0002', message: 'Product was not found.' } };
    }
    const qty = args.p_quantity != null ? Number(args.p_quantity) : Number(product.quantity);
    if (qty > Number(product.quantity)) {
      return { data: null, error: { code: '23514', message: 'Donation quantity exceeds product stock.' } };
    }
    product.quantity = Number(product.quantity) - qty;
    const now = new Date().toISOString();
    const donation = {
      id: DONATION_ID,
      product_id: product.id,
      product_name: product.name,
      unit: product.unit,
      quantity: qty,
      available_quantity: qty,
      claimed_quantity: 0,
      location: product.location,
      description: product.description,
      image_url: product.image_url,
      image_urls: product.image_urls || [product.image_url],
      expiration_date: args.p_expiration_at.slice(0, 10),
      expiration_at: args.p_expiration_at,
      farmer_id: actor.id,
      farmer_name: actor.farm_name || actor.name,
      status: 'available',
      pickup_status: 'none',
      requested_by_id: null,
      requested_by_name: null,
      pickup_date: null,
      rated: false,
      created_at: now,
      updated_at: now,
    };
    db.donations.push(donation);
    return { data: { ...donation }, error: null };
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
  createDonation: createDonationController,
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
      if (path === '/donations') return invokeController(createDonationController, { body });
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

const { createDonation, getAvailableDonations, getDonations } = await import('../../src/services/donationService.js');

describe('INT-016 – Surplus Donation Listing', () => {
  beforeEach(() => {
    db.donations = [];
    db.donation_claims = [];
    db.products = [{
      id: PRODUCT_ID,
      farmer_id: FARMER_ID,
      name: 'Organic Highland Cabbage (Cabbage)',
      unit: 'kg',
      quantity: 30,
      location: 'B. Ceniza St., Mantuyong, Mandaue City',
      description: 'Freshly harvested surplus organic highland cabbage',
      image_url: 'https://storage.harvestlink.test/products/cabbage.jpg',
      image_urls: ['https://storage.harvestlink.test/products/cabbage.jpg'],
      status: 'active',
    }];
    activeProfile = farmerProfile;
    mockRpc.mockClear();
  });

  it('Farmer publishes a surplus donation and Stakeholder sees it in available donations with matching details', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      activeProfile = farmerProfile;
      const expirationAt = '2027-06-30T10:00:00.000Z';
      const published = await createDonation({ id: PRODUCT_ID }, expirationAt, 20);

      activeProfile = stakeholderProfile;
      const availableDonations = await getAvailableDonations();
      const allVisibleDonations = await getDonations();

      expect(availableDonations).toHaveLength(1);
      expect(allVisibleDonations).toHaveLength(1);
      const found = availableDonations[0];
      expect(found.id).toBe(published.id);
      expect(found.productId).toBe(PRODUCT_ID);
      expect(found.productName).toBe('Organic Highland Cabbage (Cabbage)');
      expect(found.quantity).toBe(20);
      expect(found.availableQuantity).toBe(20);
      expect(found.unit).toBe('kg');
      expect(found.location).toBe('B. Ceniza St., Mantuyong, Mandaue City');
      expect(found.farmerId).toBe(FARMER_ID);
      expect(found.farmerName).toBe('Cebu Upland Harvest Farm');
      expect(found.status).toBe('available');

      actualResult = `Published surplus donation "${published.productName}" (${published.id}); Stakeholder available donations returned 1 match with quantity ${found.availableQuantity} ${found.unit}, location "${found.location}", and farmer "${found.farmerName}" (${found.farmerId}).`;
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
        'Unit Name: Surplus Donation Listing',
        'Test Case ID: INT-016',
        'Test Case Description: Farmer publishes a surplus donation; stakeholder opens available donations.',
        'Expected Result: Donation appears with matching product, quantity, location, and farmer details.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
