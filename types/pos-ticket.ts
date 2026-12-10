import type { Customer } from "@/types/customer";
import type { BookingStatus } from "@/types/booking";
import type { PosPayment } from "@/types/pos-payment";
import type { PosTicketAuditLogWithUser } from "@/types/pos-ticket-audit-log";
import type { PosTicketItemWithRelations } from "@/types/pos-ticket-item";
import type { PosTicketStaffEarningWithStaff } from "@/types/pos-ticket-staff-earning";
import type { KingUser } from "@/types/user";
import type { TicketAdjustmentEventAction } from "@/lib/pos-ticket-adjustment-history";

export const POS_TICKET_STATUSES = ["open", "closed", "cancelled", "voided"] as const;
export const POS_TICKET_DISCOUNT_TYPES = ["fixed_amount", "percentage"] as const;
export const POS_TICKET_TIP_TYPES = ["fixed_amount", "percentage"] as const;

export type PosTicketStatus = (typeof POS_TICKET_STATUSES)[number];
export type PosTicketDiscountType = (typeof POS_TICKET_DISCOUNT_TYPES)[number];
export type PosTicketTipType = (typeof POS_TICKET_TIP_TYPES)[number];

export type PosTicket = {
  id: string;
  salon_id: string;
  source_booking_id: string | null;
  ticket_number: string;
  ticket_sequence: number;
  customer_id: string | null;
  opened_at: string;
  closed_at: string | null;
  status: PosTicketStatus;
  discount_type: PosTicketDiscountType;
  discount_value: number;
  tax_rate: number;
  tip_type: PosTicketTipType;
  tip_value: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
  workspace_revision?: number;
};

export type PosTicketWithRelations = PosTicket & {
  financial_sources?: {
    giftSales: Array<{
      id: string;
      amountCents: number;
      last4: string;
      paymentMethod: "cash" | "credit_card" | "debit_card" | "other";
      status: "completed" | "voided";
      /** Recording operator audit only; never a Gift seller or performed-service staff. */
      actorName: string;
      createdAt: string;
    }>;
    giftRedeemedCents: number;
    rewardDiscount: number;
    recordedPayments?: Array<{amount:number;paymentMethod:string;createdAt:string}>;
  };
  adjustments?: Array<{
    action: "item_corrected" | "item_removed" | "item_replaced";
    event_action?: TicketAdjustmentEventAction;
    financial_input_event_id?: string | null;
    created_at: string;
    created_by: string | null;
    created_by_user: Pick<KingUser, "id" | "display_name" | "email"> | null;
    after_snapshot: unknown;
    before_snapshot: unknown;
    id: string;
    reason: string;
    ticket_id: string;
  }>;
  audit_logs: PosTicketAuditLogWithUser[];
  customer: (Pick<Customer, "id" | "name" | "phone" | "email"> & Partial<Pick<Customer, "customer_user_id">>) | null;
  payments: PosPayment[];
  staff_earnings?: PosTicketStaffEarningWithStaff[];
  source_booking?: {
    end_at: string;
    id: string;
    start_at: string;
    status: BookingStatus;
  } | null;
  ticket_items: PosTicketItemWithRelations[];
};
