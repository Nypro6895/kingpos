"use client";
import { WorkspaceText } from "@/components/workspace-language";
import { CompactFilters, dismissCompactFilters } from "@/components/compact-filters";
import { prepareOwnerBookAgain, type OwnerRepeatPrefill } from "@/lib/owner-booking-shortcuts";
import type { BookingWorkspaceItem, BookingWorkspaceOptions } from "@/lib/bookings";
import styles from "./owner-booking-shortcuts.module.css";

export function OwnerBookAgain({ booking, options, date, disabled, onRepeat }: {
  booking: BookingWorkspaceItem; options: BookingWorkspaceOptions; date: string; disabled?: boolean;
  onRepeat: (prefill: OwnerRepeatPrefill) => void;
}) {
  const repeat = prepareOwnerBookAgain(booking, options, date);
  return <div className={styles.repeat}>
    <button type="button" className={styles.repeatButton} disabled={disabled || !repeat.ok} onClick={() => { if (repeat.ok) onRepeat(repeat.prefill); }}><WorkspaceText text="Book again" /></button>
    <p className={styles.repeatNote} role={repeat.ok ? undefined : "status"}><WorkspaceText text={repeat.ok ? "Use these services for a new appointment. Choose a new date and time." : repeat.message} /></p>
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
