"use client";

import { useState } from "react";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { savePortableGlassPreferences, usePortableGlassPreferences } from "@/components/portable-glass-theme";
import { PORTABLE_WALLPAPERS, type PortableGlassPreferences, type PortableWallpaper } from "@/lib/portable-glass";

export function PortableAppearanceSettings() {
  const t = useWorkspaceTranslation();
  const preferences = usePortableGlassPreferences();
  const [error, setError] = useState(false);
  function save(patch: Partial<PortableGlassPreferences>) {
    try { savePortableGlassPreferences({ ...preferences, ...patch }); setError(false); } catch { setError(true); }
  }
  function wallpaperPicker(selected: PortableWallpaper, field: "wallpaper" | "customerWallpaper") {
    return <div className="portable-wallpapers" role="group" aria-label={t(field === "wallpaper" ? "Portable background" : "Customer display background")}>
      {PORTABLE_WALLPAPERS.map(item => <button type="button" key={item.id} aria-pressed={selected === item.id} onClick={() => save({ [field]: item.id })}>
        <span style={{ backgroundImage: `url(${JSON.stringify(item.image)})` }} aria-hidden="true" /><span>{item.name}</span>
      </button>)}
    </div>;
  }
  return <section className="portable-appearance-settings" aria-label={t("Appearance")}>
    <h3><WorkspaceText text="Background & glass" /></h3>
    {wallpaperPicker(preferences.wallpaper, "wallpaper")}
    <label className="device-list-row"><span><WorkspaceText text="Glass clarity" /></span><select aria-label={t("Glass clarity")} value={preferences.clarity} onChange={event => save({ clarity: event.target.value === "readable" ? "readable" : "balanced" })}>
      <option value="balanced">{t("Balanced")}</option><option value="readable">{t("More readable")}</option>
    </select></label>
    <label className="device-list-row"><span><WorkspaceText text="Match customer display background" /></span><input aria-label={t("Match customer display background")} type="checkbox" checked={preferences.customerMatch} onChange={event => save({ customerMatch: event.target.checked })} /></label>
    {!preferences.customerMatch && wallpaperPicker(preferences.customerWallpaper, "customerWallpaper")}
    <p className="device-local-caption"><WorkspaceText text="Saved on this device. A customer display on another device has its own appearance settings." /></p>
    {error && <p role="alert"><WorkspaceText text="Unable to save this device setting. Please try again." /></p>}
  </section>;
}
