"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePortableGlassEligible } from "@/components/portable-glass-theme";
import { WorkspaceNavigationIcon } from "@/components/workspace-navigation-icon";
import { useWorkspaceTranslation, WorkspaceText } from "@/components/workspace-language";
import { useNativeDialogNavigation, useTransientOverlay } from "@/components/overlay-dismissal";
import { dialogOutsideClick, dialogOutsidePointerDown } from "@/lib/dialog-outside-dismiss";
import { PortableAppearanceSettings } from "@/app/pos/portable/portable-appearance-settings";

/** Local visual preferences only: no pairing, identity, payment or salon access. */
export function CustomerAppearanceButton() {
  const active = usePortableGlassEligible();
  const t = useWorkspaceTranslation();
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useTransientOverlay(() => setOpen(false), open);
  useNativeDialogNavigation(dialog);
  useEffect(() => { if (active && open) dialog.current?.showModal(); }, [active, open]);
  if (!active) return null;
  return <>
    <div className="customer-glass-appearance"><button type="button" aria-label={t("Appearance")} onClick={() => setOpen(true)}><WorkspaceNavigationIcon name="gear" className="h-5 w-5" /></button></div>
    {open && createPortal(<dialog ref={dialog} className="customer-glass-appearance-dialog" aria-label={t("Appearance")} onClose={() => setOpen(false)} onPointerDown={dialogOutsidePointerDown} onClick={dialogOutsideClick}>
      <header className="mb-4 flex items-center justify-between gap-4"><h2 className="text-lg font-semibold"><WorkspaceText text="Appearance" /></h2><button type="button" className="min-h-11 min-w-11 rounded-lg border" aria-label={t("Close settings")} onClick={() => dialog.current?.close()}>×</button></header>
      <PortableAppearanceSettings />
    </dialog>, document.body)}
  </>;
}
