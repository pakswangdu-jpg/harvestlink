import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight, BadgeCheck, CheckCircle2, ClipboardList, Clock3, Compass, Eye, Leaf, MapPin, Search,
  Package, Star, Wallet,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import AppShell from '../../components/layout/AppShell';
import ProductCard from '../../components/cards/ProductCard';
import StatusBadge from '../../components/common/StatusBadge';
import Modal from '../../components/admin/Modal';
import DataTable from '../../components/dashboard/DataTable';
import EmptyState from '../../components/common/EmptyState';
import DeliveryMap from '../../components/orders/DeliveryMap';
import MarketPricePanel from '../../components/market/MarketPricePanel';
import RegisteredLocationNotice from '../../components/map/RegisteredLocationNotice';
import { useAuth } from '../auth/AuthContext';
import {
  getNearbyMapProfiles, getVerifiedFarmers,
} from '../../services/authService';
import { getActiveProducts } from '../../services/productService';
import { getOrdersByBuyer } from '../../services/orderService';
import { matchCommodity } from '../../services/marketPriceService';
import { getReportRevenue, getSevenDayOrderCounts, getTotalRevenue } from '../../services/reportService';
import { formatCurrency, formatDate, getFirstName, getInitials, shortOrderId } from '../../utils/formatters';
import {
  formatNearbyDistance,
  getRegisteredCoordinates,
} from '../../utils/geo';
import {
  CEBU_BOUNDARY_MUNICIPALITIES,
  filterFarmersByMunicipality,
  getMunicipalityBounds,
  getMunicipalityFarmerCounts,
  getMunicipalityGeoJson,
  resolveBuyerDefaultMunicipality,
} from '../../utils/municipalityGeo';
import { buyerNavItems } from './buyerNav';
import { isNewFarmer } from '../../utils/farmerAge';
import freshListingsLeaf from '../../assets/icons/fresh-listings-leaf.png';
import onlinePaymentIcon from '../../assets/icons/online-payment-credit-card.png';
import './BuyerOverview.css';
import './BuyerNearbyFarmers.css';
import './BuyerMarketplaceSections.css';

const EMPTY_STATE = {
  products: [], orders: [], verifiedFarmers: [], nearbyMapProfiles: [],
};

function farmerMarketplacePath(farmer) {
  return `/marketplace?farmerId=${farmer.id}&farmerName=${encodeURIComponent(farmer.farmName || farmer.name)}`;
}

function RecommendedFarmerLink({ farmer, onClick }) {
  const isNew = isNewFarmer(farmer.createdAt);
  return (
    <Link
      className="recommended-farm-card"
      to={farmerMarketplacePath(farmer)}
      onClick={onClick}
    >
      <span className="farmer-list-avatar buyer-recommendation-avatar">
        {farmer.avatarUrl ? <img src={farmer.avatarUrl} alt="" /> : getInitials(farmer.name)}
      </span>
      <span className="farmer-list-text">
        <strong>{farmer.farmName || farmer.name}</strong>
        <span className="buyer-recommendation-location"><MapPin size={12} aria-hidden="true" /> {farmer.municipality || 'Location unavailable'}</span>
        <span className="buyer-recommendation-reason">{farmer.reason}</span>
      </span>
      <span
        className={`buyer-rating${farmer.normalizedRating > 0 ? '' : ' is-new'}`}
        aria-label={`${isNew ? 'New farmer. ' : ''}${farmer.normalizedRating
          ? `${farmer.normalizedRating.toFixed(1)} out of 5 stars from ${farmer.normalizedRatingCount} ${farmer.normalizedRatingCount === 1 ? 'rating' : 'ratings'}`
          : 'No ratings yet'}`}
      >
        {isNew ? <span>New farmer</span> : null}
        {farmer.normalizedRating ? (
          <><Star size={13} fill="currentColor" aria-hidden="true" /><strong>{farmer.normalizedRating.toFixed(1)}</strong><span>({farmer.normalizedRatingCount})</span></>
        ) : !isNew ? <span>No ratings yet</span> : null}
      </span>
      <span className="buyer-recommendation-action">View farm <ArrowRight size={14} aria-hidden="true" /></span>
    </Link>
  );
}

function BuyerSummaryTrend({ points, valueKey, ariaLabel, isLoading = false }) {
  const chartPoints = points.map((point, index) => ({
    x: points.length > 1 ? (index / (points.length - 1)) * 280 : 140,
    value: Number.isFinite(point[valueKey]) ? Math.max(0, point[valueKey]) : 0,
  }));
  const maxValue = Math.max(...chartPoints.map((point) => point.value), 0);
  const coordinates = chartPoints.map(({ x, value }) => ({
    x, y: 28 - (maxValue ? (value / maxValue) * 22 : 0),
  }));
  const linePath = coordinates.map(({ x, y }, index) => `${index ? 'L' : 'M'} ${x} ${y}`).join(' ');

  return (
    <div className="buyer-summary-trend">
      <span>Last 7 days</span>
      {isLoading ? <span className="buyer-summary-trend-empty">Loading...</span> : maxValue > 0 ? (
        <svg viewBox="0 0 280 32" preserveAspectRatio="none" role="img" aria-label={ariaLabel}>
          <path d={linePath} className="buyer-summary-trend-line" />
        </svg>
      ) : <span className="buyer-summary-trend-empty">No recent activity</span>}
    </div>
  );
}

export default function BuyerDashboard() {
  const { currentUser } = useAuth();
  const navigate = useNavigate();
  const [state, setState] = useState(EMPTY_STATE);
  const [isRecommendationsOpen, setIsRecommendationsOpen] = useState(false);
  const [recommendationSearch, setRecommendationSearch] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [manualMunicipality, setManualMunicipality] = useState(null);
  const [selectedNearbyFarmerId, setSelectedNearbyFarmerId] = useState(null);
  const [showExploreMunicipalities, setShowExploreMunicipalities] = useState(false);
  const municipalitySelectRef = useRef(null);
  const nearbyOrigin = useMemo(() => getRegisteredCoordinates(currentUser), [currentUser]);
  const defaultMunicipality = useMemo(
    () => resolveBuyerDefaultMunicipality(currentUser),
    [currentUser],
  );
  const selectedMunicipality = manualMunicipality || defaultMunicipality;

  useEffect(() => {
    let cancelled = false;

    const reload = async () => {
      try {
        const [products, orders, verifiedFarmers, nearbyMapProfiles] = await Promise.all([
          getActiveProducts(),
          getOrdersByBuyer(currentUser.id),
          getVerifiedFarmers(),
          getNearbyMapProfiles(),
        ]);
        if (cancelled) return;

        setState({
          products,
          orders,
          verifiedFarmers,
          nearbyMapProfiles,
        });
        setLoadError('');
      } catch {
        if (!cancelled) setLoadError('Some dashboard information could not be refreshed.');
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    reload();
    const interval = setInterval(reload, 4000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [currentUser.id, currentUser.municipality]);


  const {
    products, orders, verifiedFarmers, nearbyMapProfiles,
  } = state;
  const pendingOrders = orders.filter((order) => order.status === 'pending');
  const completedOrders = orders.filter((order) => order.status === 'completed');
  const orderTrend = getSevenDayOrderCounts(orders);
  const pendingTrend = getSevenDayOrderCounts(orders, { status: 'pending' });
  const completedTrend = getSevenDayOrderCounts(orders, { status: 'completed', dateField: 'updatedAt' });
  const recentOrderCount = orderTrend.reduce((total, point) => total + point.count, 0);
  const recentPendingCount = pendingTrend.reduce((total, point) => total + point.count, 0);
  const recentCompletedCount = completedTrend.reduce((total, point) => total + point.count, 0);
  const freshListings = products.filter((product) => product.grade === 'A');
  const matchedCommodity = orders.map((order) => matchCommodity(order.productName)).find(Boolean);
  const marketCommodityId = matchedCommodity?.id || '28';

  const productsByFarmer = useMemo(() => {
    const grouped = new Map();
    products.forEach((product) => {
      const listings = grouped.get(product.farmerId) || [];
      listings.push(product);
      grouped.set(product.farmerId, listings);
    });
    return grouped;
  }, [products]);

  const recommendedFarmers = useMemo(() => {
    const orderedFarmerIds = new Set(orders.map((order) => order.farmerId).filter(Boolean));
    const orderedProductNames = new Set(orders.map((order) => order.productName?.toLowerCase()).filter(Boolean));

    return verifiedFarmers
      .map((farmer) => {
        const listings = productsByFarmer.get(farmer.id) || [];
        const parsedRating = Number(farmer.avgRating);
        const rating = Number.isFinite(parsedRating) ? parsedRating : 0;
        const parsedRatingCount = Number(farmer.ratingCount);
        const ratingCount = Number.isFinite(parsedRatingCount) ? parsedRatingCount : 0;
        const matchesInterest = listings.some((product) => orderedProductNames.has(product.name?.toLowerCase()));
        const isNearby = farmer.municipality && farmer.municipality === currentUser.municipality;
        const score = (isNearby ? 5 : 0)
          + (matchesInterest ? 4 : 0)
          + Math.min(listings.length, 4)
          + (rating >= 4 ? 3 : rating)
          + Math.min(farmer.completedOrders || 0, 3)
          + (orderedFarmerIds.has(farmer.id) ? 2 : 0);
        const reason = matchesInterest
          ? 'Matches products you frequently buy'
          : isNearby
            ? 'Near your location'
            : rating >= 4
              ? 'Highly rated farmer'
              : 'Fresh listings available';

        return {
          ...farmer,
          score,
          reason,
          listingCount: listings.length,
          normalizedRating: rating,
          normalizedRatingCount: ratingCount,
        };
      })
      .filter((farmer) => farmer.listingCount > 0)
      .sort((a, b) => b.score - a.score || b.normalizedRating - a.normalizedRating || b.normalizedRatingCount - a.normalizedRatingCount);
  }, [currentUser.municipality, orders, productsByFarmer, verifiedFarmers]);

  const sortedRecommendedFarmers = useMemo(
    () => [...recommendedFarmers].sort((a, b) => {
      const aIsRated = a.normalizedRating > 0;
      const bIsRated = b.normalizedRating > 0;
      return Number(bIsRated) - Number(aIsRated)
        || b.normalizedRating - a.normalizedRating
        || b.normalizedRatingCount - a.normalizedRatingCount
        || b.score - a.score;
    }),
    [recommendedFarmers]
  );
  const visibleRecommendedFarmers = sortedRecommendedFarmers.slice(0, 5);
  const searchedRecommendedFarmers = sortedRecommendedFarmers.filter((farmer) => {
    const query = recommendationSearch.trim().toLowerCase();
    if (!query) return true;
    return [
      farmer.farmName,
      farmer.name,
      farmer.municipality,
      farmer.reason,
    ].some((value) => String(value || '').toLowerCase().includes(query));
  });
  const totalSpend = getTotalRevenue(orders);
  const spendTrend = getReportRevenue(orders, '7d');
  const onlinePaidOrders = orders.filter((order) => order.paymentMethod === 'gcash' && order.paymentStatus === 'paid');
  const onlinePaymentTotal = getTotalRevenue(onlinePaidOrders);
  const onlinePaymentTrend = getReportRevenue(onlinePaidOrders, '7d');
  const mergedVerifiedFarmers = useMemo(() => {
    const mapFarmerById = new Map(
      nearbyMapProfiles
        .filter((profile) => profile.role === 'farmer')
        .map((profile) => [profile.id, profile]),
    );
    const seen = new Set();
    const merged = verifiedFarmers.map((farmer) => {
      seen.add(farmer.id);
      const mapProfile = mapFarmerById.get(farmer.id);
      return {
        ...farmer,
        ...(mapProfile || {}),
        latitude: farmer.latitude ?? mapProfile?.latitude ?? null,
        longitude: farmer.longitude ?? mapProfile?.longitude ?? null,
        role: 'farmer',
      };
    });
    mapFarmerById.forEach((profile, id) => {
      if (!seen.has(id) && profile.verificationStatus === 'verified') {
        merged.push({ ...profile, role: 'farmer' });
      }
    });
    return merged;
  }, [verifiedFarmers, nearbyMapProfiles]);

  const municipalityFarmerCounts = useMemo(
    () => getMunicipalityFarmerCounts(mergedVerifiedFarmers),
    [mergedVerifiedFarmers],
  );
  const otherMunicipalitiesWithFarmers = useMemo(
    () => CEBU_BOUNDARY_MUNICIPALITIES
      .filter((name) => name !== selectedMunicipality && (municipalityFarmerCounts[name] || 0) > 0)
      .sort((a, b) => (municipalityFarmerCounts[b] || 0) - (municipalityFarmerCounts[a] || 0) || a.localeCompare(b)),
    [municipalityFarmerCounts, selectedMunicipality],
  );
  const eligibleMunicipalityFarmers = useMemo(
    () => filterFarmersByMunicipality(mergedVerifiedFarmers, selectedMunicipality, nearbyOrigin),
    [mergedVerifiedFarmers, selectedMunicipality, nearbyOrigin],
  );
  const nearbyFarmersWithDetails = useMemo(
    () => eligibleMunicipalityFarmers.map((farmer) => {
      const listings = productsByFarmer.get(farmer.id) || [];
      const productNames = listings.map((product) => product.name).filter(Boolean);
      const previewNames = productNames.slice(0, 3).join(', ');
      const extraCount = Math.max(0, productNames.length - 3);
      return {
        farmer,
        distanceKm: farmer.distanceKm,
        listings,
        listingCount: listings.length,
        productPreview: previewNames,
        extraProductCount: extraCount,
      };
    }),
    [eligibleMunicipalityFarmers, productsByFarmer],
  );
  const nearbyFarmers = useMemo(
    () => nearbyFarmersWithDetails.map(({
      farmer, distanceKm, listingCount, productPreview, extraProductCount,
    }) => ({
      ...farmer,
      role: 'farmer',
      municipality: farmer.resolvedMunicipality || farmer.municipality,
      distanceKm,
      distanceLabel: Number.isFinite(distanceKm) ? formatNearbyDistance(distanceKm) : '',
      availableProductsSummary: listingCount > 0
        ? `${listingCount} active ${listingCount === 1 ? 'product' : 'products'}: ${productPreview}${extraProductCount ? ` +${extraProductCount} more` : ''}`
        : 'No active products listed yet',
    })),
    [nearbyFarmersWithDetails],
  );
  const selectedBoundaryGeoJson = useMemo(
    () => getMunicipalityGeoJson(selectedMunicipality),
    [selectedMunicipality],
  );
  const selectedBoundaryBounds = useMemo(
    () => getMunicipalityBounds(selectedMunicipality),
    [selectedMunicipality],
  );

  const handleSelectMunicipality = (nextMunicipality) => {
    setManualMunicipality(nextMunicipality);
    setSelectedNearbyFarmerId(null);
    setShowExploreMunicipalities(false);
  };

  return (
    <AppShell
      user={currentUser}
      navItems={buyerNavItems}
      title={`Welcome back, ${getFirstName(currentUser.name)}`}
      subtitle="Find fresh produce from verified Cebu farmers and keep track of your orders."
      eyebrow="Buyer marketplace"
      pageClassName="buyer-dashboard-page buyer-marketplace-polish"
    >
      {loadError ? <p className="buyer-dashboard-alert" role="status">{loadError}</p> : null}

      <section className="buyer-overview" aria-labelledby="buyer-overview-title" aria-busy={isLoading}>
        <div className="buyer-section-heading buyer-overview-heading">
          <div>
            <h2 id="buyer-overview-title">Buyer overview</h2>
            <p>Your orders and spending at a glance.</p>
          </div>
          <Link className="buyer-marketplace-count" to="/marketplace">
            <Package size={16} aria-hidden="true" />
            <span><strong>{isLoading ? '...' : products.length}</strong> products available</span>
            <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </div>
        <div className="buyer-order-summary buyer-summary-cards" aria-label="Buyer order summary">
          <Link
            className="buyer-summary-item is-spend"
            to="/buyer-orders"
            state={{ paymentFilter: 'paid' }}
            aria-label={`View paid orders totaling ${formatCurrency(totalSpend)}`}
          >
            <span className="buyer-summary-label"><Wallet size={18} strokeWidth={2} aria-hidden="true" /> Total Spent</span>
            <strong>{isLoading ? '...' : formatCurrency(totalSpend)}</strong>
            <BuyerSummaryTrend points={spendTrend} valueKey="revenue" ariaLabel="Paid order spending over the last 7 days" isLoading={isLoading} />
            <small>Paid orders</small>
          </Link>
          <Link
            className="buyer-summary-item is-online"
            to="/buyer-orders"
            state={{ paymentFilter: 'paid', paymentMethodFilter: 'gcash' }}
            aria-label={`View online GCash payments totaling ${formatCurrency(onlinePaymentTotal)}`}
          >
            <span className="buyer-summary-label"><span className="buyer-online-payment-icon" style={{ '--payment-icon': `url(${onlinePaymentIcon})` }} aria-hidden="true" /> Online Payments</span>
            <strong>{isLoading ? '...' : formatCurrency(onlinePaymentTotal)}</strong>
            <BuyerSummaryTrend points={onlinePaymentTrend} valueKey="revenue" ariaLabel="Paid GCash spending over the last 7 days" isLoading={isLoading} />
            <small>Paid via GCash</small>
          </Link>
          <Link className="buyer-summary-item is-orders" to="/buyer-orders" aria-label="View all buyer orders">
            <span className="buyer-summary-label"><ClipboardList size={18} strokeWidth={2} aria-hidden="true" /> My Orders</span>
            <strong>{isLoading ? '...' : orders.length}</strong>
            <BuyerSummaryTrend points={orderTrend} valueKey="count" ariaLabel="Orders placed per day over the last 7 days" isLoading={isLoading} />
            <small>{isLoading ? '...' : recentOrderCount} orders placed</small>
          </Link>
          <Link
            className="buyer-summary-item is-pending"
            to="/buyer-orders"
            state={{ stage: 'pending' }}
            aria-label="View pending orders"
          >
            <span className="buyer-summary-label"><Clock3 size={18} strokeWidth={2} aria-hidden="true" /> Pending</span>
            <strong>{isLoading ? '...' : pendingOrders.length}</strong>
            <BuyerSummaryTrend points={pendingTrend} valueKey="count" ariaLabel="Currently pending orders placed over the last 7 days" isLoading={isLoading} />
            <small className="buyer-summary-support"><span>{isLoading ? '...' : recentPendingCount} awaiting confirmation</span></small>
          </Link>
          <Link
            className="buyer-summary-item is-complete"
            to="/buyer-orders"
            state={{ stage: 'completed' }}
            aria-label="View completed orders"
          >
            <span className="buyer-summary-label"><CheckCircle2 size={18} strokeWidth={2} aria-hidden="true" /> Completed</span>
            <strong>{isLoading ? '...' : completedOrders.length}</strong>
            <BuyerSummaryTrend points={completedTrend} valueKey="count" ariaLabel="Completed orders updated over the last 7 days" isLoading={isLoading} />
            <small>{isLoading ? '...' : recentCompletedCount} orders received</small>
          </Link>
        </div>
      </section>

      <section className="buyer-section buyer-nearby-section" aria-labelledby="nearby-farmers-title">
        <div className="buyer-section-heading nearby-header-controls">
          <div>
            <h2 id="nearby-farmers-title">Nearby farmers</h2>
            <p>
              Showing verified farmers located inside <strong>{selectedMunicipality}</strong> based on official Cebu municipality boundaries.
            </p>
          </div>
          <div className="nearby-municipality-toolbar">
            <label className="nearby-municipality-picker" htmlFor="nearby-municipality-select">
              <MapPin size={15} aria-hidden="true" />
              <span className="nearby-municipality-picker-label">Municipality</span>
              <select
                ref={municipalitySelectRef}
                id="nearby-municipality-select"
                value={selectedMunicipality}
                onChange={(event) => handleSelectMunicipality(event.target.value)}
                aria-label="Select Cebu municipality or city"
              >
                {CEBU_BOUNDARY_MUNICIPALITIES.map((municipality) => {
                  const count = municipalityFarmerCounts[municipality] || 0;
                  return (
                    <option key={municipality} value={municipality}>
                      {count > 0 ? `${municipality} (${count})` : municipality}
                    </option>
                  );
                })}
              </select>
            </label>
            {selectedMunicipality !== defaultMunicipality ? (
              <button
                type="button"
                className="nearby-reset-municipality-btn"
                onClick={() => handleSelectMunicipality(defaultMunicipality)}
              >
                My municipality ({defaultMunicipality})
              </button>
            ) : null}
          </div>
        </div>
        <RegisteredLocationNotice hasLocation={Boolean(nearbyOrigin)} municipality={defaultMunicipality} />
        <p className="map-legend" aria-label="Map marker legend">
          <span><span className="legend-dot viewer" /> Your location</span>
          <span><span className="legend-dot farmer" /> Verified farmer</span>
          <span><span className="legend-dot nearby-legend-boundary" /> {selectedMunicipality} boundary</span>
        </p>
        <div className="buyer-map-surface">
          <DeliveryMap
            farmers={nearbyFarmers}
            buyers={[]}
            stakeholders={[]}
            currentUserId={currentUser.id}
            nearbyView
            boundaryGeoJson={selectedBoundaryGeoJson}
            boundaryBounds={selectedBoundaryBounds}
            boundaryName={selectedMunicipality}
            selectedFarmerId={selectedNearbyFarmerId}
            onSelectFarmer={setSelectedNearbyFarmerId}
            showDonationAlerts={false}
            viewerAddress={currentUser.address || currentUser.municipality || ''}
            viewerCoords={nearbyOrigin}
          />
          {nearbyFarmersWithDetails.length ? (
            <div className="nearby-list-panel">
              <div className="nearby-list-header">
                <div>
                  <span className="nearby-list-kicker">Verified farmers in {selectedMunicipality}</span>
                  <strong>
                    {nearbyFarmersWithDetails.length} {nearbyFarmersWithDetails.length === 1 ? 'farmer' : 'farmers'}
                  </strong>
                </div>
                <Link to="/marketplace">Marketplace <ArrowRight size={14} aria-hidden="true" /></Link>
              </div>
              <ul className="nearby-farmers-list">
                {nearbyFarmersWithDetails.map(({
                  farmer, distanceKm, listingCount, productPreview, extraProductCount,
                }) => {
                  const isSelected = String(selectedNearbyFarmerId) === String(farmer.id);
                  const displayFarm = farmer.farmName || farmer.name;
                  const showFarmerName = Boolean(farmer.farmName && farmer.name && farmer.farmName !== farmer.name);
                  return (
                    <li key={farmer.id} className={isSelected ? 'is-selected' : ''}>
                      <div className="nearby-farmer-card">
                        <button
                          type="button"
                          className="nearby-farmer-select"
                          onClick={() => setSelectedNearbyFarmerId(farmer.id)}
                          aria-pressed={isSelected}
                        >
                          <span className="farmer-list-avatar">
                            {farmer.avatarUrl ? <img src={farmer.avatarUrl} alt="" /> : getInitials(farmer.name)}
                          </span>
                          <span className="farmer-list-text">
                            <span className="nearby-farmer-title-row">
                              <strong>{displayFarm}</strong>
                              <span className={`nearby-distance-badge${Number.isFinite(distanceKm) ? '' : ' is-unavailable'}`}>
                                {formatNearbyDistance(distanceKm)}
                              </span>
                            </span>
                            {showFarmerName ? (
                              <span className="nearby-farmer-owner">{farmer.name}</span>
                            ) : null}
                            <span className="muted nearby-farmer-location">
                              <MapPin size={13} aria-hidden="true" /> {farmer.resolvedMunicipality || farmer.municipality || selectedMunicipality}
                            </span>
                            <span className="nearby-farmer-trust">
                              <BadgeCheck size={13} aria-hidden="true" /> Verified farmer
                              <span aria-hidden="true">&middot;</span>
                              {listingCount > 0
                                ? `${listingCount} available ${listingCount === 1 ? 'product' : 'products'}`
                                : 'No active products yet'}
                            </span>
                            {productPreview ? (
                              <span className="nearby-farmer-products">
                                <Package size={12} aria-hidden="true" />
                                <span>
                                  {productPreview}
                                  {extraProductCount ? ` +${extraProductCount} more` : ''}
                                </span>
                              </span>
                            ) : null}
                          </span>
                        </button>
                        <div className="nearby-farmer-card-footer">
                          <Link className="nearby-view-products-btn" to={farmerMarketplacePath(farmer)}>
                            View Products <ArrowRight size={14} aria-hidden="true" />
                          </Link>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : (
            <div className="buyer-inline-empty nearby-empty-state">
              <MapPin size={20} aria-hidden="true" />
              <div className="nearby-empty-copy">
                <strong>No verified farmers found in this municipality yet.</strong>
                <p>Switch to another Cebu municipality to discover verified farms and fresh produce.</p>
              </div>
              <div className="nearby-empty-actions">
                <button
                  type="button"
                  className="nearby-explore-btn"
                  onClick={() => {
                    setShowExploreMunicipalities((open) => !open);
                    municipalitySelectRef.current?.focus();
                  }}
                >
                  <Compass size={15} aria-hidden="true" /> Explore other municipalities
                </button>
                <Link className="nearby-empty-marketplace-link" to="/marketplace">Browse marketplace</Link>
              </div>
              {showExploreMunicipalities ? (
                <div className="nearby-other-municipalities" aria-label="Municipalities with verified farmers">
                  {otherMunicipalitiesWithFarmers.length ? (
                    <>
                      <p className="nearby-other-municipalities-label">Municipalities with verified farmers:</p>
                      <div className="nearby-other-municipality-chips">
                        {otherMunicipalitiesWithFarmers.map((municipality) => (
                          <button
                            key={municipality}
                            type="button"
                            className="nearby-municipality-chip"
                            onClick={() => handleSelectMunicipality(municipality)}
                          >
                            {municipality} ({municipalityFarmerCounts[municipality]})
                          </button>
                        ))}
                      </div>
                    </>
                  ) : (
                    <p className="nearby-other-municipalities-label">
                      Use the municipality selector above to explore any Cebu city or municipality.
                    </p>
                  )}
                </div>
              ) : null}
            </div>
          )}
        </div>
      </section>

      <section className="buyer-section buyer-fresh-section" aria-labelledby="fresh-listings-title">
        <div className="buyer-section-heading">
          <div>
            <h2 id="fresh-listings-title">Fresh listings</h2>
            <p>Grade A produce available now from verified Cebu farmers.</p>
          </div>
          <Link className="buyer-section-action" to="/marketplace">Browse marketplace <ArrowRight size={15} aria-hidden="true" /></Link>
        </div>
        <div className="buyer-market-grid">
          <div className="buyer-listings-content">
            {isLoading ? <p className="buyer-section-loading" role="status">Loading fresh listings...</p> : freshListings.length ? (
              <div className="product-grid preview">
                {freshListings.slice(0, 3).map((product) => <ProductCard key={product.id} product={product} imageUnavailableLabel="Product image unavailable" />)}
              </div>
            ) : (
              <EmptyState
                iconSrc={freshListingsLeaf}
                title="No fresh listings yet"
                message="Farmer listings will appear here once products are added."
                actionLabel="Browse marketplace"
                onAction={() => navigate('/marketplace')}
                className="buyer-fresh-listings-empty"
                compact
              />
            )}
          </div>
          <MarketPricePanel commodityId={marketCommodityId} perspective="buyer" />
        </div>
      </section>

      <section className="content-grid buyer-orders-recommendations" aria-label="Orders and recommendations">
        <section className="panel buyer-recent-orders" aria-labelledby="recent-orders-title">
          <div className="section-heading">
            <div>
              <h2 id="recent-orders-title">Recent orders</h2>
              <p className="section-supporting-text">Latest purchases and delivery status.</p>
            </div>
            <Link className="buyer-recent-orders-action" to="/buyer-orders">
              View order history <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </div>
          <DataTable
            className="buyer-recent-order-records"
            responsiveLabels
            columns={[
              { key: 'id', label: 'Order', width: '112px', render: (row) => <span className="buyer-order-id">{shortOrderId(row.id)}</span> },
              {
                key: 'productName',
                label: 'Product',
                render: (row) => (
                  <div className="buyer-order-product-cell">
                    <strong className="truncate" title={row.productName}>{row.productName}</strong>
                    <span className="muted truncate" title={row.farmerName}>{row.farmerName}</span>
                  </div>
                ),
              },
              { key: 'totalAmount', label: 'Total', width: '116px', align: 'right', render: (row) => <span className="buyer-order-total">{formatCurrency(row.totalAmount)}</span> },
              { key: 'createdAt', label: 'Date', width: '144px', render: (row) => <span className="muted">{formatDate(row.createdAt)}</span> },
              { key: 'status', label: 'Status', width: '112px', render: (row) => <StatusBadge value={row.status} /> },
              {
                key: 'action',
                label: '',
                width: '76px',
                align: 'right',
                render: (row) => (
                  <Link className="dashboard-row-action" to={`/orders/${row.id}`} aria-label={`View order ${row.id}`} title="View order">
                    <Eye size={15} aria-hidden="true" /> View
                  </Link>
                ),
              },
            ]}
            rows={orders.slice(0, 5)}
            emptyMessage={{
              title: isLoading ? 'Loading recent orders...' : 'No orders yet',
              message: isLoading ? 'Fetching your latest orders.' : 'Orders you place in the marketplace will appear here.',
            }}
          />
        </section>

        <section className="panel buyer-recommended-panel" aria-labelledby="recommendations-title">
          <div className="section-heading">
            <div>
              <div className="buyer-recommendation-title">
                <Leaf size={17} aria-hidden="true" />
                <h2 id="recommendations-title">Recommended for you</h2>
                {sortedRecommendedFarmers.length > 0 ? (
                  <button
                    type="button"
                    className="buyer-recommendation-toggle"
                    onClick={() => setIsRecommendationsOpen(true)}
                    aria-haspopup="dialog"
                    aria-expanded={isRecommendationsOpen}
                  >
                    View more <ArrowRight size={14} aria-hidden="true" />
                  </button>
                ) : null}
              </div>
              <p className="section-supporting-text">Based on your orders, location, and marketplace activity.</p>
            </div>
          </div>
          {isLoading ? <p className="buyer-section-loading" role="status">Loading recommended farmers...</p> : sortedRecommendedFarmers.length ? (
            <div className="buyer-recommended-grid">
              {visibleRecommendedFarmers.map((farmer) => <RecommendedFarmerLink key={farmer.id} farmer={farmer} />)}
            </div>
          ) : (
            <div className="buyer-inline-empty buyer-recommendations-empty">
              <Leaf size={18} aria-hidden="true" />
              <span><strong>No recommendations yet</strong> Recommendations will improve as you browse and order.</span>
            </div>
          )}
        </section>
      </section>

      <Modal
        open={isRecommendationsOpen}
        onClose={() => {
          setIsRecommendationsOpen(false);
          setRecommendationSearch('');
        }}
        eyebrow="Recommended for you"
        title="Recommended farms"
      >
        <div className="buyer-recommendations-modal-toolbar">
          <label className="buyer-recommendations-search">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              value={recommendationSearch}
              onChange={(event) => setRecommendationSearch(event.target.value)}
              placeholder="Search farms or locations"
              aria-label="Search recommended farms by name or location"
            />
          </label>
          <p role="status">
            {searchedRecommendedFarmers.length} of {sortedRecommendedFarmers.length} farms
          </p>
        </div>
        <div className="buyer-recommended-grid buyer-recommendations-modal-grid">
          {searchedRecommendedFarmers.length ? (
            searchedRecommendedFarmers.map((farmer) => (
              <RecommendedFarmerLink
                key={farmer.id}
                farmer={farmer}
                onClick={() => {
                  setIsRecommendationsOpen(false);
                  setRecommendationSearch('');
                }}
              />
            ))
          ) : (
            <p className="buyer-recommendations-no-results">No recommended farms match “{recommendationSearch.trim()}”.</p>
          )}
        </div>
      </Modal>
    </AppShell>
  );
}
