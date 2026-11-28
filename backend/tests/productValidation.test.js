import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';

const writes = [];
let storedProduct = null;

mock.module('../src/lib/supabaseClient.js', {
  namedExports: {
    supabaseAdmin: {
      from(table) {
        let payload = null;
        let mode = 'select';
        return {
          select() { return this; },
          eq() { return this; },
          in: async () => ({ data: [], error: null }),
          insert(row) { mode = 'insert'; payload = row; return this; },
          update(row) { mode = 'update'; payload = row; return this; },
          single: async () => {
            if (table === 'products' && mode === 'insert') {
              writes.push(payload);
              storedProduct = { id: 'prod-1', ...payload };
              return { data: storedProduct, error: null };
            }
            if (table === 'products' && mode === 'update') {
              writes.push(payload);
              storedProduct = { ...storedProduct, ...payload };
              return { data: storedProduct, error: null };
            }
            return { data: storedProduct, error: null };
          },
          then: (resolve) => Promise.resolve({ data: [], error: null }).then(resolve),
        };
      },
    },
  },
});

mock.module('../src/lib/catalogRepo.js', {
  namedExports: {
    getCatalog: async () => ({
      categories: [{ name: 'Vegetables' }],
      units: [{ value: 'kg' }, { value: 'sack' }],
    }),
  },
});
mock.module('../src/lib/effectiveMarketPrice.js', { namedExports: { getServerPriceReviewReference: async () => null } });
mock.module('../src/lib/historicalPriceService.js', { namedExports: { getHistoricalPriceAnalysis: async () => null } });
mock.module('../src/lib/notify.js', { namedExports: { createNotification: async () => {} } });

const { applyDiscount, createProduct, updateProduct } = await import('../src/controllers/products.controller.js');

const farmer = { id: 'farmer-1', role: 'farmer', name: 'Farmer One' };
const validBody = {
  name: 'Cabbage',
  category: 'Vegetables',
  grade: 'A',
  sellingType: 'retail',
  unit: 'kg',
  price: 55,
  costPrice: 30,
  quantity: 25,
  location: 'Cebu City',
  image: 'https://img.test/cabbage.jpg',
  imageUrls: ['https://img.test/cabbage.jpg'],
};

async function invoke(handler, body, params = { id: 'prod-1' }) {
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(data) { this.body = data; } };
  await handler({ body, params, profile: farmer }, res);
  return res;
}

beforeEach(() => {
  writes.length = 0;
  storedProduct = {
    id: 'prod-1',
    farmer_id: farmer.id,
    name: 'Cabbage',
    category: 'Vegetables',
    grade: 'A',
    selling_type: 'retail',
    unit: 'kg',
    price: 55,
    cost_price: 30,
    quantity: 25,
    location: 'Cebu City',
    image_url: 'https://img.test/cabbage.jpg',
    image_urls: ['https://img.test/cabbage.jpg'],
    status: 'active',
  };
});

test('createProduct rejects missing required inputs and 0 numeric values before writing', async () => {
  const invalidPayloads = [
    { ...validBody, name: '' },
    { ...validBody, name: '   ' },
    { ...validBody, category: '' },
    { ...validBody, unit: '' },
    { ...validBody, location: '' },
    { ...validBody, image: '', imageUrls: [] },
    { ...validBody, price: '' },
    { ...validBody, price: 0 },
    { ...validBody, price: -10 },
    { ...validBody, costPrice: '' },
    { ...validBody, costPrice: 0 },
    { ...validBody, quantity: '' },
    { ...validBody, quantity: 0 },
    { ...validBody, quantity: -5 },
    { ...validBody, discountPercent: 100 },
    { ...validBody, sellingType: 'wholesale', moq: '' },
    { ...validBody, sellingType: 'wholesale', moq: 0 },
    { ...validBody, sellingType: 'wholesale', moq: 30 },
    { ...validBody, unit: 'sack', kgPerUnit: 0 },
    { ...validBody, isDonation: true, price: 0, costPrice: 0, quantity: 0 },
  ];

  for (const body of invalidPayloads) {
    await assert.rejects(invoke(createProduct, body), { status: 400 });
  }
  assert.equal(writes.length, 0);

  const created = await invoke(createProduct, validBody);
  assert.equal(created.statusCode, 201);
  assert.equal(writes.length, 1);
});

test('updateProduct and applyDiscount reject 0 price/quantity/cost/MOQ and 100% discount', async () => {
  for (const patch of [
    { name: '' },
    { location: '  ' },
    { price: 0 },
    { price: '' },
    { costPrice: 0 },
    { quantity: 0 },
    { discountPercent: 100 },
    { sellingType: 'wholesale', moq: 0 },
    { image: '', imageUrls: [] },
  ]) {
    await assert.rejects(invoke(updateProduct, patch), { status: 400 });
  }
  await assert.rejects(invoke(applyDiscount, { percent: 100 }), { status: 400 });
  await assert.rejects(invoke(applyDiscount, { percent: 0 }), { status: 400 });
  assert.equal(writes.length, 0);
});
