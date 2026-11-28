import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

mock.module('../src/lib/supabaseClient.js', { namedExports: { supabaseAdmin: { rpc: async () => ({ data: 0, error: null }) } } });
const { startDonationExpiryJob } = await import('../src/lib/donationExpiry.js');

test('donation expiry worker runs immediately, repeats, and stops cleanly', async () => {
  let calls = 0;
  const stop = startDonationExpiryJob({ run: async () => { calls += 1; }, intervalMs: 5, logger: { warn() {}, error() {}, info() {} } });
  await new Promise((resolve) => setTimeout(resolve, 25));
  stop();
  const callsWhenStopped = calls;
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.ok(callsWhenStopped >= 2);
  assert.equal(calls, callsWhenStopped);
});

test('donation expiry worker prevents overlapping runs and recovers automatically after transient errors', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let active = 0;
  let maxActive = 0;
  let attempt = 0;
  let releaseFirst;
  const errors = [];
  const infos = [];
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  const stop = startDonationExpiryJob({
    intervalMs: 100,
    logger: {
      warn() {},
      error: (...args) => errors.push(args.join(' ')),
      info: (...args) => infos.push(args.join(' ')),
    },
    run: async () => {
      attempt += 1;
      active += 1;
      maxActive = Math.max(maxActive, active);
      try {
        if (attempt === 1) {
          await new Promise((resolve) => { releaseFirst = resolve; });
          return;
        }
        if (attempt === 2) {
          throw new TypeError('fetch failed', { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) });
        }
      } finally {
        active -= 1;
      }
    },
  });
  t.after(stop);

  // While attempt 1 is still in flight, interval ticks must not overlap
  t.mock.timers.tick(300);
  assert.equal(attempt, 1);
  assert.equal(maxActive, 1);

  releaseFirst();
  await flush();

  // Attempt 2 fails with ECONNRESET
  t.mock.timers.tick(100);
  await flush();
  assert.equal(attempt, 2);
  assert.equal(errors.length, 1);

  // Attempt 3 recovers automatically and emits recovery notice
  t.mock.timers.tick(100);
  await flush();
  assert.equal(attempt, 3);
  assert.match(infos[0] || '', /connectivity restored/);
});
