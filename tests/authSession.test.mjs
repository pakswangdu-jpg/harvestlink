import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  classifyAuthError,
  isTransientSessionError,
  shouldShowConcurrentLoginModal,
  shouldSignOutOnAuthError,
} from '../src/utils/authSession.js';

test('transient network errors and 503 responses preserve session and never trigger sign-out or concurrent modal', () => {
  const cases = [
    Object.assign(new Error('Unable to connect to the server.'), { code: 'API_UNREACHABLE' }),
    Object.assign(new Error('Authentication service temporarily unavailable.'), { status: 503, code: 'AUTH_SERVICE_UNAVAILABLE' }),
    Object.assign(new Error('Temporary connection reset.'), { status: 503, code: 'UPSTREAM_UNAVAILABLE' }),
    Object.assign(new Error('The HarvestLink server did not respond.'), { name: 'TimeoutError' }),
    Object.assign(new Error('read ECONNRESET'), { status: 502 }),
  ];

  for (const err of cases) {
    assert.equal(classifyAuthError(err), 'network');
    assert.equal(isTransientSessionError(err), true);
    assert.equal(shouldSignOutOnAuthError(err), false);
    assert.equal(shouldShowConcurrentLoginModal({ kind: classifyAuthError(err), message: err.message }), false);
  }
});

test('invalid, expired, and confirmed concurrent login failures are distinguished accurately', () => {
  const expired = Object.assign(new Error('Your session has expired.'), { status: 401, code: 'SESSION_EXPIRED' });
  assert.equal(classifyAuthError(expired), 'expired');
  assert.equal(shouldSignOutOnAuthError(expired), true);
  assert.equal(shouldShowConcurrentLoginModal({ kind: 'expired', message: expired.message }), false);

  const invalid = Object.assign(new Error('Invalid or expired session.'), { status: 401, code: 'INVALID_SESSION' });
  assert.equal(classifyAuthError(invalid), 'invalid');
  assert.equal(shouldSignOutOnAuthError(invalid), true);

  const concurrentUnconfirmed = { kind: 'concurrent', message: 'Signed in elsewhere' };
  assert.equal(shouldShowConcurrentLoginModal(concurrentUnconfirmed), false);

  const concurrentConfirmed = Object.assign(new Error('Signed in elsewhere.'), { status: 401, code: 'CONCURRENT_LOGIN' });
  assert.equal(classifyAuthError(concurrentConfirmed), 'concurrent');
  assert.equal(shouldSignOutOnAuthError(concurrentConfirmed), true);
  assert.equal(shouldShowConcurrentLoginModal({ kind: 'concurrent', confirmed: true }), true);
});
