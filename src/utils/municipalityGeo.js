import { CEBU_MUNICIPALITIES_GEOJSON } from '../data/cebuMunicipalitiesGeoJson.js';
import { normalizeCebuMunicipality } from '../../backend/shared/municipality.js';
import { getRegisteredCoordinates, sortByRegisteredDistance, validateCoordinates } from './geo.js';

const FEATURES = Array.isArray(CEBU_MUNICIPALITIES_GEOJSON?.features)
  ? CEBU_MUNICIPALITIES_GEOJSON.features
  : [];

const FEATURE_BY_NAME = new Map(
  FEATURES.map((feature) => [feature.properties.name, feature]),
);

export const CEBU_BOUNDARY_MUNICIPALITIES = FEATURES.map((feature) => feature.properties.name);

const EDGE_EPSILON = 1e-9;

function isPointOnSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const squaredLength = dx * dx + dy * dy;
  if (squaredLength === 0) {
    return Math.hypot(px - ax, py - ay) <= EDGE_EPSILON;
  }
  const length = Math.sqrt(squaredLength);
  const cross = Math.abs((py - ay) * dx - (px - ax) * dy);
  if (cross > EDGE_EPSILON * length) return false;
  const dot = (px - ax) * dx + (py - ay) * dy;
  return dot >= -EDGE_EPSILON * length && dot <= squaredLength + EDGE_EPSILON * length;
}

export function isPointInRing(lng, lat, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (isPointOnSegment(lng, lat, xi, yi, xj, yj)) return true;
    const intersects = ((yi > lat) !== (yj > lat))
      && (lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi);
    if (intersects) inside = !inside;
  }
  return inside;
}

function isPointInPolygonRings(lng, lat, rings) {
  if (!Array.isArray(rings) || !rings.length) return false;
  if (!isPointInRing(lng, lat, rings[0])) return false;
  for (let holeIndex = 1; holeIndex < rings.length; holeIndex += 1) {
    if (isPointInRing(lng, lat, rings[holeIndex])) return false;
  }
  return true;
}

export function isPointInFeature(point, feature) {
  const coords = validateCoordinates(point?.lat, point?.lng);
  if (!coords || !feature?.geometry) return false;

  const bbox = feature.properties?.bbox;
  if (Array.isArray(bbox) && bbox.length === 4) {
    const [minLng, minLat, maxLng, maxLat] = bbox;
    if (coords.lng < minLng - EDGE_EPSILON || coords.lng > maxLng + EDGE_EPSILON
        || coords.lat < minLat - EDGE_EPSILON || coords.lat > maxLat + EDGE_EPSILON) {
      return false;
    }
  }

  const { type, coordinates } = feature.geometry;
  if (type === 'Polygon') {
    return isPointInPolygonRings(coords.lng, coords.lat, coordinates);
  }
  if (type === 'MultiPolygon') {
    return coordinates.some((polygonRings) => isPointInPolygonRings(coords.lng, coords.lat, polygonRings));
  }
  return false;
}

export function getMunicipalityFeature(municipalityName) {
  const canonical = normalizeCebuMunicipality(municipalityName);
  if (!canonical) return null;
  return FEATURE_BY_NAME.get(canonical) || null;
}

export function getMunicipalityGeoJson(municipalityName) {
  const feature = getMunicipalityFeature(municipalityName);
  if (!feature) return null;
  return {
    type: 'FeatureCollection',
    features: [feature],
  };
}

export function getMunicipalityBounds(municipalityName) {
  const feature = getMunicipalityFeature(municipalityName);
  const bbox = feature?.properties?.bbox;
  if (!Array.isArray(bbox) || bbox.length !== 4) return null;
  const [west, south, east, north] = bbox;
  return { south, west, north, east };
}

export function getMunicipalityPolygonPaths(municipalityName) {
  const feature = getMunicipalityFeature(municipalityName);
  if (!feature?.geometry) return [];
  const toRingPath = (ring) => ring.map(([lng, lat]) => ({ lat, lng }));
  if (feature.geometry.type === 'Polygon') {
    return [feature.geometry.coordinates.map(toRingPath)];
  }
  if (feature.geometry.type === 'MultiPolygon') {
    return feature.geometry.coordinates.map((polygon) => polygon.map(toRingPath));
  }
  return [];
}

export function isPointInMunicipality(point, municipalityName) {
  const feature = getMunicipalityFeature(municipalityName);
  if (!feature) return false;
  return isPointInFeature(point, feature);
}

export function findMunicipalityByCoordinates(point) {
  const coords = validateCoordinates(point?.lat, point?.lng);
  if (!coords) return null;
  const match = FEATURES.find((feature) => isPointInFeature(coords, feature));
  return match ? match.properties.name : null;
}

export function resolveBuyerDefaultMunicipality(profile) {
  const coords = getRegisteredCoordinates(profile);
  const byCoords = coords ? findMunicipalityByCoordinates(coords) : null;
  if (byCoords) return byCoords;
  const byProfile = normalizeCebuMunicipality(profile?.municipality, profile?.address);
  if (byProfile && FEATURE_BY_NAME.has(byProfile)) return byProfile;
  return 'Cebu City';
}

export function resolveFarmerMunicipality(farmer) {
  const coords = getRegisteredCoordinates(farmer);
  if (coords) {
    const byPolygon = findMunicipalityByCoordinates(coords);
    if (byPolygon) return byPolygon;
  }
  return normalizeCebuMunicipality(farmer?.municipality, farmer?.address);
}

export function isFarmerInMunicipality(farmer, selectedMunicipality) {
  const canonical = normalizeCebuMunicipality(selectedMunicipality);
  if (!canonical || !FEATURE_BY_NAME.has(canonical)) return false;
  const coords = getRegisteredCoordinates(farmer);
  if (!coords) return false;
  return isPointInMunicipality(coords, canonical);
}

export function filterFarmersByMunicipality(farmers, selectedMunicipality, viewerOrigin = null) {
  const canonical = normalizeCebuMunicipality(selectedMunicipality);
  if (!canonical || !FEATURE_BY_NAME.has(canonical)) return [];

  const matching = (Array.isArray(farmers) ? farmers : []).filter((farmer) => (
    isFarmerInMunicipality(farmer, canonical)
  ));
  return sortByRegisteredDistance(viewerOrigin, matching).map((farmer) => ({
    ...farmer,
    resolvedMunicipality: canonical,
  }));
}

export function getMunicipalityFarmerCounts(farmers) {
  const counts = {};
  CEBU_BOUNDARY_MUNICIPALITIES.forEach((name) => {
    counts[name] = 0;
  });
  (Array.isArray(farmers) ? farmers : []).forEach((farmer) => {
    const coords = getRegisteredCoordinates(farmer);
    if (!coords) return;
    const municipality = findMunicipalityByCoordinates(coords);
    if (municipality && municipality in counts) {
      counts[municipality] += 1;
    }
  });
  return counts;
}
