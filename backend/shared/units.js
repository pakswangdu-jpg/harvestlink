export const DEFAULT_PRODUCT_UNIT = 'kg';

export const MEASUREMENT_UNIT_GROUPS = [
  {
    label: 'Weight',
    units: [
      { value: 'kg', label: 'Kilogram (kg)' },
      { value: 'gram', label: 'Gram (gram)' },
    ],
  },
  {
    label: 'Count & Bunches',
    units: [
      { value: 'piece', label: 'Piece (piece)' },
      { value: 'dozen', label: 'Dozen (dozen)' },
      { value: 'bunch', label: 'Bunch (bunch)' },
      { value: 'bundle', label: 'Bundle (bundle)' },
      { value: 'hand', label: 'Hand (hand)' },
    ],
  },
  {
    label: 'Packaging & Containers',
    units: [
      { value: 'bag', label: 'Bag (bag)' },
      { value: 'bale', label: 'Bale (bale)' },
      { value: 'basket', label: 'Basket (basket)' },
      { value: 'bottle', label: 'Bottle (bottle)' },
      { value: 'bouquet', label: 'Bouquet (bouquet)' },
      { value: 'box', label: 'Box (box)' },
      { value: 'crate', label: 'Crate (crate)' },
      { value: 'net bag', label: 'Net bag (net bag)' },
      { value: 'pack', label: 'Pack (pack)' },
      { value: 'packet', label: 'Packet (packet)' },
      { value: 'pot', label: 'Pot (pot)' },
    ],
  },
  {
    label: 'Volume',
    units: [
      { value: 'liter', label: 'Liter (liter)' },
      { value: 'mL', label: 'Milliliter (mL)' },
    ],
  },
];

export const SUPPORTED_UNITS = MEASUREMENT_UNIT_GROUPS.flatMap((group) => group.units);

export const SUPPORTED_UNIT_VALUES = SUPPORTED_UNITS.map((unit) => unit.value);

const UNIT_ALIASES = {
  kg: 'kg',
  kilogram: 'kg',
  kilograms: 'kg',
  kilo: 'kg',
  kilos: 'kg',
  g: 'gram',
  gram: 'gram',
  grams: 'gram',
  pc: 'piece',
  pcs: 'piece',
  piece: 'piece',
  pieces: 'piece',
  doz: 'dozen',
  dozen: 'dozen',
  dozens: 'dozen',
  bunch: 'bunch',
  bunches: 'bunch',
  bundle: 'bundle',
  bundles: 'bundle',
  hand: 'hand',
  hands: 'hand',
  bag: 'bag',
  bags: 'bag',
  bale: 'bale',
  bales: 'bale',
  basket: 'basket',
  baskets: 'basket',
  bottle: 'bottle',
  bottles: 'bottle',
  bouquet: 'bouquet',
  bouquets: 'bouquet',
  box: 'box',
  boxes: 'box',
  crate: 'crate',
  crates: 'crate',
  'net bag': 'net bag',
  'net bags': 'net bag',
  netbag: 'net bag',
  pack: 'pack',
  packs: 'pack',
  packet: 'packet',
  packets: 'packet',
  pot: 'pot',
  pots: 'pot',
  l: 'liter',
  liter: 'liter',
  liters: 'liter',
  litre: 'liter',
  litres: 'liter',
  ml: 'mL',
  milliliter: 'mL',
  milliliters: 'mL',
  millilitre: 'mL',
  millilitres: 'mL',
};

export function normalizeUnitKey(unit) {
  return String(unit || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function resolveCanonicalUnit(unit) {
  const key = normalizeUnitKey(unit);
  if (!key) return '';
  return UNIT_ALIASES[key] || null;
}

export function isSupportedUnit(unit) {
  return Boolean(resolveCanonicalUnit(unit));
}

// Valid exact mass-to-kilogram conversions ONLY.
// Non-weight units (piece, bunch, bag, box, liter, mL, etc.) must NOT be converted to kg.
export const FIXED_KG_PER_UNIT = {
  g: 0.001,
  gram: 0.001,
  grams: 0.001,
  kg: 1,
  kilogram: 1,
  kilograms: 1,
  t: 1000,
  ton: 1000,
};

// Valid exact volume-to-liter conversions ONLY.
export const FIXED_LITER_PER_UNIT = {
  ml: 0.001,
  mL: 0.001,
  milliliter: 0.001,
  milliliters: 0.001,
  millilitre: 0.001,
  millilitres: 0.001,
  l: 1,
  L: 1,
  liter: 1,
  liters: 1,
  litre: 1,
  litres: 1,
};

export function getFixedKgPerUnit(unit) {
  const key = normalizeUnitKey(unit);
  return Object.prototype.hasOwnProperty.call(FIXED_KG_PER_UNIT, key) ? FIXED_KG_PER_UNIT[key] : null;
}

export function getFixedLiterPerUnit(unit) {
  const key = normalizeUnitKey(unit);
  return Object.prototype.hasOwnProperty.call(FIXED_LITER_PER_UNIT, key) ? FIXED_LITER_PER_UNIT[key] : null;
}

export function hasFixedConversion(unit) {
  return getFixedKgPerUnit(unit) != null;
}

/**
 * Returns the exact conversion multiplier to convert a price from `fromUnit` to `toUnit`
 * (so `priceInToUnit = priceInFromUnit * factor`), or `null` when no valid conversion exists.
 */
export function getUnitPriceConversionFactor(fromUnit, toUnit, explicitKgPerToUnit = null) {
  const fromCanonical = resolveCanonicalUnit(fromUnit) || normalizeUnitKey(fromUnit);
  const toCanonical = resolveCanonicalUnit(toUnit) || normalizeUnitKey(toUnit);
  if (!fromCanonical || !toCanonical) return null;
  if (fromCanonical === toCanonical) return 1;

  const fromKg = getFixedKgPerUnit(fromUnit);
  const toKg = getFixedKgPerUnit(toUnit);
  if (fromKg != null && toKg != null) {
    return toKg / fromKg;
  }

  const fromLiter = getFixedLiterPerUnit(fromUnit);
  const toLiter = getFixedLiterPerUnit(toUnit);
  if (fromLiter != null && toLiter != null) {
    return toLiter / fromLiter;
  }

  if (fromKg != null) {
    const parsedKg = Number(explicitKgPerToUnit);
    if (Number.isFinite(parsedKg) && parsedKg > 0 && parsedKg <= 100000) {
      return parsedKg / fromKg;
    }
  }

  return null;
}

/**
 * Builds an organized, deduplicated list of unit groups for dropdowns.
 * Always includes the 20 canonical units in group order (with kg first),
 * and preserves an existing saved legacy unit under "Saved unit" if needed.
 */
export function buildUnitOptionGroups(currentValue = '') {
  const groups = MEASUREMENT_UNIT_GROUPS.map((group) => ({
    label: group.label,
    units: group.units.map((u) => ({ ...u })),
  }));
  const trimmedCurrent = String(currentValue || '').trim();
  if (trimmedCurrent && !SUPPORTED_UNIT_VALUES.includes(trimmedCurrent)) {
    groups.push({
      label: 'Saved unit',
      units: [{ value: trimmedCurrent, label: trimmedCurrent }],
    });
  }
  return groups;
}
