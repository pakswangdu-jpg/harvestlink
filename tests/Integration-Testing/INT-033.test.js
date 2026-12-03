import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getMapProfilesForRole } from '../../src/components/map/mapDirectoryProfiles.js';
import {
  applyMarkerStackLayout,
  getOverlappingMarkerEntries,
  getRoleMarkerKey,
  syncMarkerPositions,
  uniqueProfilesById,
} from '../../src/components/map/mapMarkerUtils.js';
import { nearbyMapPoints, validateCoordinates } from '../../src/utils/geo.js';

const FARMER_ID = '10000000-0000-4000-8000-000000000033';
const BUYER_ID = '20000000-0000-4000-8000-000000000033';
const STAKEHOLDER_ID = '30000000-0000-4000-8000-000000000033';

const INITIAL_FARMER_COORDS = { latitude: 10.3237, longitude: 123.9224 };
const UPDATED_FARMER_COORDS = { latitude: 10.3778, longitude: 123.9564 };

const db = {
  profiles: [],
  donations: [],
  ratings: [],
  products: [],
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

function createStubMarker(initialPos) {
  let pos = { ...initialPos };
  return {
    setPosition: vi.fn((nextPos) => {
      pos = { ...nextPos };
    }),
    getPosition: () => pos,
    setMap: vi.fn(),
    get position() {
      return pos;
    },
  };
}

function syncMapRegistry(registry, fetchedProfiles, viewer) {
  const deduped = uniqueProfilesById(fetchedProfiles);
  const farmers = getMapProfilesForRole(deduped, [], 'farmer', '', true, ['name', 'farmName', 'municipality'], viewer);
  const buyers = getMapProfilesForRole(deduped, [], 'buyer', '', true, ['name', 'municipality'], viewer);
  const stakeholders = getMapProfilesForRole(deduped, [], 'stakeholder', '', true, ['name', 'organizationName', 'municipality'], viewer);

  const allProfiles = [...farmers, ...buyers, ...stakeholders];
  const seenKeys = new Set();

  allProfiles.forEach((profile) => {
    const coords = validateCoordinates(profile.latitude, profile.longitude);
    if (!coords) return;
    const key = getRoleMarkerKey(profile.role, profile.id);
    seenKeys.add(key);

    const existing = registry.get(key);
    if (existing) {
      existing.position = coords;
      return;
    }
    registry.set(key, {
      key,
      role: profile.role,
      userId: String(profile.id),
      title: profile.farmName || profile.organizationName || profile.name,
      position: coords,
      marker: createStubMarker(coords),
    });
  });

  for (const [key, entry] of registry.entries()) {
    if (!seenKeys.has(key)) {
      entry.marker.setMap(null);
      registry.delete(key);
    }
  }

  syncMarkerPositions([...registry.values()]);
  return [...registry.values()];
}

describe('INT-033 – Map Marker Synchronization', () => {
  beforeEach(() => {
    db.profiles = [
      {
        id: FARMER_ID,
        role: 'farmer',
        name: 'Juan Dela Cruz',
        farm_name: 'Mandaue Highland Farm',
        municipality: 'Mandaue City',
        latitude: INITIAL_FARMER_COORDS.latitude,
        longitude: INITIAL_FARMER_COORDS.longitude,
        verification_status: 'verified',
        account_status: 'active',
        created_at: '2026-02-01T08:00:00.000Z',
      },
      {
        id: BUYER_ID,
        role: 'buyer',
        name: 'Maria Santos',
        municipality: 'Cebu City',
        latitude: 10.3157,
        longitude: 123.8854,
        verification_status: 'verified',
        account_status: 'active',
        created_at: '2026-02-02T08:00:00.000Z',
      },
      {
        id: STAKEHOLDER_ID,
        role: 'stakeholder',
        name: 'Elena Reyes',
        organization_name: 'Cebu Relief Cooperative',
        municipality: 'Lapu-Lapu City',
        latitude: 10.3103,
        longitude: 123.9494,
        verification_status: 'verified',
        account_status: 'active',
        created_at: '2026-02-03T08:00:00.000Z',
      },
    ];
    activeProfile = db.profiles[0];
  });

  it('Updates farmer GPS location and synchronizes buyer and stakeholder maps on zoom and refresh without duplicates', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      const buyerRegistry = new Map();
      const stakeholderRegistry = new Map();

      // Initial map load for Buyer and Stakeholder
      activeProfile = db.profiles.find((p) => p.id === BUYER_ID);
      const initialBuyerFetch = await getNearbyMapProfiles();
      syncMapRegistry(buyerRegistry, initialBuyerFetch, { id: BUYER_ID, role: 'buyer' });

      activeProfile = db.profiles.find((p) => p.id === STAKEHOLDER_ID);
      const initialStakeholderFetch = await getNearbyMapProfiles();
      syncMapRegistry(stakeholderRegistry, initialStakeholderFetch, { id: STAKEHOLDER_ID, role: 'stakeholder' });

      const farmerKey = getRoleMarkerKey('farmer', FARMER_ID);
      expect(buyerRegistry.get(farmerKey).marker.getPosition()).toEqual({
        lat: INITIAL_FARMER_COORDS.latitude,
        lng: INITIAL_FARMER_COORDS.longitude,
      });

      // Farmer updates GPS location to Consolacion
      activeProfile = db.profiles.find((p) => p.id === FARMER_ID);
      const updatedFarmer = await updateUserProfile(FARMER_ID, {
        latitude: UPDATED_FARMER_COORDS.latitude,
        longitude: UPDATED_FARMER_COORDS.longitude,
        municipality: 'Consolacion',
      });
      expect(updatedFarmer.latitude).toBe(UPDATED_FARMER_COORDS.latitude);
      expect(updatedFarmer.longitude).toBe(UPDATED_FARMER_COORDS.longitude);

      // Buyer and Stakeholder refresh map (include a duplicate row to verify deduplication)
      activeProfile = db.profiles.find((p) => p.id === BUYER_ID);
      const refreshedBuyerFetch = await getNearbyMapProfiles();
      const buyerEntries = syncMapRegistry(
        buyerRegistry,
        [...refreshedBuyerFetch, refreshedBuyerFetch.find((p) => p.id === FARMER_ID)],
        { id: BUYER_ID, role: 'buyer' },
      );

      activeProfile = db.profiles.find((p) => p.id === STAKEHOLDER_ID);
      const refreshedStakeholderFetch = await getNearbyMapProfiles();
      const stakeholderEntries = syncMapRegistry(
        stakeholderRegistry,
        [...refreshedStakeholderFetch, refreshedStakeholderFetch.find((p) => p.id === FARMER_ID)],
        { id: STAKEHOLDER_ID, role: 'stakeholder' },
      );

      // Simulate zoom changes (zoom 10 -> 14 -> 16) triggering stack layout and overlap checks
      for (const zoom of [10, 14, 16]) {
        applyMarkerStackLayout(buyerEntries);
        applyMarkerStackLayout(stakeholderEntries);
        expect(getOverlappingMarkerEntries(buyerEntries, farmerKey, zoom)).toHaveLength(0);
      }

      // Verify updated coordinates, zero outdated positions, and zero duplicates
      const buyerFarmerMarkers = buyerEntries.filter((e) => e.userId === FARMER_ID);
      const stakeholderFarmerMarkers = stakeholderEntries.filter((e) => e.userId === FARMER_ID);

      expect(buyerFarmerMarkers).toHaveLength(1);
      expect(stakeholderFarmerMarkers).toHaveLength(1);
      expect(buyerRegistry.size).toBe(3);
      expect(stakeholderRegistry.size).toBe(3);

      const expectedPos = { lat: UPDATED_FARMER_COORDS.latitude, lng: UPDATED_FARMER_COORDS.longitude };
      expect(buyerFarmerMarkers[0].marker.getPosition()).toEqual(expectedPos);
      expect(buyerFarmerMarkers[0].displayPosition).toEqual(expectedPos);
      expect(stakeholderFarmerMarkers[0].marker.getPosition()).toEqual(expectedPos);
      expect(stakeholderFarmerMarkers[0].displayPosition).toEqual(expectedPos);
      expect(buyerFarmerMarkers[0].marker.setPosition).toHaveBeenCalledWith(expectedPos);

      const nearbyPoints = nearbyMapPoints(
        { lat: 10.3157, lng: 123.8854 },
        buyerEntries.filter((e) => e.userId !== BUYER_ID).map((e) => e.position),
      );
      expect(nearbyPoints).toContainEqual(expectedPos);

      actualResult = `Farmer GPS moved from (${INITIAL_FARMER_COORDS.latitude},${INITIAL_FARMER_COORDS.longitude}) to (${UPDATED_FARMER_COORDS.latitude},${UPDATED_FARMER_COORDS.longitude}); after refresh and zoom levels 10/14/16, Buyer (${buyerRegistry.size} markers) and Stakeholder (${stakeholderRegistry.size} markers) both show exactly 1 farmer marker at (${expectedPos.lat},${expectedPos.lng}) with 0 outdated or duplicate markers.`;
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
        'Unit Name: Map Marker Synchronization',
        'Test Case ID: INT-033',
        'Test Case Description: Farmer updates GPS location; buyer and stakeholder zoom and refresh the map.',
        'Expected Result: Updated marker remains correctly positioned without outdated or duplicate markers.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
