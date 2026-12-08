import { useEffect, useRef, useState } from 'react';
import { Gift, MessageCircle } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import AppShell from '../../components/layout/AppShell';
import DonationCard from '../../components/cards/DonationCard';
import Button from '../../components/common/Button';
import EmptyState from '../../components/common/EmptyState';
import { useAuth } from '../auth/AuthContext';
import { requestDonation } from '../../services/donationService';
import { useDonationList } from '../../hooks/useDonationList';
import { stakeholderNavItems } from './stakeholderNav';

function createClaimKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `claim-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const DONATION_MESSAGE_SUGGESTIONS = [
  'Hi! Is this donation still available?',
  'We are interested in claiming this donation.',
  'Is the available quantity still accurate?',
  'Can we claim only a portion of the quantity?',
  'What is the pickup location?',
  'Can we arrange a pickup schedule?',
];

function quantityLabel(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '0';
  const rounded = Math.round(number * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function MessageFarmerLink({ donation, canMessage }) {
  if (!canMessage || !donation.farmerId) return null;
  return (
    <Link
      to={`/messages/direct/${donation.farmerId}`}
      state={{
        donationContext: {
          donationId: donation.id,
          donationName: donation.productName,
          imageUrl: donation.image,
          description: donation.description,
          expirationAt: donation.expirationAt,
          expirationDate: donation.expirationDate,
          location: donation.fullAddress || donation.location,
          farmerId: donation.farmerId,
          farmerName: donation.farmerName,
          availableQuantity: Number(donation.availableQuantity ?? donation.quantity),
          status: donation.status,
          unit: donation.unit,
        },
        initialMessage: '',
        suggestedMessages: DONATION_MESSAGE_SUGGESTIONS,
      }}
      className="donation-message-action"
      aria-label={`Message ${donation.farmerName || 'farmer'} about ${donation.productName}`}
    >
      <MessageCircle size={15} aria-hidden="true" />
      Message farmer
    </Link>
  );
}

export default function StakeholderDonations() {
  const { currentUser } = useAuth();
  const location = useLocation();
  const { donations, loading, loadError, reload } = useDonationList({ availableOnly: true });
  const [requestingId, setRequestingId] = useState(null);
  const [notice, setNotice] = useState(null);
  const [requestErrors, setRequestErrors] = useState({});
  const [claimQuantities, setClaimQuantities] = useState({});
  const inFlightRef = useRef(false);

  const canRequestDonations = currentUser.verificationStatus === 'verified';
  const requestedDonationId = new URLSearchParams(location.search).get('donationId');
  const setRequestError = (donationId, title, message) => setRequestErrors((previous) => ({
    ...previous,
    [donationId]: { title, message },
  }));
  const clearRequestError = (donationId) => setRequestErrors((previous) => {
    if (!previous[donationId]) return previous;
    const next = { ...previous };
    delete next[donationId];
    return next;
  });

  useEffect(() => {
    if (!requestedDonationId || loading) return;
    document.getElementById(`donation-${requestedDonationId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [requestedDonationId, loading, donations]);

  const handleRequest = async (donation) => {
    if (inFlightRef.current) return;
    const rawAvailable = donation.availableQuantity ?? donation.quantity;
    const available = Number(rawAvailable);
    const enteredQuantity = claimQuantities[donation.id];
    if (enteredQuantity == null || String(enteredQuantity).trim() === '') {
      setRequestError(donation.id, '', 'Enter the amount you need before requesting this donation.');
      return;
    }
    const quantity = Number(enteredQuantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      setRequestError(donation.id, '', 'Enter a quantity greater than 0.');
      return;
    }
    if (donation.status !== 'available' || !Number.isFinite(available) || available <= 0) {
      setRequestError(
        donation.id,
        'Donation No Longer Available',
        'This donation has already been claimed by another stakeholder. Please explore other available donations.',
      );
      return;
    }
    if (quantity > available) {
      setRequestError(
        donation.id,
        'Insufficient Donation Stock',
        'The requested quantity exceeds the remaining available stock. Please adjust your requested quantity and try again.',
      );
      return;
    }
    inFlightRef.current = true;
    setRequestingId(donation.id);
    try {
      const claimKey = createClaimKey();
      await requestDonation(donation.id, quantity, claimKey);
      clearRequestError(donation.id);
      setClaimQuantities((previous) => {
        const next = { ...previous };
        delete next[donation.id];
        return next;
      });
      setNotice({
        title: 'Donation Claimed Successfully',
        message: 'Your donation claim has been successfully submitted. Please check your donation details for further instructions.',
      });
      await reload();
    } catch (requestError) {
      setNotice(null);
      if (requestError.status === 409) {
        const title = requestError.title
          || (requestError.code === 'INSUFFICIENT_DONATION_STOCK'
            ? 'Insufficient Donation Stock'
            : 'Donation No Longer Available');
        setRequestError(donation.id, title, requestError.message);
        await reload();
      } else {
        setRequestError(donation.id, '', requestError.message || 'Unable to submit your donation claim. Please try again.');
      }
    } finally {
      inFlightRef.current = false;
      setRequestingId(null);
    }
  };

  return (
    <AppShell
      user={currentUser}
      navItems={stakeholderNavItems}
      title="Browse donations"
      subtitle="Request surplus produce from Cebu farmers for your organization."
    >
      {!canRequestDonations ? (
        <div className={`form-alert ${currentUser.verificationStatus === 'rejected' ? 'error' : 'warning'}`}>
          {currentUser.verificationStatus === 'rejected' ? (
            <>
              <strong>Your organization verification was declined.</strong>
              <p>You can&apos;t request donations until an admin approves your account. Update your profile details and contact support if you believe this was a mistake.</p>
            </>
          ) : (
            <>
              <strong>Your organization is pending verification.</strong>
              <p>Requesting donations is unlocked once an admin approves your account.</p>
            </>
          )}
        </div>
      ) : null}

      {notice ? (
        <div className="stakeholder-request-notice" role="status">
          <strong>{notice.title}</strong>
          <p className="mt-1">{notice.message}</p>
        </div>
      ) : null}
      {loadError ? <div className="form-alert error" role="alert">{loadError}</div> : null}

      {loading ? <p role="status">Loading donations...</p> : donations.length ? (
        <section className="product-grid">
          {donations.map((donation) => {
            const availableStock = Number(donation.availableQuantity ?? donation.quantity);
            const isOutOfStock = donation.status !== 'available' || !Number.isFinite(availableStock) || availableStock <= 0;
            const isClaimingThis = requestingId === donation.id;
            const fieldError = requestErrors[donation.id];
            return (
            <DonationCard
              key={donation.id}
              donation={donation}
              variant="discovery"
              actions={(
                donation.myClaim && ['pending', 'scheduled'].includes(donation.myClaim.status) ? (
                  <div className="donation-request-status">
                    <span>Claim {quantityLabel(donation.myClaim.quantity)} {donation.unit}: {donation.myClaim.status}</span>
                    <MessageFarmerLink donation={donation} canMessage={canRequestDonations} />
                  </div>
                ) : (
                  <div
                    className="donation-request-controls"
                    onClick={(event) => {
                      if (!event || event.target === event.currentTarget) return handleRequest(donation);
                      return undefined;
                    }}
                  >
                    <div className="donation-request-quantity">
                      <label htmlFor={`donation-quantity-${donation.id}`}>How much do you need?</label>
                      <div className="donation-request-quantity-input">
                        <input
                          id={`donation-quantity-${donation.id}`}
                          type="number"
                          min="0.01"
                          max={donation.availableQuantity ?? donation.quantity}
                          step="0.01"
                          required
                          disabled={isOutOfStock || Boolean(requestingId)}
                          value={claimQuantities[donation.id] ?? ''}
                          onChange={(event) => {
                            setClaimQuantities((previous) => ({ ...previous, [donation.id]: event.target.value }));
                            clearRequestError(donation.id);
                          }}
                          aria-invalid={Boolean(fieldError)}
                          aria-describedby={`donation-quantity-help-${donation.id}${fieldError ? ` donation-quantity-error-${donation.id}` : ''}`}
                        />
                        <span>{donation.unit}</span>
                      </div>
                      <small id={`donation-quantity-help-${donation.id}`}>
                        {isOutOfStock
                          ? 'Fully claimed (0 available)'
                          : `${quantityLabel(donation.availableQuantity ?? donation.quantity)} ${donation.unit} available`}
                      </small>
                      {fieldError ? (
                        <div id={`donation-quantity-error-${donation.id}`} className="mt-1 text-[12px] leading-4 text-[var(--red-700)]" role="alert">
                          {fieldError.title ? <strong className="block">{fieldError.title}</strong> : null}
                          <span>{fieldError.message}</span>
                        </div>
                      ) : null}
                    </div>
                    <Button
                      size="sm"
                      onClick={() => handleRequest(donation)}
                      disabled={!canRequestDonations || isOutOfStock || Boolean(requestingId)}
                      title={
                        !canRequestDonations
                          ? 'Verify your account before requesting donations.'
                          : isOutOfStock
                            ? 'This donation has no remaining stock.'
                            : undefined
                      }
                    >
                      <Gift size={15} /> {isClaimingThis ? 'Submitting…' : isOutOfStock ? 'Fully claimed' : 'Request this amount'}
                    </Button>
                    <MessageFarmerLink donation={donation} canMessage={canRequestDonations} />
                  </div>
                )
              )}
            />
            );
          })}
        </section>
      ) : (
        <EmptyState className="empty-state-transparent-icon" title="No donations available" message="Check back when farmers list surplus produce for donation." />
      )}
    </AppShell>
  );
}
