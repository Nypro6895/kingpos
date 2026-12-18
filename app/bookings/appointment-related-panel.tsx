"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { dismissCompactFilters } from "@/components/compact-filters";
import { useExperienceScope } from "@/components/experience-scope";
import { useNativeDialogNavigation, useOverlayPortalHost, useTransientOverlay } from "@/components/overlay-dismissal";
import { useDialogViewport } from "@/components/use-dialog-viewport";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import styles from "./appointment-row-menu.module.css";

/** A local action panel stays outside the closed row menu and performs no reads. */
export function AppointmentRelatedPanel({ label, children }: { label: string; children: ReactNode }) {
  const translate = useWorkspaceTranslation(), host = useOverlayPortalHost();
  const scope = useExperienceScope()?.context.scope;
  const title = useId(), dialog = useRef<HTMLDialogElement>(null), opener = useRef<HTMLElement | null>(null);
  const [opened, setOpened] = useState<{ scope: string | undefined } | null>(null);
  const [previousScope, setPreviousScope] = useState(scope);
  if (previousScope !== scope) { setPreviousScope(scope); setOpened(null); }
  const visible = opened !== null && opened.scope === scope;
  const close = useCallback((restoreFocus = false) => {
    dialog.current?.close();
    setOpened(null);
    if (restoreFocus && opener.current?.isConnected && opener.current.getClientRects().length) opener.current.focus({ preventScroll: true });
    opener.current = null;
  }, []);
  useNativeDialogNavigation(dialog);
  useTransientOverlay(close, true, true);
  useDialogViewport(dialog, visible && Boolean(host), "sheet");
  useEffect(() => {
    const reset = () => close();
    const events = ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:experience-scope-changed", "reylumi:experience-access-changed", "reylumi:app-local-access-changed"];
    for (const event of events) window.addEventListener(event, reset);
    return () => { for (const event of events) window.removeEventListener(event, reset); };
  }, [close]);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!visible || !host || !element) return;
    element.showModal();
    return () => { if (element.open) element.close(); };
  }, [visible, host, scope]);
  return <>
    <button type="button" onClick={event => {
      event.stopPropagation();
      dismissCompactFilters(event.currentTarget, true);
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : event.currentTarget;
      setOpened({ scope });
    }}><WorkspaceText text={label} /></button>
    {host ? createPortal(<dialog key={scope ?? "unscoped"} ref={dialog} className={styles.prompt} aria-labelledby={title}
      onCancel={event => { event.preventDefault(); event.stopPropagation(); close(true); }}
      onClose={() => { if (!dialog.current?.open) setOpened(null); }}
      onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) { const bounds = event.currentTarget.getBoundingClientRect(); if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close(true); } }}
      onKeyDown={event => event.stopPropagation()}>
      <header><h2 id={title}><WorkspaceText text={label} /></h2><button type="button" aria-label={translate(`Close ${label}`)} onClick={() => close(true)}>×</button></header>
      {children}
    </dialog>, host) : null}
  </>;
}
