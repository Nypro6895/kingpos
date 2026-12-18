'use strict';
function validConfig(config) {
  const url = new URL(config.origin);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw Error('Expected an origin without a path or credentials');
  if (url.protocol !== 'https:' && !(config.channel === 'test' && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) throw Error('HTTPS is required');
  if (!['test', 'online', 'release'].includes(config.channel)) throw Error('Unknown channel');
  if (config.channel === 'online' && (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.hostname.endsWith('.localhost') || config.updates || config.unsignedUpdates)) throw Error('Online builds require a public HTTPS origin and manual updates');
  if (config.updates && config.channel === 'test') {
    const feed = new URL(config.updateUrl);
    if (!config.unsignedUpdates || !['localhost', '127.0.0.1'].includes(feed.hostname) ||
        feed.origin !== url.origin || feed.pathname !== '/desktop-updates/' || feed.username || feed.password || feed.search || feed.hash) throw Error('Test updates must use the same local KingPOS server');
  }
  return { ...config, origin: url.origin };
}
function allowedPage(value, origin) {
  try {
    const url = new URL(value);
    return url.origin === origin && !url.username && !url.password &&
      (url.pathname === '/pos/portable' || url.pathname.startsWith('/pos/portable/'));
  } catch { return false; }
}
function allowedCustomerDisplay(value, origin) {
  try {
    const url = new URL(value);
    return url.origin === origin && !url.username && !url.password && !url.search && !url.hash &&
      ['/pos/portable/display', '/pos/customer-display/setup'].includes(url.pathname);
  } catch { return false; }
}
/** Electron protocol interception omits Origin on renderer POSTs. Restore it
 * only from Chromium's exact initiator, retaining the selected screen session.
 * Explicit or foreign origins still reach the server's existing origin guard.
 */
function rendererSessionRequest(request, origin) {
  if (new URL(request.url).origin !== origin) return request;
  const headers = new Headers(request.headers);
  if (!headers.has('Origin') && !['GET', 'HEAD'].includes(request.method) && request.initiatorOrigin === origin) {
    headers.set('Origin', origin);
  }
  return new Request(request, { credentials: 'include', headers });
}
function validateKey(value) {
  if (typeof value !== 'string' || value.length > 1024 || !/^kingpos:(portable-draft:v1:|parked-tickets:v1:|closed-ticket-edits:v1:|report-inputs:|offline-staff:)/.test(value)) throw Error('Invalid storage key');
  return value;
}
module.exports = { validConfig, allowedPage, allowedCustomerDisplay, rendererSessionRequest, validateKey };
