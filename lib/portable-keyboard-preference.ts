"use client";

import { useSyncExternalStore } from "react";
import { desktopDevice } from "./portable-device-storage";

// UI preference only. Electron persists localStorage in its existing device
// partition; do not put this in salon settings or the receipt vault.
export const PORTABLE_KEYBOARD_KEY = "kingpos:device-input:v1:supplemental-keyboard";
export type PortableKeyboardRole = "pos" | "customer";
export const CUSTOMER_KEYBOARD_KEY = "kingpos:device-input:v2:customer-keyboard";
const changed = "kingpos:device-input-changed";
let customerNativeValue: boolean | null = null;
let customerNativeRevision = 0;
function customerKeyboardBridge() {
  if (typeof window === "undefined") return undefined;
  const bridge = window.kingposDisplay?.keyboard ? window.kingposDisplay : desktopDevice()?.display;
  return bridge?.keyboard && bridge.setKeyboard && bridge.onKeyboard ? bridge : undefined;
}

export function windowsTouchHost() {
  return Boolean(desktopDevice() || typeof window !== "undefined" && "kingposDisplay" in window);
}
function read(role: PortableKeyboardRole) {
  if (role === "customer" && customerKeyboardBridge()) return customerNativeValue ?? true;
  try {
    const value = window.localStorage.getItem(role === "customer" ? CUSTOMER_KEYBOARD_KEY : PORTABLE_KEYBOARD_KEY);
    // Keep an explicit device choice during upgrades; a fresh Windows install
    // can type without Windows' touch keyboard, while browsers keep native input.
    return value === null ? windowsTouchHost() : value === "true";
  } catch { return windowsTouchHost(); }
}

function subscribe(listener: () => void) {
  let active = true;
  const bridge = customerKeyboardBridge();
  const readRevision = customerNativeRevision;
  const receive = (value: boolean | null) => {
    if (!active) return;
    customerNativeValue = value;
    customerNativeRevision++;
    listener();
  };
  const unlisten = bridge?.onKeyboard?.(receive);
  void bridge?.keyboard?.().then(value => {
    if (readRevision === customerNativeRevision) receive(value);
  }).catch(() => { /* Keep this screen's last confirmed preference. */ });
  const onStorage = (event: StorageEvent) => {
    if (event.key === PORTABLE_KEYBOARD_KEY || event.key === CUSTOMER_KEYBOARD_KEY || event.key === null) listener();
  };
  window.addEventListener(changed, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    active = false;
    unlisten?.();
    window.removeEventListener(changed, listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useSupplementalKeyboard(role: PortableKeyboardRole = "pos") {
  return useSyncExternalStore(subscribe, () => read(role), () => false);
}

export function setSupplementalKeyboard(enabled: boolean, role: PortableKeyboardRole = "pos") {
  const bridge = role === "customer" ? customerKeyboardBridge() : undefined;
  if (bridge?.setKeyboard) return bridge.setKeyboard(enabled).then(() => {
    customerNativeValue = enabled;
    customerNativeRevision++;
    window.dispatchEvent(new Event(changed));
  });
  // Let callers show a save error instead of pretending persistence succeeded.
  window.localStorage.setItem(role === "customer" ? CUSTOMER_KEYBOARD_KEY : PORTABLE_KEYBOARD_KEY, String(enabled));
  window.dispatchEvent(new Event(changed));
}
