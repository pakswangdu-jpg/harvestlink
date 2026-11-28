import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeCebuMunicipality } from '../backend/shared/municipality.js';
import {
  CEBU_BOUNDARY_MUNICIPALITIES,
  filterFarmersByMunicipality,
  findMunicipalityByCoordinates,
  getMunicipalityBounds,
  getMunicipalityFarmerCounts,
  getMunicipalityGeoJson,
  isPointInMunicipality,
  resolveBuyerDefaultMunicipality,
} from '../src/utils/municipalityGeo.js';

const MANDAUE_BUYER = {
  id: 'buyer-mandaue',
  role: 'buyer',
  municipality: 'Mandaue City',
  latitude: 10.3236,
  longitude: 123.9465,
};

const FARMERS = [
  { id: 'mandaue-mantuyong', name: 'Doms Farm', farmName: 'DOMS FARM', municipality: 'Mandaue', latitude: 10.3237, longitude: 123.9422 },
  { id: 'mandaue-guizo', name: 'Guizo Growers', farmName: 'Guizo Fresh', municipality: 'Mandaue City', latitude: 10.3315, longitude: 123.9368 },
  { id: 'cebu-it-park', name: 'Apas Urban Farm', farmName: 'Apas Greens', municipality: 'Cebu City', latitude: 10.3304, longitude: 123.9064 },
  { id: 'lapu-agus', name: 'Mactan Harvest', farmName: 'Agus Farm', municipality: 'Lapu-Lapu City', latitude: 10.2810, longitude: 123.9720 },
  { id: 'no-coords', name: 'Unlocated Farmer', municipality: 'Mandaue City', latitude: null, longitude: null },
  { id: 'wrong-label-in-cebu', name: 'Mislabeled', municipality: 'Mandaue City', latitude: 10.3210, longitude: 123.9130 },
];

test('GeoJSON dataset covers all 53 Cebu municipalities including Mandaue City, Cebu City, and Lapu-Lapu City', () => {
  assert.equal(CEBU_BOUNDARY_MUNICIPALITIES.length, 53);
  for (const name of ['Mandaue City', 'Cebu City', 'Lapu-Lapu City', 'Talisay City', 'Consolacion', 'Medellin']) {
    assert.ok(CEBU_BOUNDARY_MUNICIPALITIES.includes(name), `Missing ${name}`);
    const geoJson = getMunicipalityGeoJson(name);
    assert.equal(geoJson.type, 'FeatureCollection');
    assert.equal(geoJson.features.length, 1);
    const bounds = getMunicipalityBounds(name);
    assert.ok(bounds.south < bounds.north && bounds.west < bounds.east);
  }
});

test('point-in-polygon filters farmers by exact municipality boundary rather than 10 km radius', () => {
  // Cebu City IT Park is ~4 km from Mandaue buyer, but MUST NOT appear in Mandaue City
  assert.equal(isPointInMunicipality({ lat: 10.3304, lng: 123.9064 }, 'Mandaue City'), false);
  assert.equal(isPointInMunicipality({ lat: 10.3304, lng: 123.9064 }, 'Cebu City'), true);

  const mandaueFarmers = filterFarmersByMunicipality(FARMERS, 'Mandaue City', {
    lat: MANDAUE_BUYER.latitude,
    lng: MANDAUE_BUYER.longitude,
  });
  assert.deepEqual(mandaueFarmers.map((farmer) => farmer.id), ['mandaue-mantuyong', 'mandaue-guizo']);
  assert.ok(mandaueFarmers[0].distanceKm < mandaueFarmers[1].distanceKm);
  assert.equal(mandaueFarmers[0].resolvedMunicipality, 'Mandaue City');

  // Selecting Cebu City includes both the Cebu City farmer and the farmer whose real coordinates are in Mabolo (Cebu City)
  const cebuFarmers = filterFarmersByMunicipality(FARMERS, 'Cebu City', {
    lat: MANDAUE_BUYER.latitude,
    lng: MANDAUE_BUYER.longitude,
  });
  assert.deepEqual(cebuFarmers.map((farmer) => farmer.id).sort(), ['cebu-it-park', 'wrong-label-in-cebu']);

  // Selecting Lapu-Lapu City shows only Lapu-Lapu farmers
  const lapuFarmers = filterFarmersByMunicipality(FARMERS, 'Lapu-Lapu City');
  assert.deepEqual(lapuFarmers.map((farmer) => farmer.id), ['lapu-agus']);

  // Selecting an empty municipality returns []
  assert.deepEqual(filterFarmersByMunicipality(FARMERS, 'Dalaguete'), []);
});

test('municipality normalization and buyer default resolution handle real Philippine address formats consistently', () => {
  assert.equal(normalizeCebuMunicipality('City of Mandaue'), 'Mandaue City');
  assert.equal(normalizeCebuMunicipality('Mandaue', 'Cebu'), 'Mandaue City');
  assert.equal(normalizeCebuMunicipality('B. Ceniza, Mandaue, Cebu, Philippines, Mantuyong, Mandaue City, 6014'), 'Mandaue City');
  assert.equal(normalizeCebuMunicipality('City of Lapu-Lapu'), 'Lapu-Lapu City');
  assert.equal(normalizeCebuMunicipality('Sta. Fe, Cebu'), 'Santa Fe');
  assert.equal(normalizeCebuMunicipality('Cebu City, Cebu, Philippines'), 'Cebu City');

  assert.equal(findMunicipalityByCoordinates({ lat: 10.3237, lng: 123.9422 }), 'Mandaue City');
  assert.equal(resolveBuyerDefaultMunicipality(MANDAUE_BUYER), 'Mandaue City');
  assert.equal(resolveBuyerDefaultMunicipality({ municipality: 'City of Lapu-Lapu' }), 'Lapu-Lapu City');

  const counts = getMunicipalityFarmerCounts(FARMERS);
  assert.equal(counts['Mandaue City'], 2);
  assert.equal(counts['Cebu City'], 2);
  assert.equal(counts['Lapu-Lapu City'], 1);
  assert.equal(counts.Dalaguete, 0);
});
