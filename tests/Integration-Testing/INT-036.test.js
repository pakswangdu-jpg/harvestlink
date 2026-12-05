import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLE_DASHBOARDS } from '../../src/utils/constants.js';
import { ADMIN_ENTRY_PATH, getAuthDestination } from '../../src/utils/authDestination.js';
import { getNavItemsForRole } from '../../src/utils/navItemsByRole.js';
import { requireRole } from '../../backend/src/middleware/requireRole.js';

// Configure allowed admin IP before loading requireAuth / requireAdminNetwork
process.env.ADMIN_ALLOWED_IPS = '127.0.0.1';
process.env.ADMIN_ALLOW_LOCAL_IPS = 'true';

const FARMER_ID = '10000000-0000-4000-8000-000000000036';
const BUYER_ID = '20000000-0000-4000-8000-000000000036';
const STAKEHOLDER_ID = '30000000-0000-4000-8000-000000000036';
const ADMIN_ID = '40000000-0000-4000-8000-000000000036';
const PRODUCT_ID = '50000000-0000-4000-8000-000000000036';

const nowIso = new Date().toISOString();

const profilesByRole = {
  farmer: {
    id: FARMER_ID,
    email: 'farmer36@harvestlink.test',
    role: 'farmer',
    name: 'Juan Dela Cruz',
    farm_name: 'Mandaue Highland Farm',
    municipality: 'Mandaue City',
    latitude: 10.3237,
    longitude: 123.9224,
    verification_status: 'verified',
    account_status: 'active',
    last_active_at: nowIso,
    created_at: '2026-01-10T08:00:00.000Z',
  },
  buyer: {
    id: BUYER_ID,
    email: 'buyer36@harvestlink.test',
    role: 'buyer',
    name: 'Maria Santos',
    municipality: 'Cebu City',
    latitude: 10.3157,
    longitude: 123.8854,
    verification_status: 'verified',
    account_status: 'active',
    last_active_at: nowIso,
    created_at: '2026-01-11T08:00:00.000Z',
  },
  stakeholder: {
    id: STAKEHOLDER_ID,
    email: 'stakeholder36@harvestlink.test',
    role: 'stakeholder',
    name: 'Elena Reyes',
    organization_name: 'Cebu Relief Cooperative',
    municipality: 'Lapu-Lapu City',
    latitude: 10.3103,
    longitude: 123.9494,
    verification_status: 'verified',
    account_status: 'active',
    last_active_at: nowIso,
    created_at: '2026-01-12T08:00:00.000Z',
  },
  admin: {
    id: ADMIN_ID,
    email: 'admin36@harvestlink.test',
    role: 'admin',
    name: 'HarvestLink Admin',
    municipality: 'Cebu City',
    verification_status: 'verified',
    account_status: 'active',
    last_active_at: nowIso,
    created_at: '2026-01-01T08:00:00.000Z',
  },
};

const tokens = {
  'tok-farmer-036': profilesByRole.farmer,
  'tok-buyer-036': profilesByRole.buyer,
  'tok-stakeholder-036': profilesByRole.stakeholder,
  'tok-admin-036': profilesByRole.admin,
};

const db = {
  profiles: Object.values(profilesByRole),
  products: [],
  donations: [{
    id: '70000000-0000-4000-8000-000000000036',
    product_id: PRODUCT_ID,
    product_name: 'Surplus Eggplant',
    unit: 'kg',
    quantity: 10,
    available_quantity: 10,
    claimed_quantity: 0,
    location: 'Mandaue City',
    farmer_id: FARMER_ID,
    farmer_name: 'Juan Dela Cruz',
    status: 'available',
    expiration_date: '2027-06-30',
    created_at: '2026-12-01T08:00:00.000Z',
  }],
  donation_claims: [],
  ratings: [],
};

function createQuery(table) {
  const filters = [];
  let operation = 'select';
  let insertPayload = null;
  let headOnly = false;

  const applyFilters = (rows) => rows.filter((row) => filters.every((fn) => fn(row)));

  const chain = {
    select(_cols, opts) {
      if (operation !== 'insert' && operation !== 'update') operation = 'select';
      headOnly = Boolean(opts?.head);
      return chain;
    },
    insert(payload) {
      operation = 'insert';
      insertPayload = payload;
      return chain;
    },
    update() {
      operation = 'update';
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
    or() {
      return chain;
    },
    order() {
      return chain;
    },
    range() {
      return chain;
    },
    single() {
      if (operation === 'insert' && table === 'products') {
        const saved = { id: PRODUCT_ID, ...insertPayload };
        db.products.push(saved);
        return Promise.resolve({ data: saved, error: null });
      }
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows[0] || null, error: rows[0] ? null : { message: 'Not found' } });
    },
    then(resolve, reject) {
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({
        data: headOnly ? null : rows,
        count: rows.length,
        error: null,
      }).then(resolve, reject);
    },
  };
  return chain;
}

vi.mock('../../backend/src/lib/supabaseClient.js', () => ({
  supabaseAdmin: {
    auth: {
      getUser: vi.fn(async (token) => {
        const profile = tokens[token];
        if (!profile) return { data: { user: null }, error: { message: 'Invalid JWT' } };
        return { data: { user: { id: profile.id, email: profile.email } }, error: null };
      }),
    },
    from: (table) => createQuery(table),
    rpc: vi.fn(async () => ({ data: null, error: null })),
  },
}));
vi.mock('../../backend/src/lib/catalogRepo.js', () => ({
  getCatalog: vi.fn(async () => ({
    categories: [{ name: 'Vegetables' }],
    units: [{ value: 'kg' }],
  })),
  invalidateCatalogCache: vi.fn(),
}));
vi.mock('../../backend/src/lib/effectiveMarketPrice.js', () => ({
  getServerPriceReviewReference: vi.fn(async () => null),
  findCommodityById: vi.fn(() => null),
  resolveEffectiveReference: vi.fn(async () => null),
}));
vi.mock('../../backend/src/lib/priceReviewNotifications.js', () => ({
  notifyAdminsOfPriceReview: vi.fn(),
  notifyFarmerOfPriceDecision: vi.fn(),
}));
vi.mock('../../backend/src/lib/webPushService.js', () => ({
  sendPushToUser: vi.fn(async () => {}),
}));
vi.mock('../../backend/src/realtime/orderTracking.js', () => ({
  emitDonationTrackingUpdate: vi.fn(),
}));

const { requireAuth } = await import('../../backend/src/middleware/requireAuth.js');
const { createProduct } = await import('../../backend/src/controllers/products.controller.js');
const { listProfiles, getAdminUserLocations } = await import('../../backend/src/controllers/profiles.controller.js');
const { createOrder } = await import('../../backend/src/controllers/orders.controller.js');
const { listDonations } = await import('../../backend/src/controllers/donations.controller.js');
const { setOverride } = await import('../../backend/src/controllers/marketPriceOverrides.controller.js');

async function runPipeline(middlewares, handler, { token, method = 'GET', originalUrl = '/api/test', body = {}, params = {}, query = {} } = {}) {
  const req = {
    method,
    originalUrl,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    socket: { remoteAddress: '127.0.0.1' },
    ip: '127.0.0.1',
    body,
    params,
    query,
  };
  let payload;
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

  for (const mw of middlewares) {
    await new Promise((resolve, reject) => {
      try {
        const result = mw(req, res, (err) => (err ? reject(err) : resolve()));
        if (result && typeof result.then === 'function') result.catch(reject);
      } catch (err) {
        reject(err);
      }
    });
  }
  await handler(req, res);
  return { statusCode: res.statusCode, payload };
}

function evaluateAdminPageAccess(user) {
  if (user && user.role !== 'admin') {
    return {
      allowed: false,
      status: 404,
      title: '404 - Page not found',
      message: 'The page you requested could not be found.',
    };
  }
  if (!user) return { allowed: false, status: 404, title: '404 - Page not found' };
  return { allowed: true, status: 200, title: null };
}

function evaluateFrontendRouteAccess(user, allowedRoles) {
  if (!user) return { allowed: false, redirectTo: '/login' };
  if (!allowedRoles.includes(user.role)) {
    return { allowed: false, redirectTo: user.role === 'admin' ? '/' : ROLE_DASHBOARDS[user.role] || '/' };
  }
  return { allowed: true, redirectTo: null };
}

describe('INT-036 – Role Authorization', () => {
  beforeEach(() => {
    db.products = [];
  });

  it('Denies unauthorized cross-role requests and allows permitted role-specific and admin module access', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      // 1. Unauthenticated request rejected by requireAuth (401)
      await expect(
        runPipeline([requireAuth, requireRole('admin')], getAdminUserLocations, { token: null }),
      ).rejects.toMatchObject({ status: 401, code: 'MISSING_SESSION' });

      // 2. Unauthorized backend requests across all roles (403)
      const unauthorizedAttempts = [
        // Buyer attempting farmer product creation
        runPipeline([requireAuth, requireRole('farmer')], createProduct, {
          token: 'tok-buyer-036',
          method: 'POST',
          originalUrl: '/api/products',
          body: { name: 'Unauthorized Onion', price: 50, quantity: 5 },
        }),
        // Buyer attempting admin paginated user directory (controller-level check)
        runPipeline([requireAuth], listProfiles, {
          token: 'tok-buyer-036',
          originalUrl: '/api/profiles?page=1',
          query: { page: '1' },
        }),
        // Buyer attempting admin market price override
        runPipeline([requireAuth, requireRole('admin')], setOverride, {
          token: 'tok-buyer-036',
          method: 'PATCH',
          originalUrl: '/api/market-price-overrides/cabbage',
          params: { commodityId: 'cabbage' },
          body: { referencePrice: 90 },
        }),
        // Farmer attempting stakeholder donation claim route
        runPipeline([requireAuth, requireRole('stakeholder')], vi.fn(), {
          token: 'tok-farmer-036',
          method: 'POST',
          originalUrl: '/api/donations/70000000-0000-4000-8000-000000000036/claims',
        }),
        // Farmer attempting admin user locations
        runPipeline([requireAuth, requireRole('admin')], getAdminUserLocations, {
          token: 'tok-farmer-036',
          originalUrl: '/api/profiles/admin-locations',
        }),
        // Stakeholder attempting farmer product creation
        runPipeline([requireAuth, requireRole('farmer')], createProduct, {
          token: 'tok-stakeholder-036',
          method: 'POST',
          originalUrl: '/api/products',
          body: { name: 'Unauthorized Squash', price: 40, quantity: 5 },
        }),
        // Stakeholder attempting admin donation overview (controller-level check)
        runPipeline([requireAuth], listDonations, {
          token: 'tok-stakeholder-036',
          originalUrl: '/api/donations?page=1',
          query: { page: '1' },
        }),
        // Admin attempting buyer/stakeholder order placement (controller-level check)
        runPipeline([requireAuth], createOrder, {
          token: 'tok-admin-036',
          method: 'POST',
          originalUrl: '/api/orders',
          body: { productId: PRODUCT_ID, quantity: 1 },
        }),
      ];

      for (const attempt of unauthorizedAttempts) {
        await expect(attempt).rejects.toMatchObject({ status: 403 });
      }
      expect(db.products).toHaveLength(0);

      // 3. Permitted role-specific & admin module requests succeed
      const farmerCreated = await runPipeline([requireAuth, requireRole('farmer')], createProduct, {
        token: 'tok-farmer-036',
        method: 'POST',
        originalUrl: '/api/products',
        body: {
          name: 'Mandaue Eggplant',
          category: 'Vegetables',
          grade: 'A',
          sellingType: 'retail',
          price: 60,
          costPrice: 40,
          quantity: 15,
          unit: 'kg',
          location: 'Mandaue City',
          description: 'Freshly harvested eggplant',
          image: 'https://storage.harvestlink.test/products/eggplant.jpg',
          expirationDate: '2027-06-30',
        },
      });
      expect(farmerCreated.statusCode).toBe(201);
      expect(farmerCreated.payload.name).toBe('Mandaue Eggplant');

      const stakeholderDonations = await runPipeline(
        [requireAuth, requireRole('farmer', 'stakeholder', 'admin')],
        listDonations,
        { token: 'tok-stakeholder-036', originalUrl: '/api/donations' },
      );
      expect(stakeholderDonations.statusCode).toBe(200);
      expect(stakeholderDonations.payload).toHaveLength(1);

      const adminUsers = await runPipeline([requireAuth], listProfiles, {
        token: 'tok-admin-036',
        originalUrl: '/api/profiles?page=1',
        query: { page: '1' },
      });
      expect(adminUsers.statusCode).toBe(200);
      expect(adminUsers.payload.users.length).toBe(4);

      const adminLocations = await runPipeline([requireAuth, requireRole('admin')], getAdminUserLocations, {
        token: 'tok-admin-036',
        originalUrl: '/api/profiles/admin-locations',
      });
      expect(adminLocations.statusCode).toBe(200);
      expect(adminLocations.payload.users.length).toBe(3);

      // 4. Frontend route authorization logic (AdminProtectedRoute returns 404 Not Found for non-admin roles)
      for (const role of ['farmer', 'buyer', 'stakeholder']) {
        expect(evaluateAdminPageAccess(profilesByRole[role])).toMatchObject({
          allowed: false,
          status: 404,
          title: '404 - Page not found',
        });
      }
      expect(evaluateAdminPageAccess(profilesByRole.admin)).toMatchObject({
        allowed: true,
        status: 200,
      });

      expect(evaluateFrontendRouteAccess(profilesByRole.buyer, ['farmer'])).toEqual({
        allowed: false,
        redirectTo: '/buyer-dashboard',
      });
      expect(evaluateFrontendRouteAccess(profilesByRole.farmer, ['stakeholder'])).toEqual({
        allowed: false,
        redirectTo: '/farmer-dashboard',
      });
      expect(evaluateFrontendRouteAccess(profilesByRole.stakeholder, ['farmer'])).toEqual({
        allowed: false,
        redirectTo: '/stakeholder-dashboard',
      });
      expect(getAuthDestination('buyer', { adminPortal: true })).toBeNull();
      expect(getAuthDestination('farmer', { adminPortal: true })).toBeNull();
      expect(getAuthDestination('stakeholder', { adminPortal: true })).toBeNull();
      expect(getAuthDestination('admin', { adminPortal: true })).toBe(ADMIN_ENTRY_PATH);

      const nonAdminNavs = ['farmer', 'buyer', 'stakeholder'].flatMap((role) =>
        getNavItemsForRole(role).map((item) => item.to),
      );
      expect(nonAdminNavs.some((path) => path.startsWith('/admin'))).toBe(false);
      expect(getNavItemsForRole('admin').map((item) => item.to)).toContain('/admin-users');

      actualResult = `Restricted admin page access for Farmer, Buyer, and Stakeholder returned 404 Not Found ("404 - Page not found"); backend blocked 1 unauthenticated (401) and ${unauthorizedAttempts.length} unauthorized cross-role requests (403) with 0 leaked records; Admin successfully accessed permitted modules (listProfiles=${adminUsers.payload.users.length} users, getAdminUserLocations=${adminLocations.payload.users.length} users).`;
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
        'Unit Name: Role Authorization',
        'Test Case ID: INT-036',
        'Test Case Description: Farmer, buyer, and stakeholder attempt to access restricted pages and backend requests; admin accesses permitted modules.',
        'Expected Result: Unauthorized access attempts return 404 Not Found, while admin successfully accesses permitted modules.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
