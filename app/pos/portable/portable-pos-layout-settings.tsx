"use client";

import { useState, useSyncExternalStore } from "react";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { desktopDevice, nativePortableDevice } from "@/lib/portable-device-storage";
import { portableNativePlatform } from "@/lib/portable-native-platform";
import { savePortablePosLayoutPreferences, usePortablePosLayoutPreferences } from "@/lib/portable-pos-layout-preference";

const subscribeHost = () => () => {};
const serverHost = () => false;
function available() {
  if (desktopDevice()) return true;
  return !nativePortableDevice() && !portableNativePlatform(navigator.userAgent) &&
    window.location.protocol !== "reylumi-app:" && !window.__reylumiAppLocalTransport;
}

/** Presentation only. Packaged native POS keeps its existing settings. */
export function usePortablePosLayoutSettingsAvailable() {
  return useSyncExternalStore(subscribeHost, available, serverHost);
}

export function PortablePosLayoutSettings() {
  const t = useWorkspaceTranslation();
  const preferences = usePortablePosLayoutPreferences();
  const supported = usePortablePosLayoutSettingsAvailable();
  const [error, setError] = useState(false);
  function save(patch: Parameters<typeof savePortablePosLayoutPreferences>[0]) {
    try { savePortablePosLayoutPreferences(patch); setError(false); }
    catch { setError(true); }
  }
  if (!supported) return null;
  return <section className="device-setting-section" data-portable-pos-layout-settings>
    <label className="device-list-row"><span><WorkspaceText text="POS layout" /></span>
      <select aria-label={t("POS layout")} value={preferences.layout} onChange={event => save({ layout: event.target.value === "two" ? "two" : "current" })}>
        <option value="current">{t("Current")}</option><option value="two">{t("Two")}</option>
      </select>
    </label>
    {preferences.layout === "two" && <div className="device-list-row">
      <span id="portable-pos-categories-label"><WorkspaceText text="Show POS service categories" /></span>
      <button type="button" role="switch" className="device-add-ons-switch" aria-labelledby="portable-pos-categories-label" aria-checked={preferences.showCategories} onClick={() => save({ showCategories: !preferences.showCategories })}>
        <span aria-hidden="true" />{t(preferences.showCategories ? "On" : "Off")}
      </button>
    </div>}
    {preferences.layout === "two" && <p className="device-local-caption"><WorkspaceText text="Use a Bluetooth or USB keyboard for amounts. Search uses your device keyboard." /></p>}
    <p className="device-local-caption"><WorkspaceText text="Saved on this app or browser. Current is the default." /></p>
    {error && <p role="alert"><WorkspaceText text="Unable to save this device setting. Please try again." /></p>}
  </section>;
}
