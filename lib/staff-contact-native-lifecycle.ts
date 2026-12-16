"use client";

type Lifecycle = "background" | "foreground";
type NativeBridgeWindow = Window & { webkit?: { messageHandlers?: { reylumi?: { postMessage(message: unknown): void } } } };
const listeners = new Set<(lifecycle: Lifecycle) => void>();
let backgrounded = false;
let pendingToken: string | undefined;
let firstFrame: number | undefined, secondFrame: number | undefined;
const validToken = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export function nativeStaffContactsBackgrounded() { return backgrounded; }
export function subscribeStaffContactNativeLifecycle(listener: (lifecycle: Lifecycle) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function cancelFrames() {
  if (firstFrame !== undefined) cancelAnimationFrame(firstFrame);
  if (secondFrame !== undefined) cancelAnimationFrame(secondFrame);
  firstFrame = secondFrame = undefined;
}
function acknowledgeAfterPaint() {
  cancelFrames();
  const token = pendingToken;
  if (!token || backgrounded || document.visibilityState !== "visible") return;
  firstFrame = requestAnimationFrame(() => {
    firstFrame = undefined;
    secondFrame = requestAnimationFrame(() => {
      secondFrame = undefined;
      if (pendingToken !== token || backgrounded || document.visibilityState !== "visible") return;
      try {
        // Native keeps the Staff cover until this document's withdrawn DOM has
        // committed. This token grants no contact access and is not persisted.
        (window as NativeBridgeWindow).webkit?.messageHandlers?.reylumi?.postMessage({ action: "staff-contact-privacy-ready", token });
        pendingToken = undefined;
      } catch { /* A missing/older bridge never grants contact authorization. */ }
    });
  });
}

// Install before retained pages mount, including documents with no active Staff
// provider. A store hidden by Activity must not miss the native resume boundary.
if (typeof window !== "undefined") {
  window.addEventListener("reylumi:background", () => {
    backgrounded = true; pendingToken = undefined; cancelFrames();
    for (const listener of listeners) listener("background");
  });
  window.addEventListener("reylumi:foreground", event => {
    backgrounded = false;
    // Every active policy withdraws synchronously before an ACK can be queued.
    for (const listener of listeners) listener("foreground");
    const token = (event as CustomEvent<{ privacyToken?: unknown }>).detail?.privacyToken;
    pendingToken = validToken(token) ? token : undefined;
    acknowledgeAfterPaint();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") cancelFrames();
    else if (pendingToken) acknowledgeAfterPaint();
  });
}
