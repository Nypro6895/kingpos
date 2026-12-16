"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePortableGlassEligible } from "@/components/portable-glass-theme";
import { WorkspaceNavigationIcon } from "@/components/workspace-navigation-icon";
import { useWorkspaceTranslation, WorkspaceText } from "@/components/workspace-language";
import { useNativeDialogNavigation, useTransientOverlay } from "@/components/overlay-dismissal";
import { dialogOutsideClick, dialogOutsidePointerDown } from "@/lib/dialog-outside-dismiss";
import { PortableAppearanceSettings } from "@/app/pos/portable/portable-appearance-settings";
import { PortableOwnRoleExit, usePortableBrowserRole } from "@/app/pos/portable/portable-browser-pin-gate";
import { PortableDisplayModeSettings } from "@/app/pos/portable/portable-display-mode-settings";
import { DeviceInputSettings } from "@/app/pos/portable/keyboard-settings";

/** Local preferences and this browser's own role only; no Owner ID management. */
export function CustomerAppearanceButton({ pairedSession }: { pairedSession?: { label: string; status: string } } = {}) {
  const active = usePortableGlassEligible();
  const role = usePortableBrowserRole();
  const browserSession = Boolean(pairedSession && role?.role === "customer");
  const available = active || browserSession;
  const title = pairedSession ? "Settings" : "Appearance";
  const t = useWorkspaceTranslation();
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useTransientOverlay(() => setOpen(false), open);
  useNativeDialogNavigation(dialog);
  useEffect(() => { if (available && open) dialog.current?.showModal(); }, [available, open]);
  if (!available) return null;
  return <>
    <div className="customer-glass-appearance fixed bottom-2.5 left-2.5 z-40"><button type="button" className="grid min-h-11! min-w-11! place-items-center rounded-xl border border-zinc-200 bg-white/95 p-2 text-zinc-600 shadow" aria-label={t(title)} onClick={() => setOpen(true)}><WorkspaceNavigationIcon name="gear" className="h-5 w-5" /></button></div>
    {open && createPortal(<dialog ref={dialog} className="customer-glass-appearance-dialog fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[min(560px,calc(100dvw-2rem))] overflow-auto rounded-2xl border-0 bg-white p-6 text-zinc-950 shadow-xl" aria-label={t(title)} onClose={() => setOpen(false)} onPointerDown={dialogOutsidePointerDown} onClick={dialogOutsideClick}>
      <header className="mb-4 flex items-center justify-between gap-4"><h2 className="text-lg font-semibold"><WorkspaceText text={title} /></h2><button type="button" className="min-h-11! min-w-11! rounded-lg border" aria-label={t("Close settings")} onClick={() => dialog.current?.close()}>×</button></header>
      {pairedSession && <section className="mb-4 border-b border-zinc-200 pb-4" aria-label={t("Connection")}><p className="font-semibold">{pairedSession.label}</p><p className="text-sm text-zinc-600"><WorkspaceText text={pairedSession.status} /></p>
        {browserSession && <div className="mt-3 [&_.device-list-row]:flex [&_.device-list-row]:items-center [&_.device-list-row]:justify-between [&_.device-list-row]:gap-4 [&_.device-list-row]:border-b-0! [&_button]:min-h-11!"><PortableOwnRoleExit settingRow /></div>}
      </section>}
      {active && <PortableAppearanceSettings />}
      <DeviceInputSettings role="customer" />
      {pairedSession && <PortableDisplayModeSettings />}
    </dialog>, document.body)}
  </>;
}
