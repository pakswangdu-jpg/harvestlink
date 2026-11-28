export function classifyAuthError(error) {
  if (!error) return 'other';
  if (error.code === 'CONCURRENT_LOGIN' || error.code === 'SESSION_REPLACED') {
    return 'concurrent';
  }
  const status = Number(error.status);
  const message = `${error.message || ''} ${error.code || ''}`;
  if (
    error.code === 'API_UNREACHABLE'
    || error.code === 'AUTH_SERVICE_UNAVAILABLE'
    || error.code === 'UPSTREAM_UNAVAILABLE'
    || status === 502
    || status === 503
    || status === 504
    || error.name === 'TimeoutError'
    || /Unable to connect|did not respond|timeout|Temporary connection reset|temporarily unavailable|ECONNRESET|UND_ERR_/i.test(message)
  ) {
    return 'network';
  }
  if (error.code === 'SESSION_EXPIRED' || /session has expired/i.test(error.message || '')) {
    return 'expired';
  }
  if (
    status === 401
    || status === 403
    || error.code === 'INVALID_SESSION'
    || error.code === 'MISSING_SESSION'
  ) {
    return 'invalid';
  }
  return 'other';
}

export function isTransientSessionError(error) {
  return classifyAuthError(error) === 'network';
}

export function shouldSignOutOnAuthError(error) {
  const kind = classifyAuthError(error);
  return kind === 'invalid' || kind === 'expired' || kind === 'concurrent';
}

export function shouldShowConcurrentLoginModal(sessionNotice) {
  return Boolean(sessionNotice && sessionNotice.kind === 'concurrent' && sessionNotice.confirmed === true);
}
