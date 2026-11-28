import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  getOrderNextDeliveryStep,
  isFarmerDeliveryNotifyStep,
  isOrderAwaitingBuyerConfirmation,
} from '../backend/shared/orderLifecycle.js';

test('farmer delivery sequence requires farmer Notify Buyer before buyer Got it', () => {
  const inTransit = {
    status: 'confirmed',
    deliveryMethod: 'farmer_delivery',
    deliveryStatus: 'out_for_delivery',
  };
  assert.equal(isFarmerDeliveryNotifyStep(inTransit), true);
  assert.equal(isOrderAwaitingBuyerConfirmation(inTransit), false);
  assert.equal(getOrderNextDeliveryStep(inTransit), 'delivered');

  const arrived = {
    status: 'confirmed',
    deliveryMethod: 'farmer_delivery',
    deliveryStatus: 'delivered',
  };
  assert.equal(isFarmerDeliveryNotifyStep(arrived), false);
  assert.equal(isOrderAwaitingBuyerConfirmation(arrived), true);
  assert.equal(getOrderNextDeliveryStep(arrived), 'completed');

  const completed = {
    status: 'completed',
    deliveryMethod: 'farmer_delivery',
    deliveryStatus: 'delivered',
  };
  assert.equal(isOrderAwaitingBuyerConfirmation(completed), false);
  assert.equal(getOrderNextDeliveryStep(completed), null);
});

test('orders awaiting buyer confirmation cover farmer delivery arrived, wholesale/Lalamove delivered, and ready pickup', () => {
  assert.equal(isOrderAwaitingBuyerConfirmation({
    status: 'confirmed', deliveryMethod: 'farmer_arranged', deliveryStatus: 'delivered',
  }), true);
  assert.equal(isOrderAwaitingBuyerConfirmation({
    status: 'confirmed', deliveryMethod: 'buyer_pickup', deliveryStatus: 'ready_for_pickup',
  }), true);
  assert.equal(isOrderAwaitingBuyerConfirmation({
    status: 'confirmed', deliveryMethod: 'farmer_delivery', deliveryStatus: 'preparing',
  }), false);
  assert.equal(isOrderAwaitingBuyerConfirmation({
    status: 'pending', deliveryMethod: 'farmer_delivery', deliveryStatus: 'pending',
  }), false);
});

test('frontend order pages gate Got it on farmer notification and link directly to the unconfirmed order from checkout and cart', async () => {
  const [tracking, farmerOrders, buyerOrders, productDetails, cartPage] = await Promise.all([
    readFile(new URL('../src/features/orders/OrderTracking.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/features/farmer/FarmerOrders.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/features/buyer/BuyerOrders.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/features/marketplace/ProductDetails.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/features/cart/CartPage.jsx', import.meta.url), 'utf8'),
  ]);

  assert.match(tracking, /isFarmerNotifyNextStep[\s\S]*Notify Buyer/);
  assert.match(tracking, /Delivery status[\s\S]*delivery-tracking-notify-btn[\s\S]*Notify Buyer/);
  assert.match(tracking, /isBuyer && order\.status === 'confirmed' && isFinalNextStep/);
  assert.match(tracking, /id="confirm-receipt"/);
  assert.match(tracking, /scrollIntoView\(\{ behavior: 'smooth', block: 'center' \}\)/);
  assert.match(farmerOrders, /isFarmerDeliveryNotifyStep\(order\)[\s\S]*Notify Buyer/);
  assert.match(buyerOrders, /stage === 'delivered' \|\| isOrderAwaitingBuyerConfirmation\(order\)/);
  assert.match(productDetails, /Confirm your previous order first/);
  assert.match(productDetails, /#confirm-receipt/);
  assert.match(productDetails, /View Order/);
  assert.match(productDetails, /PENDING_ORDER_CONFIRMATION/);
  assert.match(cartPage, /Confirm your previous order first/);
  assert.match(cartPage, /#confirm-receipt/);
  assert.match(cartPage, /View Order/);
  assert.match(cartPage, /checkoutDisabled=\{Boolean\(pendingConfirmationOrder\)\}/);
});
