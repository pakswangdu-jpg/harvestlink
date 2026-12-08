export default function NoMarketDataCard({ reason = '' }) {
  const isUnitMismatch = reason === 'unit_mismatch';
  return (
    <div className="price-analysis-card" role="status">
      <p className="price-analysis-card-title">
        {isUnitMismatch ? 'Incompatible Reference Unit' : 'No Verified Market-Price Reference'}
      </p>
      <p className="price-analysis-card-desc">
        {isUnitMismatch
          ? 'No compatible unit conversion exists between the market reference and your selected selling unit. Your submitted price will be preserved and subject to the normal Admin/DTI review process.'
          : 'No verified market-price reference is currently available for this product. Your submitted price will be subject to the normal Admin/DTI review process.'}
      </p>
      <div className="price-analysis-status-row">
        <span className="price-analysis-status-item">
          Market Reference <span className="badge badge-unavailable">Unavailable</span>
        </span>
        <span className="price-analysis-status-item">
          AI Recommendation <span className="badge badge-unavailable">Unavailable</span>
        </span>
      </div>
      <p className="price-analysis-prompt">
        Enter your own selling price and unit above. HarvestLink will not invent or assume a market price when verified reference data is unavailable.
      </p>
    </div>
  );
}
