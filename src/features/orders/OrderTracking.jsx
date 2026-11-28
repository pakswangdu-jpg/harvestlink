import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, BadgeCheck, Bell, Camera, Check, CheckCircle2, Clock3, Copy, FileText, Info, Map, MapPin, MessageCircle, Navigation, Package, RotateCcw, Truck, Video, X,
} from 'lucide-react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import AppShell from '../../components/layout/AppShell';
import Button from '../../components/common/Button';
import OrderReasonDialog from '../../components/orders/OrderReasonDialog';
import StartDeliveryDialog from '../../components/orders/StartDeliveryDialog';
import StarRating from '../../components/common/StarRating';
import RequiredFeedbackDialog from '../../components/common/RequiredFeedbackDialog';
import StatusBadge from '../../components/common/StatusBadge';
import PaymentMethodLabel from '../../components/common/PaymentMethodLabel';
import OrderTracker from '../../components/orders/OrderTracker';
import LiveDeliveryMap from '../../components/orders/LiveDeliveryMap';
import DeliveryInfoCard from '../../components/orders/DeliveryInfoCard';
import CourierDeliveryTimeline from '../../components/orders/CourierDeliveryTimeline';
import WholesaleOrderTimeline from '../../components/orders/WholesaleOrderTimeline';
import WholesaleDeliveryArrangement from '../../components/orders/WholesaleDeliveryArrangement';
import { ManageManualLalamoveTracking, ManualLalamoveTrackingLink } from '../../components/orders/ManualLalamoveTracking';
import LalamoveDeliveryQuote from '../../components/orders/LalamoveDeliveryQuote';
import DeliveryTrackingOverlay from '../../components/orders/DeliveryTrackingOverlay';
import TrackingRouteSummary from '../../components/orders/TrackingRouteSummary';
import FeedbackSuccessDialog from '../../components/orders/FeedbackSuccessDialog';
import OrderThanksDialog from '../../components/orders/OrderThanksDialog';
import '../../components/orders/DeliveryTrackingInfo.css';
import './OrderDetails.css';
import { useAuth } from '../auth/AuthContext';
import { supabase } from '../../lib/supabaseClient';
import { createRating, getRatingForOrder } from '../../services/ratingService';
import { uploadReviewImage, uploadReviewVideo } from '../../services/uploadService';
import { getDelivery } from '../../services/deliveryService';
import {
  advanceDelivery,
  advanceWholesaleDelivery,
  cancelOrder,
  getDeliveryTrackingStatus,
  getLiveTransitProgress,
  getNextDeliveryStatus,
  getOrderById,
  getOrderTrackingProfiles,
  isCancellable,
  isFarmerDeliveryNotifyStep,
  isOrderAwaitingBuyerConfirmation,
  mapOrderRealtimeRow,
  updateOrderStatus,
} from '../../services/orderService';
import {
  getWholesaleNextDeliveryStatus,
  usesSharedArrangedDelivery,
} from '../../../backend/shared/wholesaleDelivery.js';
import { DELIVERY_STEP_LABELS, ONLINE_PAYMENT_METHODS } from '../../utils/constants';
import { getRegisteredCoordinates } from '../../utils/geo';
import { requestDeviceOrientationPermission } from '../../utils/vehicleMarker';
import {
  deliveryMethodLabel,
  formatCurrency,
  formatDate,
  formatDurationMinutes,
  getInitials,
  shortOrderId,
} from '../../utils/formatters';
import { getNavItemsForRole } from '../../utils/navItemsByRole';
import {
  getReviewMediaExtension,
  getReviewVideoDuration,
  REVIEW_IMAGE_MAX_SIZE,
  REVIEW_PHOTO_MAX_COUNT,
  REVIEW_VIDEO_MAX_DURATION_SECONDS,
  REVIEW_VIDEO_MAX_SIZE,
} from '../../utils/reviewMedia';






const TRACKING_STATUS_ICON = {
  pending: Clock3,
  confirmed: Check,
  'on-the-way': Truck,
  'near-destination': MapPin,
  delivered: CheckCircle2,
  rejected: X,
  cancelled: X,
};

function fallbackOrdersPath(role) {
  if (role === 'farmer') return '/farmer-orders';
  if (role === 'stakeholder') return '/stakeholder-orders';
  return '/buyer-orders';
}

export default function OrderTracking() {
  const { id } = useParams();
  const { currentUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [order, setOrder] = useState(null);
  const [loadedId, setLoadedId] = useState(null);
  const [trackingProfiles, setTrackingProfiles] = useState(null);
  const [delivery, setDelivery] = useState(null);
  const [courierLoad, setCourierLoad] = useState(null);
  const [courierRetry, setCourierRetry] = useState(0);
  const [notice, setNotice] = useState(location.state?.notice || '');
  const [noticeTitle] = useState(location.state?.noticeTitle || '');
  const [error, setError] = useState('');
  const [existingRating, setExistingRating] = useState(null);
  const [checkedRatingOrderId, setCheckedRatingOrderId] = useState(null);
  const [ratingCheckError, setRatingCheckError] = useState('');
  const [ratingCheckAttempt, setRatingCheckAttempt] = useState(0);
  const [ratingValue, setRatingValue] = useState(0);
  const [ratingComment, setRatingComment] = useState('');
  const [ratingPhotos, setRatingPhotos] = useState([]);
  const [ratingVideo, setRatingVideo] = useState(null);
  const [ratingVideoPreview, setRatingVideoPreview] = useState('');
  const [ratingMediaError, setRatingMediaError] = useState('');
  const [isCheckingRatingMedia, setIsCheckingRatingMedia] = useState(false);
  const [isSubmittingRating, setIsSubmittingRating] = useState(false);
  const [feedbackSuccessOrderId, setFeedbackSuccessOrderId] = useState(null);
  const [isOrderThanksOpen, setIsOrderThanksOpen] = useState(false);
  const ratingSubmitInFlightRef = useRef(false);
  const feedbackPanelRef = useRef(null);
  const ratingPhotosInputRef = useRef(null);
  const ratingVideoInputRef = useRef(null);
  const ratingPreviewUrlsRef = useRef(new Set());
  const [ratingError, setRatingError] = useState('');
  const [isCancelDialogOpen, setIsCancelDialogOpen] = useState(false);
  const [isRejectDialogOpen, setIsRejectDialogOpen] = useState(false);
  const [isStartDeliveryDialogOpen, setIsStartDeliveryDialogOpen] = useState(false);
  const [isTrackingOpen, setIsTrackingOpen] = useState(false);
  const [orderIdCopied, setOrderIdCopied] = useState(false);
  const autoOpenedTrackingOrderRef = useRef(null);
  const confirmReceiptRef = useRef(null);
  const focusedConfirmReceiptOrderRef = useRef(null);
  const shouldFocusConfirmReceipt = location.hash === '#confirm-receipt' || Boolean(location.state?.focusConfirmReceipt);

  useEffect(() => () => {
    ratingPreviewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    ratingPreviewUrlsRef.current.clear();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let hasLoadedOnce = false;
    const refresh = () => {
      getOrderById(id)
        .then((result) => {
          if (cancelled) return;
          hasLoadedOnce = true;
          setOrder(result);
          setLoadedId(id);
        })
        .catch(() => {
          if (cancelled) return;





          if (!hasLoadedOnce) {
            setOrder(null);
            setLoadedId(id);
          }
        });
    };
    refresh();
    const interval = setInterval(refresh, 4000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [id]);





  useEffect(() => {
    if (!order?.farmerId || !order?.buyerId) return undefined;
    let cancelled = false;
    getOrderTrackingProfiles(order.id)
      .then(({ farmer, buyer }) => {
        if (cancelled) return;
        const hasRegisteredLocations = getRegisteredCoordinates(farmer) && getRegisteredCoordinates(buyer);
        setTrackingProfiles({
          orderId: order.id,
          farmerId: order.farmerId,
          buyerId: order.buyerId,
          farmer,
          buyer,
          error: ['courier', 'buyer_pickup'].includes(order.deliveryMethod) || hasRegisteredLocations
            ? ''
            : 'Saved Farmer and Buyer profile coordinates are required for delivery tracking.',
        });
      })
      .catch((profileError) => {
        if (!cancelled) {
          setTrackingProfiles({
            orderId: order.id,
            farmerId: order.farmerId,
            buyerId: order.buyerId,
            error: ['courier', 'buyer_pickup'].includes(order.deliveryMethod) ? '' : profileError.message || 'Could not load the saved delivery locations.',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [order?.id, order?.farmerId, order?.buyerId, order?.deliveryMethod]);




  useEffect(() => {
    const channel = supabase
      .channel(`order-tracking-${id}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders', filter: `id=eq.${id}` }, (payload) => {
        setOrder((current) => ({
          ...mapOrderRealtimeRow(payload.new),
          deliveryEvents: current?.id === id ? current.deliveryEvents || [] : [],
        }));
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [id]);






  const needsDeliveryLookup = Boolean(order) && order.deliveryMethod === 'courier';
  useEffect(() => {
    if (!needsDeliveryLookup) return undefined;
    let cancelled = false;
    const poll = () => {
      getDelivery(order.id).then((result) => {
        if (cancelled) return;
        setDelivery(result);
        setCourierLoad({ orderId: order.id, error: '' });
      }).catch(() => {
        if (!cancelled) setCourierLoad({ orderId: order.id, error: 'Could not load courier details. Please try again.' });
      });
    };
    poll();
    const interval = setInterval(poll, 4000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [needsDeliveryLookup, order?.id, courierRetry]);




  const isBuyer = Boolean(order) && currentUser.id === order.buyerId;
  const isFarmer = Boolean(order) && currentUser.role === 'farmer' && currentUser.id === order.farmerId;

  useEffect(() => {
    if (
      !shouldFocusConfirmReceipt
      || !isBuyer
      || !order
      || order.id !== id
      || order.status !== 'confirmed'
      || !isOrderAwaitingBuyerConfirmation(order)
      || focusedConfirmReceiptOrderRef.current === order.id
    ) return undefined;

    focusedConfirmReceiptOrderRef.current = order.id;
    const frame = window.requestAnimationFrame(() => {
      confirmReceiptRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      confirmReceiptRef.current?.querySelector('button')?.focus?.({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [shouldFocusConfirmReceipt, isBuyer, order, id]);

  useEffect(() => {
    if (
      (!isBuyer && !isFarmer)
      || order.deliveryMethod !== 'farmer_delivery'
      || order.deliveryStatus !== 'out_for_delivery'
      || autoOpenedTrackingOrderRef.current === order.id
    ) return;

    autoOpenedTrackingOrderRef.current = order.id;
    setIsTrackingOpen(true);
  }, [isBuyer, isFarmer, order?.deliveryMethod, order?.deliveryStatus, order?.id]);



  const needsRatingCheck = isBuyer && order?.status === 'completed';
  const ratingPending = needsRatingCheck && checkedRatingOrderId === order.id && !existingRating;
  useEffect(() => {
    if (!needsRatingCheck) return undefined;
    let cancelled = false;
    getRatingForOrder(order.id)
      .then((result) => {
        if (cancelled) return;
        setExistingRating(result);
        setCheckedRatingOrderId(order.id);
      })
      .catch(() => {
        if (!cancelled) setRatingCheckError('Could not load your feedback. Please try again.');
      });
    return () => {
      cancelled = true;
    };
  }, [needsRatingCheck, order?.id, ratingCheckAttempt]);

  const hasTrackingProfiles = Boolean(order && trackingProfiles)
    && trackingProfiles.orderId === order.id
    && trackingProfiles.farmerId === order.farmerId
    && trackingProfiles.buyerId === order.buyerId;
  const farmerProfile = hasTrackingProfiles ? trackingProfiles.farmer : null;
  const buyerProfile = hasTrackingProfiles ? trackingProfiles.buyer : null;
  const profileLocationError = hasTrackingProfiles ? trackingProfiles.error : '';
  const registeredRoutePoints = {
    origin: getRegisteredCoordinates(farmerProfile),
    destination: getRegisteredCoordinates(buyerProfile),
  };
  const transit = order ? getLiveTransitProgress(order, registeredRoutePoints) : null;
  const { etaMinutes = null, estimatedTotalMinutes = null, isInTransit = false } = transit || {};











  const [liveRoute, setLiveRoute] = useState(null);

  if (loadedId !== id) return null;
  if (!order) return <Navigate to={fallbackOrdersPath(currentUser.role)} replace />;
  if (!isBuyer && !isFarmer) {
    return <Navigate to={fallbackOrdersPath(currentUser.role)} replace />;
  }

  const navItems = getNavItemsForRole(currentUser.role);
  const returnToChat = typeof location.state?.returnTo === 'string'
    && /^\/messages(?:\/|$)/.test(location.state.returnTo)
    ? location.state.returnTo
    : null;

  const copyOrderId = async () => {
    try {
      await navigator.clipboard.writeText(`#${shortOrderId(order.id)}`);
      setOrderIdCopied(true);
      window.setTimeout(() => setOrderIdCopied(false), 1800);
    } catch {


    }
  };

  const run = async (action, successMessage) => {
    try {
      const updated = await action();
      setOrder((current) => ({
        ...updated,
        deliveryEvents: updated.deliveryEvents || current?.deliveryEvents || [],
      }));
      setError('');
      setNotice(successMessage);
      return true;
    } catch (actionError) {
      setNotice('');
      setError(actionError.message);
      return false;
    }
  };

  const handleStartDelivery = async (plateNumber) => {
    setIsStartDeliveryDialogOpen(false);
    await requestDeviceOrientationPermission();
    try {
      const updated = await advanceDelivery(order.id, plateNumber);
      setOrder((current) => ({
        ...updated,
        deliveryEvents: updated.deliveryEvents || current?.deliveryEvents || [],
      }));
      setError('');
      setNotice(`Order marked "${DELIVERY_STEP_LABELS.out_for_delivery}".`);
      setIsTrackingOpen(true);
    } catch (actionError) {
      setNotice('');
      setError(actionError.message);
    }
  };

  const handleSubmitRating = async () => {
    if (ratingSubmitInFlightRef.current) return;
    if (!ratingValue) {
      setRatingError('Choose a star rating first.');
      return;
    }
    ratingSubmitInFlightRef.current = true;
    setIsSubmittingRating(true);
    setRatingError('');
    try {
      const reviewImageUrls = await Promise.all(
        ratingPhotos.map(({ file }) => uploadReviewImage(file, currentUser.id, order.id)),
      );
      const reviewVideoUrl = ratingVideo
        ? await uploadReviewVideo(ratingVideo, currentUser.id, order.id)
        : undefined;
      const created = await createRating({
        farmerId: order.farmerId,
        productId: order.productIdSnapshot || order.productId,
        orderId: order.id,
        rating: ratingValue,
        comment: ratingComment,
        reviewImageUrls,
        reviewVideoUrl,
      });
      setExistingRating(created);
      setFeedbackSuccessOrderId(order.id);
    } catch (ratingSubmitError) {
      setRatingError(ratingSubmitError.message);
    } finally {
      ratingSubmitInFlightRef.current = false;
      setIsSubmittingRating(false);
    }
  };

  const createRatingPreview = (file) => {
    const preview = URL.createObjectURL(file);
    ratingPreviewUrlsRef.current.add(preview);
    return preview;
  };

  const handleRatingPhotosChange = (event) => {
    const files = Array.from(event.target.files || []);
    setRatingMediaError('');
    if (!files.length) return;
    if (ratingPhotos.length + files.length > REVIEW_PHOTO_MAX_COUNT) {
      setRatingMediaError('You can add up to five photos to a review.');
      event.target.value = '';
      return;
    }
    const invalidFile = files.find((file) => !getReviewMediaExtension(file, 'image'));
    if (invalidFile) {
      setRatingMediaError('Choose JPG, PNG, or WebP photos.');
      event.target.value = '';
      return;
    }
    if (files.some((file) => file.size > REVIEW_IMAGE_MAX_SIZE)) {
      setRatingMediaError('Review photos must be 5 MB or smaller.');
      event.target.value = '';
      return;
    }
    setRatingPhotos((current) => [
      ...current,
      ...files.map((file) => ({ file, preview: createRatingPreview(file) })),
    ]);
    event.target.value = '';
  };

  const handleRatingVideoChange = async (event) => {
    const [file] = event.target.files || [];
    setRatingMediaError('');
    if (!file) return;
    if (!getReviewMediaExtension(file, 'video')) {
      setRatingMediaError('Choose an MP4 or WebM video.');
      event.target.value = '';
      return;
    }
    if (file.size > REVIEW_VIDEO_MAX_SIZE) {
      setRatingMediaError('Review videos must be 20 MB or smaller.');
      event.target.value = '';
      return;
    }
    setIsCheckingRatingMedia(true);
    try {
      const duration = await getReviewVideoDuration(file);
      if (duration > REVIEW_VIDEO_MAX_DURATION_SECONDS) {
        setRatingMediaError('Review videos must be 30 seconds or shorter.');
        event.target.value = '';
        return;
      }
      if (ratingVideoPreview) {
        URL.revokeObjectURL(ratingVideoPreview);
        ratingPreviewUrlsRef.current.delete(ratingVideoPreview);
      }
      const preview = createRatingPreview(file);
      setRatingVideo(file);
      setRatingVideoPreview(preview);
    } catch (mediaError) {
      setRatingMediaError(mediaError.message);
    } finally {
      setIsCheckingRatingMedia(false);
      event.target.value = '';
    }
  };

  const handleRemoveRatingPhoto = (previewToRemove) => {
    URL.revokeObjectURL(previewToRemove);
    ratingPreviewUrlsRef.current.delete(previewToRemove);
    setRatingPhotos((photos) => photos.filter(({ preview }) => preview !== previewToRemove));
    setRatingMediaError('');
  };

  const handleRemoveRatingVideo = () => {
    if (ratingVideoPreview) {
      URL.revokeObjectURL(ratingVideoPreview);
      ratingPreviewUrlsRef.current.delete(ratingVideoPreview);
    }
    setRatingVideo(null);
    setRatingVideoPreview('');
    setRatingMediaError('');
    if (ratingVideoInputRef.current) ratingVideoInputRef.current.value = '';
  };

  const handleConfirmReceived = async () => {
    const received = await run(
      () => advanceDelivery(order.id),
      'Order received. Thank you for confirming.',
    );
    if (received) setIsOrderThanksOpen(true);
  };

  const usesArrangedFlow = usesSharedArrangedDelivery(order);
  const isWholesaleManualFlow = usesArrangedFlow && !['farmer_delivery', 'buyer_pickup'].includes(order.deliveryMethod);
  const wholesaleNextStep = isWholesaleManualFlow ? getWholesaleNextDeliveryStatus(order) : null;
  const WHOLESALE_ACTION_LABELS = {
    waiting_for_courier: 'Confirm Courier Booking',
    preparing: 'Start Preparing Order',
    ready_for_pickup: 'Mark Ready for Pickup',
    in_transit: 'Mark In Transit',
    delivered: 'Mark Order Delivered',
    completed: 'Confirm Receipt',
  };
  const nextStep = isWholesaleManualFlow ? wholesaleNextStep : getNextDeliveryStatus(order);
  const isTrackable = order.status === 'confirmed' || order.status === 'completed';
  const isFarmerNotifyNextStep = !isWholesaleManualFlow && isFarmerDeliveryNotifyStep(order);
  const isFinalNextStep = isWholesaleManualFlow
    ? wholesaleNextStep === 'completed'
    : isOrderAwaitingBuyerConfirmation(order);
  const { isNearDestination } = transit;
  const isPickup = order.deliveryMethod === 'buyer_pickup';
  const isCourier = order.deliveryMethod === 'courier';
  const quotePending = usesArrangedFlow
    ? order.deliveryArrangementStatus !== 'confirmed'
    : order.lalamoveQuoteStatus === 'pending';
  const canPayLalamove = usesArrangedFlow
    ? order.deliveryArrangementStatus === 'confirmed'
    : (!order.lalamoveQuoteStatus || order.lalamoveQuoteStatus === 'accepted');
  const canConfirmLalamove = usesArrangedFlow
    ? order.deliveryArrangementStatus === 'confirmed'
    : (canPayLalamove && (!order.lalamoveQuoteStatus || order.paymentMethod !== 'gcash' || order.paymentStatus === 'paid'));
  const trackingStatus = getDeliveryTrackingStatus(order, isInTransit, isNearDestination);
  const TrackingStatusIcon = TRACKING_STATUS_ICON[trackingStatus.key];



  const canBookCourier = isFarmer && isCourier && order.status === 'confirmed' && nextStep === 'out_for_delivery'
    && (order.paymentMethod === 'cod' || order.paymentStatus === 'paid');
  const currentDelivery = delivery?.orderId === order.id ? delivery : null;



  const displayEtaMinutes = liveRoute ? liveRoute.etaMinutes : etaMinutes;
  const displayEstimatedTotalMinutes = liveRoute?.etaMinutes ?? estimatedTotalMinutes;
  const receiverRole = buyerProfile?.role === 'stakeholder' || (isBuyer && currentUser.role === 'stakeholder') ? 'stakeholder' : 'buyer';
  const trackingRouteTitle = isPickup ? 'Route to pickup location' : receiverRole === 'stakeholder' ? 'Route to drop-off location' : 'Route to delivery location';

  return (
    <AppShell
      user={currentUser}
      navItems={navItems}
      title={`Order — ${order.productName}`}
    >
      <div className="ot-page">
        {returnToChat ? (
          <Link
            to={returnToChat}
            state={location.state?.returnState}
            className="ot-back-to-chat btn btn-secondary btn-md"
          >
            <ArrowLeft size={16} aria-hidden="true" />
            Back to chat
          </Link>
        ) : null}
        {notice ? (
          <div className="form-alert success">
            {noticeTitle ? <strong className="block mb-0.5">{noticeTitle}</strong> : null}
            <span>{notice}</span>
          </div>
        ) : null}
        {error || (!isWholesaleManualFlow && profileLocationError)
          ? <div className="form-alert error">{error || profileLocationError}</div>
          : null}
          {isBuyer && order.status === 'rejected' ? (
            <div className="form-alert error" role="alert">
              <strong>Order rejected</strong>
              <p>
                {order.rejectionReason
                  ? `The farmer’s reason: ${order.rejectionReason}`
                  : 'The farmer was unable to accept this order. Please contact them if you need more information.'}
              </p>
            </div>
          ) : null}

          <div className="ot-header-bar">
          <div className="ot-order-summary">
            <div className="ot-order-number">
              <strong>Order #{shortOrderId(order.id)}</strong>
              <button
                type="button"
                className="ot-chip-copy"
                onClick={copyOrderId}
                aria-label="Copy order ID"
                title={orderIdCopied ? 'Copied' : 'Copy order ID'}
              >
                {orderIdCopied ? <Check size={12} /> : <Copy size={12} />}
              </button>
            </div>
            <div className="ot-order-meta">
              <span>{order.quantity} {order.unit}</span>
              <span>{quotePending ? 'Final total pending' : formatCurrency(order.totalAmount)}</span>
              <span>{formatDate(order.createdAt)}</span>
            </div>
          </div>
          <div className="ot-header-statuses" role="group" aria-label="Delivery and payment status">
            {isCourier ? <div className="ot-header-status-item"><span className="ot-header-status-label">Order</span><div className="ot-header-status-value"><StatusBadge value={order.status} type="orderStatus" /></div></div> : null}
            <div className="ot-header-status-item">
              <span className="ot-header-status-label">Delivery</span>
              <div className="ot-header-status-value">
                {['delivered', 'picked_up'].includes(order.deliveryStatus) ? <CheckCircle2 size={16} aria-hidden="true" /> : null}
                <StatusBadge value={order.deliveryStatus} type="deliveryStatus" />
              </div>
            </div>
            <div className="ot-header-status-item">
              <span className="ot-header-status-label">Payment</span>
              <div className="ot-header-status-value">
                {order.paymentStatus === 'paid' ? <CheckCircle2 size={16} aria-hidden="true" /> : null}
                <StatusBadge value={order.paymentStatus} type="paymentStatus" />
              </div>
            </div>
          </div>
        </div>

        <section className="ot-main-grid">
          <div className="panel ot-progress-panel">
            <div className="section-heading">
              <div>
                <h2>Order progress</h2>
                <p className="ot-section-subtitle">Track the current order status</p>
              </div>
              <div className="ot-progress-heading-actions">
                {isTrackable && isCourier && !isWholesaleManualFlow ? <a className="ot-view-tracking-btn" href="#courier-delivery"><Truck size={15} aria-hidden="true" /> Courier details</a> : null}
                {isTrackable && !isCourier && !isWholesaleManualFlow ? (
                  <button type="button" className="ot-view-tracking-btn" onClick={() => setIsTrackingOpen(true)}>
                    <Map size={15} aria-hidden="true" /> View live tracking
                  </button>
                ) : null}
              </div>
            </div>
            {isWholesaleManualFlow ? (
              <WholesaleOrderTimeline order={order} />
            ) : isCourier ? (
              <CourierDeliveryTimeline order={order} delivery={currentDelivery} />
            ) : <OrderTracker order={order} isFarmer={isFarmer} showSummary={false} />}
          </div>

          <div className="panel ot-details-panel">
            <div className="section-heading">
              <div>
                <h2>Order details</h2>
              </div>
            </div>

            <div className="ot-detail-groups">
              <div className="ot-detail-group">
                <h4>Order information</h4>
                <div className="ot-detail-row"><span>Order number</span><strong>{shortOrderId(order.id)}</strong></div>
                <div className="ot-detail-row ot-detail-row-product">
                  <span>Product</span>
                  <div className="ot-product-summary">
                    <span className="ot-product-thumb">
                      {order.productImageUrl ? <img src={order.productImageUrl} alt="" /> : <Package size={16} />}
                    </span>
                    <strong>{order.productName}</strong>
                  </div>
                </div>
                <div className="ot-detail-row"><span>Quantity</span><strong>{order.quantity} {order.unit}</strong></div>
                <div className="ot-detail-row"><span>Product amount</span><strong>{formatCurrency(order.unitPrice * order.quantity)}</strong></div>
              </div>

              <div className="ot-detail-group">
                <h4>People</h4>
                <div className="ot-detail-row ot-detail-row-farmer">
                  <span>Buyer</span>
                  <div className="ot-farmer-profile">
                    <span className="farmer-list-avatar" aria-hidden="true">
                      {order.buyerAvatarUrl ? <img src={order.buyerAvatarUrl} alt="" /> : getInitials(order.buyerName)}
                    </span>
                    <span className="ot-farmer-profile-text"><span className="ot-farmer-name">{order.buyerName}</span></span>
                  </div>
                </div>
                <div className="ot-detail-row ot-detail-row-farmer">
                  <span>Farmer</span>
                  <div className="ot-farmer-profile">
                    <span className="farmer-list-avatar">
                      {order.farmerAvatarUrl ? <img src={order.farmerAvatarUrl} alt="" /> : getInitials(order.farmerName)}
                    </span>
                    <span className="ot-farmer-profile-text">
                      <span className="ot-farmer-name">
                        {order.farmerName}
                        {order.farmerVerificationStatus === 'verified' ? <BadgeCheck size={13} className="ot-farmer-verified-icon" /> : null}
                      </span>
                      {order.farmerFarmName ? <span className="ot-farmer-farm">{order.farmerFarmName}</span> : null}
                      {order.originMunicipality ? <span className="ot-farmer-location"><MapPin size={11} /> {order.originMunicipality}</span> : null}
                    </span>
                  </div>
                </div>
              </div>

              <div className="ot-detail-group ot-payment-details">
                <h4>Payment</h4>
                <div className="ot-detail-row"><span>Payment method</span><strong><PaymentMethodLabel method={order.paymentMethod} /></strong></div>
                <div className="ot-detail-row"><span>{!canPayLalamove ? 'Amount payable' : order.paymentMethod === 'cod' ? 'Amount to collect' : 'Amount'}</span><strong className="ot-payment-amount">{canPayLalamove ? formatCurrency(order.totalAmount) : 'Pending quote acceptance'}</strong></div>
                <div className="ot-detail-row"><span>Payment status</span><StatusBadge value={order.paymentStatus} type="paymentStatus" /></div>
                {order.paymentMethod === 'gcash' && order.paymentVerificationStatus ? (
                  <>
                    <div className="ot-detail-row"><span>Verification</span><StatusBadge value={order.paymentVerificationStatus} type="paymentVerificationStatus" /></div>
                    <div className="ot-detail-row"><span>Reference #</span><strong className="ot-payment-reference">{order.paymentReferenceNumber}</strong></div>
                    <div className="ot-detail-row"><span>Sender name</span><strong>{order.paymentSenderName}</strong></div>
                    <div className="ot-detail-row"><span>Submitted</span><strong>{formatDate(order.paymentSubmittedAt)}</strong></div>
                  </>
                ) : null}
                {order.paymentVerificationStatus === 'rejected' ? (
                  <div className="form-alert error payment-rejection-alert">
                    <strong>❌ Payment Verification Failed</strong>
                    <p>{order.paymentRejectionReason}</p>
                    {isBuyer ? (
                      <Button size="sm" onClick={() => navigate(`/orders/${order.id}/pay/gcash/confirm`)}>Re-upload receipt</Button>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="ot-detail-group">
                <h4>Delivery</h4>
                <div className="ot-detail-row"><span>Delivery method</span><strong>{deliveryMethodLabel(order.deliveryMethod)}</strong></div>
                {usesArrangedFlow && order.deliveryAddress ? (
                  <div className="ot-detail-row"><span>Delivery address</span><strong>{order.deliveryAddress}</strong></div>
                ) : null}
                {order.vehiclePlateNumber ? (
                  <div className="ot-detail-row"><span>Vehicle plate number</span><strong>{order.vehiclePlateNumber}</strong></div>
                ) : null}
                {usesArrangedFlow ? (
                  <div className="ot-detail-row">
                    <span>Delivery fee</span>
                    <strong>
                      {order.deliveryArrangementStatus === 'pending_farmer'
                        ? 'Pending farmer confirmation.'
                        : formatCurrency(order.deliveryFee)}
                    </strong>
                  </div>
                ) : order.deliveryFee > 0 ? (
                  <div className="ot-detail-row">
                    <span>Delivery fee{order.deliveryFeeTier ? ` (${order.deliveryFeeTier})` : ''}</span>
                    <strong>{formatCurrency(order.deliveryFee)}</strong>
                  </div>
                ) : isCourier && (order.lalamoveQuoteStatus || order.deliveryFeeTier === 'Arranged separately') ? (
                  <div className="ot-detail-row"><span>Delivery fee</span><strong>{quotePending ? 'Awaiting farmer confirmation' : order.lalamoveQuoteStatus ? formatCurrency(0) : 'Arranged separately'}</strong></div>
                ) : null}
                {order.status === 'confirmed' && !isCourier && displayEstimatedTotalMinutes != null ? (
                  <div className="ot-detail-row">
                    <span>{isInTransit ? 'Estimated delivery' : 'Estimated delivery (upfront)'}</span>
                    <strong>
                      {isInTransit
                        ? (displayEtaMinutes != null ? `~${displayEtaMinutes} min${displayEtaMinutes === 1 ? '' : 's'} left` : 'Unavailable')
                        : `~${formatDurationMinutes(displayEstimatedTotalMinutes)}`}
                    </strong>
                  </div>
                ) : null}
              </div>

              {order.message ? (
                <div className="ot-detail-group">
                  <h4>Additional information</h4>
                  <div className="ot-detail-row ot-detail-row-message"><span>Message</span><strong>{order.message}</strong></div>
                </div>
              ) : null}
            </div>

            <div className="ot-action-links">
              <Link className="btn btn-secondary btn-md" to={`/orders/${order.id}/receipt`}>
                <FileText size={15} /> View Receipt
              </Link>
              <Link className="btn btn-primary btn-md" to={`/messages/${order.id}`}>
                <MessageCircle size={15} /> Message {isFarmer ? order.buyerName : order.farmerName}
              </Link>
            </div>

            <div className="form-actions ot-order-decision-actions">
              {isFarmer && order.status === 'pending' ? (
                <>
                  {canConfirmLalamove ? (
                    <Button onClick={() => run(() => updateOrderStatus(order.id, 'confirmed'), 'Order confirmed.')}>
                      <Check size={15} /> Confirm order
                    </Button>
                  ) : usesArrangedFlow ? (
                    <Button
                      variant="secondary"
                      onClick={() => document.getElementById('wholesale-delivery-arrangement')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                    >
                      <Truck size={15} /> {order.deliveryArrangementStatus === 'pending_farmer' ? 'Arrange Delivery' : 'View Delivery Arrangement'}
                    </Button>
                  ) : null}
                  <Button variant="danger" onClick={() => setIsRejectDialogOpen(true)}>
                    <X size={15} /> Reject order
                  </Button>
                </>
              ) : null}

              {isFarmer && order.status === 'confirmed' && nextStep && !isFinalNextStep && (isWholesaleManualFlow || !(isCourier && nextStep === 'out_for_delivery')) ? (
                <Button onClick={() => {
                  if (isWholesaleManualFlow) {
                    run(
                      () => advanceWholesaleDelivery(order.id, nextStep),
                      `Order updated to "${WHOLESALE_ACTION_LABELS[nextStep] || nextStep}".`,
                    );
                    return;
                  }
                  if (nextStep === 'out_for_delivery' && order.deliveryMethod === 'farmer_delivery') {
                    setIsStartDeliveryDialogOpen(true);
                    return;
                  }
                  if (isFarmerNotifyNextStep) {
                    run(
                      () => advanceDelivery(order.id),
                      'Buyer notified that your order has arrived. Waiting for the buyer to click "Got it".',
                    );
                    return;
                  }
                  run(() => advanceDelivery(order.id), `Order marked "${DELIVERY_STEP_LABELS[nextStep]}".`);
                }}>
                  {isWholesaleManualFlow ? (
                    <>{WHOLESALE_ACTION_LABELS[nextStep] || nextStep}</>
                  ) : isFarmerNotifyNextStep ? (
                    <><Bell size={15} /> Notify Buyer</>
                  ) : nextStep === 'out_for_delivery' ? (
                    <><Navigation size={15} /> Start Delivery</>
                  ) : (
                    <>Mark {DELIVERY_STEP_LABELS[nextStep]}</>
                  )}
                </Button>
              ) : null}

              {isFarmer && order.status === 'confirmed' && order.deliveryMethod === 'farmer_delivery' && order.deliveryStatus === 'delivered' ? (
                <p className="ot-cancellation-policy-note" role="status">
                  <Bell size={15} aria-hidden="true" />
                  <span>Buyer notified. Waiting for the buyer to click &ldquo;Got it&rdquo; to complete this order.</span>
                </p>
              ) : null}

              {isBuyer && order.status === 'confirmed' && isFarmerNotifyNextStep ? (
                <p className="ot-cancellation-policy-note" role="status">
                  <Truck size={15} aria-hidden="true" />
                  <span>Your order is on the way. &ldquo;Got it&rdquo; will be available once the farmer notifies you upon arrival.</span>
                </p>
              ) : null}

              {isBuyer && order.status === 'confirmed' && isFinalNextStep ? (
                <div
                  id="confirm-receipt"
                  ref={confirmReceiptRef}
                  className={shouldFocusConfirmReceipt
                    ? 'flex w-full flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--green-700)] bg-[var(--green-50)] px-3.5 py-2.5'
                    : 'inline-flex'}
                >
                  {shouldFocusConfirmReceipt ? (
                    <span className="text-[13px] font-medium text-[var(--text)]">
                      Please click &ldquo;{isWholesaleManualFlow ? 'Confirm Receipt' : 'Got it'}&rdquo; to confirm this order so you can place a new one.
                    </span>
                  ) : null}
                  <Button onClick={async () => {
                    if (isWholesaleManualFlow) {
                      const completed = await run(
                        () => advanceWholesaleDelivery(order.id, 'completed'),
                        'Order completed. Thank you for confirming receipt.',
                      );
                      if (completed) setIsOrderThanksOpen(true);
                      return;
                    }
                    handleConfirmReceived();
                  }}>
                    <Check size={15} /> {isWholesaleManualFlow ? 'Confirm Receipt' : 'Got it'}
                  </Button>
                </div>
              ) : null}

              {isBuyer && order.status === 'completed' ? (
                <Link className="btn btn-secondary btn-md" to={`/products/${order.productId}`}>
                  <RotateCcw size={15} /> Buy Again
                </Link>
              ) : null}

              {isBuyer && canPayLalamove && order.paymentStatus === 'pending' && ONLINE_PAYMENT_METHODS.includes(order.paymentMethod)
              && !order.paymentVerificationStatus ? (
                <Button onClick={() => navigate(`/orders/${order.id}/pay/gcash`)}>Pay now</Button>
              ) : null}

              {isBuyer && isCancellable(order) ? (
                <Button variant="danger" onClick={() => setIsCancelDialogOpen(true)}>Cancel order</Button>
              ) : null}
              {isBuyer && order.status === 'confirmed' ? (
                <p className="ot-cancellation-policy-note" role="note">
                  <Info size={15} aria-hidden="true" />
                  <span>This order is confirmed and can no longer be changed or cancelled here. Use the message button above to contact the farmer.</span>
                </p>
              ) : null}
            </div>
          </div>
        </section>

        {needsRatingCheck && (checkedRatingOrderId === order.id || ratingCheckError) ? (
          <section ref={feedbackPanelRef} tabIndex={-1} className="panel ot-feedback-panel" aria-label="Order feedback">
            <div className="section-heading">
              <div>
                <p className="eyebrow">Feedback</p>
                <h2>Rate {order.farmerName}</h2>
              </div>
            </div>
            {checkedRatingOrderId !== order.id ? (
              <div className="form-stack">
                <p role="alert">{ratingCheckError}</p>
                <Button onClick={() => {
                  setRatingCheckError('');
                  setRatingCheckAttempt((attempt) => attempt + 1);
                }}>Retry feedback check</Button>
              </div>
            ) : existingRating ? (
              <div className="ot-review-card">
                <div className="ot-review-header">
                  <StarRating value={existingRating.rating} />
                  <span className="ot-verified-badge"><BadgeCheck size={14} /> Verified Purchase</span>
                </div>
                {existingRating.comment ? <p className="ot-review-comment">&quot;{existingRating.comment}&quot;</p> : null}
                {existingRating.reviewImageUrls?.length || existingRating.reviewImageUrl ? (
                  (existingRating.reviewImageUrls?.length ? existingRating.reviewImageUrls : [existingRating.reviewImageUrl]).map((imageUrl, index) => (
                    <img key={`${imageUrl}-${index}`} className="ot-review-image" src={imageUrl} alt={`Photo ${index + 1} attached to your review`} loading="lazy" />
                  ))
                ) : null}
                {existingRating.reviewVideoUrl ? (
                  <video className="ot-review-video" src={existingRating.reviewVideoUrl} controls preload="metadata">
                    Your browser does not support video playback.
                  </video>
                ) : null}
                {existingRating.createdAt ? <p className="ot-review-date">Reviewed {formatDate(existingRating.createdAt)}</p> : null}
              </div>
            ) : !isOrderThanksOpen ? (
              <RequiredFeedbackDialog title={`Rate ${order.farmerName}`}>
                <div className="form-stack" aria-busy={isSubmittingRating || isCheckingRatingMedia}>
                  {ratingError ? <div className="form-alert error" role="alert">{ratingError}</div> : null}
                  <StarRating value={ratingValue} onChange={isSubmittingRating ? undefined : setRatingValue} size={26} />
                  <textarea
                    rows="3"
                    value={ratingComment}
                    aria-label="Optional review comment"
                    disabled={isSubmittingRating}
                    onChange={(event) => setRatingComment(event.target.value)}
                    placeholder="Optional — how was the produce and the farmer's service?"
                  />
                  <div className="ot-review-photo-field">
                    <input
                      ref={ratingPhotosInputRef}
                      className="ot-review-photo-input"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      aria-label="Choose optional review photos"
                      disabled={isCheckingRatingMedia || isSubmittingRating}
                      onChange={handleRatingPhotosChange}
                    />
                    <Button
                      variant="secondary"
                      disabled={isSubmittingRating || isCheckingRatingMedia || Boolean(ratingVideo)}
                      onClick={() => ratingPhotosInputRef.current?.click()}
                    >
                      <Camera size={16} aria-hidden="true" />
                      {ratingPhotos.length ? 'Add more photos' : 'Add photos (optional)'}
                    </Button>
                    <input
                      ref={ratingVideoInputRef}
                      className="ot-review-photo-input"
                      type="file"
                      accept="video/mp4,video/webm"
                      aria-label="Choose an optional review video"
                      disabled={isCheckingRatingMedia || isSubmittingRating}
                      onChange={handleRatingVideoChange}
                    />
                    <Button
                      variant="secondary"
                      disabled={isSubmittingRating || isCheckingRatingMedia || Boolean(ratingPhotos.length)}
                      onClick={() => ratingVideoInputRef.current?.click()}
                    >
                      <Video size={16} aria-hidden="true" />
                      {isCheckingRatingMedia ? 'Checking video…' : ratingVideo ? 'Change video' : 'Add a video instead'}
                    </Button>
                    <span className="ot-review-photo-help">
                      JPG, PNG, or WebP photos up to 5 MB each. Videos: MP4/WebM, up to 20 MB and 30 seconds.
                    </span>
                    {ratingMediaError ? <p className="ot-review-photo-error" role="alert">{ratingMediaError}</p> : null}
                    {ratingPhotos.length ? (
                      <div className="ot-review-photo-grid">
                        {ratingPhotos.map(({ file, preview }) => (
                          <div className="ot-review-photo-preview" key={`${file.name}-${preview}`}>
                            <img src={preview} alt={`Preview of ${file.name}`} />
                            <Button variant="ghost" disabled={isSubmittingRating} onClick={() => handleRemoveRatingPhoto(preview)}>
                              Remove photo
                            </Button>
                          </div>
                        ))}
                      </div>
                    ) : null}
                    {ratingVideoPreview ? (
                      <div className="ot-review-photo-preview">
                        <video src={ratingVideoPreview} controls preload="metadata" aria-label="Preview of your review video">
                          Your browser does not support video playback.
                        </video>
                        <Button variant="ghost" disabled={isSubmittingRating} onClick={handleRemoveRatingVideo}>Remove video</Button>
                      </div>
                    ) : null}
                  </div>
                  <Button onClick={handleSubmitRating} disabled={isSubmittingRating || isCheckingRatingMedia}>
                    {isSubmittingRating ? 'Submitting…' : 'Submit rating'}
                  </Button>
                </div>
              </RequiredFeedbackDialog>
            ) : null}
          </section>
        ) : null}

        {


                                                                                         }
        {usesArrangedFlow && (isBuyer || isFarmer) ? (
          <WholesaleDeliveryArrangement
            key={`${order.id}-${order.deliveryArrangedAt || 'none'}`}
            order={order}
            isFarmer={isFarmer}
            onUpdated={(updated) => {
              setOrder((previous) => previous?.id === order.id ? { ...previous, ...updated } : previous);
            }}
            onNavigatePayment={() => navigate(`/orders/${order.id}/pay/gcash`)}
          />
        ) : null}

        {!usesArrangedFlow && isCourier && (isBuyer || isFarmer) ? (
          <section className="panel form-stack" aria-label="Lalamove Delivery Tracking">
            <div className="section-heading"><h2>Lalamove Delivery Tracking</h2></div>
            {order.lalamoveQuoteStatus ? <LalamoveDeliveryQuote key={order.id} order={order} isFarmer={isFarmer} onUpdated={(updated) => {
              setOrder((previous) => previous?.id === order.id ? { ...previous, ...updated } : previous);
            }} /> : null}
            <p className="text-sm text-[var(--muted)]">The shared link opens Lalamove’s tracking page. Live location availability depends on the booking.</p>
            <div>
              {isFarmer && (!order.lalamoveQuoteStatus || ['packed', 'out_for_delivery', 'delivered'].includes(order.deliveryStatus)) ? (
                <ManageManualLalamoveTracking key={order.id} order={order} onSaved={(trackingUrl) => {
                  setOrder((previous) => previous?.id === order.id ? { ...previous, manualLalamoveTrackingUrl: trackingUrl } : previous);
                }} />
              ) : isBuyer ? <ManualLalamoveTrackingLink order={order} /> : null}
            </div>
          </section>
        ) : null}
        {!usesArrangedFlow && isTrackable && isCourier ? (
          <DeliveryInfoCard
            key={order.id}
            order={order}
            delivery={currentDelivery}
            farmerProfile={farmerProfile}
            buyerProfile={buyerProfile}
            isFarmer={isFarmer}
            canBook={canBookCourier}
            loading={courierLoad?.orderId !== order.id}
            error={courierLoad?.orderId === order.id ? courierLoad.error : ''}
            onRetry={() => setCourierRetry((value) => value + 1)}
            onBooked={(result) => {
              if (result.order) setOrder((previous) => previous?.id === result.order.id ? {
                ...previous,
                deliveryStatus: result.order.deliveryStatus,
                transitStartedAt: result.order.transitStartedAt,
                updatedAt: result.order.updatedAt,
                deliveryEvents: previous.deliveryEvents || [],
              } : previous);
              setDelivery(result.delivery);
              setCourierLoad({ orderId: order.id, error: '' });
              setError('');
              setNotice(result.order?.deliveryStatus === 'out_for_delivery'
                ? 'Handover confirmed. Your order is out for delivery.'
                : result.order ? 'Lalamove booking saved. Awaiting handover.' : 'Courier details updated.');
            }}
          />
        ) : null}

        {!isCourier && !isWholesaleManualFlow ? <DeliveryTrackingOverlay
          open={isTrackingOpen}
          onClose={() => setIsTrackingOpen(false)}
          title={isPickup ? 'Pickup tracking' : 'Delivery tracking'}
          subtitle="Live order overview"
          summary={isTrackable ? (
          <section className="delivery-tracking-info" aria-label={isPickup ? 'Pickup information' : 'Delivery information'}>
            <div className="delivery-tracking-info-row">
              <div className="delivery-tracking-info-person">
                <span className="delivery-tracking-info-avatar" aria-hidden="true">
                  {order.farmerAvatarUrl ? <img src={order.farmerAvatarUrl} alt="" /> : getInitials(order.farmerName)}
                </span>
                <div>
                  <strong>{order.farmerName}</strong>
                  <span>Farmer</span>
                </div>
              </div>
              <div className="delivery-tracking-info-person">
                <span className="delivery-tracking-info-avatar" aria-hidden="true">
                  {order.buyerAvatarUrl ? <img src={order.buyerAvatarUrl} alt="" /> : getInitials(order.buyerName)}
                </span>
                <div>
                  <strong>{order.buyerName}</strong>
                  <span>{receiverRole === 'stakeholder' ? 'Stakeholder' : 'Buyer'}</span>
                </div>
              </div>
              <div className={`delivery-tracking-info-status status-${trackingStatus.key}${isFarmer && order.status === 'confirmed' && isFarmerNotifyNextStep ? ' has-notify-action' : ''}`}>
                <TrackingStatusIcon size={17} aria-hidden="true" />
                <div>
                  <strong>{trackingStatus.label.charAt(0) + trackingStatus.label.slice(1).toLowerCase()}</strong>
                  <span>{isPickup ? 'Pickup status' : 'Delivery status'}</span>
                  {isFarmer && order.status === 'confirmed' && isFarmerNotifyNextStep ? (
                    <Button
                      size="sm"
                      className="delivery-tracking-notify-btn"
                      onClick={async () => {
                        const notified = await run(
                          () => advanceDelivery(order.id),
                          'Buyer notified that your order has arrived. Waiting for the buyer to click "Got it".',
                        );
                        if (notified) setIsTrackingOpen(false);
                      }}
                    >
                      <Bell size={14} /> Notify Buyer
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>
            {!isPickup && !isCourier && order.vehiclePlateNumber ? (
              <div className="delivery-tracking-info-vehicle" aria-label={`Vehicle plate number ${order.vehiclePlateNumber}`}>
                <Truck size={16} aria-hidden="true" />
                <span>Vehicle plate</span>
                <strong>{order.vehiclePlateNumber}</strong>
              </div>
            ) : null}
          </section>
          ) : null}
        >

        {isTrackable ? (
          <section className="ot-map-panel" aria-label={trackingRouteTitle}>
            <div className="ot-route-header"><h2>Order locations</h2></div>
            <TrackingRouteSummary order={order} farmerProfile={farmerProfile} buyerProfile={buyerProfile} receiverRole={receiverRole} />
            <div className="ot-route-header">
              <h2>{trackingRouteTitle}</h2>
              <span className="ot-route-header-eta">
                {Number.isFinite(displayEtaMinutes) && displayEtaMinutes >= 0
                  ? `About ${displayEtaMinutes} min`
                  : 'ETA unavailable'}
              </span>
            </div>
            <LiveDeliveryMap
              navigationEnabled={isTrackingOpen}
              canChooseAlternative={isFarmer && !isPickup && !isCourier}
              order={order}
              farmerProfile={farmerProfile}
              buyerProfile={buyerProfile}
              destinationMunicipalityOverride={isPickup
                ? (isBuyer ? currentUser.municipality : buyerProfile?.municipality) || order.deliveryMunicipality
                : undefined}
              onRouteUpdate={setLiveRoute}
              deliveryStatusSummary={trackingStatus}
              deliveryStatusBadge={(
                <span className={`tracking-badge tracking-${trackingStatus.key}`}>
                  <TrackingStatusIcon size={13} strokeWidth={2.5} /> {trackingStatus.label}
                </span>
              )}
            />
            {isPickup && isBuyer ? (
              <div className="ot-pickup-route-metrics" aria-label="Pickup route information">
                <div>
                  <span>{receiverRole === 'stakeholder' ? 'Stakeholder Current Location' : 'Buyer Current Location'}</span>
                  <strong>{liveRoute?.isInTransit ? 'Live GPS location' : 'Waiting for fresh GPS'}</strong>
                </div>
                <div>
                  <span>Stakeholder Pickup Location</span>
                  <strong>{farmerProfile?.farm_name || farmerProfile?.farmName || order.farmerFarmName || order.farmerName}</strong>
                  <p>{farmerProfile?.address || farmerProfile?.municipality || order.originMunicipality || 'Saved location unavailable'}</p>
                </div>
                <div>
                  <span>Route Distance</span>
                  <strong>{Number.isFinite(liveRoute?.remainingKm) ? `${liveRoute.remainingKm.toFixed(1)} km` : '—'}</strong>
                </div>
                <div>
                  <span>Estimated Travel Time</span>
                  <strong>{Number.isFinite(liveRoute?.etaMinutes) ? formatDurationMinutes(liveRoute.etaMinutes) : '—'}</strong>
                </div>
              </div>
            ) : null}
            {isFarmer && order.status === 'confirmed' && isFarmerNotifyNextStep ? (
              <div className="form-actions">
                <Button onClick={async () => {
                  const notified = await run(
                    () => advanceDelivery(order.id),
                    'Buyer notified that your order has arrived. Waiting for the buyer to click "Got it".',
                  );
                  if (notified) setIsTrackingOpen(false);
                }}>
                  <Bell size={15} /> Notify Buyer
                </Button>
              </div>
            ) : null}
            {isBuyer && order.status === 'confirmed' && isFinalNextStep ? (
              <div className="form-actions">
                <Button onClick={async () => {
                  const received = await run(
                    () => advanceDelivery(order.id),
                    'Order received. Thank you for confirming.',
                  );
                  if (received) {
                    setIsTrackingOpen(false);
                    setIsOrderThanksOpen(true);
                  }
                }}>
                  <Check size={15} /> Got it
                </Button>
              </div>
            ) : null}
          </section>
        ) : null}
        </DeliveryTrackingOverlay> : null}

        {ratingPending ? null : <Button variant="ghost" onClick={() => navigate(-1)}>Back</Button>}
      </div>

      <OrderReasonDialog
        open={isCancelDialogOpen}
        onConfirm={async (reason) => { const success = await run(() => cancelOrder(order.id, reason), 'Order cancelled.'); if (success) setIsCancelDialogOpen(false); return success; }}
        onCancel={() => setIsCancelDialogOpen(false)}
      />
      <OrderReasonDialog open={isRejectDialogOpen} kind="reject" onCancel={() => setIsRejectDialogOpen(false)} onConfirm={async (reason) => { const success = await run(() => updateOrderStatus(order.id, 'rejected', reason), 'Order rejected.'); if (success) setIsRejectDialogOpen(false); return success; }} />
      <FeedbackSuccessDialog
        open={feedbackSuccessOrderId === order.id}
        onClose={() => setFeedbackSuccessOrderId(null)}
        returnFocusRef={feedbackPanelRef}
      />
      <OrderThanksDialog
        open={isOrderThanksOpen}
        onClose={() => setIsOrderThanksOpen(false)}
        productName={order.productName}
      />
      <StartDeliveryDialog
        open={isStartDeliveryDialogOpen}
        initialPlateNumber={order.vehiclePlateNumber || ''}
        onConfirm={handleStartDelivery}
        onCancel={() => setIsStartDeliveryDialogOpen(false)}
      />
    </AppShell>
  );
}
