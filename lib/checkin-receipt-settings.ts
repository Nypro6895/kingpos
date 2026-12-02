import type { CheckinReceiptPrintSettings } from "@/types/checkin-receipt";

export const DEFAULT_CHECKIN_RECEIPT_PRINT_SETTINGS: Readonly<CheckinReceiptPrintSettings> = Object.freeze({
  enabled: true, paperWidth: 80, footer: "Scan at the front desk to create your ticket.", showCustomerName: true,
});
export const CHECKIN_RECEIPT_FOOTER_MAX_LENGTH = 200;

export function normalizeCheckinReceiptPrintSettings(value: unknown): CheckinReceiptPrintSettings {
  const input = value && typeof value === "object" ? value as Partial<CheckinReceiptPrintSettings> : {};
  return {
    enabled: typeof input.enabled === "boolean" ? input.enabled : true,
    paperWidth: input.paperWidth === 58 ? 58 : 80,
    footer: typeof input.footer === "string" ? input.footer.slice(0, CHECKIN_RECEIPT_FOOTER_MAX_LENGTH) : DEFAULT_CHECKIN_RECEIPT_PRINT_SETTINGS.footer,
    showCustomerName: typeof input.showCustomerName === "boolean" ? input.showCustomerName : true,
  };
}

export function validateCheckinReceiptPrintSettings(value: unknown): CheckinReceiptPrintSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid receipt settings.");
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some(key => !["enabled", "paperWidth", "footer", "showCustomerName"].includes(key)) ||
    typeof input.enabled !== "boolean" || (input.paperWidth !== 58 && input.paperWidth !== 80) ||
    typeof input.showCustomerName !== "boolean" || typeof input.footer !== "string" ||
    input.footer.length > CHECKIN_RECEIPT_FOOTER_MAX_LENGTH || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(input.footer)) {
    throw new Error("Choose 58 or 80 mm paper and a receipt message of at most 200 characters.");
  }
  return { enabled: input.enabled, paperWidth: input.paperWidth, footer: input.footer, showCustomerName: input.showCustomerName };
}

export function checkinReceiptPrintCss(paperWidth: 58 | 80) {
  const width = paperWidth === 58 ? 58 : 80;
  // v6 QR uses 41 modules. Five white millimeters exceed four modules even
  // at 44 mm; 58 mm paper uses 36 + 10 mm so it fits inside both page margins.
  return `@page{size:${width}mm 160mm;margin:5mm}body{margin:0;font:14px Arial;text-align:center;color:black;overflow-wrap:anywhere}h1{font-size:48px;margin:12px}svg{box-sizing:content-box;width:${width === 58 ? 36 : 44}mm;height:${width === 58 ? 36 : 44}mm;padding:5mm;background:white}p{white-space:pre-wrap}button{display:none}`;
}
