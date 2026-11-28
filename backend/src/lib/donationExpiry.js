import { supabaseAdmin } from './supabaseClient.js';
import { createThrottledLogger, describeNetworkError, isTransientNetworkError } from './resilientFetch.js';

const MISSING_MIGRATION_CODES = new Set(['42P01', '42883', 'PGRST202', 'PGRST205']);

export async function expireDonations() {
  if (typeof supabaseAdmin.rpc !== 'function') return 0;
  const { data, error } = await supabaseAdmin.rpc('expire_donations');
  if (error) {
    if (MISSING_MIGRATION_CODES.has(error.code)) return 0;
    throw error;
  }
  return Number(data || 0);
}

export function startDonationExpiryJob({
  run = expireDonations, intervalMs = 60_000, initialDelayMs = 0, logger = console,
} = {}) {
  let migrationWarningShown = false;
  let running = false;
  let stopped = false;
  let initialTimer = null;
  const throttled = createThrottledLogger({ cooldownMs: 5 * 60 * 1000, logger });

  const tick = async () => {
    if (running || stopped) return;
    running = true;
    try {
      await run();
      throttled.recover('donation-expiry', 'Donation expiration job connectivity restored.');
    } catch (error) {
      if (!migrationWarningShown && MISSING_MIGRATION_CODES.has(error?.code)) {
        migrationWarningShown = true;
        logger.warn('Donation expiration job is waiting for the inventory/donations migration.');
      } else if (!MISSING_MIGRATION_CODES.has(error?.code)) {
        const message = isTransientNetworkError(error)
          ? describeNetworkError(error, 'temporary network error')
          : (error?.message || String(error));
        throttled.error('donation-expiry', 'Donation expiration job failed:', message);
      }
    } finally {
      running = false;
    }
  };
  if (initialDelayMs > 0) {
    initialTimer = setTimeout(() => {
      initialTimer = null;
      void tick();
    }, initialDelayMs);
    initialTimer.unref?.();
  } else {
    void tick();
  }
  const timer = setInterval(() => { void tick(); }, intervalMs);
  timer.unref?.();
  return () => {
    stopped = true;
    clearInterval(timer);
    if (initialTimer) {
      clearTimeout(initialTimer);
      initialTimer = null;
    }
  };
}
