import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Archive, ArchiveRestore, Eye, Gift, MessageSquareText, Plus, SearchX, Trash2 } from 'lucide-react';
import AppShell from '../../components/layout/AppShell';
import Button from '../../components/common/Button';
import EditSquareIcon from '../../components/icons/EditSquareIcon';
import EmptyState from '../../components/common/EmptyState';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import SellerProductCard from '../../components/cards/SellerProductCard';
import SummaryCards from '../../components/products/SummaryCards';
import ActionMenu from '../../components/products/ActionMenu';
import ProductFilters from '../../components/products/ProductFilters';
import ProductTable, { ProductTableSkeleton } from '../../components/products/ProductTable';
import ProductDrawer from '../../components/products/ProductDrawer';
import ProductReviewsDialog from '../../components/products/ProductReviewsDialog';
import './FarmerProducts.css';
import { useAuth } from '../auth/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  applyDiscount,
  createProduct,
  deleteProduct,
  getProductsByFarmer,
  removeDiscount,
  setProductStatus,
  updateProduct,
} from '../../services/productService';
import { createDonation } from '../../services/donationService';
import { getProductStatusInfo } from '../../utils/constants';
import {
  DUPLICATE_PRODUCT_ERROR_CODE,
  findDuplicateActiveProduct,
} from '../../../backend/shared/productDuplicate.js';
import { farmerNavItems } from './farmerNav';
import { supabase } from '../../lib/supabaseClient';

const STATUS_TABS = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'expiring-soon', label: 'Expiring Soon' },
  { value: 'expired', label: 'Expired' },
  { value: 'out-of-stock', label: 'Out of Stock' },
  { value: 'low-stock', label: 'Low Stock' },
  { value: 'pending-approval', label: 'Pending approval' },
  { value: 'needs-adjustment', label: 'Needs price adjustment' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'inactive', label: 'Inactive' },
];

export default function FarmerProducts() {
  const { currentUser } = useAuth();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [products, setProducts] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [reviewsProduct, setReviewsProduct] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [duplicateProduct, setDuplicateProduct] = useState(null);
  const [unlistedNotice, setUnlistedNotice] = useState('');
  const pendingDeletes = useRef(new Map());
  const [search, setSearch] = useState('');
  const [salesTypeFilter, setSalesTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const isVerified = currentUser.verificationStatus === 'verified';

  const reload = useCallback(() => getProductsByFarmer(currentUser.id)
    .then((result) => {
      setProducts(result);
      setLoadError(false);
      setIsLoading(false);
    })
    .catch(() => {
      setLoadError(true);
      setIsLoading(false);
    }), [currentUser.id]);

  useEffect(() => {
    reload();
    window.addEventListener('focus', reload);
    const channel = supabase
      .channel(`farmer-inventory-${currentUser.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'product_inventory_events',
          filter: `farmer_id=eq.${currentUser.id}`,
        },
        reload,
      )
      .subscribe((status) => {
        if (['CHANNEL_ERROR', 'TIMED_OUT'].includes(status)) setLoadError(true);
      });
    const interval = setInterval(reload, 5000);
    return () => {
      window.removeEventListener('focus', reload);
      clearInterval(interval);
      supabase.removeChannel(channel);
    };
  }, [currentUser.id, reload]);

  const summary = useMemo(() => {
    const counts = { total: products.length, active: 0, lowStock: 0, totalInventory: 0 };
    products.forEach((product) => {
      const status = getProductStatusInfo(product).value;
      if (status === 'active' || status === 'expiring-soon') counts.active += 1;
      if (status === 'low-stock') counts.lowStock += 1;
      counts.totalInventory += Number(product.quantity || 0);
    });
    return counts;
  }, [products]);

  const statusTabs = useMemo(() => {
    const counts = Object.fromEntries(STATUS_TABS.map((tab) => [tab.value, tab.value === 'all' ? products.length : 0]));
    products.forEach((product) => {
      const status = getProductStatusInfo(product).value;
      if (status in counts) counts[status] += 1;
    });
    return STATUS_TABS.map((tab) => ({ ...tab, count: counts[tab.value] || 0 }));
  }, [products]);

  const visibleProducts = useMemo(() => {
    const query = search.trim().toLowerCase();
    return products
      .filter((product) => !query || [product.name, product.category, product.location].filter(Boolean).join(' ').toLowerCase().includes(query))
      .filter((product) => salesTypeFilter === 'all' || (product.sellingType === 'wholesale' ? 'wholesale' : 'retail') === salesTypeFilter)
      .filter((product) => statusFilter === 'all' || getProductStatusInfo(product).value === statusFilter)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }, [products, search, salesTypeFilter, statusFilter]);

  const hasFilters = Boolean(search.trim()) || salesTypeFilter !== 'all' || statusFilter !== 'all';

  const clearFilters = () => {
    setSearch('');
    setSalesTypeFilter('all');
    setStatusFilter('all');
  };

  const viewProductOnMarketplace = (product) => {
    const params = new URLSearchParams({
      farmerId: currentUser.id,
      farmerName: currentUser.farmName || currentUser.name || 'your listings',
      productId: product.id,
      productName: product.name,
    });
    navigate(`/marketplace?${params.toString()}`);
  };

  const openAddDrawer = () => {
    setEditingProduct(null);
    setIsDrawerOpen(true);
  };

  const openEditDrawer = (product) => {
    setEditingProduct(product);
    setIsDrawerOpen(true);
  };

  const openProductReviews = (product) => setReviewsProduct(product);
  const closeProductReviews = useCallback(() => setReviewsProduct(null), []);

  const closeDrawer = () => {
    setIsDrawerOpen(false);
    setEditingProduct(null);
    setDuplicateProduct(null);
  };

  const handleSubmit = async (values, { fromConfirmation = false } = {}) => {
    if (!values.isDonation) {
      const localDuplicate = findDuplicateActiveProduct(products, values, editingProduct?.id || null);
      if (localDuplicate) {
        setDuplicateProduct(localDuplicate);
        return fromConfirmation ? { success: false, duplicate: true } : false;
      }
    }

    try {
      if (editingProduct) {
        const updated = await updateProduct(editingProduct.id, values);
        showToast({ type: 'success', message: updated.priceReview?.status === 'pending' ? 'Product updated and submitted for Admin price review.' : 'Product updated successfully.' });
        closeDrawer();
      } else if (values.isDonation) {
        const expirationAt = new Date(`${values.expirationDate}T${values.expirationTime}:00+08:00`).toISOString();
        const createValues = { ...values };
        delete createValues.id;
        const created = await createProduct({
          ...createValues, price: 0, sellingType: 'retail', moq: '', allowDuplicate: true,
        });
        await createDonation(created, expirationAt);
        showToast({ type: 'success', title: 'Donation listed', message: `${created.name} listed as a surplus donation for partner organizations.` });
        closeDrawer();
      } else {
        const createValues = { ...values };
        delete createValues.id;
        const created = await createProduct(createValues);
        const isUnlistedPending = created.priceReview?.reviewType === 'unlisted_product';
        if (isUnlistedPending) {
          setUnlistedNotice(
            `"${created.name}" is not in the catalog yet and has been sent to an admin to verify and approve before buyers can see it.`,
          );
          showToast({
            type: 'warning',
            title: 'Sent to admin for verification',
            message: `${created.name} will be reviewed and approved by an admin before going live.`,
          });
        } else {
          setUnlistedNotice('');
          showToast({
            type: 'success',
            message: created.priceReview?.status === 'pending' ? 'Product submitted for Admin price review.' : 'Product added successfully.',
          });
        }

        setEditingProduct(created);
      }
      reload();
      return true;
    } catch (submitError) {
      if (submitError?.code === DUPLICATE_PRODUCT_ERROR_CODE) {
        const matched = products.find((item) => item.id === submitError.existingProductId)
          || findDuplicateActiveProduct(products, values, editingProduct?.id || null);
        if (matched) {
          setDuplicateProduct(matched);
        } else {
          const refreshed = await getProductsByFarmer(currentUser.id).catch(() => []);
          if (refreshed.length) setProducts(refreshed);
          const refreshedMatch = refreshed.find((item) => item.id === submitError.existingProductId)
            || findDuplicateActiveProduct(refreshed, values, editingProduct?.id || null);
          setDuplicateProduct(refreshedMatch || { id: submitError.existingProductId || null });
        }
        return fromConfirmation ? { success: false, duplicate: true } : false;
      }
      const message = submitError.message || 'Something went wrong while saving this product. Please try again.';
      if (fromConfirmation) return { success: false, error: message };
      showToast({ type: 'error', message });
      return false;
    }
  };

  const handleConfirmArchive = async () => {
    if (!archiveTarget) return;
    const product = archiveTarget;
    try {
      await setProductStatus(product.id, product.status === 'active' ? 'inactive' : 'active');
      showToast({ type: 'success', message: `${product.name} ${product.status === 'active' ? 'deactivated' : 'reactivated'}.` });
      reload();
    } catch (statusError) {
      showToast({ type: 'error', message: statusError.message });
    }
    setArchiveTarget(null);
  };

  const handleDonate = (product) => {
    navigate('/farmer-donations', {
      state: {
        donationProduct: product,
      },
    });
  };

  const handleDeleteConfirm = async () => {
    const product = deleteTarget;
    if (!product) return;
    setDeleteTarget(null);
    setProducts((previous) => previous.filter((item) => item.id !== product.id));

    const finalizeDelete = async () => {
      pendingDeletes.current.delete(product.id);
      try {
        await deleteProduct(product.id);
        reload();
      } catch (deleteError) {
        setProducts((previous) => (previous.some((item) => item.id === product.id) ? previous : [...previous, product]));
        showToast({ type: 'error', message: deleteError.message });
      }
    };

    const timer = window.setTimeout(finalizeDelete, 3200);
    pendingDeletes.current.set(product.id, { product, timer });
    showToast({
      type: 'success',
      title: 'Product deleted',
      message: `${product.name} was removed from your products.`,
      actionLabel: 'Undo',
      onAction: () => {
        const pending = pendingDeletes.current.get(product.id);
        if (!pending) return;
        window.clearTimeout(pending.timer);
        pendingDeletes.current.delete(product.id);
        setProducts((previous) => (previous.some((item) => item.id === product.id) ? previous : [...previous, product]));
        showToast({ type: 'info', message: `${product.name} was restored.` });
      },
    });
  };

  const handleApplyDiscount = async (percent) => {
    try {
      await applyDiscount(editingProduct.id, percent);
      showToast({ type: 'success', message: `${editingProduct.name} discounted by ${percent}%.` });
      const refreshed = await getProductsByFarmer(currentUser.id);
      setProducts(refreshed);
      setEditingProduct(refreshed.find((item) => item.id === editingProduct.id) || null);
    } catch (discountError) {
      showToast({ type: 'error', message: discountError.message });
    }
  };

  const handleRemoveDiscount = async () => {
    await removeDiscount(editingProduct.id);
    showToast({ type: 'success', message: `Discount removed from ${editingProduct.name}.` });
    const refreshed = await getProductsByFarmer(currentUser.id);
    setProducts(refreshed);
    setEditingProduct(refreshed.find((item) => item.id === editingProduct.id) || null);
  };

  const canAddProducts = isVerified;

  return (
    <AppShell
      user={currentUser}
      navItems={farmerNavItems}
      eyebrow="Product Management"
      title="My Products"
      subtitle="Manage your product listings, inventory, pricing, and availability."
      pageClassName="farmer-products-page"
      headerActions={(
        <Button
          onClick={openAddDrawer}
          disabled={!canAddProducts}
          title={canAddProducts ? undefined : 'Verify your account before adding products.'}
          className="add-product-button"
        >
          <Plus size={16} strokeWidth={2} aria-hidden="true" /> Add Product
        </Button>
      )}
    >
      {!isVerified ? (
        <div className={`form-alert ${currentUser.verificationStatus === 'rejected' ? 'error' : 'warning'}`}>
          {currentUser.verificationStatus === 'rejected' ? (
            <>
              <strong>Your account verification was declined.</strong>
              <p>You can&apos;t add products until an admin approves your account. Update your profile details and contact support if you believe this was a mistake.</p>
            </>
          ) : (
            <>
              <strong>Your account is pending verification.</strong>
              <p>An admin typically reviews and approves new accounts within 24 hours. You&apos;ll be able to add products once your account is verified.</p>
            </>
          )}
        </div>
      ) : null}

      {unlistedNotice ? (
        <div className="form-alert warning mb-4" role="status" aria-live="polite">
          <div className="flex items-start justify-between gap-3">
            <div>
              <strong className="form-alert-title">Product sent to admin for verification</strong>
              <span className="form-alert-body">{unlistedNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setUnlistedNotice('')}
              className="shrink-0 rounded border-0 bg-transparent px-1.5 py-0.5 text-[12px] font-semibold text-current opacity-75 hover:opacity-100"
              aria-label="Dismiss verification notice"
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}

      <SummaryCards
        summary={summary}
        isLoading={isLoading}
        hasError={loadError}
      />

      <section className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-[var(--text)]">Your Products</h2>
        </div>

        {!isLoading && !loadError && products.length ? (
          <div className="mb-3">
            <ProductFilters
              search={search}
              onSearchChange={setSearch}
              salesTypeFilter={salesTypeFilter}
              onSalesTypeFilterChange={setSalesTypeFilter}
              statusFilter={statusFilter}
              onStatusFilterChange={setStatusFilter}
              statusTabs={statusTabs}
            />
          </div>
        ) : null}

        {isLoading ? (
          <>
            <div className="hidden lg:block"><ProductTableSkeleton /></div>
            <div className="grid gap-2.5 lg:hidden">
              {Array.from({ length: 3 }, (_, index) => (
                <div key={`product-skeleton-${index}`} className="product-mobile-card">
                  <div className="product-skeleton-block h-10 w-10 shrink-0 rounded-lg" />
                  <div className="min-w-0 flex-1">
                    <div className="product-skeleton-block h-3.5 w-2/5" />
                    <div className="product-skeleton-block mt-2 h-3 w-1/4" />
                  </div>
                </div>
              ))}
            </div>
          </>
        ) : loadError ? (
          <EmptyState
            compact
            title="Products couldn't be loaded"
            message="Something went wrong while loading your products."
            actionLabel="Try Again"
            onAction={reload}
          />
        ) : visibleProducts.length ? (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
            <div className="hidden lg:block">
              <ProductTable
                products={visibleProducts}
                onView={viewProductOnMarketplace}
                onReviews={openProductReviews}
                onEdit={openEditDrawer}
                onArchive={setArchiveTarget}
                onDonate={handleDonate}
                onDelete={setDeleteTarget}
              />
            </div>
            <div className="lg:hidden">
              {visibleProducts.map((product) => (
                <SellerProductCard
                  key={product.id}
                  product={product}
                  onEdit={openEditDrawer}
                  actions={(
                    <>
                      <Button size="sm" variant="secondary" className="btn-icon-only" onClick={() => openEditDrawer(product)} aria-label="Edit product" title="Edit product">
                        <EditSquareIcon size={20} />
                      </Button>
                      <ActionMenu
                        items={[
                          { label: 'View', icon: Eye, onClick: () => viewProductOnMarketplace(product) },
                          { label: 'Reviews', icon: MessageSquareText, onClick: () => openProductReviews(product) },
                          {
                            label: 'Donate remaining stock',
                            icon: Gift,
                            onClick: () => handleDonate(product),
                            hidden: Number(product.quantity) <= 0,
                          },
                          {
                            label: product.status === 'active' ? 'Deactivate Listing' : 'Reactivate Listing',
                            icon: product.status === 'active' ? Archive : ArchiveRestore,
                            onClick: () => setArchiveTarget(product),
                            dividerBefore: true,
                          },
                          { label: 'Delete Product', icon: Trash2, onClick: () => setDeleteTarget(product), danger: true },
                        ]}
                      />
                    </>
                  )}
                />
              ))}
            </div>
          </motion.div>
        ) : products.length ? (
          <EmptyState
            compact
            className="empty-state-transparent-icon"
            icon={SearchX}
            title="No matching products"
            message="Try a different search term or filter."
            actionLabel={hasFilters ? 'Clear filters' : undefined}
            onAction={clearFilters}
          />
        ) : (
          <EmptyState
            compact
            title="No products listed yet"
            message="Your products will appear here once you create a listing."
            actionLabel={canAddProducts ? 'Add Product' : undefined}
            onAction={openAddDrawer}
          />
        )}
      </section>

      <ProductDrawer
        open={isDrawerOpen}
        product={editingProduct}
        currentUser={currentUser}
        onSubmit={handleSubmit}
        onClose={closeDrawer}
        onApplyDiscount={handleApplyDiscount}
        onRemoveDiscount={handleRemoveDiscount}
        onCheckDuplicate={(values) => {
          const match = findDuplicateActiveProduct(products, values, editingProduct?.id || null);
          if (!match) return false;
          setDuplicateProduct(match);
          return true;
        }}
        duplicateProduct={duplicateProduct}
        onDismissDuplicate={() => setDuplicateProduct(null)}
        onViewExistingProduct={(target) => {
          setDuplicateProduct(null);
          if (target?.name) {
            openEditDrawer(target);
          } else if (target?.id) {
            const found = products.find((item) => item.id === target.id);
            if (found) openEditDrawer(found);
          }
        }}
      />

      <ProductReviewsDialog product={reviewsProduct} onClose={closeProductReviews} />

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        title={archiveTarget?.status === 'active' ? 'Deactivate product?' : 'Reactivate product?'}
        message={archiveTarget?.status === 'active'
          ? 'This product will no longer be visible to buyers.'
          : 'This product will become visible to buyers again.'}
        confirmLabel={archiveTarget?.status === 'active' ? 'Deactivate' : 'Reactivate'}
        onConfirm={handleConfirmArchive}
        onCancel={() => setArchiveTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete product?"
        message="This action cannot be undone."
        confirmLabel="Delete Product"
        onConfirm={handleDeleteConfirm}
        onCancel={() => setDeleteTarget(null)}
      />
    </AppShell>
  );
}
