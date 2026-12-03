import { beforeEach, describe, expect, it, vi } from 'vitest';

const ADMIN_ID = '90000000-0000-4000-8000-000000000029';
const TARGET_USER_ID = '10000000-0000-4000-8000-000000000029';
const OTHER_USER_ID = '20000000-0000-4000-8000-000000000029';

const TARGET_TOKEN = 'bearer-token-target-farmer';
const OTHER_TOKEN = 'bearer-token-other-buyer';

const adminProfile = {
  id: ADMIN_ID,
  role: 'admin',
  name: 'Admin Moderator',
  email: 'admin@harvestlink.test',
  account_status: 'active',
  created_at: '2026-01-01T00:00:00.000Z',
  last_active_at: new Date().toISOString(),
};

const db = {
  profiles: [],
};

let activeProfile = adminProfile;

function createQuery(table) {
  const filters = [];
  let operation = 'select';
  let updatePayload = null;

  const applyFilters = (rows) => rows.filter((row) => filters.every((fn) => fn(row)));

  const chain = {
    select() {
      if (operation !== 'update') operation = 'select';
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
    single() {
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows[0] ? { ...rows[0] } : null, error: rows[0] ? null : { message: 'Not found' } });
    },
    then(resolve, reject) {
      const rows = applyFilters(db[table] || []);
      if (operation === 'update') {
        rows.forEach((row) => Object.assign(row, updatePayload));
      }
      return Promise.resolve({ data: rows.map((r) => ({ ...r })), error: null }).then(resolve, reject);
    },
  };
  return chain;
}

const mockRpc = vi.fn(async (fnName, args) => {
  if (fnName === 'manage_admin_account') {
    const target = db.profiles.find((p) => p.id === args.p_user);
    if (!target) return { data: null, error: { code: 'P0002', message: 'Account was not found.' } };
    if (args.p_kind === 'account') {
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
      getUser: vi.fn(async (token) => {
        if (token === TARGET_TOKEN) return { data: { user: { id: TARGET_USER_ID, email: 'farmer.test@harvestlink.test' } }, error: null };
        if (token === OTHER_TOKEN) return { data: { user: { id: OTHER_USER_ID, email: 'buyer.other@harvestlink.test' } }, error: null };
        return { data: { user: null }, error: { message: 'Invalid token' } };
      }),
    },
  },
}));
vi.mock('../../backend/src/lib/webPushService.js', () => ({
  sendPushToUser: vi.fn(async () => {}),
}));
vi.mock('../../src/lib/supabaseClient.js', () => ({
  supabase: {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: null }, error: null })),
      signOut: vi.fn(async () => ({ error: null })),
    },
  },
}));

// Use the REAL requireAuth middleware and REAL profiles controller
const { requireAuth, invalidateAuthCacheForUser } = await import('../../backend/src/middleware/requireAuth.js');
const {
  getMyProfile: getMyProfileController,
  setAccountStatus: setAccountStatusController,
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

async function callProtectedEndpoint(token) {
  const req = {
    method: 'GET',
    originalUrl: '/api/profiles/me',
    headers: { authorization: `Bearer ${token}` },
  };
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

  let authError = null;
  let nextCalled = false;
  await requireAuth(req, res, (err) => {
    nextCalled = true;
    authError = err || null;
  });
  if (authError) throw authError;
  if (!nextCalled) throw new Error('Auth middleware did not call next()');

  await getMyProfileController(req, res);
  return { statusCode: res.statusCode, data: payload };
}

vi.mock('../../src/services/apiClient.js', () => ({
  apiClient: {
    patch: vi.fn((path, body) => {
      const match = path.match(/^\/profiles\/([^/]+)\/account-status$/);
      if (match) {
        return invokeController(setAccountStatusController, {
          params: { id: decodeURIComponent(match[1]) },
          body,
        });
      }
      throw new Error(`Unexpected PATCH ${path}`);
    }),
  },
}));

const { setAccountStatus } = await import('../../src/services/authService.js');

describe('INT-029 – Account Status Management', () => {
  beforeEach(() => {
    const now = new Date().toISOString();
    db.profiles = [
      { ...adminProfile, last_active_at: now },
      {
        id: TARGET_USER_ID,
        role: 'farmer',
        name: 'Suspended Target Farmer',
        email: 'farmer.test@harvestlink.test',
        farm_name: 'Test Farm',
        municipality: 'Mandaue City',
        verification_status: 'verified',
        account_status: 'active',
        created_at: now,
        last_active_at: now,
      },
      {
        id: OTHER_USER_ID,
        role: 'buyer',
        name: 'Unaffected Active Buyer',
        email: 'buyer.other@harvestlink.test',
        municipality: 'Cebu City',
        verification_status: null,
        account_status: 'active',
        created_at: now,
        last_active_at: now,
      },
    ];
    activeProfile = adminProfile;
    invalidateAuthCacheForUser(TARGET_USER_ID);
    invalidateAuthCacheForUser(OTHER_USER_ID);
    mockRpc.mockClear();
  });

  it('Admin suspends a test account, blocks its access while other user works, then restores access', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      // 1. Baseline: both active accounts can access protected endpoints
      const targetBefore = await callProtectedEndpoint(TARGET_TOKEN);
      const otherBefore = await callProtectedEndpoint(OTHER_TOKEN);
      expect(targetBefore.statusCode).toBe(200);
      expect(targetBefore.data.accountStatus).toBe('active');
      expect(otherBefore.statusCode).toBe(200);
      expect(otherBefore.data.accountStatus).toBe('active');

      // 2. Admin suspends target account
      activeProfile = adminProfile;
      const suspendedProfile = await setAccountStatus(
        TARGET_USER_ID,
        'suspended',
        'active',
        'Temporary suspension for compliance review',
      );
      expect(suspendedProfile.accountStatus).toBe('suspended');

      // 3. Suspended target account is blocked by requireAuth
      let blockedError = null;
      try {
        await callProtectedEndpoint(TARGET_TOKEN);
      } catch (err) {
        blockedError = err;
      }
      expect(blockedError).not.toBeNull();
      expect(blockedError.status).toBe(403);
      expect(blockedError.code).toBe('ACCOUNT_SUSPENDED');

      // 4. Separate active user remains unaffected
      const otherDuringSuspension = await callProtectedEndpoint(OTHER_TOKEN);
      expect(otherDuringSuspension.statusCode).toBe(200);
      expect(otherDuringSuspension.data.id).toBe(OTHER_USER_ID);
      expect(otherDuringSuspension.data.accountStatus).toBe('active');

      // 5. Admin restores target account
      activeProfile = adminProfile;
      const restoredProfile = await setAccountStatus(
        TARGET_USER_ID,
        'active',
        'suspended',
        'Compliance review cleared',
      );
      expect(restoredProfile.accountStatus).toBe('active');

      // 6. Restored target account can access protected endpoints again
      const targetAfterRestore = await callProtectedEndpoint(TARGET_TOKEN);
      expect(targetAfterRestore.statusCode).toBe(200);
      expect(targetAfterRestore.data.id).toBe(TARGET_USER_ID);
      expect(targetAfterRestore.data.accountStatus).toBe('active');

      actualResult = `Suspended target account (${TARGET_USER_ID}) was blocked with HTTP ${blockedError.status} (${blockedError.code}); unaffected buyer (${OTHER_USER_ID}) continued with HTTP ${otherDuringSuspension.statusCode}; after restoration, target account succeeded with HTTP ${targetAfterRestore.statusCode} (status="${targetAfterRestore.data.accountStatus}").`;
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
        'Unit Name: Account Status Management',
        'Test Case ID: INT-029',
        'Test Case Description: Admin suspends a test account, checks access, then restores it.',
        'Expected Result: Restricted access is blocked, other users remain unaffected, and restored access works.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
