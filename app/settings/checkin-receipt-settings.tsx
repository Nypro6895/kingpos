"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useWorkspaceTranslation } from "@/components/workspace-language";
import { QrCodeTile } from "@/components/qr-code-tile";
import { marketTargetHref } from "@/lib/market-target-url";
import { checkinReceiptPrintCss, CHECKIN_RECEIPT_FOOTER_MAX_LENGTH } from "@/lib/checkin-receipt-settings";
import type { CheckinReceiptPrintSettings } from "@/types/checkin-receipt";
import { loadCheckinReceiptSettingsAction, saveCheckinReceiptSettingsAction } from "./checkin-receipt-settings-actions";
import styles from "./checkin-receipt-settings.module.css";

export function CheckinReceiptSettings({ salonId }: { salonId: string }) {
  return <ReceiptSettingsEditor key={salonId} salonId={salonId} />;
}

function ReceiptSettingsEditor({ salonId }: { salonId: string }) {
  const t = useWorkspaceTranslation();
  const [saved, setSaved] = useState<CheckinReceiptPrintSettings | null>(null);
  const [draft, setDraft] = useState<CheckinReceiptPrintSettings | null>(null);
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [retry, setRetry] = useState(0);
  const preview = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  useEffect(() => {
    const current = ++generation.current;
    loadCheckinReceiptSettingsAction(salonId).then(result => {
      if (generation.current !== current) return;
      if (result.settings) { setSaved(result.settings); setDraft(result.settings); setActive(Boolean(result.active)); setMessage(""); }
      else setMessage(result.error ?? "Receipt settings could not load.");
    }).catch(() => { if (generation.current === current) setMessage("Receipt settings could not load."); });
    return () => { generation.current = current + 1; };
  }, [salonId, retry]);
  function update(value: Partial<CheckinReceiptPrintSettings>) {
    if (draft) { setDraft({ ...draft, ...value }); setMessage(""); }
  }
  async function save() {
    if (!draft || busy) return;
    const current = generation.current;
    setBusy(true); setMessage("");
    try {
      const result = await saveCheckinReceiptSettingsAction(salonId, draft);
      if (generation.current !== current) return;
      if (result.settings) { setSaved(result.settings); setDraft(result.settings); setActive(Boolean(result.active)); setMessage("Saved."); }
      else setMessage(result.error ?? "Receipt settings could not save.");
    } catch { if (generation.current === current) setMessage("Receipt settings could not save."); }
    finally { if (generation.current === current) setBusy(false); }
  }
  function testPrint() {
    if (!draft || !preview.current) return;
    const frame = document.createElement("iframe");
    frame.title = t("Receipt test print");
    frame.style.cssText = "position:fixed;width:0;height:0;border:0";
    document.body.appendChild(frame);
    const doc = frame.contentDocument, view = frame.contentWindow;
    if (!doc || !view) { frame.remove(); setMessage("Printing is unavailable on this device."); return; }
    const style = doc.createElement("style"); style.textContent = checkinReceiptPrintCss(draft.paperWidth);
    doc.head.appendChild(style);
    const content = preview.current.cloneNode(true) as HTMLElement;
    content.removeAttribute("style"); content.removeAttribute("class");
    doc.body.appendChild(content);
    view.addEventListener("afterprint", () => frame.remove(), { once: true });
    try { view.focus(); view.print(); setMessage("Sample receipt opened in the print dialog."); }
    catch { frame.remove(); setMessage("Printing is unavailable on this device."); }
  }
  if (!draft) return <div className={styles.panel}><p role={message ? "alert" : "status"}>{t(message || "Loading…")}</p>{message && <button type="button" onClick={() => setRetry(v => v + 1)}>{t("Retry")}</button>}</div>;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  return <section className={styles.panel} aria-label={t("Check-in Receipt settings")} aria-busy={busy}>
    <p className={styles.hint}>{t("Turning printing off keeps customer check-ins, queue numbers and QR access. It does not cancel your subscription.")}</p>
    {!active && <p className={styles.hint}>{t("Check-in Receipt access is inactive. You can keep or turn off your saved print settings.")}</p>}
    <fieldset className={styles.fields} disabled={busy}>
      <label><span>{t("Print check-in receipts")}</span><input aria-label={t("Print check-in receipts")} type="checkbox" role="switch" checked={draft.enabled} disabled={!active && !draft.enabled} onChange={event => update({ enabled: event.target.checked })} /></label>
      <label><span>{t("Paper width")}</span><select value={draft.paperWidth} onChange={event => update({ paperWidth: Number(event.target.value) as 58 | 80 })}><option value="58">58 mm</option><option value="80">80 mm</option></select></label>
      <label><span>{t("Show customer name")}</span><input type="checkbox" checked={draft.showCustomerName} onChange={event => update({ showCustomerName: event.target.checked })} /></label>
      <label><span>{t("Receipt message")}</span><textarea rows={3} maxLength={CHECKIN_RECEIPT_FOOTER_MAX_LENGTH} value={draft.footer} onChange={event => update({ footer: event.target.value })} /></label>
    </fieldset>
    <p className={styles.hint}>{t("The salon name, date, queue number and QR code stay on every receipt.")}</p>
    <details open><summary>{t("Receipt preview")}</summary><p className={styles.hint}>{t("Sample receipt · not a real check-in")}</p><div className={styles.preview}><div ref={preview} className={styles.receipt} style={{ width: `${draft.paperWidth * 3.78}px` }}>
      <p>{t("Your salon")}</p><p>Check-in · 2026-12-01</p><h1>#123</h1>{draft.showCustomerName && <p>{t("Sample customer")}</p>}
      <QrCodeTile ariaLabel="Sample receipt QR" valueToEncode="reylumi:receipt-preview" fallbackMessage="Receipt preview" className="mx-auto h-40 w-40 bg-white p-3" />
      {draft.footer && <p>{draft.footer}</p>}<p>By Reylumi</p><p>{t("Sample receipt · not a real check-in")}</p>
    </div></div></details>
    <div className={styles.actions}><button type="button" onClick={testPrint} disabled={busy}>{t("Test print")}</button><Link href={marketTargetHref("/market?q=Check-in%20Receipt", salonId)} prefetch={false}>{t("Manage plugin")}</Link></div>
    <div className={`${styles.actions} settings-form-actions`}><button type="button" className="settings-cancel-button" disabled={busy || !dirty} onClick={() => { setDraft(saved); setMessage(""); }}>{t("Cancel")}</button><button type="button" data-primary className="settings-primary-button" disabled={busy || !dirty} onClick={() => void save()}>{t(busy ? "Saving…" : "Save")}</button></div>
    {message && <p role="status">{t(message)}</p>}
  </section>;
}
