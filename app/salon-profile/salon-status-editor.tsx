"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { loadProfileOperatingHours, saveProfileStatusOverride } from "./operating-hours-actions";
import type { SalonOperatingHoursSettings, SalonStatusOverride } from "@/types/salon-operating-status";
import { addLocalDays, getZonedLocalParts } from "@/lib/salon-operating-status-core";
import { isSalonStatusDate, validateStatusOverride } from "@/lib/salon-status-override";
import { SalonStatusCalendar } from "./salon-status-calendar";
import "@/app/settings/settings-controls.css";
import "./salon-status-editor.css";

type StatusEditorProps = { salonId: string; onHours: () => void };
export function SalonStatusEditor(props: StatusEditorProps) {
  // Never carry an editable draft/permission from one salon into another.
  return <SalonStatusEditorContent key={props.salonId} {...props}/>;
}
function SalonStatusEditorContent({ salonId, onHours }: StatusEditorProps) {
  const router = useRouter(), t = useWorkspaceTranslation();
  const savingRef = useRef(false);
  const [settings, setSettings] = useState<SalonOperatingHoursSettings | null>(null);
  const [allowed, setAllowed] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const [mode, setMode] = useState<"open" | "closed">("closed");
  const [startsNow, setStartsNow] = useState(true);
  const [startsOn, setStartsOn] = useState(""), [reopensOn, setReopensOn] = useState("");
  const [phase, setPhase] = useState<"start" | "end">("end"), [month, setMonth] = useState("");
  const [retry, setRetry] = useState(0);
  const applySettings = useCallback((current: SalonOperatingHoursSettings, canManage: boolean) => {
    const today = getZonedLocalParts(new Date(), current.timeZone).date;
    const override = current.override && (!current.override.reopensOn || current.override.reopensOn > today) ? current.override : null;
    setSettings(current); setAllowed(canManage); setMode(override?.mode ?? "closed");
    const start = override && override.startsOn > today ? override.startsOn : today;
    setStartsNow(start === today); setStartsOn(start); setMonth(start.slice(0, 7)); setReopensOn(override?.reopensOn ?? ""); setPhase("end");
  }, []);
  useEffect(() => {
    let active = true;
    loadProfileOperatingHours(salonId).then(result => {
      if (!active) return;
      if (result.error) setMessage(result.error);
      if (result.settings && !result.error) applySettings(result.settings, result.canManage);
    }).catch(() => { if (active) setMessage("Could not load salon status. Please try again."); });
    return () => { active = false; };
  }, [salonId, retry, applySettings]);
  if (!settings) return <div role="status"><WorkspaceText text={message || "Loading salon status…"}/>{message ? <button type="button" className="settings-button" onClick={() => { setMessage(""); setRetry(value => value + 1); }}><WorkspaceText text="Retry"/></button> : null}</div>;
  const today = getZonedLocalParts(new Date(), settings.timeZone).date;
  const override = settings.override && (!settings.override.reopensOn || settings.override.reopensOn > today) ? settings.override : null;
  function selectDate(date: string) {
    setMessage(""); setMonth(date.slice(0, 7));
    if (phase === "start" || date <= startsOn) {
      setStartsNow(date === today); setStartsOn(date); setReopensOn(""); setPhase("end");
    } else { setReopensOn(date); }
  }
  async function save(input: SalonStatusOverride | null) {
    if (!allowed || savingRef.current) return;
    const currentDate = getZonedLocalParts(new Date(), settings!.timeZone).date;
    // "Now" stays current even if a popup remains open across salon-local midnight.
    const value = input && startsNow ? { ...input, startsOn: currentDate } : input;
    try {
      validateStatusOverride(value, currentDate);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save salon status."); return; }
    savingRef.current = true; setBusy(true); setMessage("");
    let saved = false;
    try {
      const result = await saveProfileStatusOverride(salonId, value);
      if (result.ok) {
        saved = true;
        const refreshed = await loadProfileOperatingHours(salonId);
        if (refreshed.settings && !refreshed.error) { applySettings(refreshed.settings, refreshed.canManage); setMessage("Salon status saved."); }
        else { setSettings(null); setAllowed(false); setMessage("Salon status saved. Reload to refresh its status."); }
        router.refresh();
      }
      else setMessage(result.error ?? "Could not save salon status.");
    } catch {
      if (saved) { setSettings(null); setAllowed(false); setMessage("Salon status saved. Reload to refresh its status."); }
      else setMessage("Could not save salon status. Please try again.");
    }
    finally { savingRef.current = false; setBusy(false); }
  }
  const dateText = (date: string) => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
  const actionLabel = startsOn === today ? mode === "closed" ? "Close now" : "Open now" : mode === "closed" ? "Save closure" : "Save opening";
  return <form className="salon-status-editor" onSubmit={event => { event.preventDefault(); void save({ mode, startsOn, reopensOn: reopensOn || null }); }}>
    <div className="salon-status-current"><span className="salon-status-dot" data-open={settings.status.isOpen}/><strong><WorkspaceText text={settings.status.label}/></strong><small><WorkspaceText text={override ? "Manual override" : "Following opening hours"}/></small></div>
    {override ? <p className="salon-status-notice"><WorkspaceText text={override.mode === "closed" ? "Closure scheduled from" : "Manual opening from"}/> {dateText(override.startsOn)} · {override.reopensOn ? dateText(override.reopensOn) : <WorkspaceText text="Until changed manually"/>}</p> : null}
    <fieldset disabled={busy || !allowed}>
      <div className="salon-status-mode" role="group" aria-label={t("Salon status")}>
        {([ ["closed", "Close"], ["open", "Open"] ] as const).map(([value, label]) => <button type="button" key={value} aria-pressed={mode === value} onClick={() => { setMode(value); setMessage(""); }}><WorkspaceText text={label}/></button>)}
      </div>
      <div className="salon-status-range">
        <button type="button" aria-pressed={phase === "start"} onClick={() => { setPhase("start"); setMonth(startsOn.slice(0, 7)); }}>
          <span><WorkspaceText text={mode === "closed" ? "Close from" : "Open from"}/></span><strong>{startsOn === today ? <WorkspaceText text="Now"/> : dateText(startsOn)}</strong><small><WorkspaceText text="Change date"/></small>
        </button>
        <button type="button" aria-pressed={phase === "end"} onClick={() => { setPhase("end"); setMonth((reopensOn || startsOn).slice(0, 7)); }}>
          <span><WorkspaceText text="Resume regular hours"/></span><strong>{reopensOn ? dateText(reopensOn) : <WorkspaceText text="Choose date"/>}</strong><small><WorkspaceText text={reopensOn ? "Change date" : "Or change manually"}/></small>
        </button>
      </div>
      <SalonStatusCalendar month={month} today={today} startsOn={startsOn} reopensOn={reopensOn} phase={phase} onMonth={setMonth} onSelect={selectDate}/>
      <div className="salon-status-options">
        <button type="button" className="salon-status-manual" aria-pressed={!reopensOn} onClick={() => { setReopensOn(""); setPhase("end"); setMessage(""); }}><span aria-hidden="true">{!reopensOn ? "✓" : "+"}</span><WorkspaceText text={mode === "closed" ? "Reopen manually" : "Keep open until changed manually"}/></button>
        {phase === "start" ? <button type="button" className="salon-status-now" onClick={() => selectDate(today)}><WorkspaceText text="Now"/></button> : null}
      <details className="salon-status-type-dates"><summary><WorkspaceText text="Type dates"/></summary><div>
        <label><WorkspaceText text="From date"/><input className="settings-input" type="date" required min={today} max="9999-12-31" value={startsOn} onChange={event => { if (event.target.value) { if (!isSalonStatusDate(event.target.value) || event.target.value < today) { setMessage("Choose today or a future start date."); return; } setMessage(""); setStartsNow(event.target.value === today); setStartsOn(event.target.value); setMonth(event.target.value.slice(0, 7)); if (reopensOn && reopensOn <= event.target.value) setReopensOn(""); setPhase("end"); } }}/></label>
        <label><WorkspaceText text="Resume regular hours on"/><input className="settings-input" type="date" max="9999-12-31" min={addLocalDays(startsOn, 1)} value={reopensOn} onChange={event => { const date = event.target.value; if (date && (!isSalonStatusDate(date) || date <= startsOn)) { setMessage("Choose a reopening date after the closure starts."); return; } setMessage(""); setReopensOn(date); }}/></label>
      </div></details>
      </div>
      <div className="salon-status-save"><p aria-live="polite"><WorkspaceText text={reopensOn ? "Regular hours resume on" : mode === "closed" ? "Closed until you reopen manually" : "Open until you change it manually"}/>{reopensOn ? ` ${dateText(reopensOn)}` : ""}</p><button className="settings-button settings-primary-button" type="submit"><WorkspaceText text={busy ? "Saving…" : actionLabel}/></button></div>
    </fieldset>
    {message ? <p role="status" aria-live="polite"><WorkspaceText text={message}/></p> : null}
    {!allowed ? <p role="status"><WorkspaceText text="Editing requires salon settings permission."/></p> : null}
    <div className="salon-status-footer"><button type="button" disabled={busy || !allowed} onClick={() => void save(null)}><WorkspaceText text="Resume regular hours"/></button><button type="button" disabled={busy} onClick={onHours}><WorkspaceText text="Hour setting"/><span aria-hidden="true"> ↗</span></button></div>
  </form>;
}
