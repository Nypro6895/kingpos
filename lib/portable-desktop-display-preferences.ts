"use client";
import { desktopDevice } from "./portable-device-storage";

const preferences = [
  ["kingpos:device:customer-display:v1", "kingpos:customer-display-preferences"],
  ["kingpos:device:promotion-images:v1", "kingpos:device:promotion-images-changed"],
  ["kingpos:customer-checkin-services:v1", "kingpos:customer-checkin-services-changed"],
  ["kingpos:display-appearance-changed", "kingpos:display-appearance-changed"],
] as const;
/** Preserve the existing shared display settings across Windows' deliberately
 * isolated Customer cookie partition. Only these public display keys cross. */
export function connectDesktopDisplayPreferences(role: "staff" | "customer") {
  const bridge = role === "staff" ? desktopDevice()?.display : window.kingposDisplay;
  if (!bridge?.preferences || !bridge.setPreferences || !bridge.onPreferences) return () => {};
  let active = true, applying = false;
  const apply = (values: Record<string, string | null>) => {
    applying = true;
    try { for (const [key, event] of preferences) if (Object.hasOwn(values, key) && localStorage.getItem(key) !== values[key]) {
      if (values[key] === null) localStorage.removeItem(key); else localStorage.setItem(key, values[key]);
      window.dispatchEvent(new Event(event));
    } } finally { applying = false; }
  };
  const publish = () => {
    if (applying) return;
    try { void bridge.setPreferences!(Object.fromEntries(preferences.map(([key]) => [key, localStorage.getItem(key)]))).catch(() => {}); } catch { /* The original device setting remains available locally. */ }
  };
  const unsubscribe = bridge.onPreferences(values => { if (active) apply(values); });
  if (role === "staff") publish();
  else void bridge.preferences().then(values => { if (active) apply(values); }).catch(() => {});
  for (const [, event] of preferences) window.addEventListener(event, publish);
  return () => { active = false; unsubscribe(); for (const [, event] of preferences) window.removeEventListener(event, publish); };
}
