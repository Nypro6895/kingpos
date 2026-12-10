"use client";

import { useSyncExternalStore } from "react";

export type PortablePosLayoutPreferences = {
  layout: "current" | "two";
  showCategories: boolean;
};

export const PORTABLE_POS_LAYOUT_KEY = "reylumi:portable-pos-layout:v1";
export const PORTABLE_POS_LAYOUT_CHANGED = "reylumi:portable-pos-layout-changed";
export const DEFAULT_PORTABLE_POS_LAYOUT_PREFERENCES: Readonly<PortablePosLayoutPreferences> = Object.freeze({
  layout: "current",
  showCategories: true,
});

/** Device-local presentation only. Never contains an ID, session or ticket. */
export function normalizePortablePosLayoutPreferences(value: unknown): PortablePosLayoutPreferences {
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    layout: input.layout === "two" ? "two" : "current",
    showCategories: typeof input.showCategories === "boolean" ? input.showCategories : true,
  };
}

function parse(raw: string | null): PortablePosLayoutPreferences {
  try { return normalizePortablePosLayoutPreferences(JSON.parse(raw ?? "null")); }
  catch { return { ...DEFAULT_PORTABLE_POS_LAYOUT_PREFERENCES }; }
}

let cachedRaw: string | null | undefined;
let cached: Readonly<PortablePosLayoutPreferences> = DEFAULT_PORTABLE_POS_LAYOUT_PREFERENCES;
function read(): Readonly<PortablePosLayoutPreferences> {
  let raw: string | null;
  try { raw = window.localStorage.getItem(PORTABLE_POS_LAYOUT_KEY); }
  catch { return DEFAULT_PORTABLE_POS_LAYOUT_PREFERENCES; }
  if (raw !== cachedRaw) { cachedRaw = raw; cached = Object.freeze(parse(raw)); }
  return cached;
}

function subscribe(listener: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key === PORTABLE_POS_LAYOUT_KEY || event.key === null) listener();
  };
  window.addEventListener(PORTABLE_POS_LAYOUT_CHANGED, listener);
  window.addEventListener("storage", storage);
  return () => {
    window.removeEventListener(PORTABLE_POS_LAYOUT_CHANGED, listener);
    window.removeEventListener("storage", storage);
  };
}

export function usePortablePosLayoutPreferences(): Readonly<PortablePosLayoutPreferences> {
  return useSyncExternalStore(subscribe, read, () => DEFAULT_PORTABLE_POS_LAYOUT_PREFERENCES);
}

/** A failed write is reported by the caller; it never changes the live view. */
export function savePortablePosLayoutPreferences(patch: Partial<PortablePosLayoutPreferences>) {
  const previous = parse(window.localStorage.getItem(PORTABLE_POS_LAYOUT_KEY));
  const next = normalizePortablePosLayoutPreferences({ ...previous, ...patch });
  window.localStorage.setItem(PORTABLE_POS_LAYOUT_KEY, JSON.stringify(next));
  window.dispatchEvent(new Event(PORTABLE_POS_LAYOUT_CHANGED));
}
