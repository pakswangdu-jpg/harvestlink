export const CEBU_MUNICIPALITIES_CANONICAL = [
  'Alcantara',
  'Alcoy',
  'Alegria',
  'Aloguinsan',
  'Argao',
  'Asturias',
  'Badian',
  'Balamban',
  'Bantayan',
  'Barili',
  'Bogo City',
  'Boljoon',
  'Borbon',
  'Carcar City',
  'Carmen',
  'Catmon',
  'Cebu City',
  'Compostela',
  'Consolacion',
  'Cordova',
  'Daanbantayan',
  'Dalaguete',
  'Danao City',
  'Dumanjug',
  'Ginatilan',
  'Lapu-Lapu City',
  'Liloan',
  'Madridejos',
  'Malabuyoc',
  'Mandaue City',
  'Medellin',
  'Minglanilla',
  'Moalboal',
  'Naga City',
  'Oslob',
  'Pilar',
  'Pinamungajan',
  'Poro',
  'Ronda',
  'Samboan',
  'San Fernando',
  'San Francisco',
  'San Remigio',
  'Santa Fe',
  'Santander',
  'Sibonga',
  'Sogod',
  'Tabogon',
  'Tabuelan',
  'Talisay City',
  'Toledo City',
  'Tuburan',
  'Tudela',
];

const MUNICIPALITY_ALIASES = {
  opon: 'Lapu-Lapu City',
  stafe: 'Santa Fe',
  santafe: 'Santa Fe',
  sanfernando: 'San Fernando',
  sanfrancisco: 'San Francisco',
  sanremigio: 'San Remigio',
  lapulapu: 'Lapu-Lapu City',
  lapulapucity: 'Lapu-Lapu City',
};

function normalizeToken(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\bsta\.?\s+/g, 'santa ')
    .replace(/^(?:city|municipality)\s+of\s+/, '')
    .replace(/\s+city$/, '')
    .replace(/[^a-z0-9]/g, '');
}

const CANONICAL_BY_TOKEN = new Map();
for (const name of CEBU_MUNICIPALITIES_CANONICAL) {
  CANONICAL_BY_TOKEN.set(normalizeToken(name), name);
}
for (const [alias, canonical] of Object.entries(MUNICIPALITY_ALIASES)) {
  CANONICAL_BY_TOKEN.set(alias, canonical);
}

/**
 * Resolve any Cebu municipality/city name or comma-separated address string to its
 * canonical HarvestLink Cebu municipality name (e.g. "City of Mandaue" -> "Mandaue City").
 * Avoids letting the province token "Cebu" override another municipality in the same address.
 */
export function normalizeCebuMunicipality(...values) {
  const parts = values
    .flatMap((value) => String(value || '').split(','))
    .map((part) => part.trim())
    .filter(Boolean);

  let explicitCebuCity = false;
  let bareCebuSeen = false;

  for (const part of parts) {
    const lower = part.toLowerCase().replace(/\s+/g, ' ');
    if (lower === 'cebu city' || lower === 'city of cebu') {
      explicitCebuCity = true;
      continue;
    }
    if (lower === 'cebu' || lower === 'cebu province' || lower === 'province of cebu') {
      bareCebuSeen = true;
      continue;
    }

    const token = normalizeToken(part);
    if (!token) continue;
    const exact = CANONICAL_BY_TOKEN.get(token);
    if (exact && exact !== 'Cebu City') return exact;
  }

  if (explicitCebuCity) return 'Cebu City';

  // Secondary pass: substring match inside free-form phrases (e.g. "Mantuyong Mandaue City 6014")
  for (const part of parts) {
    const lower = part.toLowerCase();
    for (const name of CEBU_MUNICIPALITIES_CANONICAL) {
      if (name === 'Cebu City') continue;
      const base = name.replace(/\s+City$/i, '').toLowerCase();
      const pattern = new RegExp(`\\b${base.replace(/[-]/g, '[-\\s]?')}(?:\\s+city)?\\b`, 'i');
      if (pattern.test(lower)) return name;
    }
  }

  for (const part of parts) {
    if (/\bcebu\s+city\b|\bcity\s+of\s+cebu\b/i.test(part)) return 'Cebu City';
  }

  if (bareCebuSeen) return 'Cebu City';
  return null;
}

export const CEBU_MUNICIPALITY_ZIP_CODES = {
  Alcantara: '6033',
  Alcoy: '6023',
  Alegria: '6030',
  Aloguinsan: '6040',
  Argao: '6021',
  Asturias: '6042',
  Badian: '6031',
  Balamban: '6041',
  Bantayan: '6052',
  Barili: '6036',
  'Bogo City': '6010',
  Boljoon: '6024',
  Borbon: '6008',
  'Carcar City': '6019',
  Carmen: '6005',
  Catmon: '6006',
  'Cebu City': '6000',
  Compostela: '6003',
  Consolacion: '6001',
  Cordova: '6017',
  Daanbantayan: '6013',
  Dalaguete: '6022',
  'Danao City': '6004',
  Dumanjug: '6035',
  Ginatilan: '6028',
  'Lapu-Lapu City': '6015',
  Liloan: '6002',
  Madridejos: '6053',
  Malabuyoc: '6029',
  'Mandaue City': '6014',
  Medellin: '6012',
  Minglanilla: '6046',
  Moalboal: '6032',
  'Naga City': '6037',
  Oslob: '6025',
  Pilar: '6048',
  Pinamungajan: '6039',
  Poro: '6049',
  Ronda: '6034',
  Samboan: '6027',
  'San Fernando': '6018',
  'San Francisco': '6050',
  'San Remigio': '6011',
  'Santa Fe': '6047',
  Santander: '6026',
  Sibonga: '6020',
  Sogod: '6007',
  Tabogon: '6009',
  Tabuelan: '6044',
  'Talisay City': '6045',
  'Toledo City': '6038',
  Tuburan: '6043',
  Tudela: '6051',
};

export function getMunicipalityZipCode(...values) {
  const canonical = normalizeCebuMunicipality(...values);
  return canonical ? (CEBU_MUNICIPALITY_ZIP_CODES[canonical] || '') : '';
}

export function formatLocationWithZipCode(location, zipCode = '') {
  const base = String(location || '').trim();
  const explicitZip = String(zipCode || '').trim();
  const resolvedZip = explicitZip || getMunicipalityZipCode(base);
  if (!base) return resolvedZip;
  if (!resolvedZip) return base;
  const escapedZip = resolvedZip.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`\\b${escapedZip}\\b`).test(base)) return base;
  return `${base}, ${resolvedZip}`;
}

export function formatFullAddressWithZip(address, barangay, municipality, zipCode = '') {
  const parts = String(address || '').split(',').map((part) => part.trim()).filter(Boolean);
  const normalize = (part) => part.toLocaleLowerCase();
  const hasPart = (value) => parts.some((part) => normalize(part) === normalize(value));
  const barangayPart = String(barangay || '').trim();
  const municipalityPart = String(municipality || '').trim();
  const zipPart = String(zipCode || '').trim() || getMunicipalityZipCode(municipalityPart, address);
  const cityIndex = municipalityPart
    ? parts.findIndex((part) => normalize(part) === normalize(municipalityPart))
    : -1;

  if (barangayPart && !hasPart(barangayPart)) {
    if (cityIndex >= 0) parts.splice(cityIndex, 0, barangayPart);
    else parts.push(barangayPart);
  }
  if (municipalityPart && !hasPart(municipalityPart)) parts.push(municipalityPart);
  const hasZipPart = zipPart && parts.some((part) => new RegExp(`\\b${zipPart.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(part));
  if (zipPart && !hasZipPart) parts.push(zipPart);

  return parts.filter((part, index) => (
    parts.findIndex((candidate) => normalize(candidate) === normalize(part)) === index
  )).join(', ');
}
