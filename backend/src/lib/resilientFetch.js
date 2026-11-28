const DEFAULT_RETRY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const TRANSIENT_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ECONNABORTED',
  'EPIPE',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

export function getNetworkErrorCode(error) {
  let current = error;
  for (let depth = 0; depth < 6 && current; depth += 1) {
    if (typeof current.code === 'string' && current.code) return current.code;
    current = current.cause;
  }
  const combined = `${error?.message || ''} ${error?.details || ''}`;
  const match = combined.match(/\b(ECONNRESET|ETIMEDOUT|ENOTFOUND|ECONNREFUSED|ECONNABORTED|EPIPE|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|UND_ERR_[A-Z_]+)\b/);
  return match?.[1] || '';
}

export function isTransientNetworkError(error) {
  if (!error) return false;
  if (error.name === 'AuthRetryableFetchError' || error.name === 'TimeoutError') return true;
  if (error.status === 0 || [502, 503, 504].includes(Number(error.status))) {
    if (error.name?.startsWith('Auth') || /fetch|timeout|ECONN|UND_ERR_|temporarily/i.test(`${error.message || ''} ${error.code || ''}`)) {
      return true;
    }
  }
  const code = getNetworkErrorCode(error);
  if (TRANSIENT_NETWORK_CODES.has(code)) return true;
  const text = `${error.message || ''} ${error.details || ''} ${error.cause?.message || ''}`;
  if (error.name === 'TypeError' && /fetch failed/i.test(error.message || '')) {
    return /ECONNRESET|ETIMEDOUT|ENOTFOUND|ECONNREFUSED|ECONNABORTED|EPIPE|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|UND_ERR_|socket|TLS|timeout/i.test(`${text} ${code}`)
      || !error.cause;
  }
  return /ECONNRESET|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET|fetch failed/i.test(text);
}

export function describeNetworkError(error, fallback = 'temporary connection error') {
  if (!error) return fallback;
  const code = getNetworkErrorCode(error);
  if (code) return `${error.message || fallback} (${code})`.trim();
  return error.message || fallback;
}

export function createThrottledLogger({ cooldownMs = 5 * 60 * 1000, logger = console } = {}) {
  const states = new Map();

  function log(level, key, ...args) {
    const now = Date.now();
    const state = states.get(key) || { inOutage: false, lastLoggedAt: 0, suppressed: 0 };
    if (state.inOutage && now - state.lastLoggedAt < cooldownMs) {
      state.suppressed += 1;
      states.set(key, state);
      return false;
    }
    const suffix = state.suppressed > 0 ? ` (suppressed ${state.suppressed} repeated errors)` : '';
    state.inOutage = true;
    state.lastLoggedAt = now;
    state.suppressed = 0;
    states.set(key, state);
    const fn = logger[level] || logger.error || logger.warn || console.error;
    fn.call(logger, ...args, ...(suffix ? [suffix] : []));
    return true;
  }

  function recover(key, message) {
    const state = states.get(key);
    if (!state?.inOutage) return false;
    const totalSuppressed = state.suppressed;
    states.delete(key);
    if (!message) return true;
    const fn = logger.info || logger.warn || logger.log || console.info;
    fn.call(logger, totalSuppressed > 0 ? `${message} (after ${totalSuppressed + 1} failed checks)` : message);
    return true;
  }

  return {
    error: (key, ...args) => log('error', key, ...args),
    warn: (key, ...args) => log('warn', key, ...args),
    recover,
  };
}

function getRequestMethod(input, init) {
  if (init?.method) return String(init.method).toUpperCase();
  if (input && typeof input === 'object' && 'method' in input && input.method) {
    return String(input.method).toUpperCase();
  }
  return 'GET';
}

function getRequestPathname(input) {
  if (input instanceof URL) return input.pathname;
  const rawUrl = typeof input === 'string'
    ? input
    : (input && typeof input === 'object' && 'url' in input ? String(input.url) : '');
  if (!rawUrl) return '';
  try {
    return new URL(rawUrl, 'http://localhost').pathname;
  } catch {
    return rawUrl;
  }
}

export function createResilientFetch({
  fetchImpl = globalThis.fetch,
  retries = 2,
  retryDelayMs = 200,
  maxRetryDelayMs = 2000,
  jitterMs = 150,
  retryMethods = DEFAULT_RETRY_METHODS,
  retryPostPathPatterns = [],
  random = Math.random,
} = {}) {
  return async function resilientFetch(input, init) {
    const method = getRequestMethod(input, init);
    const pathname = getRequestPathname(input);
    const canRetryRequest = retryMethods.has(method)
      || (method === 'POST' && retryPostPathPatterns.some((pattern) => pathname.endsWith(pattern)));
    const signal = init?.signal || (input && typeof input === 'object' && 'signal' in input ? input.signal : undefined);

    for (let attempt = 0; ; attempt += 1) {
      try {
        return await fetchImpl(input, init);
      } catch (error) {
        const shouldRetry = canRetryRequest
          && attempt < retries
          && !signal?.aborted
          && isTransientNetworkError(error);
        if (!shouldRetry) throw error;

        if (retryDelayMs > 0) {
          const base = Math.min(maxRetryDelayMs, retryDelayMs * (2 ** attempt));
          const jitter = jitterMs > 0 ? Math.floor(random() * jitterMs) : 0;
          await new Promise((resolve) => setTimeout(resolve, base + jitter));
        }
      }
    }
  };
}

export const resilientFetch = createResilientFetch();
