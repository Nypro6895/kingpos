export const CHECKIN_RECEIPT_PLUGIN = "checkin-receipt";
export const CHECKIN_RECEIPT_MONTHLY_CENTS = 470;
export type CheckinReceiptPrintSettings = { enabled: boolean; paperWidth: 58 | 80; footer: string; showCustomerName: boolean };
export type CheckinReceipt = { visitId: string; queueNumber: number; businessDate: string; salonName: string; customerName: string; printSettings?: CheckinReceiptPrintSettings };
export type CheckinReceiptSubscription = { active: boolean; paid?: boolean; subscribed: boolean };
