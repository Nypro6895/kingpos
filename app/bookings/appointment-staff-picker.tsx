"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useOverlayPortalHost } from "@/components/overlay-dismissal";
import { useDialogViewport } from "@/components/use-dialog-viewport";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { bookingHintStaff } from "@/lib/booking-slot-hints";
import { searchTextMatches } from "@/lib/search-normalization";
import type { BookingWorkspaceItem, BookingWorkspaceOptions } from "@/lib/bookings";
import styles from "./appointment-detail.module.css";

type Props = {
  line: BookingWorkspaceItem["lines"][number];
  options: BookingWorkspaceOptions;
  salonId: string;
  date: string;
  selectedStaffId: string | null;
  onSelect: (staffId: string | null) => void;
  onClose: () => void;
};

/** Chooses an existing salon professional for one saved service; never creates staff or saves a booking. */
export function AppointmentStaffPicker({ line, options, salonId, date, selectedStaffId, onSelect, onClose }: Props) {
  const translate = useWorkspaceTranslation();
  const host = useOverlayPortalHost();
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const close = useRef(onClose);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const id = useId();
  useDialogViewport(dialog, Boolean(host), "sheet");
  useLayoutEffect(() => { close.current = onClose; });
  useLayoutEffect(() => {
    if (!host || !dialog.current) return;
    const node = dialog.current;
    const opener = document.activeElement;
    const reset = () => close.current();
    const events = ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:experience-scope-changed"];
    events.forEach(name => window.addEventListener(name, reset));
    node.showModal(); search.current?.focus();
    return () => {
      events.forEach(name => window.removeEventListener(name, reset));
      node.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [host]);
  const eligible = line.service_id && line.line_type !== "custom"
    ? bookingHintStaff(options, line.service_id, date).filter(staff => staff.salon_id === salonId)
    : options.staff.filter(staff => staff.is_active && staff.salon_id === salonId);
  const choices = eligible.map(staff => ({ id: staff.id as string | null, name: staff.display_name, disabled: false }));
  if (selectedStaffId && !choices.some(staff => staff.id === selectedStaffId)) {
    choices.unshift({ id: selectedStaffId, name: options.staff.find(staff => staff.id === selectedStaffId)?.display_name || line.assignedStaffName || translate("Current staff"), disabled: true });
  }
  choices.push({ id: null, name: translate("Unassigned"), disabled: false });
  const matches = choices.filter(staff => searchTextMatches([staff.name], query));
  const activeChoice = matches[activeIndex];
  function move(direction: number) {
    if (!matches.length) return;
    let next = activeIndex;
    for (let count = 0; count < matches.length; count++) {
      next = (next + direction + matches.length) % matches.length;
      if (!matches[next].disabled) break;
    }
    setActiveIndex(next);
    dialog.current?.querySelector<HTMLElement>(`[data-staff-choice-index="${next}"]`)?.scrollIntoView({ block: "nearest" });
  }
  if (!host) return null;
  return createPortal(<dialog ref={dialog} className={styles.staffPickerDialog} aria-labelledby={`${id}-heading`}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onKeyDown={event => { event.stopPropagation(); if (event.key === "Escape") { event.preventDefault(); onClose(); } }}
    onClick={event => { if (event.target === event.currentTarget) { const bounds = event.currentTarget.getBoundingClientRect(); if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose(); } }}>
    <header className={styles.staffPickerHeader}><button type="button" onClick={onClose}><WorkspaceText text="Cancel" /></button><h2 id={`${id}-heading`}><WorkspaceText text="Choose staff" /></h2><span /></header>
    <p className={styles.staffPickerService}>{line.service_name_snapshot}</p>
    <input ref={search} className={styles.staffPickerSearch} type="search" role="combobox" aria-label={translate("Search staff")} placeholder={translate("Search staff")} autoComplete="off"
      aria-controls={`${id}-list`} aria-expanded="true" aria-autocomplete="list" aria-activedescendant={activeChoice ? `${id}-option-${activeIndex}` : undefined}
      value={query} onChange={event => { setQuery(event.target.value); setActiveIndex(0); }}
      onKeyDown={event => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); move(event.key === "ArrowDown" ? 1 : -1); }
        if (event.key === "Enter") { event.preventDefault(); if (activeChoice && !activeChoice.disabled) onSelect(activeChoice.id); }
      }} />
    <div id={`${id}-list`} role="listbox" aria-label={translate("Staff")} className={styles.staffPickerList}>
      {matches.map((staff, index) => <button key={staff.id ?? "unassigned"} id={`${id}-option-${index}`} type="button" role="option" aria-selected={staff.id === selectedStaffId} disabled={staff.disabled}
        data-staff-choice-index={index} data-active={index === activeIndex || undefined} onClick={() => onSelect(staff.id)}><span>{staff.name}</span>{staff.id === selectedStaffId ? <span aria-hidden="true">✓</span> : null}</button>)}
    </div>
    {!matches.length ? <p className={styles.staffPickerEmpty} role="status"><WorkspaceText text="No matching staff" /></p> : null}
  </dialog>, host);
}
