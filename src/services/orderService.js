import { apiClient } from './apiClient';
import { DELIVERY_SEQUENCES, getMunicipalityCoords } from '../utils/constants';
import {
  getOrderNextDeliveryStep,
  isFarmerDeliveryNotifyStep,
  isOrderAwaitingBuyerConfirmation,
} from '../../backend/shared/orderLifecycle.js';
import { haversineKm, resolveRoutePoints } from '../utils/geo';
import { isFreshLivePosition, positionFromOrder } from '../utils/liveTrackingPosition';
import { getCachedRoadRoute } from './routingService';

const ASSUMED_TRANSIT_SPEED_KMH = 25;
const MIN_ESTIMATED_MINUTES = 5;









const NEAR_DESTINATION_KM_THRESHOLD = 0.4;
const NEAR_DESTINATION_PROGRESS_THRESHOLD = 0.9;












export function getLiveTransitProgress(order, registeredRoutePoints = null) {
  const sequence = getDeliverySequence(order.deliveryMethod);
  const stepIndex = Math.max(0, sequence.indexOf(order.deliveryStatus));
  const isFinalStep = stepIndex === sequence.length - 1;
  const isPickup = order.deliveryMethod === 'buyer_pickup';





  const isCourier = order.deliveryMethod === 'courier';
  const transitStatus = sequence[sequence.length - 2];





  const isInTransit = !isCourier && order.deliveryStatus === transitStatus;










  let estimatedTotalMinutes = null;
  let origin;
  let destination = null;
  let cachedRoute = null;
  if (isPickup) {
    origin = registeredRoutePoints
      ? registeredRoutePoints.origin
      : getMunicipalityCoords(order.originMunicipality);
  } else if (!isCourier) {
    const routePoints = registeredRoutePoints || resolveRoutePoints({
        id: order.id,
        originMunicipality: order.originMunicipality,
        destinationMunicipality: order.deliveryMunicipality,
        deliveryMethod: order.deliveryMethod,
      });
    ({ origin, destination } = routePoints);
    if (origin && destination) {
      cachedRoute = getCachedRoadRoute(origin, destination);
      estimatedTotalMinutes = cachedRoute
        ? Math.max(MIN_ESTIMATED_MINUTES, cachedRoute.durationMinutes)
        : Math.max(MIN_ESTIMATED_MINUTES, (haversineKm(origin, destination) / ASSUMED_TRANSIT_SPEED_KMH) * 60);
    }
  }



  if (!isInTransit) {
    const progress = sequence.length > 1 ? stepIndex / (sequence.length - 1) : 0;
    return {
      progress: isFinalStep ? 1 : progress,
      etaMinutes: null,
      estimatedTotalMinutes,
      isInTransit: false,
      currentPosition: null,
      isLiveGps: false,
      remainingKm: null,
      averageSpeedKmh: null,
      isNearDestination: false,
    };
  }

  const stepStartProgress = stepIndex / (sequence.length - 1);
  const stepEndProgress = (stepIndex + 1) / (sequence.length - 1);

  const livePosition = positionFromOrder(order);
  const hasFreshGps = livePosition && isFreshLivePosition(livePosition);

  if (hasFreshGps) {



    const currentPosition = livePosition;







    if (isPickup) {
      const remainingKm = origin ? haversineKm(currentPosition, origin) : null;
      const etaMinutes = remainingKm == null
        ? null
        : Math.max(0, Math.ceil((remainingKm / ASSUMED_TRANSIT_SPEED_KMH) * 60));
      const isNearDestination = remainingKm != null && remainingKm <= NEAR_DESTINATION_KM_THRESHOLD;
      return {
        progress: stepStartProgress, etaMinutes, estimatedTotalMinutes, isInTransit: true, currentPosition, isLiveGps: true,
        remainingKm, averageSpeedKmh: ASSUMED_TRANSIT_SPEED_KMH, isNearDestination,
      };
    }

    const remainingKm = destination ? haversineKm(currentPosition, destination) : null;
    const totalKm = cachedRoute?.distanceKm ?? (origin && destination ? haversineKm(origin, destination) : 0);
    const averageSpeedKmh = cachedRoute ? cachedRoute.distanceKm / (cachedRoute.durationMinutes / 60) : ASSUMED_TRANSIT_SPEED_KMH;
    const transitFraction = remainingKm != null && totalKm > 0 ? Math.min(1, Math.max(0, 1 - remainingKm / totalKm)) : 0;
    const etaMinutes = remainingKm == null ? null : Math.max(0, Math.ceil((remainingKm / averageSpeedKmh) * 60));
    const progress = stepStartProgress + (stepEndProgress - stepStartProgress) * transitFraction;
    const isNearDestination = remainingKm != null && remainingKm <= NEAR_DESTINATION_KM_THRESHOLD;
    return {
      progress, etaMinutes, estimatedTotalMinutes, isInTransit: true, currentPosition, isLiveGps: true,
      remainingKm, averageSpeedKmh, isNearDestination,
    };
  }





  if (isPickup) {
    return {
      progress: stepStartProgress, etaMinutes: null, estimatedTotalMinutes, isInTransit: true, currentPosition: null, isLiveGps: false,
      remainingKm: null, averageSpeedKmh: null, isNearDestination: false,
    };
  }

  if (estimatedTotalMinutes == null) {
    return {
      progress: stepStartProgress, etaMinutes: null, estimatedTotalMinutes, isInTransit: true, currentPosition: null, isLiveGps: false,
      remainingKm: null, averageSpeedKmh: null, isNearDestination: false,
    };
  }




  const transitAnchor = order.transitStartedAt || order.updatedAt;
  const elapsedMinutes = (Date.now() - new Date(transitAnchor).getTime()) / 60000;
  const transitFraction = Math.min(1, Math.max(0, elapsedMinutes / estimatedTotalMinutes));
  const progress = stepStartProgress + (stepEndProgress - stepStartProgress) * transitFraction;
  const etaMinutes = Math.ceil(estimatedTotalMinutes * (1 - transitFraction));
  const averageSpeedKmh = cachedRoute ? cachedRoute.distanceKm / (cachedRoute.durationMinutes / 60) : ASSUMED_TRANSIT_SPEED_KMH;
  const isNearDestination = transitFraction >= NEAR_DESTINATION_PROGRESS_THRESHOLD;

  return {
    progress, etaMinutes, estimatedTotalMinutes, isInTransit: true, currentPosition: null, isLiveGps: false,
    remainingKm: null, averageSpeedKmh, isNearDestination,
  };
}






export function getDeliveryTrackingStatus(order, isInTransit, isNearDestination) {
  const isPickup = order.deliveryMethod === 'buyer_pickup';
  const isCourier = order.deliveryMethod === 'courier';
  if (order.status === 'rejected') return { key: 'rejected', label: 'Rejected' };
  if (order.status === 'cancelled') return { key: 'cancelled', label: 'Cancelled' };
  if (order.status === 'pending') return { key: 'pending', label: 'Pending' };


  if (order.status === 'completed') return { key: 'delivered', label: isPickup ? 'Picked Up' : 'Delivered' };
  if (order.status === 'confirmed' && order.deliveryStatus === 'delivered') {
    return { key: 'delivered', label: 'Arrived — Confirm Receipt' };
  }



  if (isCourier) {
    return order.deliveryStatus === 'out_for_delivery'
      ? { key: 'on-the-way', label: 'Out for Delivery' }
      : { key: 'confirmed', label: 'Confirmed' };
  }
  if (isInTransit) {
    return isNearDestination ? { key: 'near-destination', label: 'Near Destination' } : { key: 'on-the-way', label: 'On the Way' };
  }
  return { key: 'confirmed', label: 'Confirmed' };
}

export const getAdminOrderPage = (filters) => apiClient.get(`/orders?${new URLSearchParams(filters)}`);

export async function getOrders() {
  return apiClient.get('/orders');
}

export async function getOrderById(id) {
  return apiClient.get(`/orders/${id}`);
}

export async function getOrderTrackingProfiles(id, options) {
  return apiClient.get(`/orders/${id}/tracking-profiles`, options);
}

export function getOrderReceipt(id) {
  return apiClient.get(`/orders/${encodeURIComponent(id)}/receipt`);
}

export async function getOrdersByBuyer(buyerId) {
  return apiClient.get(`/orders?buyerId=${buyerId}`);
}

export async function getOrdersByFarmer(farmerId) {
  return apiClient.get(`/orders?farmerId=${farmerId}`);
}




export async function createOrder(values) {
  return apiClient.post('/orders', values);
}

export async function getCheckoutQuote(values) {
  return apiClient.post('/orders/quote', values);
}

export async function updateOrderStatus(id, status, reason) {
  return apiClient.patch(`/orders/${id}/status`, { status, ...(reason ? { reason } : {}) });
}

export async function cancelOrder(id, reason) {
  return apiClient.patch(`/orders/${id}/cancel`, reason ? { reason } : undefined);
}

export async function advanceDelivery(id, plateNumber) {
  return apiClient.patch(`/orders/${id}/advance-delivery`, plateNumber ? { plateNumber } : {});
}

export async function arrangeWholesaleDelivery(id, details) {
  return apiClient.patch(`/orders/${id}/wholesale-arrangement`, details);
}

export async function confirmWholesaleDelivery(id, arrangedAt) {
  return apiClient.patch(`/orders/${id}/wholesale-confirm`, { arrangedAt });
}

export async function advanceWholesaleDelivery(id, targetStatus) {
  return apiClient.patch(`/orders/${id}/wholesale-status`, targetStatus ? { targetStatus } : {});
}

export async function updateOrderLocation(id, { lat, lng }) {
  return apiClient.patch(`/orders/${id}/location`, { lat, lng });
}





export function mapOrderRealtimeRow(row) {
  return {
    id: row.id,
    productId: row.product_id,
    productName: row.product_name,
    productImageUrl: row.product_image_url || null,
    unit: row.unit,
    unitPrice: Number(row.unit_price),
    farmerId: row.farmer_id,
    farmerName: row.farmer_name,
    farmerAvatarUrl: row.farmer_avatar_url || null,
    farmerFarmName: row.farmer_farm_name || null,
    farmerVerificationStatus: row.farmer_verification_status || null,
    buyerId: row.buyer_id,
    buyerName: row.buyer_name,
    buyerAvatarUrl: row.buyer_avatar_url || null,
    quantity: Number(row.quantity),
    stockState: row.stock_state || null,
    deliveryFee: Number(row.delivery_fee || 0),
    totalAmount: Number(row.total_amount),
    message: row.message || '',
    cancellationReason: row.cancellation_reason || null,
    rejectionReason: row.rejection_reason || null,
    paymentMethod: row.payment_method,
    paymentStatus: row.payment_status,
    deliveryMethod: row.delivery_method,
    deliveryStatus: row.delivery_status,
    sellingType: row.selling_type || 'retail',
    deliveryArrangementStatus: row.delivery_arrangement_status || null,
    deliveryAddress: row.delivery_address || null,
    estimatedPickupTime: row.estimated_pickup_time || null,
    estimatedDeliveryAt: row.estimated_delivery_at || null,
    courierBookingReference: row.courier_booking_reference || null,
    deliveryInstructions: row.delivery_instructions || null,
    deliveryArrangedAt: row.delivery_arranged_at || null,
    buyerConfirmedTotalAt: row.buyer_confirmed_total_at || null,
    buyerConfirmedTotal: row.buyer_confirmed_total == null ? null : Number(row.buyer_confirmed_total),
    originMunicipality: row.origin_municipality,
    deliveryMunicipality: row.delivery_municipality,
    status: row.status,
    currentLat: row.current_lat == null ? null : Number(row.current_lat),
    currentLng: row.current_lng == null ? null : Number(row.current_lng),
    currentHeading: row.current_heading == null ? null : Number(row.current_heading),
    currentSpeed: row.current_speed == null ? null : Number(row.current_speed),
    trackedDistanceKm: row.tracked_distance_km == null ? null : Number(row.tracked_distance_km),
    trackedDurationSeconds: row.tracked_duration_seconds == null ? null : Number(row.tracked_duration_seconds),
    currentAccuracy: row.current_accuracy == null ? null : Number(row.current_accuracy),
    locationUpdatedAt: row.location_updated_at,
    transitStartedAt: row.transit_started_at,
    vehiclePlateNumber: row.vehicle_plate_number || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}


export function getDeliverySequence(deliveryMethod) {
  return DELIVERY_SEQUENCES[deliveryMethod] || DELIVERY_SEQUENCES.farmer_delivery;
}

export function getNextDeliveryStatus(order) {
  return getOrderNextDeliveryStep(order);
}

export { isFarmerDeliveryNotifyStep, isOrderAwaitingBuyerConfirmation };

export function isCancellable(order) {
  return order.status === 'pending';
}
