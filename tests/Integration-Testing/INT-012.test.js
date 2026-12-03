import { beforeEach, describe, expect, it, vi } from 'vitest';

const FARMER_ID = '10000000-0000-4000-8000-000000000012';
const BUYER_ID = '20000000-0000-4000-8000-000000000012';
const PRIOR_BUYER_ID = '20000000-0000-4000-8000-000000000112';
const PRODUCT_ID = '30000000-0000-4000-8000-000000000012';
const ORDER_ID = '40000000-0000-4000-8000-000000000012';
const PRIOR_ORDER_ID = '40000000-0000-4000-8000-000000000112';
const NEW_RATING_ID = '60000000-0000-4000-8000-000000000012';

const farmerProfile = {
  id: FARMER_ID,
  role: 'farmer',
  name: 'Juan Dela Cruz',
  farm_name: 'Mandaue Highland Farm',
  municipality: 'Mandaue City',
  verification_status: 'verified',
  account_status: 'active',
  avatar_url: null,
  gcash_account_name: 'Juan Dela Cruz',
  gcash_qr_url: 'https://storage.harvestlink.test/gcash/juan-qr.png',
};

const buyerProfile = {
  id: BUYER_ID,
  role: 'buyer',
  name: 'Maria Santos',
  municipality: 'Mandaue City',
  verification_status: 'verified',
  account_status: 'active',
  avatar_url: null,
};

const priorBuyerProfile = {
  id: PRIOR_BUYER_ID,
  role: 'buyer',
  name: 'Carlos Reyes',
  municipality: 'Cebu City',
  verification_status: 'verified',
  account_status: 'active',
  avatar_url: null,
};

const db = {
  products: [],
  profiles: [farmerProfile, buyerProfile, priorBuyerProfile],
  orders: [],
  ratings: [],
};

let activeProfile = buyerProfile;

function createQuery(table) {
  const filters = [];
  let operation = 'select';
  let insertPayload = null;
  let orderColumn = null;
  let orderAsc = true;

  const applyFilters = (rows) => {
    const filtered = rows.filter((row) => filters.every((fn) => fn(row)));
    if (orderColumn) {
      return [...filtered].sort((a, b) => {
        const av = a[orderColumn] ?? '';
        const bv = b[orderColumn] ?? '';
        return orderAsc ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av));
      });
    }
    return filtered;
  };

  const chain = {
    select() {
      if (operation !== 'insert') operation = 'select';
      return chain;
    },
    insert(payload) {
      operation = 'insert';
      insertPayload = payload;
      return chain;
    },
    eq(column, value) {
      filters.push((row) => row[column] === value);
      return chain;
    },
    is(column, value) {
      filters.push((row) => (value === null ? row[column] == null : row[column] === value));
      return chain;
    },
    in(column, values) {
      filters.push((row) => values.includes(row[column]));
      return chain;
    },
    or() {
      return chain;
    },
    order(column, { ascending = true } = {}) {
      orderColumn = column;
      orderAsc = ascending;
      return chain;
    },
    single() {
      if (operation === 'insert' && table === 'ratings') {
        const saved = {
          id: NEW_RATING_ID,
          created_at: '2026-12-03T10:00:00.000Z',
          ...insertPayload,
        };
        db.ratings.push(saved);
        return Promise.resolve({ data: saved, error: null });
      }
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows[0] || null, error: rows[0] ? null : { message: 'Not found' } });
    },
    maybeSingle() {
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows[0] || null, error: null });
    },
    then(resolve, reject) {
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
    },
  };
  return chain;
}

vi.mock('../../backend/src/lib/supabaseClient.js', () => ({
  supabaseAdmin: {
    from: (table) => createQuery(table),
    rpc: vi.fn(),
  },
}));
vi.mock('../../backend/src/lib/catalogRepo.js', () => ({
  getCatalog: vi.fn(async () => ({ categories: [{ name: 'Vegetables' }], units: [{ value: 'kg' }] })),
}));
vi.mock('../../backend/src/lib/effectiveMarketPrice.js', () => ({
  getServerPriceReviewReference: vi.fn(async () => null),
}));
vi.mock('../../backend/src/lib/priceReviewNotifications.js', () => ({
  notifyAdminsOfPriceReview: vi.fn(),
  notifyFarmerOfPriceDecision: vi.fn(),
}));
vi.mock('../../backend/src/middleware/requireAuth.js', () => ({
  invalidateAuthCacheForUser: vi.fn(),
}));

const {
  createRating: createRatingController,
  listRatings: listRatingsController,
} = await import('../../backend/src/controllers/ratings.controller.js');
const {
  listMarketplaceProducts: listMarketplaceProductsController,
  getProduct: getProductController,
} = await import('../../backend/src/controllers/products.controller.js');

async function invokeController(handler, { body = {}, params = {}, query = {} } = {}) {
  let payload;
  const res = {
    statusCode: 200,
    setHeader: vi.fn(),
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      payload = data;
      return this;
    },
  };
  await handler({ profile: activeProfile, body, params, query }, res);
  return payload;
}

vi.mock('../../src/services/apiClient.js', () => ({
  apiClient: {
    get: vi.fn((path) => {
      if (path.startsWith('/ratings?')) {
        const [, qs] = path.split('?');
        const query = Object.fromEntries(new URLSearchParams(qs || ''));
        return invokeController(listRatingsController, { query });
      }
      if (path === '/products/marketplace') {
        return invokeController(listMarketplaceProductsController);
      }
      if (path.startsWith('/products/')) {
        return invokeController(getProductController, { params: { id: path.replace('/products/', '') } });
      }
      throw new Error(`Unexpected GET ${path}`);
    }),
    post: vi.fn((path, body) => {
      if (path === '/ratings') return invokeController(createRatingController, { body });
      throw new Error(`Unexpected POST ${path}`);
    }),
  },
}));

const {
  createRating,
  getRatingsForProduct,
  getRatingForOrder,
} = await import('../../src/services/ratingService.js');
const {
  getMarketplaceProducts,
  getProductById,
} = await import('../../src/services/productService.js');

describe('INT-012 – Product Rating and Feedback', () => {
  beforeEach(() => {
    db.products = [{
      id: PRODUCT_ID,
      farmer_id: FARMER_ID,
      name: 'Red Tomatoes',
      category: 'Vegetables',
      grade: 'A',
      selling_type: 'retail',
      price: 75,
      cost_price: 50,
      quantity: 30,
      unit: 'kg',
      location: 'Mandaue City',
      description: 'Vine-ripened red tomatoes',
      image_url: 'https://storage.harvestlink.test/products/tomatoes.jpg',
      image_urls: ['https://storage.harvestlink.test/products/tomatoes.jpg'],
      status: 'active',
      price_review: null,
      expiration_date: '2027-06-30',
      created_at: '2026-12-01T08:00:00.000Z',
      updated_at: '2026-12-01T08:00:00.000Z',
    }];
    db.orders = [{
      id: ORDER_ID,
      buyer_id: BUYER_ID,
      farmer_id: FARMER_ID,
      product_id: PRODUCT_ID,
      product_id_snapshot: PRODUCT_ID,
      product_name: 'Red Tomatoes',
      status: 'completed',
      delivery_status: 'delivered',
      payment_status: 'paid',
    }];
    db.ratings = [{
      id: '60000000-0000-4000-8000-000000000112',
      farmer_id: FARMER_ID,
      rater_id: PRIOR_BUYER_ID,
      rater_role: 'buyer',
      product_id_snapshot: PRODUCT_ID,
      order_id: PRIOR_ORDER_ID,
      rating: 4,
      comment: 'Good quality tomatoes.',
      created_at: '2026-12-01T12:00:00.000Z',
    }];
    activeProfile = buyerProfile;
  });

  it('Links buyer rating and review to the completed order and product, and updates displayed rating', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      activeProfile = buyerProfile;
      const beforeProduct = await getProductById(PRODUCT_ID, { fresh: true });
      expect(beforeProduct.farmerRating).toBe(4);
      expect(beforeProduct.farmerRatingCount).toBe(1);

      const submitted = await createRating({
        farmerId: FARMER_ID,
        productId: PRODUCT_ID,
        orderId: ORDER_ID,
        rating: 5,
        comment: 'Crisp, fresh tomatoes delivered on time!',
      });

      expect(submitted.id).toBe(NEW_RATING_ID);
      expect(submitted.productId).toBe(PRODUCT_ID);
      expect(submitted.orderId).toBe(ORDER_ID);
      expect(submitted.farmerId).toBe(FARMER_ID);
      expect(submitted.raterId).toBe(BUYER_ID);
      expect(submitted.rating).toBe(5);
      expect(submitted.comment).toBe('Crisp, fresh tomatoes delivered on time!');

      const productRatings = await getRatingsForProduct(PRODUCT_ID);
      const orderRating = await getRatingForOrder(ORDER_ID);
      const marketplaceProduct = (await getMarketplaceProducts()).find((item) => item.id === PRODUCT_ID);
      const afterProduct = await getProductById(PRODUCT_ID, { fresh: true });

      expect(productRatings).toHaveLength(2);
      const newestReview = productRatings.find((entry) => entry.id === NEW_RATING_ID);
      expect(newestReview).toBeDefined();
      expect(newestReview.productId).toBe(PRODUCT_ID);
      expect(newestReview.productName).toBe('Red Tomatoes');
      expect(newestReview.rater?.id).toBe(BUYER_ID);
      expect(newestReview.rater?.name).toBe('Maria Santos');

      expect(orderRating).toBeDefined();
      expect(orderRating.id).toBe(NEW_RATING_ID);

      expect(marketplaceProduct.farmerRating).toBe(4.5);
      expect(marketplaceProduct.farmerRatingCount).toBe(2);
      expect(afterProduct.farmerRating).toBe(4.5);
      expect(afterProduct.farmerRatingCount).toBe(2);

      actualResult = `Buyer submitted ${submitted.rating}-star review (${submitted.id}) for completed order ${ORDER_ID} linked to "${newestReview.productName}" (${PRODUCT_ID}); product reviews count=${productRatings.length}, displayed Marketplace rating updated from ${beforeProduct.farmerRating} (${beforeProduct.farmerRatingCount} review) to ${marketplaceProduct.farmerRating} (${marketplaceProduct.farmerRatingCount} reviews).`;
      result = 'Passed';
    } catch (error) {
      actualResult = error?.message || String(error);
      result = 'Failed';
      throw error;
    } finally {
      const durationMs = Math.round(performance.now() - startedAt);
      console.log([
        'Proponent: Jeyward Orias',
        'Module Name: Farmer–Buyer Integration',
        'Unit Name: Product Rating and Feedback',
        'Test Case ID: INT-012',
        'Test Case Description: Buyer submits a rating and review for a completed purchase.',
        'Expected Result: Feedback is linked to the correct product and the displayed rating is updated.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
