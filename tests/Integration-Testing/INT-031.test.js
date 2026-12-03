import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLE_DASHBOARDS } from '../../src/utils/constants.js';
import { ADMIN_ENTRY_PATH, getAuthDestination } from '../../src/utils/authDestination.js';
import { getNavItemsForRole } from '../../src/utils/navItemsByRole.js';
import { requireRole } from '../../backend/src/middleware/requireRole.js';

const FARMER_ID = '10000000-0000-4000-8000-000000000031';
const BUYER_ID = '20000000-0000-4000-8000-000000000031';
const STAKEHOLDER_ID = '30000000-0000-4000-8000-000000000031';
const ADMIN_ID = '40000000-0000-4000-8000-000000000031';

const nowIso = new Date().toISOString();

const accounts = {
  'farmer@harvestlink.test': {
    password: 'Password123!',
    accessToken: 'tok-farmer-031',
    refreshToken: 'ref-farmer-031',
    profile: {
      id: FARMER_ID,
      email: 'farmer@harvestlink.test',
      role: 'farmer',
      name: 'Juan Dela Cruz',
      farm_name: 'Mandaue Highland Farm',
      municipality: 'Mandaue City',
      verification_status: 'verified',
      account_status: 'active',
      last_active_at: nowIso,
      created_at: '2026-01-10T08:00:00.000Z',
    },
  },
  'buyer@harvestlink.test': {
    password: 'Password123!',
    accessToken: 'tok-buyer-031',
    refreshToken: 'ref-buyer-031',
    profile: {
      id: BUYER_ID,
      email: 'buyer@harvestlink.test',
      role: 'buyer',
      name: 'Maria Santos',
      municipality: 'Cebu City',
      verification_status: 'verified',
      account_status: 'active',
      last_active_at: nowIso,
      created_at: '2026-01-11T08:00:00.000Z',
    },
  },
  'stakeholder@harvestlink.test': {
    password: 'Password123!',
    accessToken: 'tok-stakeholder-031',
    refreshToken: 'ref-stakeholder-031',
    profile: {
      id: STAKEHOLDER_ID,
      email: 'stakeholder@harvestlink.test',
      role: 'stakeholder',
      name: 'Cebu Food Bank',
      organization_name: 'Cebu Food Bank Foundation',
      organization_type: 'Agricultural NGO',
      municipality: 'Lapu-Lapu City',
      verification_status: 'verified',
      account_status: 'active',
      last_active_at: nowIso,
      created_at: '2026-01-12T08:00:00.000Z',
    },
  },
  'admin@harvestlink.test': {
    password: 'AdminPassword123!',
    accessToken: 'tok-admin-031',
    refreshToken: 'ref-admin-031',
    profile: {
      id: ADMIN_ID,
      email: 'admin@harvestlink.test',
      role: 'admin',
      name: 'HarvestLink Admin',
      municipality: 'Cebu City',
      verification_status: 'verified',
      account_status: 'active',
      last_active_at: nowIso,
      created_at: '2026-01-01T08:00:00.000Z',
    },
  },
};

const db = {
  profiles: Object.values(accounts).map((entry) => entry.profile),
  account_admin_events: [],
};

let activeSessionToken = null;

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
    order() {
      return chain;
    },
    limit() {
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

function buildMockAuthFetch() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init = {}) => {
    const parsedUrl = String(url);
    if (parsedUrl.includes('/auth/v1/token')) {
      const body = JSON.parse(String(init.body || '{}'));
      const account = accounts[String(body.email || '').toLowerCase()];
      if (!account || account.password !== body.password) {
        return new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'Invalid login credentials' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({
        access_token: account.accessToken,
        token_type: 'bearer',
        expires_in: 3600,
        refresh_token: account.refreshToken,
        user: {
          id: account.profile.id,
          aud: 'authenticated',
          role: 'authenticated',
          email: account.profile.email,
        },
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ message: 'Not mocked' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  });
}

vi.mock('../../backend/src/lib/supabaseClient.js', () => ({
  supabaseAdmin: {
    from: (table) => createQuery(table),
    rpc: vi.fn(),
  },
}));

vi.mock('../../backend/src/lib/recaptcha.js', () => ({
  verifyRecaptchaToken: vi.fn(async () => {}),
}));
vi.mock('../../backend/src/lib/resilientFetch.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    createResilientFetch: () => (...args) => globalThis.fetch(...args),
  };
});

vi.mock('../../backend/src/middleware/requireAuth.js', () => ({
  invalidateAuthCacheForUser: vi.fn(),
}));

vi.mock('../../src/lib/supabaseClient.js', () => ({
  supabase: {
    auth: {
      setSession: vi.fn(async (session) => {
        activeSessionToken = session?.access_token || null;
        return { data: { session }, error: null };
      }),
      signOut: vi.fn(async () => {
        activeSessionToken = null;
        return { error: null };
      }),
    },
  },
}));

const { login: loginController, adminLogin: adminLoginController } = await import(
  '../../backend/src/controllers/login.controller.js'
);
const { getMyProfile: getMyProfileController } = await import(
  '../../backend/src/controllers/profiles.controller.js'
);

function resolveActiveProfile() {
  const match = Object.values(accounts).find((entry) => entry.accessToken === activeSessionToken);
  return match?.profile || null;
}

async function invokeController(handler, { body = {}, params = {}, query = {}, path = '/api/auth/login' } = {}) {
  let payload;
  const req = { profile: resolveActiveProfile(), body, params, query, path };
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      payload = data;
      return this;
    },
  };
  await handler(req, res);
  return payload;
}

vi.mock('../../src/services/apiClient.js', () => ({
  apiClient: {
    post: vi.fn((path, body) => {
      if (path === '/auth/login') return invokeController(loginController, { body, path: '/api/auth/login' });
      if (path === '/auth/admin-login') return invokeController(adminLoginController, { body, path: '/api/auth/admin-login' });
      throw new Error(`Unexpected POST ${path}`);
    }),
    get: vi.fn((path) => {
      if (path === '/profiles/me') return invokeController(getMyProfileController, { path: '/api/profiles/me' });
      throw new Error(`Unexpected GET ${path}`);
    }),
  },
}));

const { loginUser } = await import('../../src/services/authService.js');

function checkRoleGuard(allowedRoles, profile) {
  let err = null;
  let passed = false;
  requireRole(...allowedRoles)({ profile }, {}, (nextErr) => {
    if (nextErr) err = nextErr;
    else passed = true;
  });
  return { passed, status: err?.status || 200 };
}

describe('INT-031 – Role-Based Authentication', () => {
  let fetchSpy;

  beforeEach(() => {
    process.env.SUPABASE_URL = 'https://harvestlink.supabase.test';
    process.env.SUPABASE_ANON_KEY = 'anon-key-test';
    activeSessionToken = null;
    fetchSpy = buildMockAuthFetch();
  });

  afterEach(() => {
    fetchSpy?.mockRestore();
  });

  it('Logs in separately as farmer, buyer, stakeholder, and admin and resolves role-specific dashboards and permissions', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      const loginResults = [];

      // Standard portal logins: farmer, buyer, stakeholder
      for (const email of ['farmer@harvestlink.test', 'buyer@harvestlink.test', 'stakeholder@harvestlink.test']) {
        const account = accounts[email];
        const profile = await loginUser(email, account.password, 'valid-captcha');
        const destination = getAuthDestination(profile.role, { adminPortal: false });
        const navPaths = getNavItemsForRole(profile.role).map((item) => item.to);

        expect(profile.id).toBe(account.profile.id);
        expect(profile.role).toBe(account.profile.role);
        expect(destination).toBe(ROLE_DASHBOARDS[profile.role]);
        expect(getAuthDestination(profile.role, { adminPortal: true })).toBeNull();
        expect(navPaths).toContain(ROLE_DASHBOARDS[profile.role]);

        // Role-specific middleware permissions
        expect(checkRoleGuard([profile.role], account.profile).passed).toBe(true);
        expect(checkRoleGuard(['admin'], account.profile)).toEqual({ passed: false, status: 403 });

        loginResults.push(`${profile.role}->${destination} (${navPaths.length} nav items)`);
      }

      // Admin portal login
      const adminAccount = accounts['admin@harvestlink.test'];
      const adminAuth = await invokeController(adminLoginController, {
        body: { email: 'admin@harvestlink.test', password: adminAccount.password, captchaToken: 'valid-captcha' },
        path: '/api/auth/admin-login',
      });
      expect(adminAuth.session.access_token).toBe(adminAccount.accessToken);

      activeSessionToken = adminAuth.session.access_token;
      const adminProfile = await invokeController(getMyProfileController, { path: '/api/profiles/me' });
      const adminDestination = getAuthDestination(adminProfile.role, { adminPortal: true });
      const adminNavPaths = getNavItemsForRole(adminProfile.role).map((item) => item.to);

      expect(adminProfile.id).toBe(ADMIN_ID);
      expect(adminProfile.role).toBe('admin');
      expect(adminDestination).toBe(ADMIN_ENTRY_PATH);
      expect(ROLE_DASHBOARDS.admin).toBe('/admin-dashboard');
      expect(getAuthDestination('admin', { adminPortal: false })).toBeNull();
      expect(adminNavPaths).toContain('/admin-dashboard');
      expect(adminNavPaths).toContain('/admin-users');
      expect(checkRoleGuard(['admin'], adminAccount.profile).passed).toBe(true);
      expect(checkRoleGuard(['farmer'], adminAccount.profile)).toEqual({ passed: false, status: 403 });

      // Non-admin attempting adminLogin must be rejected with 403
      await expect(
        invokeController(adminLoginController, {
          body: { email: 'buyer@harvestlink.test', password: accounts['buyer@harvestlink.test'].password },
          path: '/api/auth/admin-login',
        }),
      ).rejects.toMatchObject({ status: 403, code: 'ADMIN_ONLY' });

      loginResults.push(`admin->${adminDestination}/${ROLE_DASHBOARDS.admin} (${adminNavPaths.length} nav items)`);

      actualResult = `Authenticated 4 roles separately (${loginResults.join('; ')}); verified role-specific nav routes, portal destinations, and requireRole guards (403 for cross-role & non-admin adminLogin).`;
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
        'Unit Name: Role-Based Authentication',
        'Test Case ID: INT-031',
        'Test Case Description: Log in separately as farmer, buyer, stakeholder, and admin.',
        'Expected Result: Each user reaches the correct dashboard with role-specific permissions, as determined by the tested routing and authorization logic.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
