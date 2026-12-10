"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Sheet } from "@/app/my-place/place-ui";
import { WorkspaceText, useWorkspaceLocale, useWorkspaceTranslation } from "@/components/workspace-language";
import { issueStaffLinkCode, viewStaffLinkCode } from "./staff-link-code-actions";
import "./staff-link-code-dialog.css";

export type StaffLinkCodeTarget = {
  salonId: string;
  staffId: string;
  staffName: string;
  hasContact: boolean;
  request?: { id: string; expiresAt: string | null; expired: boolean };
};

type Receipt = { requestId: string; code: string; expiresAt: string };
type Stage = "confirm" | "loading" | "view" | "rotate" | "expired" | "unavailable";

export function StaffLinkCodeDialog({
  target,
  onClose,
  onEditContact,
  onIssued,
}: {
  target: StaffLinkCodeTarget;
  onClose: () => void;
  onEditContact?: () => void;
  onIssued?: (request: { id: string; expiresAt: string }) => void;
}) {
  const t = useWorkspaceTranslation();
  const locale = useWorkspaceLocale();
  const requestId = target.request?.id;
  const knownExpired = target.request?.expired === true;
  const [stage, setStage] = useState<Stage>(requestId ? knownExpired ? "expired" : "loading" : "confirm");
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [pending, startTransition] = useTransition();
  const writing = useRef(false);
  const codeText = useRef<HTMLSpanElement>(null);

  const applyReceipt = useCallback((value: Receipt) => {
    if (new Date(value.expiresAt).getTime() <= Date.now()) {
      setReceipt(null);
      setStage("expired");
    } else {
      setReceipt(value);
      setStage("view");
    }
  }, []);

  useEffect(() => {
    if (!requestId || knownExpired) return;
    let current = true;
    const id = requestId;
    async function load() {
      try {
        const result = await viewStaffLinkCode(target.salonId, id);
        if (!current) return;
        if (result.ok) applyReceipt(result.data);
        else if (result.reason === "expired") setStage("expired");
        else { setProblem(result.error); setStage("unavailable"); }
      } catch {
        if (current) {
          setProblem("Could not load the link code. Try again.");
          setStage("unavailable");
        }
      }
    }
    void load();
    return () => { current = false; };
  }, [applyReceipt, knownExpired, requestId, target.salonId]);

  useEffect(() => {
    if (!receipt) return;
    const timeout = window.setTimeout(() => {
      setReceipt(null);
      setCopyStatus("");
      setStage(previous => previous === "rotate" ? previous : "expired");
    }, Math.min(Math.max(0, new Date(receipt.expiresAt).getTime() - Date.now()), 2_147_483_647));
    return () => window.clearTimeout(timeout);
  }, [receipt]);

  useEffect(() => {
    const dismiss = () => onClose();
    const hideWhenBackgrounded = () => { if (document.hidden) dismiss(); };
    document.addEventListener("visibilitychange", hideWhenBackgrounded);
    window.addEventListener("reylumi:experience-reset", dismiss);
    window.addEventListener("reylumi:app-local-reset", dismiss);
    return () => {
      document.removeEventListener("visibilitychange", hideWhenBackgrounded);
      window.removeEventListener("reylumi:experience-reset", dismiss);
      window.removeEventListener("reylumi:app-local-reset", dismiss);
    };
  }, [onClose]);

  function issue(rotate: boolean) {
    if (writing.current || !target.hasContact) return;
    writing.current = true;
    setProblem("");
    setNotice("");
    setCopyStatus("");
    startTransition(async () => {
      try {
        const result = await issueStaffLinkCode(target.salonId, target.staffId, rotate);
        if (!result.ok) {
          setProblem(result.error);
          return;
        }
        applyReceipt(result.data);
        setNotice(rotate ? "The previous code has been replaced." : "");
        onIssued?.({ id: result.data.requestId, expiresAt: result.data.expiresAt });
      } catch {
        setProblem("Could not create the link code. Try again.");
      } finally {
        writing.current = false;
      }
    });
  }

  function retry() {
    if (!requestId || pending) return;
    setProblem("");
    startTransition(async () => {
      try {
        const result = await viewStaffLinkCode(target.salonId, requestId);
        if (result.ok) applyReceipt(result.data);
        else if (result.reason === "expired") setStage("expired");
        else setProblem(result.error);
      } catch {
        setProblem("Could not load the link code. Try again.");
      }
    });
  }

  async function copy() {
    if (!receipt || new Date(receipt.expiresAt).getTime() <= Date.now()) return;
    try {
      await navigator.clipboard.writeText(receipt.code);
      setCopyStatus("Link code copied.");
    } catch {
      const selection = window.getSelection();
      if (selection && codeText.current) {
        const range = document.createRange();
        range.selectNodeContents(codeText.current);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      setCopyStatus("Select and copy the link code.");
    }
  }

  const unavailableContact = !target.hasContact && (stage === "confirm" || stage === "rotate");
  const editContact = !target.hasContact || problem === "Add a valid email or phone to this staff profile before creating a link code.";
  const canRotate = target.hasContact && (stage === "view" || stage === "expired" || stage === "unavailable");
  const label = stage === "confirm" ? "Create link code" : "Create new link code";
  const expiresAt = receipt?.expiresAt ?? target.request?.expiresAt;
  const formattedExpiry = expiresAt && Number.isFinite(new Date(expiresAt).getTime())
    ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(expiresAt))
    : null;

  return (
    <Sheet title={t("Connect staff")} subtitle={target.staffName} busy={pending} dirty={false} compact onClose={onClose}>
      <div className="staff-link-code-dialog">
        {stage === "loading" ? <p role="status"><WorkspaceText text="Loading link code…" /></p> : null}
        {stage === "confirm" && !unavailableContact ? (
          <p><WorkspaceText text="Create a one-time code for this staff profile? Give it to this person so they can connect their account from My Place." /></p>
        ) : null}
        {stage === "rotate" && !unavailableContact ? (
          <p><WorkspaceText text="Create a new code? Any previous code for this staff profile will stop working." /></p>
        ) : null}
        {unavailableContact ? (
          <p><WorkspaceText text="Add a phone number or email to this staff profile before creating a link code." /></p>
        ) : null}
        {stage === "view" && receipt ? (
          <>
            <div className="staff-link-code-value">
              <span className="staff-link-code-digits" aria-label={t("Staff link code")} ref={codeText}>{receipt.code}</span>
              <button type="button" className="staff-link-code-secondary" onClick={() => void copy()}><WorkspaceText text="Copy code" /></button>
            </div>
            <p><WorkspaceText text="Share this one-time code with this staff member. They can enter it in My Place after signing in and verifying their contact." /></p>
            {formattedExpiry && <p><WorkspaceText text="Code expires" /> · <time dateTime={receipt.expiresAt}>{formattedExpiry}</time></p>}
            {notice && <p role="status"><WorkspaceText text={notice} /></p>}
            {copyStatus && <p role="status"><WorkspaceText text={copyStatus} /></p>}
          </>
        ) : null}
        {stage === "expired" ? <p role="status"><WorkspaceText text="This link code has expired." /></p> : null}
        {problem && <p role="alert" className="text-sm text-red-700"><WorkspaceText text={problem} /></p>}
        <div className="staff-link-code-actions">
          {editContact && onEditContact ? (
            <button type="button" className="staff-link-code-primary" onClick={onEditContact}><WorkspaceText text="Edit phone or email" /></button>
          ) : null}
          {stage === "unavailable" && requestId ? (
            <button type="button" disabled={pending} className="staff-link-code-secondary" onClick={retry}><WorkspaceText text="Retry" /></button>
          ) : null}
          {canRotate ? (
            <button type="button" disabled={pending} className="staff-link-code-secondary" onClick={() => { setProblem(""); setCopyStatus(""); setStage("rotate"); }}><WorkspaceText text="Create new link code" /></button>
          ) : null}
          {(stage === "confirm" || stage === "rotate") && !unavailableContact ? (
            <>
              <button type="button" disabled={pending} className="staff-link-code-secondary" onClick={() => {
                if (stage === "confirm") onClose();
                else { setProblem(""); setStage(receipt ? "view" : knownExpired ? "expired" : "unavailable"); }
              }}><WorkspaceText text="Cancel" /></button>
              <button type="button" disabled={pending} className="staff-link-code-primary" onClick={() => issue(stage === "rotate")}><WorkspaceText text={pending ? "Creating…" : label} /></button>
            </>
          ) : null}
        </div>
      </div>
    </Sheet>
  );
}
