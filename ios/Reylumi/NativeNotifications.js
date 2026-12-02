(() => {
  'use strict';
  if (window.top !== window || !window.__reylumiNotificationHost || !window.webkit?.messageHandlers?.reylumiNotifications) return;
  const host = window.__reylumiNotificationHost, handler = window.webkit.messageHandlers.reylumiNotifications;
  let epoch = 0, binding = null, boundSignature = '', localScope = '', localViewer = '', boundViewer = '';
  const request = async (action, userInitiated = false, args = {}) => {
    const current = epoch;
    const reply = await handler.postMessage({ ...args, action, userInitiated, version: host.version, nonce: host.nonce });
    if (current !== epoch) throw new Error('Your account changed.');
    return reply;
  };
  const uuid = () => {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = new Uint8Array(16); crypto.getRandomValues(bytes); bytes[6] = bytes[6] & 15 | 64; bytes[8] = bytes[8] & 63 | 128;
    const hex = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
  const deviceRequest = async (device, remove = false) => {
    if (location.protocol === 'reylumi-app:') {
      if (!localScope || !window.__reylumiAppLocalTransport || !window.__reylumiAppLocalContext) throw new Error('Connect to verify your account.');
      const context = window.__reylumiAppLocalContext;
      const reply = await window.__reylumiAppLocalTransport.request({ id: uuid(), kind: 'command', name: remove ? 'http.notifications.device.remove' : 'http.notifications.device.register', args: { input: device }, version: 1, nonce: context.nonce, scopeEpoch: context.scopeEpoch });
      if (reply?.__hostError || reply?.status >= 400) throw new Error('Could not update notification device.');
      return reply?.body ? JSON.parse(reply.body) : null;
    }
    const response = await fetch('/api/notifications/devices', { method: remove ? 'DELETE' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(device) });
    if (!response.ok) throw new Error('Could not update notification device.');
    return response.json();
  };
  const sync = async () => {
    if (binding) return binding;
    const current = epoch;
    const flight = (async () => {
      if (location.protocol === 'https:' && !boundViewer) {
        const response = await fetch('/api/notifications/devices', { cache: 'no-store' });
        if (current !== epoch) throw new Error('Your account changed.');
        if (response.status === 401) { await request('logout'); return request('status'); }
        if (!response.ok) throw new Error('Connect to verify your account.');
        const identity = await response.json();
        if (current !== epoch || typeof identity.recipientUserId !== 'string') throw new Error('Your account changed.');
        await request('activate', false, { viewerId: identity.recipientUserId });
        boundViewer = identity.recipientUserId;
      }
      const status = await request('status');
      if (current !== epoch) throw new Error('Your account changed.');
      if (!status?.device) {
        if (status?.authorization === 'denied' && status.installationId && boundSignature !== localViewer + ':denied') {
          await deviceRequest({ installationId: status.installationId }, true);
          if (current !== epoch) throw new Error('Your account changed.');
          boundSignature = localViewer + ':denied';
        }
        return status;
      }
      const signature = localViewer + ':' + JSON.stringify(status.device);
      if (signature !== boundSignature) {
        const registration = await deviceRequest(status.device);
        if (current !== epoch) throw new Error('Your account changed.');
        boundViewer = registration?.recipientUserId || localViewer;
        boundSignature = signature;
      }
      return status;
    })();
    binding = flight;
    try { return await flight; } finally { if (binding === flight) binding = null; }
  };
  Object.defineProperty(window, '__reylumiNativeNotifications', { configurable: false, value: Object.freeze({
    request: async (action) => {
      if (action === 'requestPermission') { await request(action, true); return sync(); }
      if (action === 'status') return sync();
      throw new Error('Unsupported notification action.');
    },
  }) });
  window.addEventListener('reylumi:app-local-context', event => {
    const context = event.detail?.context;
    if (context?.authenticated !== true) return;
    if (localViewer && localViewer !== context.viewerId) { epoch++; binding = null; boundSignature = ''; boundViewer = ''; }
    localViewer = context.viewerId || ''; localScope = context.scope || '';
    void sync().catch(() => {});
  });
  window.addEventListener('reylumi:app-local-reset', event => { epoch++; binding = null; boundSignature = ''; boundViewer = ''; localScope = ''; if (event.detail?.reason === 'logout') localViewer = ''; });
  window.addEventListener('reylumi:experience-reset', () => { epoch++; binding = null; boundSignature = ''; boundViewer = ''; localScope = ''; });
  window.addEventListener('kingpos:notifications-count', event => {
    const detail = event.detail, viewer = detail?.viewerId || (typeof detail?.scope === 'string' ? detail.scope.split(':')[0] : '');
    const currentViewer = boundViewer || (localScope ? localViewer : '');
    if (!currentViewer || viewer !== currentViewer || !Number.isInteger(detail?.count) || detail.count < 0 || detail.count > 9999) return;
    void request('setBadge', false, { count: detail.count }).catch(() => {});
  });
  window.addEventListener('reylumi:native-notifications-changed', () => { window.dispatchEvent(new Event('kingpos:notifications-refresh')); void sync().catch(() => {}); });
  window.addEventListener('reylumi:screen-ready', () => { void sync().catch(() => {}); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void sync().catch(() => {}); });
  // Stamp only the first-party sign-out call; no cookie or token is exposed.
  const original = window.fetch;
  window.fetch = async (input, init) => {
    let url;
    try { url = new URL(input instanceof Request ? input.url : String(input), location.href); } catch { return original(input, init); }
    if (url.origin === location.origin && url.pathname === '/api/auth/logout') {
      const status = await request('status');
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      headers.set('X-Reylumi-Notification-Installation', status.installationId);
      const response = await original(input, { ...init, headers });
      if (response.ok) { await request('logout'); epoch++; boundViewer = ''; boundSignature = ''; localViewer = ''; localScope = ''; }
      return response;
    }
    return original(input, init);
  };
})();
