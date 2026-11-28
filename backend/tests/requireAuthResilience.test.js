import assert from 'node:assert/strict';
import { test } from 'node:test';

test('requireAuth deduplicates concurrent requests, returns 503 on network failure, and avoids noisy presence crashes', async (t) => {
  let getUserCalls = 0;
  let profileSelectCalls = 0;
  let profileUpdateCalls = 0;
  let mode = 'ok';
  let releaseUpdate;

  const sampleUser = { id: 'user-1', email: 'farmer@example.test' };
  const sampleProfile = {
    id: 'user-1',
    role: 'farmer',
    account_status: 'active',
    last_active_at: null,
    created_at: new Date().toISOString(),
  };

  t.mock.module('../src/lib/supabaseClient.js', {
    namedExports: {
      supabaseAdmin: {
        auth: {
          async getUser(token) {
            getUserCalls += 1;
            if (mode === 'network-auth') {
              return { data: { user: null }, error: Object.assign(new Error('TypeError: fetch failed'), { name: 'AuthRetryableFetchError', status: 0 }) };
            }
            if (mode === 'expired') {
              return { data: { user: null }, error: { message: 'JWT expired', status: 401 } };
            }
            if (mode === 'invalid') {
              return { data: { user: null }, error: { message: 'Invalid token', status: 401 } };
            }
            if (mode === 'ok') assert.equal(token, 'valid-token-1');
            return { data: { user: sampleUser }, error: null };
          },
        },
        from(table) {
          assert.equal(table, 'profiles');
          const state = { isUpdate: false };
          const chain = {
            select() { return chain; },
            update() { state.isUpdate = true; return chain; },
            eq() { return chain; },
            async single() {
              profileSelectCalls += 1;
              if (mode === 'network-profile') {
                return { data: null, error: { message: 'TypeError: fetch failed', details: 'ECONNRESET' } };
              }
              return { data: { ...sampleProfile }, error: null };
            },
            then(resolve, reject) {
              if (!state.isUpdate) return Promise.resolve({ data: null, error: null }).then(resolve, reject);
              profileUpdateCalls += 1;
              return new Promise((done) => { releaseUpdate = done; })
                .then(() => ({ error: { message: 'TypeError: fetch failed', code: 'ECONNRESET' } }))
                .then(resolve, reject);
            },
          };
          return chain;
        },
      },
    },
  });

  const { requireAuth } = await import('../src/middleware/requireAuth.js');

  const callMiddleware = (token) => new Promise((resolve) => {
    const req = { headers: { authorization: `Bearer ${token}` }, method: 'GET', originalUrl: '/api/profiles/me' };
    requireAuth(req, {}, (err) => resolve({ err, req }));
  });

  // Concurrent requests share one auth lookup + one cached presence update
  const [r1, r2] = await Promise.all([callMiddleware('valid-token-1'), callMiddleware('valid-token-1')]);
  assert.equal(r1.err, undefined);
  assert.equal(r2.err, undefined);
  assert.equal(getUserCalls, 1);
  assert.equal(profileSelectCalls, 1);
  assert.equal(profileUpdateCalls, 1);
  releaseUpdate?.();
  await new Promise((resolve) => setImmediate(resolve));

  // Transient auth lookup error returns 503 AUTH_SERVICE_UNAVAILABLE (never 401 and never grants access)
  mode = 'network-auth';
  const netAuth = await callMiddleware('fresh-token-net');
  assert.equal(netAuth.err?.status, 503);
  assert.equal(netAuth.err?.code, 'AUTH_SERVICE_UNAVAILABLE');
  assert.equal(netAuth.req.profile, undefined);

  // Transient profile fetch error returns 503 AUTH_SERVICE_UNAVAILABLE (never 401)
  mode = 'network-profile';
  const netProfile = await callMiddleware('fresh-token-profile');
  assert.equal(netProfile.err?.status, 503);
  assert.equal(netProfile.err?.code, 'AUTH_SERVICE_UNAVAILABLE');

  // Expired vs Invalid session distinction
  mode = 'expired';
  const expRes = await callMiddleware('expired-token');
  assert.equal(expRes.err?.status, 401);
  assert.equal(expRes.err?.code, 'SESSION_EXPIRED');

  mode = 'invalid';
  const invRes = await callMiddleware('invalid-token');
  assert.equal(invRes.err?.status, 401);
  assert.equal(invRes.err?.code, 'INVALID_SESSION');
});
