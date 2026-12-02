"use client";
import { SalonName } from "@/components/salon-member-badge";

import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { useEffect, useRef, useState } from "react";
import { QrCodeTile } from "@/components/qr-code-tile";
import { issueCheckinReceipt } from "@/app/pos/checkin-receipt-actions";
import type { CheckinReceipt } from "@/types/checkin-receipt";
import { checkinReceiptPrintCss, DEFAULT_CHECKIN_RECEIPT_PRINT_SETTINGS, normalizeCheckinReceiptPrintSettings } from "@/lib/checkin-receipt-settings";

type PrintBridge = { checkinReceiptLayoutVersion?: number; printCheckinReceipt?: (receipt: CheckinReceipt & { cells: number[][]; reprint: boolean }) => Promise<void> };
export type CheckinReceiptIssuer = (visitId: string, reprint?: boolean) => ReturnType<typeof issueCheckinReceipt>;
export function CheckinReceiptPanel({ token, visitId, onPrintingChange, compact = false, issueReceipt }: { token: string; visitId: string; onPrintingChange: (busy: boolean) => void; compact?: boolean; issueReceipt?: CheckinReceiptIssuer }) {
  const __vt = useWorkspaceTranslation();

  const [receipt, setReceipt] = useState<CheckinReceipt | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const tile = useRef<HTMLDivElement>(null);
  const attempted = useRef(false);
  const settings = normalizeCheckinReceiptPrintSettings(receipt?.printSettings);
  useEffect(() => {
    let cancelled = false;
    void (issueReceipt ? issueReceipt(visitId) : issueCheckinReceipt(token, visitId)).then(result => {
      if (cancelled) return;
      if (result.error) setMessage(result.error);
      else setReceipt(result.receipt ?? null);
    }).catch(() => {
      if (!cancelled) setMessage("Receipt could not be prepared. Ask the front desk to retry.");
    });
    return () => { cancelled = true; };
  }, [token, visitId, issueReceipt]);
  async function print(reprint = false) {
    if (!receipt || busy || !settings.enabled) return;
    setBusy(true);
    onPrintingChange(true);
    try {
      // Reprints read the existing receipt and an owner's latest preferences;
      // they cannot allocate another number or require the visit to stay waiting.
      let printingReceipt = receipt;
      if (reprint) {
        const result = await (issueReceipt ? issueReceipt(visitId, true) : issueCheckinReceipt(token, visitId, true));
        if (result.error) throw new Error(result.error);
        if (!result.receipt) throw new Error("Receipt could not be prepared. Ask the front desk to retry.");
        printingReceipt = result.receipt;
        setReceipt(printingReceipt);
      }
      const printingSettings = normalizeCheckinReceiptPrintSettings(printingReceipt.printSettings);
      if (!printingSettings.enabled) { setMessage("Receipt printing is turned off."); return; }
      const bridge = (window as unknown as { kingposDisplay?: PrintBridge }).kingposDisplay;
      // Earlier Windows builds print the fixed 80 mm template. Use the browser
      // dialog for customized layouts until that app receives the layout bridge.
      const legacyLayout = printingSettings.paperWidth === 80 && printingSettings.showCustomerName && printingSettings.footer === DEFAULT_CHECKIN_RECEIPT_PRINT_SETTINGS.footer;
      if (bridge?.printCheckinReceipt && (bridge.checkinReceiptLayoutVersion === 1 || legacyLayout)) {
        const cells = Array.from(tile.current?.querySelectorAll('svg rect[width="1"]') ?? []).map(rect => [Number(rect.getAttribute("x")), Number(rect.getAttribute("y"))]);
        if (!cells.length) throw new Error("Receipt QR could not be prepared.");
        await bridge.printCheckinReceipt({ ...printingReceipt, cells, reprint });
        setMessage("Receipt sent to the printer. Keep it for the front desk.");
      } else {
        const frame = document.createElement("iframe");
        frame.style.cssText = "position:fixed;width:0;height:0;border:0";
        document.body.appendChild(frame);
        const doc = frame.contentDocument;
        if (!doc || !frame.contentWindow) { frame.remove(); throw new Error("Printing is unavailable on this device."); }
        const style = doc.createElement("style");
        style.textContent = checkinReceiptPrintCss(printingSettings.paperWidth);
        doc.head.appendChild(style);
        const addText = (tag: string, value: string) => { const el = doc.createElement(tag); el.textContent = value; doc.body.appendChild(el); };
        addText("p", printingReceipt.salonName);
        addText("p", `${__vt("Check-in ·")} ${printingReceipt.businessDate}`);
        addText("h1", `#${printingReceipt.queueNumber}`);
        if (printingSettings.showCustomerName) addText("p", printingReceipt.customerName);
        const qr = tile.current?.querySelector("svg");
        if (!qr) { frame.remove(); throw new Error("Receipt QR could not be prepared."); }
        doc.body.appendChild(qr.cloneNode(true));
        if (printingSettings.footer) addText("p", printingSettings.footer === DEFAULT_CHECKIN_RECEIPT_PRINT_SETTINGS.footer ? __vt(printingSettings.footer) : printingSettings.footer);
        addText("p", __vt("By Reylumi"));
        frame.contentWindow.addEventListener("afterprint", () => frame.remove(), { once: true });
        frame.contentWindow.focus();
        frame.contentWindow.print();
        setMessage("Complete printing in the printer dialog. Keep your receipt for the front desk.");
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : "Printer unavailable. Retry printing or ask the front desk."); }
    finally { setBusy(false); onPrintingChange(false); }
  }
  useEffect(() => {
    if (!receipt || !settings.enabled || attempted.current) return;
    attempted.current = true;
    // Run after the receipt and QR have committed to the DOM.
    const timer = setTimeout(() => { void print(); }, 100);
    return () => { clearTimeout(timer); attempted.current = false; };
    // Printing is triggered once for each mounted confirmation, with an explicit retry below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receipt?.visitId]);
  if (!receipt && !message) return null;
  return <section className="rounded-xl bg-white p-4 text-center text-zinc-950" aria-label={__vt("Check-in receipt")}>
    {compact && receipt ? <div className="grid justify-items-center gap-1" aria-live="polite">
      <p className="text-base font-medium text-zinc-600"><WorkspaceText text="Your check-in number" /></p>
      <strong className="text-6xl font-bold leading-none tracking-tight text-teal-700 sm:text-7xl" style={{ fontVariantNumeric: "tabular-nums" }}>#{receipt.queueNumber}</strong>
    </div> : null}
    {receipt && <><div className={compact ? "sr-only" : undefined} ref={tile}><p><SalonName name={receipt.salonName} reference={{kind:"display",value:token}}/></p><p><WorkspaceText text="Check-in ·" /> {receipt.businessDate}</p><h1 className="text-5xl font-bold">#{receipt.queueNumber}</h1>{settings.showCustomerName && <p>{receipt.customerName}</p>}<QrCodeTile ariaLabel="Scan check-in receipt to create ticket" valueToEncode={`reylumi:checkin:${receipt.visitId}`} fallbackMessage="Ask the front desk to select your check-in." className="mx-auto h-40 w-40 bg-white p-3" />{settings.footer && <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{settings.footer === DEFAULT_CHECKIN_RECEIPT_PRINT_SETTINGS.footer ? <WorkspaceText text={settings.footer} /> : settings.footer}</p>}<p><WorkspaceText text="By Reylumi" /></p></div>{settings.enabled && <button type="button" disabled={busy} className="mt-3 rounded-lg border px-4 py-2" onClick={() => void print(true)}><WorkspaceText text={busy ? "Printing…" : "Print again"} /></button>}</>}
    <p role="status" className="mt-2 text-sm"><WorkspaceText text={message} /></p>
  </section>;
}
