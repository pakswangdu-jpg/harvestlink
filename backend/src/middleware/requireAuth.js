import { createHash } from 'node:crypto';
import { supabaseAdmin } from '../lib/supabaseClient.js';
import { ApiError } from '../lib/ApiError.js';
import { createThrottledLogger, describeNetworkError, isTransientNetworkError } from '../lib/resilientFetch.js';
import { requireAdminNetwork } from './requireAdminNetwork.js';
import { assertAccountActive } from '../lib/accountInactivity.js';

const AUTH_CACHE_TTL_MS = 10 * 1000;
const AUTH_CACHE_LIMIT = 500;
const PRESENCE_THROTTLE_MS = 55 * 1000;
const authCache = new Map();
const pendingAuth = new Map();
const inFlightPresenceUsers = new Set();
const presenceCooldownUntil = new Map();
const authLogger = createThrottledLogger({ cooldownMs: 5 * 60 * 1000 });

function tokenKey(token) {
  return createHash('sha256').update(token).digest('base64url');
}

function setCachedAuth(key, value) {
  if (authCache.size >= AUTH_CACHE_LIMIT) authCache.delete(authCache.keys().next().value);
  authCache.set(key, { value, expiresAt: Date.now() + AUTH_CACHE_TTL_MS });
}

export function invalidateAuthCacheForUser(userId) {
  for (const [key, cached] of authCache) {
    if (cached.value.profile.id === userId) authCache.delete(key);
  }
}

function isSupabaseQueryTransientFailure(error) {
  if (!error) return false;
  if (isTransientNetworkError(error)) return true;
  if (Number(error.status) >= 500 || error.status === 0) return true;
  return /fetch failed|timeout|ECONNRESET|UND_ERR_|temporarily unavailable/i.test(
    `${error.message || ''} ${error.details || ''}`,
  );
}

function authUnavailableError() {
  return new ApiError(
    'Authentication service temporarily unavailable. Please try again.',
    503,
    'AUTH_SERVICE_UNAVAILABLE',
  );
}

async function loadAuth(token) {
  let userResult;
  try {
    userResult = await supabaseAdmin.auth.getUser(token);
  } catch (error) {
    if (isSupabaseQueryTransientFailure(error)) throw authUnavailableError();
    throw new ApiError('Invalid or expired session.', 401, 'INVALID_SESSION');
  }

  const { data, error } = userResult;
  if (error) {
    if (isSupabaseQueryTransientFailure(error)) {
      throw authUnavailableError();
    }
    if (/expired|jwt expired/i.test(error.message || '')) {
      throw new ApiError('Your session has expired. Please sign in again.', 401, 'SESSION_EXPIRED');
    }
    throw new ApiError('Invalid or expired session.', 401, 'INVALID_SESSION');
  }
  if (!data?.user) throw new ApiError('Invalid or expired session.', 401, 'INVALID_SESSION');

  let profileResult;
  try {
    profileResult = await supabaseAdmin
      .from('profiles')
      .select('*')
      .eq('id', data.user.id)
      .single();
  } catch (error) {
    if (isSupabaseQueryTransientFailure(error)) throw authUnavailableError();
    throw new ApiError('No profile found for this account.', 401, 'INVALID_SESSION');
  }

  const { data: profile, error: profileError } = profileResult;
  if (profileError) {
    if (isSupabaseQueryTransientFailure(profileError)) throw authUnavailableError();
    throw new ApiError('No profile found for this account.', 401, 'INVALID_SESSION');
  }
  if (!profile) throw new ApiError('No profile found for this account.', 401, 'INVALID_SESSION');

  try {
    await assertAccountActive(profile);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (isSupabaseQueryTransientFailure(error)) throw authUnavailableError();
    throw error;
  }

  authLogger.recover('auth-lookup', 'Supabase authentication connectivity restored.');
  return { user: data.user, profile };
}

async function resolveAuth(token) {
  const key = tokenKey(token);
  const cached = authCache.get(key);
  if (cached?.expiresAt > Date.now()) return cached.value;
  if (cached) authCache.delete(key);
  if (pendingAuth.has(key)) return pendingAuth.get(key);

  const request = loadAuth(token)
    .then((value) => {
      setCachedAuth(key, value);
      return value;
    })
    .finally(() => pendingAuth.delete(key));
  pendingAuth.set(key, request);
  return request;
}

export async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw new ApiError('Missing bearer token.', 401, 'MISSING_SESSION');

    const { user, profile } = await resolveAuth(token);

    req.authUser = user;
    req.profile = { ...profile };
    // Only the caller's own profile is available before the Admin network gate.
    const ownProfileBootstrap = req.method === 'GET' && req.originalUrl?.split('?')[0] === '/api/profiles/me';
    if (ownProfileBootstrap) {
      if (profile.role !== 'admin') touchLastActive(profile);
      return next();
    }
    requireAdminNetwork(req, res, (error) => {
      if (error) return next(error);
      touchLastActive(profile);
      next();
    });
  } catch (error) {
    if (!(error instanceof ApiError) && isSupabaseQueryTransientFailure(error)) {
      authLogger.error('auth-lookup', 'Authentication upstream error:', describeNetworkError(error));
      return next(authUnavailableError());
    }
    next(error);
  }
}

function touchLastActive(profile) {
  if (!profile?.id || inFlightPresenceUsers.has(profile.id)) return;
  const nowMs = Date.now();
  if (nowMs < (presenceCooldownUntil.get(profile.id) || 0)) return;
  const lastActiveMs = profile.last_active_at ? new Date(profile.last_active_at).getTime() : 0;
  if (nowMs - lastActiveMs < PRESENCE_THROTTLE_MS) return;

  const previousLastActive = profile.last_active_at;
  const now = new Date(nowMs).toISOString();
  profile.last_active_at = now;
  inFlightPresenceUsers.add(profile.id);

  Promise.resolve(
    supabaseAdmin
      .from('profiles')
      .update({ last_active_at: now })
      .eq('id', profile.id)
      .eq('account_status', 'active'),
  )
    .then(({ error }) => {
      if (error) {
        profile.last_active_at = previousLastActive;
        presenceCooldownUntil.set(profile.id, Date.now() + PRESENCE_THROTTLE_MS);
        authLogger.error('presence-update', 'Failed to update last_active_at:', describeNetworkError(error));
        return;
      }
      presenceCooldownUntil.delete(profile.id);
      authLogger.recover('presence-update');
    })
    .catch((error) => {
      profile.last_active_at = previousLastActive;
      presenceCooldownUntil.set(profile.id, Date.now() + PRESENCE_THROTTLE_MS);
      authLogger.error('presence-update', 'Failed to update last_active_at:', describeNetworkError(error));
    })
    .finally(() => {
      inFlightPresenceUsers.delete(profile.id);
    });
}
