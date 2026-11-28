import { MessageCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import AppShell from '../../components/layout/AppShell';
import CheckoutForm from '../../components/forms/CheckoutForm';
import Button from '../../components/common/Button';
import { useAuth } from '../auth/AuthContext';
import { getProductById } from '../../services/productService';
import { createOrder, getOrdersByBuyer, isOrderAwaitingBuyerConfirmation } from '../../services/orderService';
import {
  EXPIRED_PRODUCT_ERROR_CODE,
  EXPIRED_PRODUCT_ERROR_MESSAGE,
  EXPIRED_PRODUCT_ERROR_TITLE,
  ORDERING_ROLES,
  isProductExpired,
} from '../../utils/constants';
import { getNavItemsForRole } from '../../utils/navItemsByRole';
import { useCart } from '../../contexts/CartContext';
import { useAdminMarketReferences } from '../../hooks/useAdminMarketReferences';
import { matchCommodity } from '../../services/marketPriceService';
import { supabase } from '../../lib/supabaseClient';
import { formatCurrency, shortOrderId } from '../../utils/formatters';
import AdminReferenceNotice from '../../components/market/AdminReferenceNotice';
import ProductReviewsFeed from '../../components/products/ProductReviewsFeed';
import ProductImageGallery from '../../components/products/ProductImageGallery';
import { useToast } from '../../contexts/ToastContext';
import {
  RETAIL_LALAMOVE_ORDER_PLACED_MESSAGE,
  WHOLESALE_ORDER_PLACED_MESSAGE,
  WHOLESALE_ORDER_PLACED_TITLE,
} from '../../../backend/shared/wholesaleDelivery.js';

const PRODUCT_NOT_LISTED_MESSAGE = "This product isn't listed by this farmer yet.";

function getFarmerInquirySnapshot(context, id, currentUserId, currentUserRole) {
  if (currentUserRole !== 'farmer' || context?.productId !== id || context.farmerId !== currentUserId) return null;
  return {
    id: context.productId,
    farmerId: context.farmerId,
    farmerName: context.farmerName,
    name: context.productName,
    image: context.imageUrl || '',
    category: context.category || '',
    price: context.price,
    quantity: context.availableQuantity,
    unit: context.unit,
    status: context.status,
    description: context.description || '',
    isInquirySnapshot: true,
  };
}

export default function ProductDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { currentUser } = useAuth();
  const { removeItem } = useCart();
  const { showToast } = useToast();
  const farmerInquirySnapshot = getFarmerInquirySnapshot(location.state?.productContext, id, currentUser.id, currentUser.role);
  const [storedProduct, setStoredProduct] = useState(() => farmerInquirySnapshot);
  const [loadedId, setLoadedId] = useState(() => (farmerInquirySnapshot ? id : null));
  const [loadError, setLoadError] = useState('');
  const [loadErrorTitle, setLoadErrorTitle] = useState('');
  const [liveListingUnavailable, setLiveListingUnavailable] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [stockConflict, setStockConflict] = useState(null);
  const [pendingConfirmationOrder, setPendingConfirmationOrder] = useState(null);
  const [isRefreshingProduct, setIsRefreshingProduct] = useState(false);

  useEffect(() => {
    if (!ORDERING_ROLES.includes(currentUser.role)) return undefined;
    let cancelled = false;
    getOrdersByBuyer(currentUser.id)
      .then((orders) => {
        if (cancelled) return;
        const blocking = (Array.isArray(orders) ? orders : []).find(isOrderAwaitingBuyerConfirmation) || null;
        setPendingConfirmationOrder(blocking);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [currentUser.id, currentUser.role]);
  const [stockRefreshError, setStockRefreshError] = useState('');
  const { references, referenceError } = useAdminMarketReferences();

  useEffect(() => {
    let cancelled = false;
    const snapshot = getFarmerInquirySnapshot(location.state?.productContext, id, currentUser.id, currentUser.role);
    getProductById(id, { fresh: true })
      .then((result) => {
        if (cancelled) return;
        if (!result) throw new Error('The product listing could not be found.');
        setStoredProduct(result);
        setLoadedId(id);
        setLoadError('');
        setLoadErrorTitle('');
        setLiveListingUnavailable(false);
      }).catch((error) => {
        if (cancelled) return;
        if (snapshot) {
          setStoredProduct(snapshot);
          setLiveListingUnavailable(true);
          setLoadedId(id);
          setLoadError('');
          setLoadErrorTitle('');
          return;
        }
        setStoredProduct(null);
        const isExpiredProduct = error?.code === EXPIRED_PRODUCT_ERROR_CODE;
        const isMissingProduct = !isExpiredProduct && (error?.status === 404 || error?.message === 'The product listing could not be found.');
        setLoadErrorTitle(isExpiredProduct ? (error?.title || EXPIRED_PRODUCT_ERROR_TITLE) : '');
        setLoadError(isExpiredProduct
          ? (error?.message || EXPIRED_PRODUCT_ERROR_MESSAGE)
          : isMissingProduct
            ? PRODUCT_NOT_LISTED_MESSAGE
            : error instanceof Error ? error.message : 'Unable to load this product listing.');
        setLoadedId(id);
        setLiveListingUnavailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, loadAttempt, currentUser.id, currentUser.role, location.state]);

  useEffect(() => {
    if (loadedId !== id) return undefined;
    let cancelled = false;
    let refreshing = false;
    const refresh = () => {
      if (refreshing) return;
      refreshing = true;
      return getProductById(id, { fresh: true })
        .then((latestProduct) => {
          if (cancelled || !latestProduct) return;
          setStoredProduct(latestProduct);
          setLiveListingUnavailable(false);
          setLoadError('');
          setStockRefreshError('');
        })
        .catch((error) => {
          if (cancelled) return;
          if (error?.status === 404) {
            const isExpiredProduct = error?.code === EXPIRED_PRODUCT_ERROR_CODE;
            setStoredProduct((current) => current?.isInquirySnapshot ? current : null);
            setLiveListingUnavailable(true);
            setLoadErrorTitle(isExpiredProduct ? (error?.title || EXPIRED_PRODUCT_ERROR_TITLE) : '');
            setLoadError(isExpiredProduct ? (error?.message || EXPIRED_PRODUCT_ERROR_MESSAGE) : PRODUCT_NOT_LISTED_MESSAGE);
            setStockRefreshError('');
            return;
          }
          setStockRefreshError(error.message || 'Unable to refresh this listing right now.');
        })
        .finally(() => { refreshing = false; });
    };
    const channel = supabase
      .channel(`product-inventory-${id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'product_inventory_events',
          filter: `product_id=eq.${id}`,
        },
        refresh,
      )
      .subscribe((status) => {
        if (!cancelled && ['CHANNEL_ERROR', 'TIMED_OUT'].includes(status)) {
          setStockRefreshError('Live product updates are unavailable. We will keep checking this listing.');
        }
      });
    const interval = setInterval(refresh, 5000);
    return () => {
      cancelled = true;
      clearInterval(interval);
      supabase.removeChannel(channel);
    };
  }, [id, loadedId]);

  const refreshProduct = useCallback(async () => {
    setIsRefreshingProduct(true);
    setStockRefreshError('');
    try {
      const latestProduct = await getProductById(id, { fresh: true });
      if (!latestProduct) throw new Error('The product listing could not be found.');
      setStoredProduct(latestProduct);
      return latestProduct;
    } catch (error) {
      setStockRefreshError(error.message || 'Unable to refresh this listing right now.');
      throw error;
    } finally {
      setIsRefreshingProduct(false);
    }
  }, [id]);

  const product = loadedId === id ? storedProduct : farmerInquirySnapshot;
  const navItems = getNavItemsForRole(currentUser.role);
  const productNotListed = loadError === PRODUCT_NOT_LISTED_MESSAGE;
  if (loadedId !== id && !farmerInquirySnapshot) {
    return (
      <AppShell user={currentUser} navItems={navItems} title="Product listing" subtitle="Loading listing details…" pageClassName="checkout-page">
        <div className="panel flex min-h-40 items-center justify-center" role="status" aria-live="polite">
          <p className="text-sm text-[var(--text-secondary)]">Loading product listing…</p>
        </div>
      </AppShell>
    );
  }
  if (!product) {
    return (
      <AppShell user={currentUser} navItems={navItems} title="Product listing" subtitle="We couldn’t open this listing." pageClassName="checkout-page">
        <div className="panel">
          <div className="empty-state compact">
            <h2>{loadErrorTitle || (productNotListed ? 'Product not listed yet' : 'Unable to view product')}</h2>
            <p role="alert">{loadError || 'This product may have been removed or is temporarily unavailable.'}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {loadErrorTitle === EXPIRED_PRODUCT_ERROR_TITLE ? (
                <Link className="btn btn-secondary btn-md" to="/marketplace">Browse available products</Link>
              ) : (
                <>
                  <Button variant="secondary" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Try again</Button>
                  <Button variant="ghost" onClick={() => navigate(-1)}>Back to conversation</Button>
                </>
              )}
            </div>
          </div>
        </div>
      </AppShell>
    );
  }

  const adminReference = references.find((reference) => reference.commodityId === matchCommodity(product.name)?.id);
  const isFarmerOwner = currentUser.role === 'farmer' && currentUser.id === product.farmerId;
  const isPendingReview = product.priceReview?.status === 'pending';
  const isExpired = isProductExpired(product.expirationDate);
  const isOutOfStock = !(Number(product.quantity) > 0);
  const canRequest = ORDERING_ROLES.includes(currentUser.role)
    && currentUser.id !== product.farmerId
    && product.status === 'active'
    && !isPendingReview
    && !isExpired
    && !isOutOfStock
    && !pendingConfirmationOrder;
  const canMessageFarmer = ORDERING_ROLES.includes(currentUser.role)
    && currentUser.id !== product.farmerId;
  const openFarmerConversation = () => {
    navigate(`/messages/direct/${product.farmerId}`, {
      state: {
        productContext: {
          productId: product.id,
          productName: product.name,
          imageUrl: product.image,
          category: product.category,
          farmerId: product.farmerId,
          farmerName: product.farmerName,
          farmerFarmName: product.farmerFarmName,
          availableQuantity: Number(product.quantity),
          status: product.status,
          unit: product.unit,
          price: product.price,
        },
        suggestedMessages: isOutOfStock
          ? [`Hi! When will ${product.name} be back in stock?`, 'Thank you!']
          : [`Hi! Is ${product.name} available?`, 'Thank you!'],
      },
    });
  };
  const messageFarmerAction = canMessageFarmer ? (
    <Button variant="secondary" size="sm" onClick={openFarmerConversation}>
      <MessageCircle size={16} aria-hidden="true" /> Message farmer
    </Button>
  ) : null;

  const handleOrder = async (values) => {
    let order;
    try {
      order = await createOrder({ ...values, productId: product.id });
    } catch (error) {
      if (error.code === 'PENDING_ORDER_CONFIRMATION') {
        if (error.pendingConfirmationOrderId) {
          setPendingConfirmationOrder({
            id: error.pendingConfirmationOrderId,
            productName: error.pendingConfirmationProductName || '',
          });
        }
        showToast({
          type: 'error',
          title: error.title || 'Confirm your previous order first',
          message: error.message,
        });
        throw error;
      }
      if (['PRODUCT_OUT_OF_STOCK', 'INSUFFICIENT_STOCK', EXPIRED_PRODUCT_ERROR_CODE].includes(error.code)) {
        setStockConflict(error);
        if (error.code === 'PRODUCT_OUT_OF_STOCK') {
          showToast({
            type: 'error',
            title: 'Product Out of Stock',
            message: error.message,
          });
        } else if (error.code === EXPIRED_PRODUCT_ERROR_CODE) {
          showToast({
            type: 'error',
            title: error.title || EXPIRED_PRODUCT_ERROR_TITLE,
            message: error.message || EXPIRED_PRODUCT_ERROR_MESSAGE,
          });
        }
      }
      throw error;
    }


    removeItem(product.id);
    if (order.sellingType === 'wholesale' || product.sellingType === 'wholesale') {
      navigate(`/orders/${order.id}`, {
        state: {
          checkoutPath: `/products/${product.id}`,
          noticeTitle: WHOLESALE_ORDER_PLACED_TITLE,
          notice: WHOLESALE_ORDER_PLACED_MESSAGE,
        },
      });
      return;
    }
    if (order.deliveryMethod === 'courier') {
      navigate(`/orders/${order.id}`, {
        state: {
          checkoutPath: `/products/${product.id}`,
          noticeTitle: WHOLESALE_ORDER_PLACED_TITLE,
          notice: RETAIL_LALAMOVE_ORDER_PLACED_MESSAGE,
        },
      });
      return;
    }
    navigate(order.paymentMethod === 'gcash'
      ? `/orders/${order.id}/pay/gcash`
      : `/orders/${order.id}/pay/cod`, {
        state: { checkoutPath: `/products/${product.id}` },
      });
  };

  return (
    <AppShell
      user={currentUser}
      navItems={navItems}
      title={isFarmerOwner ? 'Your product listing' : isPendingReview ? 'Product details' : 'Checkout'}
      subtitle={isFarmerOwner
        ? 'Review your listing details and customer feedback.'
        : isPendingReview ? 'This listing is visible while its price is under review.' : 'Review your order before placing it.'}
      headerActions={messageFarmerAction}
      pageClassName="checkout-page"
    >
      {referenceError ? <p className="muted" role="status">{referenceError}</p> : null}
      {stockRefreshError ? <p className="form-alert error" role="alert">{stockRefreshError}</p> : null}
      {!canRequest && stockConflict?.code === 'PRODUCT_OUT_OF_STOCK' ? (
        <div className="form-alert error" role="alert">
          <strong className="form-alert-title">Product Out of Stock</strong>
          <span>{stockConflict.message}</span>
          <Button variant="secondary" disabled={isRefreshingProduct} onClick={refreshProduct}>
            {isRefreshingProduct ? 'Refreshing…' : 'Refresh Product'}
          </Button>
        </div>
      ) : null}
      {adminReference ? <AdminReferenceNotice reference={adminReference} /> : null}
      {isFarmerOwner ? (
        <section className="panel" aria-labelledby="own-product-listing-title">
          {liveListingUnavailable && loadedId === id ? (
            <p className="mb-4 rounded-lg border border-[var(--line)] bg-[var(--soft)] px-3 py-2 text-sm text-[var(--text-secondary)]" role="status">
              Showing the listing details saved when the buyer sent the inquiry. Live listing details are currently unavailable.
            </p>
          ) : null}
          <div className="grid min-w-0 gap-5 sm:grid-cols-[minmax(160px,240px)_minmax(0,1fr)]">
            <div className="min-w-0">
              <ProductImageGallery product={product} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="eyebrow">Your listing</p>
                  <h2 id="own-product-listing-title" className="text-xl font-medium text-[var(--text)]">{product.name}</h2>
                </div>
                <span className="rounded-full bg-[var(--soft)] px-3 py-1 text-xs font-medium text-[var(--text-secondary)]">
                  {product.status || 'Status unavailable'}
                </span>
              </div>
              {product.description ? (
                <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-[var(--text-secondary)]">{product.description}</p>
              ) : null}
              <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="text-[var(--muted)]">Price</dt>
                  <dd className="mt-0.5 font-medium text-[var(--text)]">{formatCurrency(product.price)} / {product.unit || 'unit'}</dd>
                </div>
                <div>
                  <dt className="text-[var(--muted)]">Available quantity</dt>
                  <dd className="mt-0.5 font-medium text-[var(--text)]">{product.quantity} {product.unit || 'units'}</dd>
                </div>
                <div>
                  <dt className="text-[var(--muted)]">Grade</dt>
                  <dd className="mt-0.5 font-medium text-[var(--text)]">Grade {product.grade || 'A'}</dd>
                </div>
                <div>
                  <dt className="text-[var(--muted)]">Sales type</dt>
                  <dd className="mt-0.5 font-medium text-[var(--text)]">{product.sellingType === 'wholesale' ? 'Wholesale' : 'Retail'}</dd>
                </div>
                {product.category ? (
                  <div>
                    <dt className="text-[var(--muted)]">Category</dt>
                    <dd className="mt-0.5 font-medium text-[var(--text)]">{product.category}</dd>
                  </div>
                ) : null}
                {product.location ? (
                  <div>
                    <dt className="text-[var(--muted)]">Location</dt>
                    <dd className="mt-0.5 font-medium text-[var(--text)]">{product.location}</dd>
                  </div>
                ) : null}
              </dl>
            </div>
          </div>
        </section>
      ) : canRequest ? (
        <CheckoutForm
          product={product}
          currentUser={currentUser}
          onSubmit={handleOrder}
          onProductRefresh={refreshProduct}
          onStockConflict={setStockConflict}
          initialQuantity={location.state?.quantity ? String(location.state.quantity) : ''}
        />
      ) : (
        <div className="panel">
          <div className="empty-state compact">
            <h3>{pendingConfirmationOrder ? 'Confirm your previous order first' : isExpired ? EXPIRED_PRODUCT_ERROR_TITLE : 'Order unavailable'}</h3>
            <p>
              {pendingConfirmationOrder
                ? `You need to confirm your previous order (#HL-${shortOrderId(pendingConfirmationOrder.id)}${pendingConfirmationOrder.productName ? ` — ${pendingConfirmationOrder.productName}` : ''}) before placing a new one. Please open that order and click "Got it" to confirm you received it.`
                : isExpired
                  ? EXPIRED_PRODUCT_ERROR_MESSAGE
                  : !ORDERING_ROLES.includes(currentUser.role)
                    ? 'Only buyer or partner organization accounts can place orders.'
                    : isPendingReview
                      ? 'This listing’s price is still awaiting DTI review and can’t be ordered yet.'
                      : isOutOfStock
                        ? 'This listing is currently out of stock.'
                        : 'You cannot order your own product or an inactive listing.'}
            </p>
            {pendingConfirmationOrder ? (
              <Link
                className="btn btn-primary btn-md"
                to={`/orders/${pendingConfirmationOrder.id}#confirm-receipt`}
                state={{ focusConfirmReceipt: true }}
              >
                View Order
              </Link>
            ) : (
              <Link className="btn btn-secondary btn-md" to="/marketplace">Back to marketplace</Link>
            )}
          </div>
        </div>
      )}
      <ProductReviewsFeed productId={product.id} productName={product.name} className="panel" />
      <Button variant="ghost" onClick={() => navigate(-1)}>Back</Button>
    </AppShell>
  );
}
