import { matchCommodity } from '../../../services/marketPriceService';
import { getFixedKgPerUnit } from '../../../utils/unitConversion';

export function priceReviewComparison(product, commodities = []) {
  const review = product.priceReview || {};
  const commodity = commodities.find((row) => row.id === matchCommodity(product.name)?.id);
  const explicitKg = Number(product.kgPerUnit) > 0 ? Number(product.kgPerUnit) : null;
  const kgPerUnit = getFixedKgPerUnit(product.unit) ?? explicitKg;
  const hasCurrentReference = Number(commodity?.referencePrice) > 0;
  const rawReferencePrice = hasCurrentReference
    ? Number(commodity.referencePrice)
    : (Number(review.referencePrice) > 0 ? Number(review.referencePrice) : null);
  const hasVerifiedReference = rawReferencePrice != null && rawReferencePrice > 0;
  const pricePerKg = kgPerUnit != null ? Number(product.price) / kgPerUnit : null;
  const deviationPct = hasVerifiedReference && pricePerKg != null
    ? Number(((pricePerKg / rawReferencePrice - 1) * 100).toFixed(1))
    : null;
  const maxAllowedPrice = review.reviewUnit === product.unit && Number(review.maxAllowedPrice) > 0
    ? Number(review.maxAllowedPrice)
    : null;

  let referenceSource = 'No verified reference';
  if (hasCurrentReference) {
    referenceSource = commodity.isOverride ? 'Admin reference' : 'PSA reference';
  } else if (hasVerifiedReference) {
    referenceSource = review.referenceSource === 'admin' ? 'Admin reference' : 'PSA reference';
  }

  return {
    hasVerifiedReference,
    referencePrice: rawReferencePrice,
    pricePerKg,
    deviationPct,
    maxAllowedPrice,
    possibleOverpricing: (deviationPct != null && deviationPct > 20)
      || (maxAllowedPrice != null && Number(product.price) > maxAllowedPrice),
    referenceSource,
    referenceYear: hasCurrentReference ? commodity.referenceYear : (hasVerifiedReference ? review.referenceYear : null),
    psaPrice: commodity?.psaPrice ?? (hasVerifiedReference && review.referenceSource !== 'admin' ? review.referencePrice : null),
  };
}
