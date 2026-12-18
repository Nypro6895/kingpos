"use client";
import { useId } from "react";
import { WorkspaceText } from "@/components/workspace-language";
import { CompactFilters, dismissCompactFilters } from "@/components/compact-filters";
import { prepareOwnerBookAgain, type OwnerRepeatPrefill } from "@/lib/owner-booking-shortcuts";
import type { BookingWorkspaceItem, BookingWorkspaceOptions } from "@/lib/bookings";
import styles from "./owner-booking-shortcuts.module.css";

export function OwnerBookAgain({ booking, options, date, disabled, compact = false, onRepeat }: {
  booking: BookingWorkspaceItem; options: BookingWorkspaceOptions; date: string; disabled?: boolean; compact?: boolean;
  onRepeat: (prefill: OwnerRepeatPrefill) => void;
}) {
  const repeat = prepareOwnerBookAgain(booking, options, date);
  const noteId = useId();
  const showNote = !compact || !repeat.ok;
  return <div className={compact ? `${styles.repeat} ${styles.repeatCompact}` : styles.repeat}>
    <button type="button" className={compact ? `${styles.repeatButton} ${styles.repeatButtonCompact}` : styles.repeatButton} disabled={disabled || !repeat.ok} aria-describedby={showNote ? noteId : undefined} onClick={() => { if (repeat.ok) onRepeat(repeat.prefill); }}><WorkspaceText text="Book again" /></button>
    {showNote ? <p id={noteId} className={styles.repeatNote} role={repeat.ok ? undefined : "status"}><WorkspaceText text={repeat.ok ? "Use these services for a new appointment. Choose a new date and time." : repeat.message} /></p> : null}
  </div>;
}

export function OwnerCalendarViewChoice({ staffView, onChange }: { staffView: boolean; onChange: (value: boolean) => void }) {
  return <CompactFilters label="Schedule view">
    <div className={styles.viewChoice}>
      <button type="button" aria-pressed={!staffView} onClick={event => { dismissCompactFilters(event.currentTarget); onChange(false); }}><WorkspaceText text="List" /></button>
      <button type="button" aria-pressed={staffView} onClick={event => { dismissCompactFilters(event.currentTarget); onChange(true); }}><WorkspaceText text="Day by professional" /></button>
    </div>
  </CompactFilters>;
}
