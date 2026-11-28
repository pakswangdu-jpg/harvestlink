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
