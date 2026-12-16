"use client";

import { useState } from "react";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { setSupplementalKeyboard, useSupplementalKeyboard, type PortableKeyboardRole } from "@/lib/portable-keyboard-preference";

/** Local input preferences never grant POS or customer-screen authority. */
export function DeviceInputSettings({ role = "pos" }: { role?: PortableKeyboardRole }) {
  const t = useWorkspaceTranslation();
  const enabled = useSupplementalKeyboard(role);
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const label = role === "customer" ? "Customer keyboard" : "POS keyboard";
  return <div data-touch-keyboard="off">
    <div className="device-list-row"><span><WorkspaceText text={label} /></span>
      <button type="button" role="switch" aria-label={t(label)} aria-checked={enabled} disabled={saving} className="device-add-ons-switch" onClick={async () => {
        setSaving(true);
        try { await setSupplementalKeyboard(!enabled, role); setError(false); } catch { setError(true); } finally { setSaving(false); }
      }}><span aria-hidden="true" />{t(enabled ? "On" : "Off")}</button>
    </div>
    {error && <p role="alert"><WorkspaceText text="Unable to save this device setting. Please try again." /></p>}
  </div>;
}
