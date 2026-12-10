"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { loadProfileOperatingHours, saveProfileStatusOverride } from "./operating-hours-actions";
import type { SalonOperatingHoursSettings, SalonStatusOverride } from "@/types/salon-operating-status";
import { getZonedLocalParts } from "@/lib/salon-operating-status-core";
import { validateStatusOverride } from "@/lib/salon-status-override";
import { SalonStatusCalendar } from "./salon-status-calendar";
import "@/app/settings/settings-controls.css";
import "./salon-status-editor.css";

type StatusEditorProps = { salonId: string; onHours: () => void; fromSettings?: boolean };
export function SalonStatusEditor(props: StatusEditorProps) {
  // Never carry an editable draft/permission from one salon into another.
  return <SalonStatusEditorContent key={props.salonId} {...props}/>;
}
function SalonStatusEditorContent({ salonId, onHours, fromSettings }: StatusEditorProps) {
  const router = useRouter(), t = useWorkspaceTranslation();
  const savingRef = useRef(false);
  const [settings, setSettings] = useState<SalonOperatingHoursSettings | null>(null);
  const [allowed, setAllowed] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const [editing, setEditing] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [manual, setManual] = useState(false);
  const [startsNow, setStartsNow] = useState(true);
  const [startsOn, setStartsOn] = useState(""), [reopensOn, setReopensOn] = useState("");
  const [phase, setPhase] = useState<"start" | "end">("end"), [month, setMonth] = useState("");
  const [retry, setRetry] = useState(0);
  const applySettings = useCallback((current: SalonOperatingHoursSettings, canManage: boolean) => {
    const today = getZonedLocalParts(new Date(), current.timeZone).date;
    const override = current.override && (!current.override.reopensOn || current.override.reopensOn > today) ? current.override : null;
    setSettings(current); setAllowed(canManage); setEditing(false); setCalendarOpen(false); setManual(Boolean(override && !override.reopensOn));
    const start = override && override.startsOn > today ? override.startsOn : today;
    setStartsNow(start === today); setStartsOn(start); setMonth(start.slice(0, 7)); setReopensOn(override?.reopensOn ?? ""); setPhase("end");
  }, []);
  useEffect(() => {
    let active = true;
    loadProfileOperatingHours(salonId, fromSettings).then(result => {
      if (!active) return;
      if (result.error) setMessage(result.error);
      if (result.settings && !result.error) applySettings(result.settings, result.canManage);
    }).catch(() => { if (active) setMessage("Could not load salon status. Please try again."); });
    return () => { active = false; };
  }, [salonId, retry, applySettings, fromSettings]);
  if (!settings) return <div role="status"><WorkspaceText text={message || "Loading salon status…"}/>{message ? <button type="button" className="settings-button" onClick={() => { setMessage(""); setRetry(value => value + 1); }}><WorkspaceText text="Retry"/></button> : null}</div>;
  const today = getZonedLocalParts(new Date(), settings.timeZone).date;
  const override = settings.override && (!settings.override.reopensOn || settings.override.reopensOn > today) ? settings.override : null;
  function selectDate(date: string) {
    setMessage(""); setMonth(date.slice(0, 7));
    if (phase === "start" || date <= startsOn) {
      setStartsNow(date === today); setStartsOn(date); setReopensOn(""); setManual(false); setPhase("end");
    } else { setReopensOn(date); setManual(false); }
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
      const result = await saveProfileStatusOverride(salonId, value, fromSettings);
      if (result.ok) {
        saved = true;
        const refreshed = await loadProfileOperatingHours(salonId, fromSettings);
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
  const dateText = (date: string) => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: date.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
  const actionLabel = startsNow ? "Close now" : "Save closure";
  const showSummary = Boolean(override && !editing);
  function openCalendar(next: "start" | "end") {
    setPhase(next); setMonth((next === "end" && reopensOn ? reopensOn : startsOn).slice(0, 7)); setCalendarOpen(true); setMessage("");
  }
  return <form className="salon-status-editor" onSubmit={event => {
    event.preventDefault();
    if (!manual && !reopensOn) { openCalendar("end"); setMessage("Choose a reopening date or select Reopen manually."); return; }
    void save({ mode: "closed", startsOn, reopensOn: manual ? null : reopensOn });
  }}>
    <fieldset disabled={busy || !allowed}>
      {showSummary && override ? <div className="salon-status-summary">
        <strong className="salon-status-badge" data-open={override.mode === "open"}>
          <WorkspaceText text={override.startsOn > today ? override.mode === "closed" ? "Closure scheduled" : "Opening scheduled" : override.mode === "closed" ? "Closed temporarily" : "Open temporarily"}/>
        </strong>
        <p><WorkspaceText text={override.startsOn > today ? "From" : "Since"}/> {dateText(override.startsOn)} · {override.reopensOn ? <><WorkspaceText text="Regular hours resume"/> {dateText(override.reopensOn)}</> : <WorkspaceText text={override.mode === "closed" ? "Until manually reopened" : "Until changed manually"}/>}</p>
        <button className="salon-status-primary" type="button" onClick={() => void save(null)}><WorkspaceText text={busy ? "Saving…" : "Return to regular hours"}/></button>
        <button className="salon-status-text" type="button" onClick={() => { setEditing(true); setMessage(""); }}><WorkspaceText text="Edit closure"/></button>
      </div> : <>
        <div className="salon-status-range" data-expanded={calendarOpen}>
          <button type="button" aria-label={t("From date")} aria-pressed={calendarOpen && phase === "start"} onClick={() => openCalendar("start")}>
            <span><WorkspaceText text="From"/></span><strong>{startsNow ? <WorkspaceText text="Now"/> : dateText(startsOn)}</strong>
          </button>
          <button type="button" aria-label={t("Reopen date")} aria-pressed={calendarOpen && phase === "end"} onClick={() => openCalendar("end")}>
            <span><WorkspaceText text="Reopen"/></span><strong>{manual ? <WorkspaceText text="Manually"/> : reopensOn ? dateText(reopensOn) : <WorkspaceText text="Choose date"/>}</strong>
          </button>
        </div>
        {calendarOpen ? <>
          {phase === "start" ? <button type="button" className="salon-status-now salon-status-text" onClick={() => { selectDate(today); }}><WorkspaceText text="Now"/></button> : null}
          <SalonStatusCalendar month={month} today={today} startsOn={startsOn} reopensOn={manual ? "" : reopensOn} phase={phase} onMonth={setMonth} onSelect={selectDate}/>
        </> : null}
        <label className="salon-status-manual"><input type="checkbox" checked={manual} onChange={event => {
          setManual(event.target.checked); setMessage("");
          if (event.target.checked) { setReopensOn(""); setCalendarOpen(false); }
          else openCalendar("end");
        }}/><WorkspaceText text="Reopen manually"/></label>
        <button className="salon-status-primary" type="submit"><WorkspaceText text={busy ? "Saving…" : actionLabel}/></button>
        {override ? <button className="salon-status-text" type="button" onClick={() => { applySettings(settings, allowed); setMessage(""); }}><WorkspaceText text="Cancel"/></button> : null}
      </>}
    </fieldset>
    {message ? <p role="status" aria-live="polite"><WorkspaceText text={message}/></p> : null}
    {!allowed ? <p role="status"><WorkspaceText text="Editing requires salon settings permission."/></p> : null}
    <div className="salon-status-footer"><button type="button" disabled={busy} onClick={onHours}><WorkspaceText text="Operation hours"/></button></div>
  </form>;
}
