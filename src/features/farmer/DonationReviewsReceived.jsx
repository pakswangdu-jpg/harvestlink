import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BadgeCheck,
  Building2,
  MapPin,
  MessageCircle,
  Package,
  Phone,
  User,
} from 'lucide-react';
import Badge from '../../components/admin/Badge';
import { Card, CardHeader } from '../../components/admin/Card';
import Modal from '../../components/admin/Modal';
import Pagination from '../../components/admin/Pagination';
import { usePagination } from '../../components/admin/usePagination';
import Button from '../../components/common/Button';
import StarRating from '../../components/common/StarRating';
import { getUserById } from '../../services/authService';
import { getRatingsForFarmer } from '../../services/ratingService';
import { formatDate, getInitials } from '../../utils/formatters';

function formatStakeholderLocation(profile) {
  if (!profile) return '';
  const parts = [profile.barangay, profile.municipality].filter(Boolean);
  if (parts.length) return parts.join(', ');
  return profile.address || '';
}

function resolveStakeholderDisplay(review, ratersById, fallbackNames) {
  const profile = ratersById[review.raterId] || review.rater || null;
  const fallbackName = fallbackNames.get(review.raterId) || '';
  const primaryName = profile?.organizationName
    || profile?.name
    || fallbackName
    || 'Partner organization';
  const accountHolder = profile?.organizationName && profile?.name && profile.name !== profile.organizationName
    ? profile.name
    : '';
  const isVerified = profile?.verificationStatus === 'verified';
  const location = formatStakeholderLocation(profile);
  const subtitleParts = [
    accountHolder,
    profile?.organizationType,
    location,
  ].filter(Boolean);

  return {
    profile,
    primaryName,
    accountHolder,
    isVerified,
    location,
    subtitle: subtitleParts.join(' · '),
  };
}

export default function DonationReviewsReceived({ farmerId, donations = [] }) {
  const [reviews, setReviews] = useState(null);
  const [ratersById, setRatersById] = useState({});
  const [selectedStakeholderId, setSelectedStakeholderId] = useState(null);
  const [loadingStakeholderId, setLoadingStakeholderId] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const { page, pageRows, pageSize, total, setPage } = usePagination(reviews || [], 5);

  useEffect(() => {
    let cancelled = false;
    getRatingsForFarmer(farmerId)
      .then(async (ratings) => {
        if (cancelled) return;
        const donationReviews = (Array.isArray(ratings) ? ratings : [])
          .filter((rating) => rating.raterRole === 'stakeholder' && !rating.orderId);
        setReviews(donationReviews);

        const seededRaters = {};
        const missingRaterIds = [];
        for (const review of donationReviews) {
          if (!review.raterId) continue;
          if (review.rater) {
            seededRaters[review.raterId] = review.rater;
          } else if (!missingRaterIds.includes(review.raterId)) {
            missingRaterIds.push(review.raterId);
          }
        }

        if (Object.keys(seededRaters).length) {
          setRatersById((previous) => ({ ...previous, ...seededRaters }));
        }

        if (missingRaterIds.length) {
          const fetched = await Promise.all(
            missingRaterIds.map((id) => getUserById(id).catch(() => null)),
          );
          if (cancelled) return;
          const fetchedEntries = fetched.filter(Boolean).map((profile) => [profile.id, profile]);
          if (fetchedEntries.length) {
            setRatersById((previous) => ({ ...previous, ...Object.fromEntries(fetchedEntries) }));
          }
        }
      })
      .catch(() => {
        if (!cancelled) setError('Unable to load donation reviews.');
      });
    return () => { cancelled = true; };
  }, [farmerId, attempt]);

  const productNames = useMemo(() => new Map(
    donations
      .filter((donation) => donation.productId && donation.productName)
      .map((donation) => [donation.productId, donation.productName]),
  ), [donations]);

  const fallbackStakeholderNames = useMemo(() => {
    const map = new Map();
    for (const donation of donations) {
      if (donation.requestedById && donation.requestedByName) {
        map.set(donation.requestedById, donation.requestedByName);
      }
      for (const claim of donation.claims || []) {
        if (claim.stakeholderId && claim.stakeholderName) {
          map.set(claim.stakeholderId, claim.stakeholderName);
        }
      }
    }
    return map;
  }, [donations]);

  const openStakeholderAccount = async (raterId) => {
    if (!raterId) return;
    setSelectedStakeholderId(raterId);
    const existing = ratersById[raterId];
    const hasExtendedDetails = existing && (
      'organizationType' in existing
      || 'contactPerson' in existing
      || 'municipality' in existing
      || 'contactNumber' in existing
    );
    if (hasExtendedDetails) return;

    setLoadingStakeholderId(raterId);
    try {
      const profile = await getUserById(raterId);
      if (profile?.id) {
        setRatersById((previous) => ({ ...previous, [profile.id]: { ...previous[profile.id], ...profile } }));
      }
    } catch {
      // Keep any cached profile info if live refresh fails.
    } finally {
      setLoadingStakeholderId((current) => (current === raterId ? null : current));
    }
  };

  const selectedProfile = selectedStakeholderId ? ratersById[selectedStakeholderId] || null : null;
  const selectedStakeholderReviews = useMemo(() => (
    selectedStakeholderId && Array.isArray(reviews)
      ? reviews.filter((review) => review.raterId === selectedStakeholderId)
      : []
  ), [reviews, selectedStakeholderId]);
  const selectedDisplayName = selectedProfile?.organizationName
    || selectedProfile?.name
    || (selectedStakeholderId ? fallbackStakeholderNames.get(selectedStakeholderId) : '')
    || 'Partner organization';
  const selectedLocation = formatStakeholderLocation(selectedProfile);
  const selectedAverageRating = selectedStakeholderReviews.length
    ? (
      selectedStakeholderReviews.reduce((sum, item) => sum + Number(item.rating || 0), 0)
      / selectedStakeholderReviews.length
    ).toFixed(1)
    : null;

  return (
    <>
      <Card className="mt-4">
        <CardHeader
          eyebrow="Partner feedback"
          title="Donation reviews"
          action={total > 0 ? <Badge tone="success">{total} {total === 1 ? 'review' : 'reviews'}</Badge> : null}
        />
        {error ? (
          <div className="form-stack">
            <p role="alert">{error}</p>
            <div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setError('');
                  setAttempt((value) => value + 1);
                }}
              >
                Retry
              </Button>
            </div>
          </div>
        ) : reviews === null ? <p role="status">Loading donation reviews…</p>
          : total === 0 ? <p>You haven’t received donation reviews yet.</p>
            : (
              <>
                <ul className="m-0 list-none p-0">
                  {pageRows.map((review) => {
                    const stakeholder = resolveStakeholderDisplay(review, ratersById, fallbackStakeholderNames);
                    const productName = productNames.get(review.productId) || review.productName || '';
                    return (
                      <li key={review.id} className="border-t border-[var(--line)] py-4 first:border-t-0 first:pt-1">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="flex min-w-0 flex-1 items-start gap-3">
                            <button
                              type="button"
                              onClick={() => openStakeholderAccount(review.raterId)}
                              aria-label={`View stakeholder account for ${stakeholder.primaryName}`}
                              className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-[var(--line)] bg-[var(--green-100)] p-0 text-[13px] font-semibold text-[var(--green-800)] transition-opacity hover:opacity-90"
                            >
                              {stakeholder.profile?.avatarUrl ? (
                                <img
                                  src={stakeholder.profile.avatarUrl}
                                  alt=""
                                  className="h-full w-full object-cover"
                                />
                              ) : getInitials(stakeholder.primaryName)}
                            </button>

                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => openStakeholderAccount(review.raterId)}
                                  className="min-w-0 cursor-pointer border-0 bg-transparent p-0 text-left text-[15px] font-semibold leading-snug text-[var(--text)] hover:text-[var(--green-700)] hover:underline"
                                >
                                  {stakeholder.primaryName}
                                </button>
                                <Badge tone={stakeholder.isVerified ? 'success' : 'teal'}>
                                  <span className="inline-flex items-center gap-1">
                                    <BadgeCheck size={12} aria-hidden="true" />
                                    {stakeholder.isVerified ? 'Verified Stakeholder' : 'Stakeholder'}
                                  </span>
                                </Badge>
                              </div>
                              {stakeholder.subtitle ? (
                                <p className="mt-0.5 break-words text-[12.5px] text-[var(--muted)]">
                                  {stakeholder.subtitle}
                                </p>
                              ) : null}
                            </div>
                          </div>

                          <div className="flex shrink-0 flex-wrap items-center gap-2">
                            <time className="text-[12.5px] text-[var(--muted)]" dateTime={review.createdAt}>
                              {formatDate(review.createdAt)}
                            </time>
                            {review.raterId ? (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={() => openStakeholderAccount(review.raterId)}
                              >
                                View account
                              </Button>
                            ) : null}
                          </div>
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 pl-0 sm:pl-[52px]">
                          <div className="inline-flex items-center gap-2 text-sm font-medium text-[var(--text)]">
                            <span aria-hidden="true"><StarRating value={review.rating} size={14} /></span>
                            <span>{review.rating}/5</span>
                          </div>
                          {productName ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--soft)] px-2.5 py-0.5 text-[12px] font-medium text-[var(--text-secondary)]">
                              <Package size={12} aria-hidden="true" />
                              {productName}
                            </span>
                          ) : null}
                          {review.raterId ? (
                            <Link
                              to={`/messages/direct/${review.raterId}`}
                              className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--green-700)] no-underline hover:underline"
                            >
                              <MessageCircle size={13} aria-hidden="true" />
                              Message stakeholder
                            </Link>
                          ) : null}
                        </div>

                        <div className="mt-2.5 pl-0 sm:pl-[52px]">
                          {review.comment?.trim() ? (
                            <blockquote className="m-0 whitespace-pre-wrap break-words border-l-2 border-[var(--line)] pl-3 text-sm leading-relaxed text-[var(--text)]">
                              {review.comment}
                            </blockquote>
                          ) : (
                            <p className="m-0 text-sm text-[var(--muted)]">No written feedback was submitted.</p>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {total > pageSize ? <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} /> : null}
              </>
            )}
      </Card>

      <Modal
        open={Boolean(selectedStakeholderId)}
        onClose={() => setSelectedStakeholderId(null)}
        eyebrow="Stakeholder account"
        title={selectedDisplayName}
        dialogLabel={`Stakeholder account details for ${selectedDisplayName}`}
      >
        {selectedStakeholderId ? (
          <div className="flex flex-col gap-5">
            <div className="flex items-center gap-3.5 rounded-lg border border-[var(--line)] bg-[var(--soft)] p-4">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[var(--line)] bg-[var(--green-100)] text-[17px] font-semibold text-[var(--green-800)]">
                {selectedProfile?.avatarUrl ? (
                  <img src={selectedProfile.avatarUrl} alt="" className="h-full w-full object-cover" />
                ) : getInitials(selectedDisplayName)}
              </div>
              <div className="min-w-0 flex-1">
                <p className="break-words text-[16px] font-semibold text-[var(--text)]">{selectedDisplayName}</p>
                {selectedProfile?.name && selectedProfile.name !== selectedDisplayName ? (
                  <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">{selectedProfile.name}</p>
                ) : null}
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <Badge tone={selectedProfile?.verificationStatus === 'verified' ? 'success' : 'teal'}>
                    <span className="inline-flex items-center gap-1">
                      <BadgeCheck size={12} aria-hidden="true" />
                      {selectedProfile?.verificationStatus === 'verified' ? 'Verified Stakeholder' : 'Stakeholder Account'}
                    </span>
                  </Badge>
                  {selectedProfile?.organizationType ? (
                    <Badge tone="neutral">{selectedProfile.organizationType}</Badge>
                  ) : null}
                </div>
              </div>
            </div>

            {loadingStakeholderId === selectedStakeholderId ? (
              <p role="status" className="text-sm text-[var(--muted)]">Loading stakeholder account details…</p>
            ) : null}

            <section aria-labelledby="stakeholder-account-details-heading" className="rounded-lg border border-[var(--line)] p-4">
              <h3 id="stakeholder-account-details-heading" className="mb-3 text-[13px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                Account information
              </h3>
              <dl className="m-0 grid gap-3 text-[13.5px]">
                {selectedProfile?.organizationName ? (
                  <div className="flex items-start gap-2.5">
                    <Building2 size={15} className="mt-0.5 shrink-0 text-[var(--muted)]" aria-hidden="true" />
                    <div className="min-w-0">
                      <dt className="text-[11.5px] font-medium text-[var(--muted)]">Organization</dt>
                      <dd className="m-0 break-words font-medium text-[var(--text)]">{selectedProfile.organizationName}</dd>
                    </div>
                  </div>
                ) : null}

                {selectedProfile?.name ? (
                  <div className="flex items-start gap-2.5">
                    <User size={15} className="mt-0.5 shrink-0 text-[var(--muted)]" aria-hidden="true" />
                    <div className="min-w-0">
                      <dt className="text-[11.5px] font-medium text-[var(--muted)]">Account holder</dt>
                      <dd className="m-0 break-words font-medium text-[var(--text)]">
                        {selectedProfile.name}
                        {selectedProfile.contactPerson && selectedProfile.contactPerson !== selectedProfile.name
                          ? ` · ${selectedProfile.contactPerson}`
                          : ''}
                      </dd>
                    </div>
                  </div>
                ) : null}

                {selectedLocation || selectedProfile?.address ? (
                  <div className="flex items-start gap-2.5">
                    <MapPin size={15} className="mt-0.5 shrink-0 text-[var(--muted)]" aria-hidden="true" />
                    <div className="min-w-0">
                      <dt className="text-[11.5px] font-medium text-[var(--muted)]">Location</dt>
                      <dd className="m-0 break-words text-[var(--text)]">
                        {selectedProfile?.address || selectedLocation}
                        {selectedProfile?.address && selectedProfile?.municipality && !selectedProfile.address.toLowerCase().includes(selectedProfile.municipality.toLowerCase())
                          ? `, ${selectedProfile.municipality}`
                          : ''}
                      </dd>
                    </div>
                  </div>
                ) : null}

                {selectedProfile?.contactNumber ? (
                  <div className="flex items-start gap-2.5">
                    <Phone size={15} className="mt-0.5 shrink-0 text-[var(--muted)]" aria-hidden="true" />
                    <div className="min-w-0">
                      <dt className="text-[11.5px] font-medium text-[var(--muted)]">Contact number</dt>
                      <dd className="m-0 break-words text-[var(--text)]">{selectedProfile.contactNumber}</dd>
                    </div>
                  </div>
                ) : null}

                {selectedProfile?.organizationDescription ? (
                  <div className="border-t border-[var(--line)] pt-3">
                    <dt className="text-[11.5px] font-medium text-[var(--muted)]">About organization</dt>
                    <dd className="m-0 mt-1 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-[var(--text)]">
                      {selectedProfile.organizationDescription}
                    </dd>
                  </div>
                ) : null}

                {selectedProfile?.partnershipDescription ? (
                  <div className="border-t border-[var(--line)] pt-3">
                    <dt className="text-[11.5px] font-medium text-[var(--muted)]">Partnership mission</dt>
                    <dd className="m-0 mt-1 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-[var(--text)]">
                      {selectedProfile.partnershipDescription}
                    </dd>
                  </div>
                ) : null}
              </dl>
            </section>

            <section aria-labelledby="stakeholder-review-history-heading" className="rounded-lg border border-[var(--line)] p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 id="stakeholder-review-history-heading" className="text-[13px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                  Reviews submitted to you
                </h3>
                {selectedAverageRating ? (
                  <span className="text-[12.5px] font-medium text-[var(--text)]">
                    {selectedAverageRating}/5 avg · {selectedStakeholderReviews.length} {selectedStakeholderReviews.length === 1 ? 'review' : 'reviews'}
                  </span>
                ) : null}
              </div>
              <ul className="m-0 list-none p-0">
                {selectedStakeholderReviews.map((review) => {
                  const productName = productNames.get(review.productId) || review.productName || 'Donation review';
                  return (
                    <li key={review.id} className="border-t border-[var(--line)] py-2.5 first:border-t-0 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-[var(--text)]">{productName}</span>
                        <time className="text-[12px] text-[var(--muted)]" dateTime={review.createdAt}>
                          {formatDate(review.createdAt)}
                        </time>
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[12.5px]">
                        <span aria-hidden="true"><StarRating value={review.rating} size={13} /></span>
                        <span>{review.rating}/5</span>
                      </div>
                      {review.comment?.trim() ? (
                        <p className="m-0 mt-1.5 whitespace-pre-wrap break-words text-[13px] text-[var(--text)]">
                          {review.comment}
                        </p>
                      ) : (
                        <p className="m-0 mt-1.5 text-[12.5px] text-[var(--muted)]">No written feedback was submitted.</p>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--line)] pt-4">
              <Button type="button" variant="secondary" onClick={() => setSelectedStakeholderId(null)}>
                Close
              </Button>
              <Link to={`/messages/direct/${selectedStakeholderId}`} className="btn btn-primary btn-sm">
                <MessageCircle size={14} aria-hidden="true" />
                Message stakeholder
              </Link>
            </div>
          </div>
        ) : null}
      </Modal>
    </>
  );
}
