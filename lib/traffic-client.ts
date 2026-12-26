import { observeTrafficIdentityChange } from "./traffic-identity";

// One short-lived random session per browser storage area. Never use an
// account, advertising, security, device or installation identifier here.
const STORAGE_KEY = "reylumi:traffic-session:v1";
const MIN_INTERVAL = 90_000;
const ACTIVE_WINDOW = 5 * 60_000;
const SESSION_IDLE = 30 * 60_000;
const START_DELAY = 2_000;
const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
type Visit = { session: string; activity: number; sent: number };
type NativeTraffic = { uuid: () => string; send: (session: string) => Promise<{ ok: boolean }> };

export function isTrafficPage(path: string | null) {
  if (!path) return false;
  try {
    return !/^\/(?:admin|pos\/customer-display)(?:\/|$)/i.test(decodeURIComponent(path.split("?")[0]).replace(/\\/g, "/"));
  } catch { return false; }
}

function privacyOptOut() {
  const browser = navigator as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string };
  return browser.globalPrivacyControl === true ||
    [browser.doNotTrack, browser.msDoNotTrack, (window as Window & { doNotTrack?: string }).doNotTrack]
      .some(value => value === "1" || value === "yes");
}

function sendWeb(session: string) {
  const display = "kingposDesktop" in window ? "windows"
    : window.matchMedia?.("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone ? "pwa" : "browser";
  // Origin-only preserves the same-origin POST guard without disclosing the
  // current page, including sensitive paths and query parameters.
  return fetch("/api/traffic", {
    method: "POST", mode: "same-origin", credentials: "same-origin", cache: "no-store",
    redirect: "error", referrerPolicy: "origin", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ session, display }), signal: AbortSignal.timeout?.(10_000),
  });
}

function readVisit(now: number): Visit | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const visit = JSON.parse(raw) as Visit;
    if (typeof visit.session === "string" && UUID_V4.test(visit.session) &&
        Number.isSafeInteger(visit.activity) && visit.activity <= now && now - visit.activity < SESSION_IDLE &&
        Number.isSafeInteger(visit.sent) && visit.sent <= now && visit.sent > 0) return visit;
  } catch { /* Ignore malformed browser storage. */ }
  localStorage.removeItem(STORAGE_KEY);
  return null;
}

export function startTrafficSession(native?: NativeTraffic) {
  if (window.top !== window || privacyOptOut() || "kingposDisplay" in window || "__reylumiHostedTask" in window) return;
  let stopped = false, suspended = false, lastActivity = 0;
  let timer: number | undefined, expiry: number | undefined;
  let pendingNative: (Visit & { revision: number }) | undefined, nativeRequest = 0, readyRevision = 0;
  let pendingIdentity = 0;
  const visible = () => !stopped && !suspended && !privacyOptOut() &&
    document.visibilityState === "visible" && isTrafficPage(window.location.pathname);
  const foreground = () => visible() && navigator.onLine !== false;

  function requestPulse(identityChanged = false) {
    if (!foreground()) return;
    // Keep the critical section synchronous. No lock is held for network I/O.
    try {
      if (!native && navigator.locks) void navigator.locks.request(STORAGE_KEY, () => pulse(identityChanged)).catch(() => {});
      else pulse(identityChanged);
    } catch { /* Denied storage or platform APIs disable optional reporting. */ }
  }
  function schedule(delay: number) {
    if (timer !== undefined) return;
    timer = window.setTimeout(() => {
      timer = undefined;
      requestPulse();
    }, delay);
  }
  function pulse(identityChanged: boolean) {
    const now = Date.now();
    if (!foreground() || !lastActivity || now - lastActivity >= ACTIVE_WINDOW || now < lastActivity) return;
    const previous = readVisit(now);
    if (!identityChanged && previous && previous.sent >= lastActivity) return;
    const session = previous?.session ?? (native ? native.uuid() : crypto.randomUUID());
    const wait = !identityChanged && previous ? previous.sent + MIN_INTERVAL - now : 0;
    const activity = Math.max(lastActivity, previous?.activity ?? 0);
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ session, activity, sent: previous && wait > 0 ? previous.sent : now }));
    window.clearTimeout(expiry);
    expiry = window.setTimeout(() => {
      try { readVisit(Date.now()); } catch { /* Session also expires on the next read. */ }
    }, SESSION_IDLE - (now - activity));
    if (wait > 0) { schedule(wait); return; }
    // The server's five-minute online window expires after the last signal.
    // A motionless tab must not extend it with an unconditional interval.
    if (!native) { void sendWeb(session).catch(() => {}); return; }
    clearPending();
    const sequence = nativeRequest, revision = readyRevision;
    void native.send(session).then(reply => {
      // Only an explicit refusal *before* transport may be tried once more.
      // Network failures and ambiguous responses are never replayed.
      if (reply?.ok !== false || stopped || sequence !== nativeRequest || navigator.onLine === false) return;
      pendingNative = { session, activity, sent: now, revision };
      retryNative();
    }).catch(() => {});
  }
  function clearPending() { pendingNative = undefined; nativeRequest++; }
  function retryNative() {
    const pending = pendingNative;
    if (!native || !pending || pending.revision === readyRevision || !foreground()) return;
    clearPending();
    const now = Date.now();
    if (now < pending.activity || now - pending.activity >= ACTIVE_WINDOW) return;
    try {
      const current = readVisit(now);
      if (current?.session !== pending.session || current.sent !== pending.sent) return;
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...current, sent: now }));
      void native.send(pending.session).catch(() => {});
    } catch { /* Never restart networking from a lost storage context. */ }
  }
  function nativeReady() { readyRevision++; if (!pendingIdentity) retryNative(); }
  function identityChanged() {
    if (stopped || privacyOptOut() || !isTrafficPage(window.location.pathname) || navigator.onLine === false) return;
    clearPending();
    if (!foreground()) { pendingIdentity = Date.now(); return; }
    pendingIdentity = 0;
    window.clearTimeout(timer);
    timer = undefined;
    lastActivity = Date.now();
    requestPulse(true);
  }
  function interact(event?: Event) {
    if (event?.isTrusted === false || !foreground()) return;
    lastActivity = Date.now();
    schedule(START_DELAY);
  }
  function pause() {
    lastActivity = 0;
    window.clearTimeout(timer);
    timer = undefined;
  }
  function visibility() {
    if (!foreground()) { pause(); return; }
    const elapsed = Date.now() - pendingIdentity;
    if (pendingIdentity && elapsed >= 0 && elapsed < ACTIVE_WINDOW) { identityChanged(); return; }
    pendingIdentity = 0;
    retryNative();
    interact();
  }
  function suspend() { suspended = true; pause(); }
  function resume() { suspended = false; visibility(); }
  function nativeForeground() { readyRevision++; resume(); }
  function offline() { pendingIdentity = 0; clearPending(); pause(); }
  function reconnect() {
    if (foreground() && lastActivity && Date.now() - lastActivity < ACTIVE_WINDOW) schedule(START_DELAY);
  }
  const events = ["pointerdown", "keydown", "touchstart", "wheel", "click"] as const;
  for (const event of events) window.addEventListener(event, interact, { capture: true, passive: true });
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("pagehide", suspend);
  window.addEventListener("pageshow", resume);
  window.addEventListener("reylumi:background", suspend);
  window.addEventListener("reylumi:foreground", nativeForeground);
  window.addEventListener("reylumi:app-local-ready", nativeReady);
  window.addEventListener("reylumi:app-local-return-visible", resume);
  window.addEventListener("online", reconnect);
  window.addEventListener("offline", offline);
  const stopObserving = observeTrafficIdentityChange(identityChanged);
  visibility();
  return () => {
    stopped = true;
    stopObserving();
    clearPending();
    pause();
    window.clearTimeout(expiry);
    for (const event of events) window.removeEventListener(event, interact, true);
    document.removeEventListener("visibilitychange", visibility);
    window.removeEventListener("pagehide", suspend);
    window.removeEventListener("pageshow", resume);
    window.removeEventListener("reylumi:background", suspend);
    window.removeEventListener("reylumi:foreground", nativeForeground);
    window.removeEventListener("reylumi:app-local-ready", nativeReady);
    window.removeEventListener("reylumi:app-local-return-visible", resume);
    window.removeEventListener("online", reconnect);
    window.removeEventListener("offline", offline);
  };
}
