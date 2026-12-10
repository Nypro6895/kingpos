export type DailyInputReconciliation = {
  businessDate: string;
  expectedTotal?: number;
  collectionIncludesTips?: boolean;
  grossService: number;
  discount: number;
  /** Compatibility key for the single total collection, including tips. */
  expectedService: number;
  expectedTip: number;
  earnedTip?: number;
  giftSales?: number;
  giftServicePaid?: number;
  giftTipPaid?: number;
  rewardDiscount?: number;
  ordinaryDiscount?: number;
  actualService: number | null;
  actualTip: number | null;
  serviceDifference: number | null;
  tipDifference: number | null;
  staffInputs: Array<{staff_id: string; staff_name: string; service_total: number; tip_amount: number}>;
  closingInputs: {cashAmount: number; creditCardAmount: number; otherAmount: number; tipInput: number | null; entered: boolean; note: string | null; status: PosDailyClosingStatus};
};

import type { PosDailyClosingStatus } from "@/types/pos-daily-closing";
