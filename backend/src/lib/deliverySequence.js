import {
  DELIVERY_SEQUENCES,
  getOrderNextDeliveryStep,
  isFarmerDeliveryNotifyStep,
  isOrderAwaitingBuyerConfirmation,
} from '../../shared/orderLifecycle.js';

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
