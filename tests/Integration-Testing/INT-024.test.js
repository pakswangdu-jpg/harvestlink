import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DONATION_MARKER_COLOR, donationAnimation, isDonationAlert } from '../../src/components/map/donationMarker.js';
import { buildFarmerMapMarkerIcon } from '../../src/components/map/farmerMapMarkerIcon.js';
import { buildMapPopup, buildPresenceMarkup } from '../../src/components/map/mapPopupMarkup.js';
import {
  getRoleMarkerKey,
  showProfileMarkerInfo,
  uniqueProfilesById,
} from '../../src/components/map/mapMarkerUtils.js';
import { MAP_COLORS } from '../../src/lib/mapMarkerColors.js';

const FARMER_WITH_SURPLUS_ID = '10000000-0000-4000-8000-000000000024';
const FARMER_NO_SURPLUS_ID = '10000000-0000-4000-8000-000000000124';
const STAKEHOLDER_ID = '20000000-0000-4000-8000-000000000024';
const PRODUCT_ID = '30000000-0000-4000-8000-000000000024';
const DONATION_ID = '40000000-0000-4000-8000-000000000024';

const farmerWithSurplusProfile = {
  id: FARMER_WITH_SURPLUS_ID,
  role: 'farmer',
  name: 'Pedro Reyes',
  farm_name: 'Mandaue Highland Farm',
  address: 'Sitio Proper, Barangay Canduman',
  barangay: 'Canduman',
  municipality: 'Mandaue City',
  zip_code: '6014',
  contact_number: '09171234567',
  latitude: 10.3236,
  longitude: 123.9223,
  verification_status: 'verified',
  account_status: 'active',
  last_active_at: new Date().toISOString(),
  created_at: '2026-11-01T08:00:00.000Z',
};

const farmerNoSurplusProfile = {
  id: FARMER_NO_SURPLUS_ID,
  role: 'farmer',
  name: 'Elena Cruz',
  farm_name: 'Consolacion Valley Farm',
  address: 'Barangay Pitogo',
  barangay: 'Pitogo',
  municipality: 'Consolacion',
  zip_code: '6001',
  contact_number: '09181234567',
  latitude: 10.3767,
  longitude: 123.9574,
  verification_status: 'verified',
  account_status: 'active',
  last_active_at: new Date().toISOString(),
  created_at: '2026-11-02T08:00:00.000Z',
};

const stakeholderProfile = {
  id: STAKEHOLDER_ID,
  role: 'stakeholder',
  name: 'Cebu Community Food Bank',
  organization_name: 'Cebu Community Food Bank',
  organization_type: 'NGO',
  address: 'Osmena Blvd, Cebu City',
  barangay: 'Capitol Site',
  municipality: 'Cebu City',
  zip_code: '6000',
  latitude: 10.3157,
  longitude: 123.8854,
  verification_status: 'verified',
  account_status: 'active',
  last_active_at: new Date().toISOString(),
  created_at: '2026-11-03T08:00:00.000Z',
};

const db = {
  profiles: [farmerWithSurplusProfile, farmerNoSurplusProfile, stakeholderProfile],
  products: [],
  donations: [],
  donation_claims: [],
  ratings: [{ farmer_id: FARMER_WITH_SURPLUS_ID, rating: 5 }],
};

let activeProfile = farmerWithSurplusProfile;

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
    neq(column, value) {
      filters.push((row) => row[column] !== value);
      return chain;
    },
    gt(column, value) {
      filters.push((row) => Number(row[column]) > Number(value));
      return chain;
    },
    not(column, op, value) {
      if (op === 'is' && value === null) {
        filters.push((row) => row[column] !== null && row[column] !== undefined);
      }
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
    const qty = args.p_quantity != null ? Number(args.p_quantity) : Number(product.quantity);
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
vi.mock('../../backend/src/middleware/requireAuth.js', () => ({
  invalidateAuthCacheForUser: vi.fn(),
}));
vi.mock('../../src/lib/supabaseClient.js', () => ({
  supabase: { auth: {} },
}));

const {
  createDonation: createDonationController,
  listDonations: listDonationsController,
} = await import('../../backend/src/controllers/donations.controller.js');
const {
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
    post: vi.fn((path, body) => {
      if (path === '/donations') return invokeController(createDonationController, { body });
      throw new Error(`Unexpected POST ${path}`);
    }),
    get: vi.fn((path) => {
      const [base, qs = ''] = path.split('?');
      const query = Object.fromEntries(new URLSearchParams(qs).entries());
      if (base === '/donations') return invokeController(listDonationsController, { query });
      if (base === '/profiles/nearby-map') return invokeController(getNearbyMapProfilesController, { query });
      throw new Error(`Unexpected GET ${path}`);
    }),
  },
}));

const { createDonation, getAvailableDonations } = await import('../../src/services/donationService.js');
const { getNearbyMapProfiles } = await import('../../src/services/authService.js');

function createMockMapsApi() {
  return {
    Animation: { BOUNCE: 1 },
    Size: class Size {
      constructor(width, height) {
        this.width = width;
        this.height = height;
      }
    },
    Point: class Point {
      constructor(x, y) {
        this.x = x;
        this.y = y;
      }
    },
  };
}

describe('INT-024 – Donation and Location Mapping', () => {
  beforeEach(() => {
    db.donations = [];
    db.donation_claims = [];
    db.products = [{
      id: PRODUCT_ID,
      farmer_id: FARMER_WITH_SURPLUS_ID,
      name: 'Ripe Mangoes',
      category: 'Fruits',
      unit: 'kg',
      quantity: 25,
      location: 'Mandaue City',
      description: 'Surplus Cebu mangoes for community distribution',
      image_url: 'https://storage.harvestlink.test/products/mangoes.jpg',
      status: 'active',
    }];
    activeProfile = farmerWithSurplusProfile;
    mockRpc.mockClear();
  });

  it('Displays nearby surplus donation marker at exact coordinates with eligible pulse effect, popup details, and no duplicates', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      activeProfile = farmerWithSurplusProfile;
      const published = await createDonation({ id: PRODUCT_ID }, '2027-06-30T10:00:00.000Z', 12);

      activeProfile = stakeholderProfile;
      const [nearbyProfiles, availableDonations] = await Promise.all([
        getNearbyMapProfiles(),
        getAvailableDonations(),
      ]);

      const farmerProfilesRaw = nearbyProfiles.filter((p) => p.role === 'farmer');
      // Pass a duplicated entry to verify uniqueProfilesById prevents duplicate markers
      const dedupedFarmers = uniqueProfilesById([...farmerProfilesRaw, farmerProfilesRaw[0]]);
      expect(dedupedFarmers).toHaveLength(2);

      const mapsApi = createMockMapsApi();
      const markersByKey = new Map();

      dedupedFarmers.forEach((farmer) => {
        const coords = { lat: farmer.latitude, lng: farmer.longitude, precision: 'registered' };
        const alertEligible = isDonationAlert(farmer, coords);
        const animation = donationAnimation(mapsApi, alertEligible);
        const icon = buildFarmerMapMarkerIcon(mapsApi, { donationAlert: alertEligible, alert: alertEligible });
        const farmerDonations = availableDonations.filter((d) => d.farmerId === farmer.id);
        const donationList = farmerDonations
          .map((d) => `${d.productName} — ${d.availableQuantity} ${d.unit}`)
          .join('<br/>');
        const popupHtml = buildMapPopup({
          name: farmer.farmName || farmer.name,
          person: farmer.name,
          roleLabel: 'Farmer',
          roleTone: 'farmer',
          verificationLabel: farmer.verificationStatus === 'verified' ? 'Verified' : '',
          municipality: farmer.municipality,
          address: farmer.address,
          barangay: farmer.barangay,
          zipCode: farmer.zipCode,
          fullAddress: true,
          coords,
          contactNumber: farmer.contactNumber,
          presence: buildPresenceMarkup(farmer),
          precision: 'Registered location',
          products: alertEligible
            ? `<strong>Available donations</strong><br/>${donationList}`
            : '<small class="muted">No surplus donations</small>',
          links: [
            ...(alertEligible ? [{ href: '/stakeholder-donations', label: 'View donation' }] : []),
            { href: `/messages/direct/${farmer.id}`, label: 'Contact farmer' },
          ],
        });

        const key = getRoleMarkerKey('farmer', farmer.id);
        const markerState = {
          position: coords,
          zIndex: alertEligible ? 750 : 700,
          setPosition: vi.fn((pos) => { markerState.position = pos; }),
          getPosition: () => markerState.position,
          setZIndex: vi.fn((z) => { markerState.zIndex = z; }),
          getZIndex: () => markerState.zIndex,
          setIcon: vi.fn(),
        };
        const infoWindowState = {
          content: popupHtml,
          opened: false,
          setContent: vi.fn((html) => { infoWindowState.content = html; }),
          open: vi.fn(() => { infoWindowState.opened = true; }),
          close: vi.fn(() => { infoWindowState.opened = false; }),
        };

        markersByKey.set(key, {
          key,
          role: 'farmer',
          userId: farmer.id,
          title: alertEligible ? `${farmer.farmName}: surplus donation available` : farmer.farmName,
          position: coords,
          donationAlert: alertEligible,
          animation,
          icon,
          popupHtml,
          marker: markerState,
          infoWindow: infoWindowState,
        });
      });

      const surplusKey = getRoleMarkerKey('farmer', FARMER_WITH_SURPLUS_ID);
      const nonSurplusKey = getRoleMarkerKey('farmer', FARMER_NO_SURPLUS_ID);
      expect(markersByKey.size).toBe(2);

      const surplusMarker = markersByKey.get(surplusKey);
      const nonSurplusMarker = markersByKey.get(nonSurplusKey);

      // Verify coordinates and pulse eligibility for farmer with active surplus
      expect(surplusMarker.position.lat).toBe(10.3236);
      expect(surplusMarker.position.lng).toBe(123.9223);
      expect(surplusMarker.donationAlert).toBe(true);
      expect(surplusMarker.animation).toBe(mapsApi.Animation.BOUNCE);
      expect(decodeURIComponent(surplusMarker.icon.url)).toContain(DONATION_MARKER_COLOR);
      expect(decodeURIComponent(surplusMarker.icon.url)).toContain('opacity="0.45"');

      // Verify pulse is NOT enabled for farmer without active surplus
      expect(nonSurplusMarker.donationAlert).toBe(false);
      expect(nonSurplusMarker.animation).toBeNull();
      expect(decodeURIComponent(nonSurplusMarker.icon.url)).toContain(MAP_COLORS.farmer);
      expect(decodeURIComponent(nonSurplusMarker.icon.url)).not.toContain('opacity="0.45"');

      // Simulate stakeholder selecting the surplus farmer's marker
      const mockMap = { getZoom: () => 13 };
      const openInfoWindowRef = { current: null };
      showProfileMarkerInfo(mockMap, mapsApi, surplusMarker, { current: markersByKey }, openInfoWindowRef);

      expect(surplusMarker.isSelected).toBe(true);
      expect(surplusMarker.infoWindow.opened).toBe(true);
      expect(surplusMarker.infoWindow.content).toContain('Mandaue Highland Farm');
      expect(surplusMarker.infoWindow.content).toContain('Available donations');
      expect(surplusMarker.infoWindow.content).toContain(`${published.productName} — 12 kg`);
      expect(surplusMarker.infoWindow.content).toContain('/stakeholder-donations');

      actualResult = `Map rendered ${markersByKey.size} unique farmer markers (0 duplicates). Surplus marker "${surplusKey}" at (${surplusMarker.position.lat}, ${surplusMarker.position.lng}) has donationAlert=${surplusMarker.donationAlert}, animation=BOUNCE, and popup showing "${published.productName} — 12 kg"; non-surplus marker "${nonSurplusKey}" has donationAlert=${nonSurplusMarker.donationAlert} and animation=null.`;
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
        'Unit Name: Donation and Location Mapping',
        'Test Case ID: INT-024',
        'Test Case Description: Farmer posts surplus; nearby stakeholder opens the map and selects its marker.',
        'Expected Result: Marker appears at the correct location with an eligible pulse effect and no duplicate markers.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
