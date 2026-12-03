import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAP_COLORS } from '../../src/lib/mapMarkerColors.js';
import { buildFarmerMapMarkerIcon } from '../../src/components/map/farmerMapMarkerIcon.js';
import { buildBuyerMapMarkerIcon } from '../../src/components/map/buyerMapMarkerIcon.js';
import { buildStakeholderMapMarkerIcon } from '../../src/components/map/stakeholderMapMarkerIcon.js';
import { buildRoleMapPopup } from '../../src/components/map/mapPopupMarkup.js';

const FARMER_ID = '10000000-0000-4000-8000-000000000032';
const BUYER_ID = '20000000-0000-4000-8000-000000000032';
const STAKEHOLDER_ID = '30000000-0000-4000-8000-000000000032';
const UNVERIFIED_FARMER_ID = '10000000-0000-4000-8000-000000000099';
const SUSPENDED_BUYER_ID = '20000000-0000-4000-8000-000000000099';

const baseProfiles = () => ([
  {
    id: FARMER_ID,
    role: 'farmer',
    name: 'Juan Dela Cruz',
    farm_name: 'Mandaue Highland Farm',
    address: 'Brgy. Cabancalan, Mandaue City',
    municipality: 'Mandaue City',
    latitude: null,
    longitude: null,
    verification_status: 'verified',
    account_status: 'active',
    last_active_at: new Date().toISOString(),
    created_at: '2026-02-01T08:00:00.000Z',
  },
  {
    id: BUYER_ID,
    role: 'buyer',
    name: 'Maria Santos',
    address: 'Brgy. Lahug, Cebu City',
    municipality: 'Cebu City',
    latitude: null,
    longitude: null,
    verification_status: 'verified',
    account_status: 'active',
    last_active_at: new Date().toISOString(),
    created_at: '2026-02-02T08:00:00.000Z',
  },
  {
    id: STAKEHOLDER_ID,
    role: 'stakeholder',
    name: 'Elena Reyes',
    organization_name: 'Cebu Relief Cooperative',
    organization_type: 'Agricultural NGO',
    contact_person: 'Elena Reyes',
    address: 'Brgy. Pusok, Lapu-Lapu City',
    municipality: 'Lapu-Lapu City',
    latitude: null,
    longitude: null,
    verification_status: 'verified',
    account_status: 'active',
    last_active_at: new Date().toISOString(),
    created_at: '2026-02-03T08:00:00.000Z',
  },
  {
    id: UNVERIFIED_FARMER_ID,
    role: 'farmer',
    name: 'Pending Farmer',
    farm_name: 'Unverified Farm',
    municipality: 'Mandaue City',
    latitude: 10.3301,
    longitude: 123.9288,
    verification_status: 'pending',
    account_status: 'active',
    created_at: '2026-02-04T08:00:00.000Z',
  },
  {
    id: SUSPENDED_BUYER_ID,
    role: 'buyer',
    name: 'Suspended Buyer',
    municipality: 'Cebu City',
    latitude: 10.3111,
    longitude: 123.8911,
    verification_status: 'verified',
    account_status: 'suspended',
    created_at: '2026-02-05T08:00:00.000Z',
  },
]);

const db = {
  profiles: [],
  donations: [{ id: 'don-032', farmer_id: FARMER_ID, status: 'available', expiration_date: '2027-12-31' }],
  ratings: [{ farmer_id: FARMER_ID, rating: 5 }],
  products: [{ id: 'prod-032', farmer_id: FARMER_ID, category: 'Vegetables', status: 'active', quantity: 20, expiration_date: '2027-12-31' }],
};

let activeProfile = null;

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
    neq(column, value) {
      filters.push((row) => row[column] !== value);
      return chain;
    },
    in(column, values) {
      filters.push((row) => values.includes(row[column]));
      return chain;
    },
    not(column, operator, value) {
      if (operator === 'is' && value === null) {
        filters.push((row) => row[column] !== null && row[column] !== undefined);
      }
      return chain;
    },
    gt(column, value) {
      filters.push((row) => Number(row[column]) > Number(value));
      return chain;
    },
    or() {
      return chain;
    },
    single() {
      const rows = applyFilters(db[table] || []);
      if (operation === 'update' && rows[0]) {
        Object.assign(rows[0], updatePayload, { updated_at: new Date().toISOString() });
        return Promise.resolve({ data: { ...rows[0] }, error: null });
      }
      return Promise.resolve({ data: rows[0] || null, error: rows[0] ? null : { message: 'Not found' } });
    },
    then(resolve, reject) {
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
    },
  };
  return chain;
}

vi.mock('../../backend/src/lib/supabaseClient.js', () => ({
  supabaseAdmin: {
    from: (table) => createQuery(table),
    rpc: vi.fn(),
  },
}));
vi.mock('../../backend/src/lib/webPushService.js', () => ({
  sendPushToUser: vi.fn(async () => {}),
}));
vi.mock('../../backend/src/middleware/requireAuth.js', () => ({
  invalidateAuthCacheForUser: vi.fn(),
}));
vi.mock('../../src/lib/supabaseClient.js', () => ({
  supabase: { auth: {} },
}));

const {
  updateMyProfile: updateMyProfileController,
  getNearbyMapProfiles: getNearbyMapProfilesController,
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
    patch: vi.fn((path, body) => {
      if (path === '/profiles/me') return invokeController(updateMyProfileController, { body });
      throw new Error(`Unexpected PATCH ${path}`);
    }),
    get: vi.fn((path) => {
      if (path === '/profiles/nearby-map') return invokeController(getNearbyMapProfilesController);
      throw new Error(`Unexpected GET ${path}`);
    }),
  },
}));

const { updateUserProfile, getNearbyMapProfiles } = await import('../../src/services/authService.js');

const stubMapsApi = {
  Size: function Size(width, height) {
    this.width = width;
    this.height = height;
  },
  Point: function Point(x, y) {
    this.x = x;
    this.y = y;
  },
};

describe('INT-032 – Location Mapping', () => {
  beforeEach(() => {
    db.profiles = baseProfiles();
    activeProfile = db.profiles[0];
  });

  it('Saves GPS locations for farmer, buyer, and stakeholder and renders authorized nearby users with role-specific markers', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      const farmerCoords = { latitude: 10.3237, longitude: 123.9224 };
      const buyerCoords = { latitude: 10.3157, longitude: 123.8854 };
      const stakeholderCoords = { latitude: 10.3103, longitude: 123.9494 };

      activeProfile = db.profiles.find((p) => p.id === FARMER_ID);
      const savedFarmer = await updateUserProfile(FARMER_ID, { ...farmerCoords, municipality: 'Mandaue City' });

      activeProfile = db.profiles.find((p) => p.id === BUYER_ID);
      const savedBuyer = await updateUserProfile(BUYER_ID, { ...buyerCoords, municipality: 'Cebu City' });

      activeProfile = db.profiles.find((p) => p.id === STAKEHOLDER_ID);
      const savedStakeholder = await updateUserProfile(STAKEHOLDER_ID, { ...stakeholderCoords, municipality: 'Lapu-Lapu City' });

      expect(savedFarmer.latitude).toBe(farmerCoords.latitude);
      expect(savedFarmer.longitude).toBe(farmerCoords.longitude);
      expect(savedBuyer.latitude).toBe(buyerCoords.latitude);
      expect(savedBuyer.longitude).toBe(buyerCoords.longitude);
      expect(savedStakeholder.latitude).toBe(stakeholderCoords.latitude);
      expect(savedStakeholder.longitude).toBe(stakeholderCoords.longitude);

      // Buyer opens map
      activeProfile = db.profiles.find((p) => p.id === BUYER_ID);
      const buyerMapUsers = await getNearbyMapProfiles();
      expect(buyerMapUsers.map((u) => u.id).sort()).toEqual([BUYER_ID, FARMER_ID, STAKEHOLDER_ID].sort());
      expect(buyerMapUsers.some((u) => u.id === UNVERIFIED_FARMER_ID)).toBe(false);
      expect(buyerMapUsers.some((u) => u.id === SUSPENDED_BUYER_ID)).toBe(false);

      const farmerOnBuyerMap = buyerMapUsers.find((u) => u.id === FARMER_ID);
      expect(farmerOnBuyerMap.hasAvailableDonations).toBeUndefined();

      // Stakeholder opens map (can view donation indicators)
      activeProfile = db.profiles.find((p) => p.id === STAKEHOLDER_ID);
      const stakeholderMapUsers = await getNearbyMapProfiles();
      const farmerOnStakeholderMap = stakeholderMapUsers.find((u) => u.id === FARMER_ID);
      expect(farmerOnStakeholderMap.hasAvailableDonations).toBe(true);

      // Generate role-specific markers and popups
      const farmerIcon = buildFarmerMapMarkerIcon(stubMapsApi);
      const buyerIcon = buildBuyerMapMarkerIcon(stubMapsApi);
      const stakeholderIcon = buildStakeholderMapMarkerIcon(stubMapsApi);

      const farmerSvg = decodeURIComponent(farmerIcon.url);
      const buyerSvg = decodeURIComponent(buyerIcon.url);
      const stakeholderSvg = decodeURIComponent(stakeholderIcon.url);

      expect(farmerSvg).toContain(MAP_COLORS.farmer);
      expect(farmerSvg).toContain('>F<');
      expect(buyerSvg).toContain(MAP_COLORS.buyer);
      expect(buyerSvg).toContain('>B<');
      expect(stakeholderSvg).toContain(MAP_COLORS.stakeholder);
      expect(stakeholderSvg).toContain('>S<');

      const farmerPopup = buildRoleMapPopup({
        profile: farmerOnStakeholderMap,
        role: 'farmer',
        coords: { lat: farmerOnStakeholderMap.latitude, lng: farmerOnStakeholderMap.longitude },
        precision: 'Registered location',
      });
      const buyerPopup = buildRoleMapPopup({
        profile: buyerMapUsers.find((u) => u.id === BUYER_ID),
        role: 'buyer',
        coords: { lat: buyerCoords.latitude, lng: buyerCoords.longitude },
        precision: 'Registered location',
      });
      const stakeholderPopup = buildRoleMapPopup({
        profile: stakeholderMapUsers.find((u) => u.id === STAKEHOLDER_ID),
        role: 'stakeholder',
        coords: { lat: stakeholderCoords.latitude, lng: stakeholderCoords.longitude },
        precision: 'Registered location',
      });

      expect(farmerPopup).toContain('is-farmer');
      expect(farmerPopup).toContain(encodeURIComponent(`${farmerCoords.latitude},${farmerCoords.longitude}`));
      expect(buyerPopup).toContain('is-buyer');
      expect(buyerPopup).toContain(encodeURIComponent(`${buyerCoords.latitude},${buyerCoords.longitude}`));
      expect(stakeholderPopup).toContain('is-stakeholder');
      expect(stakeholderPopup).toContain(encodeURIComponent(`${stakeholderCoords.latitude},${stakeholderCoords.longitude}`));

      actualResult = `Saved GPS for Farmer (${farmerCoords.latitude},${farmerCoords.longitude}), Buyer (${buyerCoords.latitude},${buyerCoords.longitude}), Stakeholder (${stakeholderCoords.latitude},${stakeholderCoords.longitude}); map returned 3 authorized profiles (excluded unverified farmer & suspended buyer) with role-specific markers (${MAP_COLORS.farmer}/F, ${MAP_COLORS.buyer}/B, ${MAP_COLORS.stakeholder}/S).`;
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
        'Unit Name: Location Mapping',
        'Test Case ID: INT-032',
        'Test Case Description: Farmer, buyer, and stakeholder save GPS locations and open their maps.',
        'Expected Result: Authorized nearby users appear at correct coordinates with role-specific markers.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
