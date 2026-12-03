import { beforeEach, describe, expect, it, vi } from 'vitest';

const ADMIN_ID = '90000000-0000-4000-8000-000000000028';

const adminProfile = {
  id: ADMIN_ID,
  role: 'admin',
  name: 'Admin Reviewer',
  email: 'admin@harvestlink.test',
  account_status: 'active',
  verification_status: null,
  created_at: '2026-01-01T00:00:00.000Z',
};

const db = {
  profiles: [],
  pending_registrations: [],
  ratings: [],
};

const capturedCodes = new Map();
let userSeq = 0;
let activeProfile = adminProfile;
let signedInEmail = null;

function parseOrClause(expr) {
  const parts = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < expr.length; i += 1) {
    const ch = expr[i];
    if (ch === '"' && expr[i - 1] !== '\\') inQuotes = !inQuotes;
    if (ch === ',' && !inQuotes) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current) parts.push(current);
  return parts.map((part) => {
    const firstDot = part.indexOf('.');
    const secondDot = part.indexOf('.', firstDot + 1);
    const col = part.slice(0, firstDot);
    const op = part.slice(firstDot + 1, secondDot);
    let val = part.slice(secondDot + 1);
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1).replace(/\\"/g, '"');
    return { col, op, val };
  });
}

function createQuery(table) {
  const filters = [];
  let operation = 'select';
  let insertPayload = null;
  let updatePayload = null;
  let selectOpts = {};
  let rangeBounds = null;

  const applyFilters = (rows) => rows.filter((row) => filters.every((fn) => fn(row)));

  const chain = {
    select(_cols = '*', opts = {}) {
      selectOpts = opts || {};
      if (operation !== 'insert' && operation !== 'update' && operation !== 'delete') operation = 'select';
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
    delete() {
      operation = 'delete';
      return chain;
    },
    eq(column, value) {
      filters.push((row) => row[column] === value);
      return chain;
    },
    neq(column, value) {
      filters.push((row) => row[column] !== value);
      return chain;
    },
    in(column, values) {
      filters.push((row) => values.includes(row[column]));
      return chain;
    },
    filter(path, op, value) {
      if (path === 'data->>contactNumber' && op === 'eq') {
        filters.push((row) => row.data?.contactNumber === value);
      }
      return chain;
    },
    or(expr) {
      const clauses = parseOrClause(String(expr || ''));
      filters.push((row) => clauses.some(({ col, op, val }) => {
        if (op === 'ilike') {
          const needle = val.replace(/^%|%$/g, '').replace(/\\([%_*])/g, '$1').toLowerCase();
          return String(row[col] || '').toLowerCase().includes(needle);
        }
        if (op === 'eq') return row[col] === val;
        return false;
      }));
      return chain;
    },
    order() {
      return chain;
    },
    range(from, to) {
      rangeBounds = [from, to];
      return chain;
    },
    maybeSingle() {
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows[0] ? { ...rows[0] } : null, error: null });
    },
    single() {
      if (operation === 'insert') {
        const now = new Date().toISOString();
        const saved = {
          account_status: 'active',
          verification_status: null,
          created_at: now,
          updated_at: now,
          ...insertPayload,
        };
        db[table].push(saved);
        return Promise.resolve({ data: { ...saved }, error: null });
      }
      if (operation === 'update') {
        const rows = applyFilters(db[table] || []);
        if (!rows.length) return Promise.resolve({ data: null, error: { message: 'Not found' } });
        Object.assign(rows[0], updatePayload);
        return Promise.resolve({ data: { ...rows[0] }, error: null });
      }
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows[0] ? { ...rows[0] } : null, error: rows[0] ? null : { message: 'Not found' } });
    },
    then(resolve, reject) {
      if (operation === 'delete') {
        const toKeep = (db[table] || []).filter((row) => !filters.every((fn) => fn(row)));
        db[table] = toKeep;
        return Promise.resolve({ data: null, error: null }).then(resolve, reject);
      }
      if (operation === 'update') {
        const rows = applyFilters(db[table] || []);
        rows.forEach((row) => Object.assign(row, updatePayload));
        return Promise.resolve({ data: rows.map((r) => ({ ...r })), error: null }).then(resolve, reject);
      }
      const filtered = applyFilters(db[table] || []);
      const totalCount = filtered.length;
      const sliced = rangeBounds ? filtered.slice(rangeBounds[0], rangeBounds[1] + 1) : filtered;
      const result = {
        data: selectOpts.head ? null : sliced.map((r) => ({ ...r })),
        error: null,
        count: selectOpts.count === 'exact' ? totalCount : undefined,
      };
      return Promise.resolve(result).then(resolve, reject);
    },
  };
  return chain;
}

const mockRpc = vi.fn(async (fnName, args) => {
  if (fnName === 'manage_admin_account') {
    const target = db.profiles.find((p) => p.id === args.p_user);
    if (!target) return { data: null, error: { code: 'P0002', message: 'Account was not found.' } };
    if (args.p_kind === 'verification') {
      target.verification_status = args.p_status;
      target.verified_at = args.p_status === 'verified' ? new Date().toISOString() : null;
      target.updated_at = new Date().toISOString();
    } else if (args.p_kind === 'account') {
      target.account_status = args.p_status;
      target.updated_at = new Date().toISOString();
    }
    return { data: { ...target }, error: null };
  }
  return { data: null, error: { message: `Unhandled RPC ${fnName}` } };
});

vi.mock('../../backend/src/lib/supabaseClient.js', () => ({
  supabaseAdmin: {
    from: (table) => createQuery(table),
    rpc: mockRpc,
    auth: {
      admin: {
        createUser: vi.fn(async ({ email }) => {
          userSeq += 1;
          return {
            data: { user: { id: `10000000-0000-4000-8000-00000000280${userSeq}`, email } },
            error: null,
          };
        }),
        deleteUser: vi.fn(async () => ({ data: {}, error: null })),
      },
    },
  },
}));
vi.mock('../../backend/src/lib/email.js', () => ({
  sendVerificationCodeEmail: vi.fn(async (email, code) => {
    capturedCodes.set(email, code);
  }),
}));
vi.mock('../../backend/src/lib/webPushService.js', () => ({
  sendPushToUser: vi.fn(async () => {}),
}));
vi.mock('../../backend/src/middleware/requireAuth.js', () => ({
  invalidateAuthCacheForUser: vi.fn(),
}));
vi.mock('../../src/lib/supabaseClient.js', () => ({
  supabase: {
    auth: {
      signInWithPassword: vi.fn(async ({ email }) => {
        signedInEmail = email;
        const found = db.profiles.find((p) => p.email === email);
        if (found) activeProfile = found;
        return { data: { user: found ? { id: found.id, email: found.email } : null }, error: null };
      }),
      getUser: vi.fn(async () => {
        const found = db.profiles.find((p) => p.email === signedInEmail);
        return { data: { user: found ? { id: found.id, email: found.email } : null }, error: null };
      }),
    },
  },
}));
vi.mock('../../src/services/uploadService.js', () => ({
  uploadGovIdFile: vi.fn(async () => null),
  uploadAccreditationFile: vi.fn(async () => null),
}));

const {
  register: registerController,
  verifyRegistrationCode: verifyRegistrationCodeController,
} = await import('../../backend/src/controllers/auth.controller.js');
const {
  getMyProfile: getMyProfileController,
  listProfiles: listProfilesController,
  setVerification: setVerificationController,
} = await import('../../backend/src/controllers/profiles.controller.js');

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
      if (path === '/auth/register') return invokeController(registerController, { body });
      if (path === '/auth/verify-registration-code') return invokeController(verifyRegistrationCodeController, { body });
      throw new Error(`Unexpected POST ${path}`);
    }),
    get: vi.fn((path) => {
      if (path === '/profiles/me') return invokeController(getMyProfileController);
      if (path === '/profiles' || path.startsWith('/profiles?')) {
        const query = Object.fromEntries(new URLSearchParams(path.split('?')[1] || ''));
        return invokeController(listProfilesController, { query });
      }
      throw new Error(`Unexpected GET ${path}`);
    }),
    patch: vi.fn((path, body) => {
      const verifyMatch = path.match(/^\/profiles\/([^/]+)\/verification$/);
      if (verifyMatch) {
        return invokeController(setVerificationController, {
          params: { id: decodeURIComponent(verifyMatch[1]) },
          body,
        });
      }
      throw new Error(`Unexpected PATCH ${path}`);
    }),
  },
}));

const {
  getAdminUserPage,
  registerUser,
  setUserVerification,
  verifyRegistrationOtp,
} = await import('../../src/services/authService.js');

describe('INT-028 – Registration and User Management', () => {
  beforeEach(() => {
    db.profiles = [{ ...adminProfile }];
    db.pending_registrations = [];
    db.ratings = [];
    capturedCodes.clear();
    userSeq = 0;
    activeProfile = adminProfile;
    signedInEmail = null;
    mockRpc.mockClear();
  });

  it('Registers and verifies farmer, buyer, and stakeholder accounts and Admin search finds all three with correct roles and verification states', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      const baseLocation = {
        latitude: 10.3236,
        longitude: 123.9223,
        locationAccuracyMeters: 15,
        municipality: 'Mandaue City',
        address: 'Barangay Centro, Mandaue City',
        zipCode: '6014',
      };

      // 1. Register and OTP-verify Farmer
      await registerUser({
        role: 'farmer',
        firstName: 'Pedro',
        lastName: 'Reyes',
        email: 'pedro.farmer@harvestlink.test',
        password: 'Password123!',
        contactNumber: '09171000001',
        farmName: 'Cebu Highland Farm',
        ...baseLocation,
      });
      const farmerProfile = await verifyRegistrationOtp(
        'pedro.farmer@harvestlink.test',
        capturedCodes.get('pedro.farmer@harvestlink.test'),
        'Password123!',
      );
      expect(farmerProfile.role).toBe('farmer');
      expect(farmerProfile.verificationStatus).toBe('pending');

      // 2. Register and OTP-verify Buyer
      await registerUser({
        role: 'buyer',
        firstName: 'Clara',
        lastName: 'Mendoza',
        email: 'clara.buyer@harvestlink.test',
        password: 'Password123!',
        contactNumber: '09171000002',
        ...baseLocation,
      });
      const buyerProfile = await verifyRegistrationOtp(
        'clara.buyer@harvestlink.test',
        capturedCodes.get('clara.buyer@harvestlink.test'),
        'Password123!',
      );
      expect(buyerProfile.role).toBe('buyer');

      // 3. Register and OTP-verify Stakeholder
      await registerUser({
        role: 'stakeholder',
        firstName: 'Lina',
        lastName: 'Torres',
        email: 'lina.stakeholder@harvestlink.test',
        password: 'Password123!',
        contactNumber: '09171000003',
        organizationName: 'Cebu Food Relief Org',
        organizationType: 'ngo',
        contactPerson: 'Lina Torres',
        ...baseLocation,
      });
      const stakeholderProfile = await verifyRegistrationOtp(
        'lina.stakeholder@harvestlink.test',
        capturedCodes.get('lina.stakeholder@harvestlink.test'),
        'Password123!',
      );
      expect(stakeholderProfile.role).toBe('stakeholder');
      expect(stakeholderProfile.verificationStatus).toBe('pending');

      // 4. Admin verifies Farmer and Stakeholder
      activeProfile = adminProfile;
      const verifiedFarmer = await setUserVerification(farmerProfile.id, 'verified', 'Valid government ID');
      const verifiedStakeholder = await setUserVerification(stakeholderProfile.id, 'verified', 'Accreditation verified');
      expect(verifiedFarmer.verificationStatus).toBe('verified');
      expect(verifiedStakeholder.verificationStatus).toBe('verified');

      // 5. Admin searches for each of the three accounts in User Management
      const farmerSearch = await getAdminUserPage({ page: 1, search: 'pedro.farmer' });
      const buyerSearch = await getAdminUserPage({ page: 1, search: 'clara.buyer' });
      const stakeholderSearch = await getAdminUserPage({ page: 1, search: 'Cebu Food Relief' });

      expect(farmerSearch.users).toHaveLength(1);
      expect(farmerSearch.users[0]).toMatchObject({
        id: farmerProfile.id,
        role: 'farmer',
        verificationStatus: 'verified',
      });

      expect(buyerSearch.users).toHaveLength(1);
      expect(buyerSearch.users[0]).toMatchObject({
        id: buyerProfile.id,
        role: 'buyer',
        verificationStatus: null,
      });

      expect(stakeholderSearch.users).toHaveLength(1);
      expect(stakeholderSearch.users[0]).toMatchObject({
        id: stakeholderProfile.id,
        role: 'stakeholder',
        verificationStatus: 'verified',
      });

      expect(stakeholderSearch.counts).toMatchObject({
        farmer: 1,
        buyer: 1,
        stakeholder: 1,
        pending: 0,
      });

      actualResult = `Registered and verified 3 accounts; Admin search returned Farmer (${farmerSearch.users[0].role}, verification=${farmerSearch.users[0].verificationStatus}), Buyer (${buyerSearch.users[0].role}, verification=${farmerSearch.users[0] ? buyerSearch.users[0].verificationStatus ?? 'not_required' : 'unknown'}), and Stakeholder (${stakeholderSearch.users[0].role}, verification=${stakeholderSearch.users[0].verificationStatus}).`;
      result = 'Passed';
    } catch (error) {
      actualResult = error?.message || String(error);
      result = 'Failed';
      throw error;
    } finally {
      const durationMs = Math.round(performance.now() - startedAt);
      console.log([
        'Proponent: John Dominique Zanoria',
        'Module Name: Admin Integration',
        'Unit Name: Registration and User Management',
        'Test Case ID: INT-028',
        'Test Case Description: Register and verify farmer, buyer, and stakeholder test accounts; admin searches for them.',
        'Expected Result: All three accounts appear under their correct roles and verification states.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
