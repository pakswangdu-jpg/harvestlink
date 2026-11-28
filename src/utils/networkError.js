export function getConnectionErrorMessage(error) {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const unavailable = error?.code === 'API_UNREACHABLE'
    || error?.code === 'UPSTREAM_UNAVAILABLE'
    || error?.code === 'AUTH_SERVICE_UNAVAILABLE'
    || Number(error?.status) === 503
    || /Unable to connect|Failed to fetch|NetworkError|did not respond|timeout|fetch|connection|temporarily unavailable/i.test(error?.message || '');

  return offline || unavailable
    ? 'Please check your connection and try again.'
    : error?.message || 'Please check your connection and try again.';
}
