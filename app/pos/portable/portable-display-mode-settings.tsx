"use client";

import { useSyncExternalStore } from "react";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { readPortableFullscreenMode, subscribePortableFullscreenMode } from "@/lib/portable-fullscreen";

const serverMode = () => "unsupported" as const;

/** iPad uses its installed app presentation, without a DOM fullscreen request. */
export function PortableDisplayModeSettings() {
  const t = useWorkspaceTranslation();
  const mode = useSyncExternalStore(subscribePortableFullscreenMode, readPortableFullscreenMode, serverMode);
  if (mode !== "ios" && mode !== "standalone") return null;
  return <section className="device-setting-section" aria-label={t("Full view")} data-portable-display-mode-settings>
    <h3><WorkspaceText text="Full view" /></h3>
    {mode === "standalone" ? <p className="device-local-caption"><WorkspaceText text="Opened from Home Screen. Safari's toolbar is already hidden." /></p> : <>
      <p className="device-local-caption"><WorkspaceText text="On iPad and iPhone, open Reylumi POS from Home Screen for an app view without Safari's toolbar." /></p>
      <p className="device-local-caption"><WorkspaceText text="In Safari, tap Share, then Add to Home Screen. If Open as Web App is shown, turn it on. Open the new icon, then choose POS or Customer and sign in." /></p>
    </>}
  </section>;
}
