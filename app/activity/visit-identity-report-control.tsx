"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import type { VisitIdentityRecordKind, VisitIdentityReport } from "@/lib/visit-identity-report";
import { visitIdentityReportMessage } from "@/lib/visit-identity-report";
import { loadVisitIdentityReportAction, reportVisitIdentityAction } from "./visit-identity-report-actions";

export function VisitIdentityReportControl({ kind, recordId, onChanged }: {
  kind: VisitIdentityRecordKind;
  recordId: string;
  onChanged?: () => void;
}) {
  return <VisitIdentityReportSession key={`${kind}:${recordId}`} kind={kind} recordId={recordId} onChanged={onChanged} />;
}

function VisitIdentityReportSession({ kind, recordId, onChanged }: {
  kind: VisitIdentityRecordKind;
  recordId: string;
  onChanged?: () => void;
}) {
  const [report, setReport] = useState<VisitIdentityReport | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const [readError, setReadError] = useState("");
  const [readRetry, setReadRetry] = useState(0);
  const [readPending, setReadPending] = useState(true);
  const [pending, startTransition] = useTransition();
  const request = useRef<string | null>(null);
  const submitting = useRef(false);
  const mounted = useRef(true);
  const version = useRef(0);
  useEffect(() => {
    mounted.current = true;
    let active = true;
    const readVersion = version.current;
    void loadVisitIdentityReportAction({ kind, recordId }).then(result => {
      if (!active || readVersion !== version.current) return;
      if (result.error === null) { setReport(result.report); setReadError(""); }
      else setReadError(result.error);
    }).catch(() => { if (active && readVersion === version.current) setReadError("Your report could not be loaded. Please try again."); })
      .finally(() => { if (active && readVersion === version.current) setReadPending(false); });
    return () => { active = false; mounted.current = false; };
  }, [kind, recordId, readRetry]);

  function submit() {
    if (submitting.current) return;
    submitting.current = true;
    request.current ??= crypto.randomUUID();
    setError("");
    startTransition(async () => {
      try {
        const result = await reportVisitIdentityAction({ kind, recordId, requestId: request.current! });
        if (!mounted.current) return;
        if (result.error !== null) { setError(result.error); return; }
        version.current += 1;
        setReport(result.report);
        setReadError("");
        setReadPending(false);
        setConfirming(false);
        request.current = null;
        onChanged?.();
      } catch {
        if (mounted.current) setError("Your report could not be saved. Please try again.");
      } finally {
        submitting.current = false;
      }
    });
  }

  return <section className="min-w-0 border-t border-border-subtle pt-3 text-xs [overflow-wrap:anywhere]" aria-label="Visit identity report">
    {readPending ? <p role="status">Loading report…</p> : null}
    {readError ? <div role="alert"><p>{readError}</p><button type="button" className="min-h-11 text-brand-teal" onClick={() => { setReadPending(true); setReadRetry(value => value + 1); }}>Try again</button></div> : null}
    {report ? <div className="rounded-lg bg-surface-muted px-3 py-2" role="status">
      <p className="font-semibold">Report saved</p>
      <p className="mt-1 leading-5 text-text-secondary">{visitIdentityReportMessage(report.status)}</p>
    </div> : null}
    {confirming ? <div className="grid gap-2">
      <p className="font-semibold">{kind === "booking" ? "Report this appointment?" : "Report this visit?"}</p>
      <p className="leading-5 text-text-secondary">If this visit matches your verified number, check-in here will ask for confirmation next time.</p>
      <div className="flex items-center gap-4">
        <button type="button" className="min-h-11 rounded-lg bg-brand-orange px-4 font-semibold text-white disabled:opacity-50" disabled={pending} onClick={submit}>{pending ? "Saving…" : kind === "booking" ? "Report appointment" : "Report visit"}</button>
        <button type="button" className="min-h-11 text-text-secondary" disabled={pending} onClick={() => { setConfirming(false); setError(""); }}>Cancel</button>
      </div>
    </div> : !readPending && !readError && report?.status !== "pending_name_check" ? <button type="button" className="mr-3 min-h-11 text-left font-semibold text-brand-teal" onClick={() => { setConfirming(true); setError(""); }}>{report ? kind === "booking" ? "Report this appointment again" : "Report this visit again" : kind === "booking" ? "This isn’t my appointment" : "I didn’t visit this salon"}</button> : null}
    {error ? <p className="mt-2 text-red-700" role="alert">{error}</p> : null}
  </section>;
}
