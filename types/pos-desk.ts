import type { Customer } from "@/types/customer";
import type { CustomerVisitRequestedService } from "@/types/customer-visit";
import type { PosTicketDiscountType } from "@/types/pos-ticket";
import type { Service } from "@/types/service";
import type { Staff } from "@/types/staff";
import type { StaffWorkdayStatus } from "@/types/staff-workday";

export type PosDeskTurnType = "large" | "small";

export type PosDeskTurnSummary = {
  pendingTurns?: number;
  pendingSmallTurns?: number;
  holdingTurns?: number;
  largeTurns: number;
  queueTurns: number;
  receiptLargeTurns: number;
  smallTurns: number;
  totalTurns: number;
};

export type PosDeskStaff = Pick<
  Staff,
  "id" | "display_name" | "job_title" | "is_active"
> & {
  service_status?: "working" | "ready";
  avatar_url: string | null;
  check_in_at?: string | null;
  check_in_sequence?: number | null;
  today_status: StaffWorkdayStatus | "not_checked_in";
  turns: PosDeskTurnSummary;
};

export type PosDeskCustomer = Pick<
  Customer,
  "id" | "name" | "phone" | "email"
> & Partial<Pick<Customer, "customer_user_id">>;

export type PosDeskService = Pick<
  Service,
  "id" | "name" | "category" | "base_price"
> & { image_enabled?: boolean; image_path?: string | null; price_is_starting?: boolean; duration_minutes?: number; booking_parent_service_id?: string | null; booking_add_on_group?: "one" | "many" | null };

export type PosDeskSubmitLine = {
  amountInput: string;
  amountParts: number[];
  serviceId: string | null;
  serviceLabel: string;
  staffId: string;
  total: number;
};

export type PosDeskSubmitInput = {
  newCustomer?: { name: string; phone: string; email: string };
  sharedDraftId?: string;
  sharedDraftRevision?: number;
  requestId?: string;
  rewardSettlementId?: string;
  rewardQuote?: string | null;
  sourceBookingId?: string | null;
  sourceBookingUpdatedAt?: string | null;
  customerId?: string | null;
  customerLookup?: string | null;
  customerName?: string | null;
  customerVisitId?: string | null;
  discountType?: PosTicketDiscountType;
  discountValue?: number;
  lines: PosDeskSubmitLine[];
  liveDraftToken?: string | null;
  liveDraftVersion?: number;
  note?: string | null;
  tipAmount?: number;
};

export type PosDeskSessionStatus =
  | "active"
  | "pending_confirmation"
  | "submitted"
  | "cancelled"
  | "expired";

export type PosDeskSessionLine = {
  amount: number;
  amount_input: string;
  amount_parts: number[];
  id: string;
  service_id: string | null;
  service_label: string;
  sort_order: number;
  staff_id: string;
  staff_name: string | null;
  turn_large_count: number;
  turn_small_count: number;
};

export type PosDeskSessionView = {
  customer_confirmed_at: string | null;
  customer_display_token: string;
  customer_id: string | null;
  customer_lookup_value: string | null;
  customer_name_snapshot: string | null;
  expires_at: string;
  id: string;
  lines: PosDeskSessionLine[];
  note: string | null;
  salon_id: string;
  salon_name: string | null;
  status: PosDeskSessionStatus;
  submitted_ticket_id: string | null;
  tip_amount: number;
  updated_at: string;
};

export type PosDeskSessionLineInput = {
  amountInput: string;
  lineId?: string | null;
  serviceId?: string | null;
  serviceLabel: string;
  sessionId: string;
  staffId: string;
};

export type PosDisplayReceiptLine = {
  amount: number;
  id: string;
  name: string;
  parts: string;
  staffName: string | null;
};

export type PosDisplayReceiptPayload = {
  action: "receipt_submitted";
  customer: {
    id: string | null;
    lookup: string | null;
    name: string | null;
  } | null;
  lines: PosDisplayReceiptLine[];
  salonName: string;
  sentAt: string;
  sessionId: string | null;
  totals: {
    discount: number;
    giftCard: number;
    subtotal: number;
    tax: number;
    tip: number;
    totalBeforeTip: number;
  };
};

export type PosDisplayCustomerMessage = {
  action: "tip_confirmed";
  confirmedAt: string;
  finalTotal: number;
  tipAmount: number;
};

export type PosDisplayChannelStatus =
  | "waiting"
  | "receipt_sent"
  | "customer_confirmed"
  | "finalized";

export type PosDisplayChannelView = {
  customer_message: PosDisplayCustomerMessage | null;
  customer_message_version: number;
  id: string;
  pos_message: PosDisplayReceiptPayload | null;
  pos_message_version: number;
  salon_id: string;
  status: PosDisplayChannelStatus;
  token: string;
  updated_at: string;
};

export type PosLiveDraftCustomer = {
  id: string | null;
  name: string;
  phone: string | null;
  requestedServices?: CustomerVisitRequestedService[];
  visitId?: string | null;
};

export type PosLiveDraftReceiptLine = {
  amount: number;
  amountInput?: string;
  amountParts?: number[];
  id: string;
  label: string;
  serviceId?: string | null;
  sortOrder?: number;
  staffId: string;
  staffName: string;
};

export type PosLiveDraftView = {
  settled_receipt?: {ticketNumber?:string;giftPurchaseCents:number;giftPaidCents:number};
  completed_at: string | null;
  customer: PosLiveDraftCustomer | null;
  customer_handoff_started_at: string | null;
  customer_version: number;
  discount: number;
  id: string;
  last_customer_action_id: string | null;
  last_tip_action_id: string | null;
  receipt_version: number;
  reset_at: string | null;
  selected_staff_id: string | null;
  salon_id: string;
  server_now: string;
  staff_lines: PosLiveDraftReceiptLine[];
  status: "draft" | "closed";
  subtotal: number;
  tax: number;
  tip: number;
  token: string;
  total: number;
  total_before_tip: number;
  updated_at: string;
  version: number;
};
