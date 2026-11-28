import { normalizeCebuMunicipality } from '../../backend/shared/municipality.js';

export function findMunicipality(...values) {
  return normalizeCebuMunicipality(...values);
}

export function getProfileLocationFromPlace(details, currentValues = {}) {
  const lat = details.lat;
  const lng = details.lng;
  const hasCoordinates = Number.isFinite(lat)
    && Number.isFinite(lng)
    && Math.abs(lat) <= 90
    && Math.abs(lng) <= 180;

  return {
    address: details.formattedAddress?.trim() || currentValues.address || '',
    municipality: findMunicipality(details.municipality, details.formattedAddress) || currentValues.municipality,
    latitude: hasCoordinates ? lat : null,
    longitude: hasCoordinates ? lng : null,
    zipCode: details.zipCode || '',
  };
}
