import dns from 'node:dns';
import net from 'node:net';
import { createClient } from '@supabase/supabase-js';
import { createResilientFetch } from './resilientFetch.js';

// Respect the OS-preferred address order (critical on NAT64/IPv6-first networks
// and compatible with Render IPv4 containers) and give the preferred family
// sufficient time before Happy Eyeballs races a secondary family.
dns.setDefaultResultOrder('verbatim');
if (typeof net.setDefaultAutoSelectFamilyAttemptTimeout === 'function') {
  net.setDefaultAutoSelectFamilyAttemptTimeout(1500);
}

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set — see backend/.env.example.');
}

export const supabaseFetch = createResilientFetch({
  retries: 2,
  retryDelayMs: 250,
  maxRetryDelayMs: 2000,
  jitterMs: 150,
  retryPostPathPatterns: [
    '/rest/v1/rpc/expire_donations',
    '/rest/v1/rpc/suspend_inactive_accounts',
    '/rest/v1/rpc/claim_final_receipt_emails',
  ],
});

export const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
  global: { fetch: supabaseFetch },
});
