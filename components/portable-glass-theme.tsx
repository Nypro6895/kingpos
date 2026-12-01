"use client";

import { useEffect, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { iosPortableDevice } from "@/lib/portable-device-storage";
import { DEFAULT_PORTABLE_GLASS, normalizePortableGlass, portableGlassEligible, portableGlassWallpaper, PORTABLE_GLASS_CHANGED, PORTABLE_GLASS_KEY, type PortableGlassPreferences } from "@/lib/portable-glass";
import "./portable-glass.css";

const empty = () => "";
function rawPreference() { try { return localStorage.getItem(PORTABLE_GLASS_KEY) ?? ""; } catch { return ""; } }
function listen(callback: () => void) {
  const storage = (event: StorageEvent) => { if (event.key === PORTABLE_GLASS_KEY || event.key === null) callback(); };
  window.addEventListener("storage", storage);
  window.addEventListener(PORTABLE_GLASS_CHANGED, callback);
  return () => { window.removeEventListener("storage", storage); window.removeEventListener(PORTABLE_GLASS_CHANGED, callback); };
}
export function usePortableGlassPreferences() {
  const raw = useSyncExternalStore(listen, rawPreference, empty);
  try { return normalizePortableGlass(JSON.parse(raw)); } catch { return DEFAULT_PORTABLE_GLASS; }
}
export function savePortableGlassPreferences(value: PortableGlassPreferences) {
  localStorage.setItem(PORTABLE_GLASS_KEY, JSON.stringify(normalizePortableGlass(value)));
  window.dispatchEvent(new Event(PORTABLE_GLASS_CHANGED));
}
function eligible() { return portableGlassEligible(navigator.userAgent, window.innerWidth, Boolean(iosPortableDevice() || window.__reylumiAppLocalTransport)); }
function viewport(callback: () => void) { window.addEventListener("resize", callback); return () => window.removeEventListener("resize", callback); }
export function usePortableGlassEligible() {
  const pathname = usePathname();
  const device = useSyncExternalStore(viewport, eligible, () => false);
  return device && /^\/pos\/(?:portable|customer-display)(?:\/|$)/.test(pathname ?? "");
}

/** Document scope deliberately includes portals, native dialogs and nested pages.
 * Mounted only by Portable/customer routes; cleanup removes the skin on exit. */
export function PortableGlassTheme({ scope = "workspace" }: { scope?: "workspace" | "customer" }) {
  const active = usePortableGlassEligible();
  const preferences = usePortableGlassPreferences();
  const wallpaper = portableGlassWallpaper(preferences, scope);
  useEffect(() => {
    if (!active) return;
    const root = document.documentElement;
    root.dataset.portableGlass = scope;
    root.dataset.portableGlassClarity = preferences.clarity;
    root.style.setProperty("--pg-wallpaper", `url(${JSON.stringify(wallpaper.image)})`);
    return () => {
      delete root.dataset.portableGlass;
      delete root.dataset.portableGlassClarity;
      root.style.removeProperty("--pg-wallpaper");
    };
  }, [active, scope, preferences.clarity, wallpaper.image]);
  return null;
}
