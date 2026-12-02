"use client";

export type PortableBenefitDomain = "rewards" | "gift";
export type PortableBenefitsChange = { domain: PortableBenefitDomain; visitId?: string; remote?: boolean };
export const PORTABLE_BENEFITS_CHANGED = "kingpos:benefits-changed";
const sender = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : Math.random().toString(36).slice(2);

function localBenefitsChannel(token?: string) {
  return token && token.length <= 256 && !token.startsWith("workstation:")
    ? `kingpos:benefits:v1:${token}` : null;
}

/** A refresh hint only; current server authorization and benefit rules still apply. */
export function notifyPortableBenefitsChanged(change: PortableBenefitsChange, token?: string) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(PORTABLE_BENEFITS_CHANGED, { detail: change }));
  const name = localBenefitsChannel(token);
  if (!name || change.remote || typeof BroadcastChannel === "undefined") return;
  let channel: BroadcastChannel | undefined;
  try {
    channel = new BroadcastChannel(name);
    // Same-PC display windows receive only a hint. They reload through their
    // existing authenticated APIs; no wallet, visit or receipt data is sent.
    channel.postMessage({ domain: change.domain, remote: true, sender });
  } catch { /* The authenticated refresh timer remains a fallback. */ }
  finally { channel?.close(); }
}
export function subscribePortableBenefitsChanged(receive: (change: PortableBenefitsChange) => void, token?: string) {
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<PortableBenefitsChange>).detail;
    if (detail && (detail.domain === "rewards" || detail.domain === "gift")) receive(detail);
  };
  window.addEventListener(PORTABLE_BENEFITS_CHANGED, listener);
  let channel: BroadcastChannel | undefined;
  const name = localBenefitsChannel(token);
  if (name && typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(name);
      channel.onmessage = ({ data }: MessageEvent<PortableBenefitsChange & { sender?: string }>) => {
        if (data?.remote === true && data.sender !== sender && (data.domain === "rewards" || data.domain === "gift")) receive({ domain: data.domain, remote: true });
      };
    } catch { /* The authenticated refresh timer remains a fallback. */ }
  }
  return () => { window.removeEventListener(PORTABLE_BENEFITS_CHANGED, listener); channel?.close(); };
}
