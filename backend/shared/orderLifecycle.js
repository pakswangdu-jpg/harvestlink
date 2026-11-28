export const DELIVERY_SEQUENCES = {
  farmer_delivery: ['pending', 'preparing', 'packed', 'out_for_delivery', 'delivered'],
  courier: ['pending', 'preparing', 'packed', 'out_for_delivery', 'delivered'],
  buyer_pickup: ['pending', 'preparing', 'ready_for_pickup', 'picked_up'],
};

export const DELIVERY_STEP_LABELS = {
  pending: 'Order confirmed', preparing: 'Preparing', packed: 'Packed',
  ready_for_pickup: 'Ready for pickup', out_for_delivery: 'Out for delivery',
  picked_up: 'Picked up', delivered: 'Delivered', completed: 'Completed', cancelled: 'Cancelled',
};

export function isFarmerDeliveryNotifyStep(order) {
  if (!order || order.status !== 'confirmed') return false;
  const method = order.deliveryMethod ?? order.delivery_method;
  const step = order.deliveryStatus ?? order.delivery_status;
  return method === 'farmer_delivery' && step === 'out_for_delivery';
}

export function isOrderAwaitingBuyerConfirmation(order) {
  if (!order || order.status !== 'confirmed') return false;
  const method = order.deliveryMethod ?? order.delivery_method;
  const step = order.deliveryStatus ?? order.delivery_status;
  const arrangementStatus = order.deliveryArrangementStatus ?? order.delivery_arrangement_status;

  if (step === 'delivered') return true;
  if (method === 'buyer_pickup' && step === 'ready_for_pickup') return true;
  if (method === 'courier' && !arrangementStatus && step === 'out_for_delivery') return true;
  return false;
}

export function getOrderNextDeliveryStep(order) {
  if (!order) return null;
  if (['completed', 'cancelled', 'rejected'].includes(order.status)) return null;
  const method = order.deliveryMethod ?? order.delivery_method;
  const step = order.deliveryStatus ?? order.delivery_status;

  if (method === 'farmer_delivery' && step === 'delivered') {
    return order.status === 'confirmed' ? 'completed' : null;
  }

  const sequence = DELIVERY_SEQUENCES[method] || DELIVERY_SEQUENCES.farmer_delivery;
  const currentIndex = sequence.indexOf(step);
  if (currentIndex === -1 || currentIndex === sequence.length - 1) return null;
  return sequence[currentIndex + 1];
}
