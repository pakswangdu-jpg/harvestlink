import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('Nearby UI uses municipality GeoJSON boundary filtering, selector, real distances, and View Products action', async () => {
  const source = await readFile(new URL('../src/features/buyer/BuyerDashboard.jsx', import.meta.url), 'utf8');
  const mapStart = source.indexOf('<DeliveryMap');
  const map = source.slice(mapStart, source.indexOf('/>', mapStart) + 2);
  for (const input of [
    'farmers={nearbyFarmers}',
    'buyers={[]}',
    'stakeholders={[]}',
    'nearbyView',
    'boundaryGeoJson={selectedBoundaryGeoJson}',
    'boundaryBounds={selectedBoundaryBounds}',
    'boundaryName={selectedMunicipality}',
    'viewerCoords={nearbyOrigin}',
    "viewerAddress={currentUser.address || currentUser.municipality || ''}",
  ]) {
    assert.ok(map.includes(input), `Expected DeliveryMap prop: ${input}`);
  }
  assert.match(source, /filterFarmersByMunicipality/);
  assert.match(source, /resolveBuyerDefaultMunicipality/);
  assert.match(source, /id="nearby-municipality-select"/);
  assert.match(source, /formatNearbyDistance\(distanceKm\)/);
  assert.match(source, /View Products/);
  assert.match(source, /No verified farmers found in this municipality yet\./);
  assert.match(source, /Explore other municipalities/);
  assert.doesNotMatch(source, /filterNearbyByRegisteredDistance/);
  assert.doesNotMatch(source, /within 10 km/);
});

test('DeliveryMap renders municipality GeoJSON boundary polygon and uses registered coordinates for boundary farmers', async () => {
  const source = await readFile(new URL('../src/components/orders/DeliveryMap.jsx', import.meta.url), 'utf8');
  assert.match(source, /new mapsApi\.Data\(\{ map \}\)/);
  assert.match(source, /dataLayer\.addGeoJson\(boundaryGeoJson\)/);
  assert.match(source, /registeredOnly: useRegisteredOnlyFarmers/);
  assert.match(source, /boundaryBounds/);
});

test('Nearby styles target surrounding UI only, with compact rows and responsive outer layout', async () => {
  const css = await readFile(new URL('../src/features/buyer/BuyerNearbyFarmers.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /delivery-map|gm-style|fullscreen|linear-gradient|box-shadow/);
  assert.match(css, /grid-template-columns: minmax\(0, 1\.8fr\) minmax\(320px, 1fr\)/);
  assert.match(css, /padding: 15px 16px/);
  assert.match(css, /\.nearby-farmers-list li \{[^}]*border-bottom: 1px solid var\(--line\)/);
  assert.match(css, /\.nearby-distance-badge\.is-unavailable \{[^}]*color: var\(--muted\)/);
  assert.match(css, /@container \(max-width: 950px\)/);
});
