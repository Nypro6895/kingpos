"use server";
import type { PortableSharedDraft, SharedDraftSaveInput } from "@/types/portable-shared-draft";
import type { AppointmentVisitStaffInput, AppointmentVisitStaffResult } from "@/types/service-relay";
import { isValidSharedRecovery } from "@/lib/portable-shared-draft";

export async function portableLoadAppointmentVisitStaff(visitId: string): Promise<AppointmentVisitStaffResult> {
  try {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(visitId)) throw new Error("Refresh Waiting before changing staff.");
    const { keyId, signature, portableSession, supabase } = await requirePortableCapability(PORTABLE_POS_CAPABILITIES.posUse);
    const { data, error } = await supabase.rpc("get_appointment_visit_assignment", {
      p_salon: portableSession.salon_id, p_visit: visitId, p_key: keyId, p_signature: signature,
    });
    if (error) throw new Error(error.message);
    return { data };
  } catch (error) { return { error: error instanceof Error ? error.message : "Could not load assigned staff." }; }
}

export async function portableReassignAppointmentVisitStaff(input: AppointmentVisitStaffInput): Promise<AppointmentVisitStaffResult> {
  try {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!input || ![input.visitId, input.staffId, input.bookingLineId].every(id => uuid.test(id)) ||
        !Number.isSafeInteger(input.revision) || input.revision < 0) throw new Error("Refresh Waiting before changing staff.");
    const { keyId, signature, portableSession, supabase } = await requirePortableCapability(PORTABLE_POS_CAPABILITIES.posUse);
    const { data, error } = await supabase.rpc("reassign_appointment_visit_staff", {
      p_salon: portableSession.salon_id, p_visit: input.visitId, p_staff: input.staffId,
      p_expected: input.revision, p_booking_line: input.bookingLineId, p_key: keyId, p_signature: signature,
    });
    if (error) throw new Error(error.message);
    await broadcastPosStaffChange(portableSession.salon_id, "waiting");
    await broadcastPosStaffChange(portableSession.salon_id, "pos");
    return { data };
  } catch (error) { return { error: error instanceof Error ? error.message : "Could not change assigned staff." }; }
}

export async function portableListSharedDrafts(): Promise<{ rows?: PortableSharedDraft[]; error?: string }> {
  try {
    const { keyId, signature, supabase } = await requirePortableCapability(PORTABLE_POS_CAPABILITIES.posUse);
    const { data, error } = await supabase.rpc("get_pos_portable_shared_drafts", { p_key_id: keyId, p_session_signature: signature });
    if (error) throw new Error(error.message);
    if (!Array.isArray(data)) throw new Error("Could not refresh saved drafts.");
    return { rows: data as PortableSharedDraft[] };
  } catch (error) { return { error: error instanceof Error ? error.message : "Could not refresh saved drafts." }; }
}

export async function portableSaveSharedDraft(input: SharedDraftSaveInput): Promise<{ draft?: PortableSharedDraft; error?: string }> {
  try {
    const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!input || !uuid.test(input.id) || ![input.visitId,input.bookingId].every(id=>id==null || uuid.test(id)) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 ||
        !input.payload || typeof input.payload !== "object" || Array.isArray(input.payload) ||
        !isValidSharedRecovery(input.payload) ||
        JSON.stringify(input.payload).length > 128_000 || typeof input.label !== "string" || input.label.length > 300 ||
        (input.state !== undefined && !["active", "saved"].includes(input.state))) throw new Error("Invalid draft. Your ticket has been kept.");
    const { keyId, signature, portableSession, supabase } = await requirePortableCapability(PORTABLE_POS_CAPABILITIES.posUse);
    const { data, error } = await supabase.rpc("save_pos_portable_shared_draft", {
      p_key_id: keyId, p_session_signature: signature, p_id: input.id, p_expected_revision: input.expectedRevision,
      p_payload: input.payload, p_label: input.label, p_state: input.state ?? "saved",
      p_visit_id: input.visitId ?? null, p_booking_id: input.bookingId ?? null,
    });
    if (error) throw new Error(error.message);
    if (!data) throw new Error("Could not save this draft. Your ticket has been kept.");
    after(() => broadcastPosStaffChange(portableSession.salon_id, "waiting"));
    after(() => broadcastPosStaffChange(portableSession.salon_id, "pos"));
    return { draft: data as PortableSharedDraft };
  } catch (error) { return { error: error instanceof Error ? error.message : "Could not save this draft. Your ticket has been kept." }; }
}

export async function portableCancelSharedDraft(input: { id: string; revision: number }): Promise<{ draft?: PortableSharedDraft; error?: string }> {
  try {
    if (!input || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.id) || !Number.isSafeInteger(input.revision) || input.revision < 1) throw new Error("Refresh Saved tickets before removing this draft.");
    const { keyId, signature, portableSession, supabase } = await requirePortableCapability(PORTABLE_POS_CAPABILITIES.posUse);
    const { data, error } = await supabase.rpc("cancel_pos_portable_shared_draft", {
      p_key_id: keyId, p_session_signature: signature, p_id: input.id, p_expected_revision: input.revision,
    });
    if (error) throw new Error(error.message);
    if (!data) throw new Error("Could not remove this saved draft.");
    after(() => broadcastPosStaffChange(portableSession.salon_id, "pos"));
    return { draft: data as PortableSharedDraft };
  } catch (error) { return { error: error instanceof Error ? error.message : "Could not remove this saved draft." }; }
}
import { PORTABLE_SESSION_UPGRADE_MESSAGE, supportsPortableSessionProtocol } from "@/lib/portable-session-protocol";
import { portableSyncFailure, type CounterAttentionPage } from "@/lib/portable-counter-attention";
import type { PortableRoleAdmission } from "@/types/portable-workstation";
import { sharedPosLines } from "@/lib/pos-shared-line-ids";
import {operationNeedsRecovery,OPERATION_RECOVERY_MESSAGE,type RecoverableOperation} from '@/lib/portable-operation-generation';
import {authorizeOperationRecovery,verifyOperationRecovery} from '@/lib/portable-operation-recovery.server';
import { loadTicketFinancialSourceMap } from "@/lib/pos-ticket-financial-sources";
import type { PosTicketWithRelations } from "@/types/pos-ticket";
import { closingPayload } from "@/lib/daily-closing-input";
import {
  ticketAdjustmentEventAction,
  type TicketAdjustmentEventAction,
} from "@/lib/pos-ticket-adjustment-history";
import type { RelayWorkspace } from "@/types/service-relay";
import type {
  HeldVisitState,
  ScanDeskLine,
  HoldPosDraftInput,
  UpdatePosHeldTicketInput,
} from "@/types/staff-scan";
import type { RelayTicket } from "@/types/service-relay";

export async function portableUpdatePosHeldTicket(
  input: UpdatePosHeldTicketInput,
): Promise<{
  ticket?: RelayTicket;
  ticketId?: string;
  alreadyClosed?: boolean;
  error?: string;
}> {
  try {
    const { keyId, signature, portableSession, supabase } =
      await requirePortableCapability(PORTABLE_POS_CAPABILITIES.posUse);
    const { data, error } = await supabase.rpc(
      "phone_checkin_update_pos_ticket",
      {
        p_salon: portableSession.salon_id,
        p_visit: input.visitId,
        p_expected: input.revision,
        p_lines: sharedPosLines(input.lines),
        p_tip: input.tip,
        p_discount: input.discount,
        p_note: input.note ?? "",
        p_finalize: input.finalize,
        p_key: keyId,
        p_signature: signature,
      },
    );
    if (error) throw new Error(error.message);
    await broadcastPosStaffChange(portableSession.salon_id, "pos");
    return data;
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Could not update held ticket.",
    };
  }
}

export async function portableHoldPosDraft(input: HoldPosDraftInput) {
  try {
    const { keyId, signature, portableSession, supabase } =
      await requirePortableCapability(PORTABLE_POS_CAPABILITIES.posUse);
    const { data, error } = await supabase.rpc("phone_checkin_hold_pos_draft", {
      p_salon: portableSession.salon_id,
      p_note: input.note ?? "",
      p_request: input.requestId,
      p_customer: input.customerId,
      p_visit: input.visitId ?? null,
      p_lines: sharedPosLines(input.lines),
      p_tip: input.tip,
      p_discount: input.discount,
      p_key: keyId,
      p_signature: signature,
    });
    if (error) throw new Error(error.message);
    await broadcastPosStaffChange(portableSession.salon_id, "pos");
    return { shared: Boolean(data), ticket: data as RelayTicket | null };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Could not save shared ticket.",
    };
  }
}
import type { PayrollLiveChange } from "@/types/payroll-live-history";

export async function portableLoadServiceRelay(): Promise<{
  data?: RelayWorkspace;
  error?: string;
}> {
  try {
    const { keyId, signature, portableSession, supabase } =
      await requirePortableCapability(PORTABLE_POS_CAPABILITIES.posUse);
    const { data, error } = await supabase.rpc("service_relay_workspace", {
      p_salon: portableSession.salon_id,
      p_desk: true,
      p_key: keyId,
      p_signature: signature,
    });
    if (error) throw new Error(error.message);
    return { data: data as RelayWorkspace };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Could not load service tickets.",
    };
  }
}
export async function portableSubmitServiceRelay(input: {
  visitId: string;
  revision: number;
  tip: number;
  discount: number;
}) {
  try {
    const { keyId, signature, portableSession, supabase } =
      await requirePortableCapability(PORTABLE_POS_CAPABILITIES.posUse);
    const { data, error } = await supabase.rpc("service_relay_submit", {
      p_salon: portableSession.salon_id,
      p_visit: input.visitId,
      p_expected: input.revision,
      p_tip: input.tip,
      p_discount: input.discount,
      p_key: keyId,
      p_signature: signature,
    });
    if (error) throw new Error(error.message);
    await broadcastPosStaffChange(portableSession.salon_id, "pos");
    return { ok: true, ticketId: String(data.ticketId) };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Could not submit service ticket.",
    };
  }
}
export async function portableSaveServiceRelayAtDesk(input: {
  visitId: string;
  revision: number;
  lines: ScanDeskLine[];
}) {
  try {
    const { keyId, signature, portableSession, supabase } =
      await requirePortableCapability(PORTABLE_POS_CAPABILITIES.posUse);
    const { error } = await supabase.rpc("staff_scan_desk_save", {
      p_salon: portableSession.salon_id,
      p_visit: input.visitId,
      p_expected: input.revision,
      p_lines: sharedPosLines(input.lines),
      p_key: keyId,
      p_signature: signature,
    });
    if (error) throw new Error(error.message);
    await broadcastPosStaffChange(portableSession.salon_id, "pos");
    return { ok: true };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Could not save service ticket.",
    };
  }
}
export async function portableNotifyPersonalReady(input: {
  visitId: string;
  staffId: string | null;
  chair: string;
  requestId: string;
}) {
  try {
    const { keyId, signature, portableSession, supabase } =
      await requirePortableCapability(PORTABLE_POS_CAPABILITIES.posUse);
    const { error } = await supabase.rpc("personal_qr_notify_ready", {
      p_salon: portableSession.salon_id,
      p_visit: input.visitId,
      p_staff: input.staffId,
      p_chair: input.chair,
      p_request: input.requestId,
      p_key: keyId,
      p_signature: signature,
    });
    if (error) throw new Error(error.message);
    await broadcastPosStaffChange(portableSession.salon_id, "waiting");
    return { ok: true };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Could not notify this customer.",
    };
  }
}

import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { cache } from "react";
import {
  createHash,
  createPublicKey,
  pbkdf2,
  privateDecrypt,
  constants as cryptoConstants,
  randomUUID,
} from "node:crypto";
import { getPosLiveDraft } from "@/app/pos/actions";
import { withPortableServiceAddOns } from "@/lib/pos-service-catalog-server";
import { marketServiceClient } from "@/lib/market-payments";
import { safeAccountAvatarUrl } from "@/lib/account-avatar";
import { REYLUMI_METADATA_BASE } from "@/lib/reylumi-config";
import { POS_DESK_DEFAULTS } from "@/lib/pos-desk";
import {
  DEFAULT_PORTABLE_POS_CAPABILITIES,
  PORTABLE_TURN_ADJUST_DISABLED_MESSAGE,
  PORTABLE_POS_CAPABILITIES,
  type PortablePosCapability,
} from "@/lib/pos-portable-capabilities";
import { broadcastPosLiveDraftSnapshot } from "@/lib/pos-live-draft-realtime-server";
import { broadcastPosStaffChange } from "@/lib/pos-staff-realtime-server";
import {
  getPosDisplaySalonLogoUrl,
  getPosDeskDefaults,
  normalizePosSettingsPayload,
} from "@/lib/pos-settings";
import { getStaffProfileAvatarUrl } from "@/lib/staff-profile";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { assertPortableWorkstationWriter, resolvePortableWorkstationDraftState, portableWorkstationRpcClient } from "@/lib/portable-workstation-server";
import { getTodayDate } from "@/lib/staff-workdays";
import type { BookingTimePolicy } from "@/lib/booking-time-policy";
import type {
  CustomerDisplayVisit,
  CustomerVisitQueueItem,
  CustomerVisitRequestedService,
  CustomerVisitSource,
  CustomerVisitStatus,
} from "@/types/customer-visit";
import type {
  PosDeskCustomer,
  PosDeskService,
  PosDeskStaff,
  PosDeskSubmitInput,
  PosLiveDraftCustomer,
  PosLiveDraftReceiptLine,
  PosLiveDraftView,
} from "@/types/pos-desk";
import type {
  PosTicketDiscountType,
  PosTicketStatus,
  PosTicketTipType,
} from "@/types/pos-ticket";

const PORTABLE_POS_KEY_ID_COOKIE = "kingpos-portable-pos-key-id";
const PORTABLE_POS_SIGNATURE_COOKIE = "kingpos-portable-pos-session";
const PORTABLE_POS_REMEMBERED_ID_COOKIE = "kingpos-portable-pos-remembered-id";
const CUSTOMER_DISPLAY_COMPLETED_RESET_SECONDS = 30;

type ActionResult<T> =
  | { data: T; error?: never; ok: true }
  | { data?: never; error: string; ok: false };

type PosDeskActionResult =
  | {
      customerClaim?: never;
      error: string;
      ok: false;
      ticketId?: never;
      ticketNumber?: never;
    }
  | {
      customerClaim: null;
      error?: never;
      ok: true;
      ticketId: string;
      ticketNumber: string;
    };

type WaitingVisitActionResult =
  | {
      data: {
        snapshot?: PosLiveDraftView;
        status?: CustomerVisitStatus | null;
        visit?: CustomerDisplayVisit | null;
        visitId?: string | null;
      };
      ok: true;
    }
  | { error: string; ok: false };

export type PortablePosLoginState = {
  error: string | null;
  requiresReload?: boolean;
  retryable?: boolean;
  admission?: PortableRoleAdmission;
  transferRequestId?: string;
};

export type PortablePosSession = {
  enrollment_generation?:string;
  device_id?:string;
  legacy_draft_tokens?:string[];
  access_id: string;
  capabilities: PortablePosCapability[];
  key_id: string;
  salon_id: string;
  salon_logo_url: string | null;
  salon_name: string;
  salon_timezone: string;
  touch_keyboard_enabled?: boolean;
};

type PortablePosSignInResult = PortablePosSession & {
  signature: string;
};

type PortableDeskRpcData = {
  liveDraft?: PosLiveDraftView | null;
  live_draft?: PosLiveDraftView | null;
  salonName?: unknown;
  salon_name?: unknown;
  settings?: unknown;
  services?: PosDeskService[];
  staff?: unknown;
  waiting_visits?: unknown;
  waitingVisits?: unknown;
};

export type PortableTodayStaffRow = {
  displayName: string;
  id: string;
  jobTitle: string | null;
  largeTurns: number;
  smallTurns: number;
  status: string;
  totalTurns: number;
};

export type PortableCheckInStaffRow = {
  leaveCohortStaffIds?: string[];
  leaveBaselineTurnCount?: number | null;
  avatarUrl: string | null;
  checkInAt: string | null;
  checkInSequence: number | null;
  displayName: string;
  id: string;
  isPasscodeDefault: boolean;
  jobTitle: string | null;
  queueTurnCount: number;
  status: string;
};

export type PortableCheckInData = {
  checkInEnabled: boolean;
  salonId: string;
  salonLogoUrl: string | null;
  salonName: string;
  staff: PortableCheckInStaffRow[];
  today: string;
  timezone: string;
};

export type PortableAttendanceEventInput = {
  eventType: "CHECK_IN" | "CHECK_OUT" | "LEAVE_OUT" | "RETURN_TO_WORK";
  passcode: string;
  staffId: string;
};

export type PortableAttendanceEventUpdate = {
  checkInSequence: number | null;
  isPasscodeDefault: boolean;
  queueTurnCount: number;
  staffId: string;
  status: string;
  today: string;
};

export type PortableTurnAdjustmentInput = {
  delta: number;
  operatorPasscode: string;
  operatorStaffId: string;
  reason: string;
  targetStaffId: string;
};

export type PortableTodayData = {
  currentTotal: number;
  openReceiptLines: number;
  salonName: string;
  staff: PortableTodayStaffRow[];
  today: string;
};

export type PortableTicketTurnPart = {
  amount: number;
  createdAt: string;
  id: string;
  staffId: string | null;
  ticketId: string;
  ticketItemId: string;
  turnIndex: number;
  turnType: "large" | "small";
  workDate: string;
};

export type PortableTicketItemRow = {
  createdAt: string;
  id: string;
  lineTotal: number;
  posTicketId: string;
  runningTurnBig: number | null;
  runningTurnSmall: number | null;
  serviceId: string | null;
  serviceName: string;
  staffId: string | null;
  staffName: string | null;
  turnParts: PortableTicketTurnPart[];
};

export type PortableTicketStaffEarningRow = {
  manualTipAmount: number | null;
  staffId: string;
  tipAmount: number;
  tipIsManual: boolean;
};

export type PortableTicketAdjustmentRow = {
  eventAction?: TicketAdjustmentEventAction;
  financialInputEventId?: string | null;
  financialInputBeforeValues?: Record<string, unknown> | null;
  financialInputAfterValues?: Record<string, unknown> | null;
  action: "item_corrected" | "item_removed" | "item_replaced";
  afterSnapshot: unknown;
  beforeSnapshot: unknown;
  createdAt: string;
  createdBy: string | null;
  createdByUser: {
    displayName: string | null;
    email: string | null;
    id: string;
  } | null;
  id: string;
  reason: string;
  ticketId: string;
};

export type PortableTicketRow = {
  financial_sources?: PosTicketWithRelations["financial_sources"];
  workspaceRevision?: number;
  adjustments: PortableTicketAdjustmentRow[];
  closedAt: string | null;
  createdAt: string;
  customerEmail: string | null;
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  discountAmount: number;
  discountType: PosTicketDiscountType;
  discountValue: number;
  id: string;
  items: PortableTicketItemRow[];
  openedAt: string;
  paid: number;
  remaining: number;
  serviceCount: number;
  sourceBookingId: string | null;
  staffEarnings: PortableTicketStaffEarningRow[];
  status: PosTicketStatus;
  subtotal: number;
  taxAmount: number;
  taxRate: number;
  ticketNumber: string;
  ticketSequence: number;
  tipAmount: number;
  tipType: PosTicketTipType;
  tipValue: number;
  total: number;
};

export type PortableTicketData = {
  canEdit: boolean;
  date: string;
  isBusinessDateLocked: boolean;
  salonName: string;
  setupMessage: string | null;
  services: PosDeskService[];
  staff: PosDeskStaff[];
  tickets: PortableTicketRow[];
  timezone: string;
};

export type PortableBookingSlot = {
  startAt: string;
  label: string;
  endAt?: string;
  staffName?: string;
  lines?: {
    serviceId: string;
    serviceName: string;
    staffId: string;
    staffName: string;
    startAt: string;
    endAt: string;
    price?: number;
  }[];
};

export type PortableBookAppointment = {
  noShowKind?: import("@/lib/booking-no-show").NoShowKind;
  noShowNote?: string | null;
  noShowCount?: number;
  requiresNoShowReview?: boolean;
  noShowHistory?: import("@/lib/booking-no-show").NoShowHistoryItem[];
  notes?: string | null;
  total?: number;
  customerId?: string;
  customerEmail?: string | null;
  serviceIds?: string[];
  updatedAt?: string;
  ticketId?: string | null;
  lines?: {
    id: string;
    serviceId: string;
    serviceName: string;
    staffId: string;
    staffName?: string;
    startAt?: string;
    endAt?: string;
    price: number;
  }[];
  notificationStatus?: string;
  staffId?: string | null;
  customerName: string | null;
  customerPhone: string | null;
  endAt: string;
  id: string;
  serviceNames: string[];
  staffName: string | null;
  startAt: string;
  status: string;
};

export type PortableBookData = {
  openingHours?: import("@/lib/booking-calendar-window").BookingOpeningHours;
  staffServiceAssignments?: {
    serviceId: string;
    staffId: string;
    from: string | null;
    through: string | null;
  }[];
  canCreateTicket?: boolean;
  notificationSetup?: string;
  bookingPolicy?: BookingTimePolicy & { manualDepositRequired?: boolean };
  appointments: PortableBookAppointment[];
  canCancel: boolean;
  canCreate: boolean;
  date: string;
  salonName: string;
  services: PosDeskService[];
  setupMessage: string | null;
  staff: PosDeskStaff[];
  timezone: string;
};

export type PortableCreateAppointmentInput = {
  reviewedLines?: import("@/lib/booking-reviewed-lines").ReviewedBookingLine[];
  idempotencyKey?: string;
  notes?: string;
  staffIds?: (string | null)[];
  serviceIds?: string[];
  requestId?: string;
  requestedAt?: string;
  customerId?: string;
  customerEmail?: string;
  customerName: string;
  customerPhone?: string;
  serviceId: string;
  staffId?: string;
  startAt: string;
};

export type PortableBookingPaymentRequired = {
  paymentRequired: true;
  bookingId: string;
  checkoutUrl: string;
  expiresAt: string;
  message: string;
};

export type PortableReportData = {
  closingScope?: string;
  closingInputs: {
    tipInput?: number | null;
    entered?: boolean;
    cashAmount: number;
    creditCardAmount: number;
    note: string | null;
    otherAmount: number;
    status: string;
  };
  lock: {
    isLocked: boolean;
    status: string;
  };
  reportDate: string;
  salonName: string;
  setupMessage: string | null;
  timezone: string;
  totals: {
    expectedTip?: number;
    grossService?: number;
    giftSales?: number;
    giftServicePaid?: number;
    giftTipPaid?: number;
    earnedTip?: number;
    rewardDiscount?: number;
    ordinaryDiscount?: number;
    serviceDifference?: number | null;
    tipDifference?: number | null;
    actualTotal: number;
    discounts: number;
    difference: number;
    expectedTotal: number;
    finalizedTicketCount: number;
    reconciliationStatus: "balanced" | "over" | "short";
    serviceCount: number;
    taxes: number;
    ticketCount: number;
    tips: number;
  };
};

export type PortableReportClosingSaveInput = {
  tipInput?: string;
  expectedScope?: string;
  expectedClosing?: PortableReportData["closingInputs"];
  cashAmount: string;
  creditCardAmount: string;
  note?: string | null;
  otherAmount: string;
  reportDate: string;
};

function cookieOptions(maxAge?: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    ...(maxAge ? { maxAge } : {}),
  };
}

function normalizePortableCapabilities(
  value: unknown,
): PortablePosCapability[] {
  if (!Array.isArray(value)) {
    return [...DEFAULT_PORTABLE_POS_CAPABILITIES];
  }

  const allowed = new Set<string>(Object.values(PORTABLE_POS_CAPABILITIES));
  const capabilities = value.filter(
    (item): item is PortablePosCapability =>
      typeof item === "string" && allowed.has(item),
  );

  return [...new Set(capabilities)];
}

function normalizePortableSession(value: unknown): PortablePosSession | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const payload = value as Record<string, unknown>;
  const accessId =
    typeof payload.access_id === "string" ? payload.access_id : "";
  const keyId = typeof payload.key_id === "string" ? payload.key_id : "";
  const salonId = typeof payload.salon_id === "string" ? payload.salon_id : "";
  const salonName =
    typeof payload.salon_name === "string" ? payload.salon_name : "";

  if (!accessId || !keyId || !salonId || !salonName) {
    return null;
  }

  return {
    access_id: accessId,
    enrollment_generation:typeof payload.enrollment_generation==='string'?payload.enrollment_generation:undefined,
    device_id:typeof payload.device_id==='string'?payload.device_id:undefined,
    legacy_draft_tokens:Array.isArray(payload.legacy_draft_tokens)?payload.legacy_draft_tokens.filter((v):v is string=>typeof v==='string'):[],
    capabilities: normalizePortableCapabilities(payload.capabilities),
    key_id: keyId,
    salon_id: salonId,
    salon_logo_url: getPortableSalonLogoUrlFromPayload(payload),
    salon_name: salonName,
    touch_keyboard_enabled: payload.touch_keyboard_enabled !== false,
    salon_timezone:
      normalizePortableString(payload.salon_timezone) || "America/Chicago",
  };
}

function hasPortableCapability(
  session: PortablePosSession,
  capability: PortablePosCapability,
) {
  return session.capabilities.includes(capability);
}

function normalizePortableNumber(value: unknown) {
  const numberValue =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value)
        : 0;

  return Number.isFinite(numberValue) ? numberValue : 0;
}

function normalizePortableString(value: unknown) {
  return typeof value === "string" ? value : "";
}

function normalizePortableNullableString(value: unknown) {
  return typeof value === "string" && value.trim() ? value : null;
}

const PORTABLE_STAFF_STATUSES = new Set<PosDeskStaff["today_status"]>([
  "auto_checked_out",
  "break",
  "checked_in",
  "checked_out",
  "not_checked_in",
  "unavailable",
  "working",
]);

function normalizePortableStaffStatus(
  value: unknown,
): PosDeskStaff["today_status"] {
  const status = normalizePortableString(value);

  return PORTABLE_STAFF_STATUSES.has(status as PosDeskStaff["today_status"])
    ? (status as PosDeskStaff["today_status"])
    : "not_checked_in";
}

function readPortableNumberField(
  payload: Record<string, unknown>,
  keys: string[],
  fallback = 0,
) {
  for (const key of keys) {
    const value = payload[key];

    if (value !== null && value !== undefined) {
      return normalizePortableNumber(value);
    }
  }

  return fallback;
}

function normalizePortableDeskTurns(value: unknown): PosDeskStaff["turns"] {
  const payload = readPortableResultPayload(value);
  const largeTurns = readPortableNumberField(payload, [
    "largeTurns",
    "large_turns",
  ]);
  const queueTurns = readPortableNumberField(
    payload,
    ["queueTurns", "queue_turns"],
    largeTurns,
  );

  return {
    largeTurns,
    queueTurns,
    pendingTurns: readPortableNumberField(payload, ["pendingTurns"]),
    pendingSmallTurns: readPortableNumberField(payload, ["pendingSmallTurns"]),
    holdingTurns: readPortableNumberField(payload, ["holdingTurns"]),
    receiptLargeTurns: readPortableNumberField(
      payload,
      ["receiptLargeTurns", "receipt_large_turns"],
      largeTurns,
    ),
    smallTurns: readPortableNumberField(payload, ["smallTurns", "small_turns"]),
    totalTurns: readPortableNumberField(
      payload,
      ["totalTurns", "total_turns"],
      queueTurns,
    ),
  };
}

function normalizePortableDeskStaffAvatarUrl(payload: Record<string, unknown>) {
  const directAvatarUrl = safeAccountAvatarUrl(
    normalizePortableNullableString(payload.avatarUrl ?? payload.avatar_url),
  );

  return (
    directAvatarUrl ??
    getStaffProfileAvatarUrl({
      accountAvatarUrl: normalizePortableNullableString(
        payload.accountAvatarUrl ?? payload.account_avatar_url,
      ),
      beautyAvatarUrl: normalizePortableNullableString(
        payload.beautyAvatarUrl ?? payload.beauty_avatar_url,
      ),
      staffProfilePhotoPath: normalizePortableNullableString(
        payload.staffProfilePhotoPath ??
          payload.staff_profile_photo_path ??
          payload.avatarPath ??
          payload.avatar_path,
      ),
    })
  );
}

function normalizePortableDeskStaffRow(value: unknown): PosDeskStaff | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const payload = value as Record<string, unknown>;
  const id = normalizePortableString(payload.id);
  const displayName = normalizePortableString(
    payload.display_name ?? payload.displayName,
  );

  if (!id || !displayName) {
    return null;
  }

  const checkInSequence = payload.check_in_sequence ?? payload.checkInSequence;
  const isActive = payload.is_active ?? payload.isActive;

  return {
    avatar_url: normalizePortableDeskStaffAvatarUrl(payload),
    service_status: payload.service_status === "working" ? "working" : "ready",
    check_in_at: normalizePortableNullableString(
      payload.check_in_at ?? payload.checkInAt,
    ),
    check_in_sequence:
      checkInSequence === null || checkInSequence === undefined
        ? null
        : normalizePortableNumber(checkInSequence),
    display_name: displayName,
    id,
    is_active: isActive === undefined ? true : Boolean(isActive),
    job_title: normalizePortableNullableString(
      payload.job_title ?? payload.jobTitle,
    ),
    today_status: normalizePortableStaffStatus(
      payload.today_status ?? payload.todayStatus ?? payload.status,
    ),
    turns: normalizePortableDeskTurns(payload.turns),
  };
}

function normalizePortableDeskStaffRows(value: unknown) {
  return Array.isArray(value)
    ? value
        .map(normalizePortableDeskStaffRow)
        .filter((member): member is PosDeskStaff => Boolean(member))
    : [];
}

function normalizePortableRequestedService(
  value: unknown,
): CustomerVisitRequestedService | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const payload = value as Record<string, unknown>;
  const id = normalizePortableString(payload.id);
  const name = normalizePortableString(payload.name);

  if (!id || !name) {
    return null;
  }

  return {
    ...(payload.assignedStaffId === undefined ? {} : { assignedStaffId: normalizePortableNullableString(payload.assignedStaffId) }),
    ...(payload.assignedStaffName === undefined ? {} : { assignedStaffName: normalizePortableNullableString(payload.assignedStaffName) }),
    basePrice: normalizePortableNumber(payload.basePrice ?? payload.base_price),
    category: normalizePortableNullableString(payload.category),
    durationMinutes: normalizePortableNumber(
      payload.durationMinutes ?? payload.duration_minutes,
    ),
    id,
    name,
    sortOrder: Math.max(
      1,
      Math.round(
        normalizePortableNumber(payload.sortOrder ?? payload.sort_order) || 1,
      ),
    ),
  };
}

function normalizePortableRequestedServices(
  value: unknown,
): CustomerVisitRequestedService[] {
  return Array.isArray(value)
    ? value
        .map(normalizePortableRequestedService)
        .filter((service): service is CustomerVisitRequestedService =>
          Boolean(service),
        )
    : [];
}

const PORTABLE_VISIT_SOURCES = new Set<CustomerVisitSource>([
  "appointment",
  "customer_screen",
  "walk_in",
]);
const PORTABLE_VISIT_STATUSES = new Set<CustomerVisitStatus>([
  "cancelled",
  "checkout",
  "completed",
  "in_service",
  "waiting",
]);
const PORTABLE_TICKET_STATUSES = new Set<PosTicketStatus>([
  "open",
  "closed",
  "cancelled",
  "voided",
]);

function normalizePortableVisitSource(value: unknown): CustomerVisitSource {
  return typeof value === "string" &&
    PORTABLE_VISIT_SOURCES.has(value as CustomerVisitSource)
    ? (value as CustomerVisitSource)
    : "customer_screen";
}

function normalizePortableVisitStatus(value: unknown): CustomerVisitStatus {
  return typeof value === "string" &&
    PORTABLE_VISIT_STATUSES.has(value as CustomerVisitStatus)
    ? (value as CustomerVisitStatus)
    : "waiting";
}

function normalizePortableWaitingVisit(
  value: unknown,
): CustomerVisitQueueItem | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const payload = value as Record<string, unknown>;
  const checkedInAt = normalizePortableString(payload.checkedInAt);
  const customerId = normalizePortableString(payload.customerId);
  const customerName = normalizePortableString(payload.customerName);
  const id = normalizePortableString(payload.id);
  const salonId = normalizePortableString(payload.salonId);

  if (!checkedInAt || !customerId || !customerName || !id || !salonId) {
    return null;
  }

  return {
    appointmentId: normalizePortableNullableString(payload.appointmentId),
    appointmentStartAt: normalizePortableNullableString(
      payload.appointmentStartAt,
    ),
    queueKind: payload.queueKind === "booking" ? "booking" : "visit",
    queueNumber: typeof payload.queueNumber === "number" ? payload.queueNumber : null,
    visitId: payload.queueKind === "booking" ? null : normalizePortableNullableString(payload.visitId) ?? id,
    appointmentUpdatedAt: normalizePortableNullableString(payload.appointmentUpdatedAt),
    assignedStaffId: normalizePortableNullableString(payload.assignedStaffId),
    assignedStaffName: normalizePortableNullableString(
      payload.assignedStaffName,
    ),
    checkedInAt,
    customerId,
    customerName,
    customerPhone: normalizePortableNullableString(payload.customerPhone),
    id,
    requestedServices: normalizePortableRequestedServices(
      payload.requestedServices,
    ),
    salonId,
    serviceLabel: normalizePortableNullableString(payload.serviceLabel),
    source: normalizePortableVisitSource(payload.source),
    status: normalizePortableVisitStatus(payload.status),
    ticketId: normalizePortableNullableString(payload.ticketId),
  };
}

function normalizePortableWaitingVisits(value: unknown) {
  return Array.isArray(value)
    ? value
        .map(normalizePortableWaitingVisit)
        .filter((visit): visit is CustomerVisitQueueItem => Boolean(visit))
    : [];
}

function normalizePortableDisplayVisit(
  value: unknown,
): CustomerDisplayVisit | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const payload = value as Record<string, unknown>;
  const checkedInAt = normalizePortableString(payload.checkedInAt);
  const customerId = normalizePortableString(payload.customerId);
  const id = normalizePortableString(payload.id);

  if (!checkedInAt || !customerId || !id) {
    return null;
  }

  return {
    appointmentId: normalizePortableNullableString(payload.appointmentId),
    checkedInAt,
    customerId,
    firstName: normalizePortableNullableString(payload.firstName),
    id,
    requestedServices: normalizePortableRequestedServices(
      payload.requestedServices,
    ),
    source: normalizePortableVisitSource(payload.source),
    status: normalizePortableVisitStatus(payload.status),
    ticketId: normalizePortableNullableString(payload.ticketId),
  };
}

function readPortableResultPayload(value: unknown) {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

function normalizePortableTicketStatus(value: unknown): PosTicketStatus {
  return typeof value === "string" &&
    PORTABLE_TICKET_STATUSES.has(value as PosTicketStatus)
    ? (value as PosTicketStatus)
    : "open";
}

function normalizePortableDiscountType(value: unknown): PosTicketDiscountType {
  return value === "percentage" ? "percentage" : "fixed_amount";
}

function normalizePortableTipType(value: unknown): PosTicketTipType {
  return value === "percentage" ? "percentage" : "fixed_amount";
}

function normalizePortableTicketTurnPart(
  value: unknown,
  fallback: {
    createdAt: string;
    index: number;
    itemId: string;
    staffId: string | null;
    ticketId: string;
    workDate: string;
  },
): PortableTicketTurnPart | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const payload = value as Record<string, unknown>;
  const amount = normalizePortableNumber(payload.amount);
  const turnIndex =
    normalizePortableNumber(payload.turnIndex ?? payload.turn_index) ||
    fallback.index;
  const rawTurnType = normalizePortableString(
    payload.turnType ?? payload.turn_type,
  );
  const createdAt =
    normalizePortableString(payload.createdAt ?? payload.created_at) ||
    fallback.createdAt;
  const ticketItemId =
    normalizePortableString(payload.ticketItemId ?? payload.ticket_item_id) ||
    fallback.itemId;
  const ticketId =
    normalizePortableString(payload.ticketId ?? payload.ticket_id) ||
    fallback.ticketId;

  return {
    amount,
    createdAt,
    id:
      normalizePortableString(payload.id) ||
      `${fallback.itemId}:part:${turnIndex}`,
    staffId:
      normalizePortableNullableString(payload.staffId ?? payload.staff_id) ??
      fallback.staffId,
    ticketId,
    ticketItemId,
    turnIndex,
    turnType: rawTurnType === "large" ? "large" : "small",
    workDate:
      normalizePortableString(payload.workDate ?? payload.work_date) ||
      fallback.workDate,
  };
}

function normalizePortableTicketItem(
  value: unknown,
  fallback: {
    openedAt: string;
    ticketId: string;
    workDate: string;
  },
): PortableTicketItemRow | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const payload = value as Record<string, unknown>;
  const id = normalizePortableString(payload.id);
  const serviceName =
    normalizePortableString(payload.serviceName ?? payload.service_name) ||
    "Service";

  if (!id) {
    return null;
  }

  const rawTurnParts = payload.turnParts ?? payload.turn_parts;
  const createdAt =
    normalizePortableString(payload.createdAt ?? payload.created_at) ||
    fallback.openedAt;
  const staffId = normalizePortableNullableString(
    payload.staffId ?? payload.staff_id,
  );

  return {
    createdAt,
    id,
    lineTotal: normalizePortableNumber(payload.lineTotal ?? payload.line_total),
    posTicketId:
      normalizePortableString(payload.posTicketId ?? payload.pos_ticket_id) ||
      fallback.ticketId,
    runningTurnBig:
      payload.runningTurnBig === null || payload.runningTurnBig === undefined
        ? null
        : normalizePortableNumber(
            payload.runningTurnBig ?? payload.running_turn_big,
          ),
    runningTurnSmall:
      payload.runningTurnSmall === null ||
      payload.runningTurnSmall === undefined
        ? null
        : normalizePortableNumber(
            payload.runningTurnSmall ?? payload.running_turn_small,
          ),
    serviceId: normalizePortableNullableString(
      payload.serviceId ?? payload.service_id,
    ),
    serviceName,
    staffId,
    staffName: normalizePortableNullableString(
      payload.staffName ?? payload.staff_name,
    ),
    turnParts: Array.isArray(rawTurnParts)
      ? rawTurnParts
          .map((part, index) =>
            normalizePortableTicketTurnPart(part, {
              createdAt,
              index: index + 1,
              itemId: id,
              staffId,
              ticketId: fallback.ticketId,
              workDate: fallback.workDate,
            }),
          )
          .filter((part): part is PortableTicketTurnPart => Boolean(part))
      : [],
  };
}

function normalizePortableTicketStaffEarning(
  value: unknown,
): PortableTicketStaffEarningRow | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const payload = value as Record<string, unknown>;
  const staffId = normalizePortableString(payload.staffId ?? payload.staff_id);

  if (!staffId) {
    return null;
  }

  return {
    manualTipAmount:
      payload.manualTipAmount === null ||
      payload.manual_tip_amount === null ||
      payload.manualTipAmount === undefined ||
      payload.manual_tip_amount === undefined
        ? null
        : normalizePortableNumber(
            payload.manualTipAmount ?? payload.manual_tip_amount,
          ),
    staffId,
    tipAmount: normalizePortableNumber(payload.tipAmount ?? payload.tip_amount),
    tipIsManual: Boolean(payload.tipIsManual ?? payload.tip_is_manual),
  };
}

function normalizePortableTicketAdjustment(
  value: unknown,
): PortableTicketAdjustmentRow | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const payload = value as Record<string, unknown>;
  const eventAction = ticketAdjustmentEventAction(
    payload.eventAction ?? payload.event_action,
  );
  if (eventAction === "draft" || eventAction === "created") return null;
  const financialBefore =
    payload.financialInputBeforeValues ?? payload.financial_input_before_values;
  const financialAfter =
    payload.financialInputAfterValues ?? payload.financial_input_after_values;
  const id = normalizePortableString(payload.id);
  const ticketId = normalizePortableString(
    payload.ticketId ?? payload.ticket_id,
  );
  const rawAction = normalizePortableString(payload.action);
  const createdAt = normalizePortableString(
    payload.createdAt ?? payload.created_at,
  );

  if (
    !id ||
    !ticketId ||
    !createdAt ||
    !["item_corrected", "item_removed", "item_replaced"].includes(rawAction)
  ) {
    return null;
  }

  const createdByUserPayload = readPortableResultPayload(
    payload.createdByUser ?? payload.created_by_user,
  );
  const createdByUserId = normalizePortableString(createdByUserPayload.id);

  return {
    action: rawAction as PortableTicketAdjustmentRow["action"],
    eventAction,
    financialInputEventId: normalizePortableNullableString(
      payload.financialInputEventId ?? payload.financial_input_event_id,
    ),
    financialInputBeforeValues:
      financialBefore !== null &&
      typeof financialBefore === "object" &&
      !Array.isArray(financialBefore)
        ? (financialBefore as Record<string, unknown>)
        : null,
    financialInputAfterValues:
      financialAfter !== null &&
      typeof financialAfter === "object" &&
      !Array.isArray(financialAfter)
        ? (financialAfter as Record<string, unknown>)
        : null,
    afterSnapshot: payload.afterSnapshot ?? payload.after_snapshot ?? {},
    beforeSnapshot: payload.beforeSnapshot ?? payload.before_snapshot ?? {},
    createdAt,
    createdBy: normalizePortableNullableString(
      payload.createdBy ?? payload.created_by,
    ),
    createdByUser: createdByUserId
      ? {
          displayName: normalizePortableNullableString(
            createdByUserPayload.displayName ??
              createdByUserPayload.display_name,
          ),
          email: normalizePortableNullableString(createdByUserPayload.email),
          id: createdByUserId,
        }
      : null,
    id,
    reason: normalizePortableString(payload.reason),
    ticketId,
  };
}

function normalizePortableTicket(value: unknown): PortableTicketRow | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const payload = value as Record<string, unknown>;
  const id = normalizePortableString(payload.id);
  const openedAt = normalizePortableString(
    payload.openedAt ?? payload.opened_at,
  );
  const workDate =
    normalizePortableString(payload.workDate ?? payload.work_date) ||
    openedAt.slice(0, 10);

  if (!id || !openedAt) {
    return null;
  }

  return {
    adjustments: Array.isArray(payload.adjustments)
      ? payload.adjustments
          .map(normalizePortableTicketAdjustment)
          .filter((adjustment): adjustment is PortableTicketAdjustmentRow =>
            Boolean(adjustment),
          )
      : [],
    closedAt: normalizePortableNullableString(
      payload.closedAt ?? payload.closed_at,
    ),
    createdAt:
      normalizePortableString(payload.createdAt ?? payload.created_at) ||
      openedAt,
    customerEmail: normalizePortableNullableString(
      payload.customerEmail ?? payload.customer_email,
    ),
    customerId: normalizePortableNullableString(
      payload.customerId ?? payload.customer_id,
    ),
    customerName: normalizePortableNullableString(
      payload.customerName ?? payload.customer_name,
    ),
    customerPhone: normalizePortableNullableString(
      payload.customerPhone ?? payload.customer_phone,
    ),
    discountAmount: normalizePortableNumber(
      payload.discountAmount ?? payload.discount_amount,
    ),
    discountType: normalizePortableDiscountType(
      payload.discountType ?? payload.discount_type,
    ),
    discountValue: normalizePortableNumber(
      payload.discountValue ?? payload.discount_value,
    ),
    id,
    items: Array.isArray(payload.items)
      ? payload.items
          .map((item) =>
            normalizePortableTicketItem(item, {
              openedAt,
              ticketId: id,
              workDate,
            }),
          )
          .filter((item): item is PortableTicketItemRow => Boolean(item))
      : [],
    openedAt,
    workspaceRevision: normalizePortableNumber(payload.workspaceRevision),
    paid: normalizePortableNumber(payload.paid),
    remaining: normalizePortableNumber(payload.remaining),
    serviceCount: normalizePortableNumber(
      payload.serviceCount ?? payload.service_count,
    ),
    sourceBookingId: normalizePortableNullableString(
      payload.sourceBookingId ?? payload.source_booking_id,
    ),
    staffEarnings: (Array.isArray(payload.staffEarnings)
      ? payload.staffEarnings
      : Array.isArray(payload.staff_earnings)
        ? payload.staff_earnings
        : []
    )
      .map(normalizePortableTicketStaffEarning)
      .filter((earning): earning is PortableTicketStaffEarningRow =>
        Boolean(earning),
      ),
    status: normalizePortableTicketStatus(payload.status),
    subtotal: normalizePortableNumber(payload.subtotal),
    taxAmount: normalizePortableNumber(payload.taxAmount ?? payload.tax_amount),
    taxRate: normalizePortableNumber(payload.taxRate ?? payload.tax_rate),
    ticketNumber:
      normalizePortableString(payload.ticketNumber ?? payload.ticket_number) ||
      "Ticket",
    ticketSequence: normalizePortableNumber(
      payload.ticketSequence ?? payload.ticket_sequence,
    ),
    tipAmount: normalizePortableNumber(payload.tipAmount ?? payload.tip_amount),
    tipType: normalizePortableTipType(payload.tipType ?? payload.tip_type),
    tipValue: normalizePortableNumber(payload.tipValue ?? payload.tip_value),
    total: normalizePortableNumber(payload.total),
  };
}

function normalizePortableReportClosingInputs(value: unknown) {
  const payload =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};

  return {
    tipInput:
      payload.tipInput == null
        ? null
        : normalizePortableNumber(payload.tipInput),
    entered: payload.entered === true,
    cashAmount: normalizePortableNumber(payload.cashAmount),
    creditCardAmount: normalizePortableNumber(payload.creditCardAmount),
    note: normalizePortableNullableString(payload.note),
    otherAmount: normalizePortableNumber(payload.otherAmount),
    status: normalizePortableString(payload.status) || "draft",
  };
}

function normalizePortableReportLock(value: unknown) {
  const payload =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};

  return {
    isLocked: Boolean(payload.isLocked),
    status: normalizePortableString(payload.status) || "draft",
  };
}

function normalizePortableReconciliationStatus(
  value: unknown,
): PortableReportData["totals"]["reconciliationStatus"] {
  return value === "balanced" || value === "over" || value === "short"
    ? value
    : "short";
}

function readString(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function readPortableReturnTo(formData: FormData) {
  const value = readString(formData, "return_to");

  if (value === "/pos/customer-display") {
    return value;
  }

  return "/pos/portable";
}

function readPortableTicketReturnTo(formData: FormData) {
  const value = readString(formData, "return_to");

  if (
    value === "/pos/portable/ticket" ||
    value.startsWith("/pos/portable/ticket?")
  ) {
    return value;
  }

  return "/pos/portable/ticket";
}

function redirectWithPortableTicketError(
  message: string,
  returnPath = "/pos/portable/ticket",
): never {
  const params = new URLSearchParams({ error: message });
  const separator = returnPath.includes("?") ? "&" : "?";

  redirect(`${returnPath}${separator}${params.toString()}`);
}

function readPortableJsonArray(formData: FormData, key: string): unknown[] {
  const value = readString(formData, key);

  if (!value) {
    return [];
  }

  const parsed = JSON.parse(value);

  if (!Array.isArray(parsed)) {
    throw new Error(`${key} must be an array.`);
  }

  return parsed;
}

function normalizeLiveDraftStaffLines(
  lines: PosLiveDraftReceiptLine[] | null,
): PosLiveDraftReceiptLine[] {
  if (!Array.isArray(lines)) {
    return [];
  }

  return lines
    .map((line, index) => ({
      amount: Number(line.amount) || 0,
      amountInput: line.amountInput ?? String(Number(line.amount) || ""),
      amountParts: Array.isArray(line.amountParts)
        ? line.amountParts.map((part) => Number(part)).filter(Number.isFinite)
        : [],
      id: line.id || `line-${index + 1}`,
      label: line.label || `Service ${index + 1}`,
      serviceId: line.serviceId ?? null,
      sortOrder: Number(line.sortOrder ?? index + 1),
      staffId: line.staffId,
      staffName: line.staffName || "Assigned staff",
    }))
    .filter((line) => Boolean(line.staffId));
}

function normalizeLiveDraftCustomer(
  customer: PosLiveDraftCustomer | null,
): PosLiveDraftCustomer | null {
  if (!customer) {
    return null;
  }

  return {
    id: customer.id ?? null,
    name: customer.name,
    phone: customer.phone ?? null,
    requestedServices: normalizePortableRequestedServices(
      customer.requestedServices,
    ),
    visitId: customer.visitId ?? null,
  };
}

function normalizeLiveDraft(
  value: PosLiveDraftView | null,
): PosLiveDraftView | null {
  if (!value) {
    return null;
  }

  const tip = Number(value.tip ?? 0);
  const total = Number(value.total ?? 0);

  return {
    completed_at: value.completed_at ?? null,
    customer: normalizeLiveDraftCustomer(value.customer),
    customer_handoff_started_at: value.customer_handoff_started_at ?? null,
    customer_version: Number(value.customer_version ?? 0),
    discount: Number(value.discount ?? 0),
    id: value.id,
    last_customer_action_id: value.last_customer_action_id ?? null,
    last_tip_action_id: value.last_tip_action_id ?? null,
    receipt_version: Number(value.receipt_version ?? 0),
    reset_at: value.reset_at ?? null,
    selected_staff_id: value.selected_staff_id,
    salon_id: value.salon_id,
    server_now: value.server_now ?? new Date().toISOString(),
    staff_lines: normalizeLiveDraftStaffLines(value.staff_lines),
    status: value.status,
    subtotal: Number(value.subtotal ?? 0),
    tax: Number(value.tax ?? 0),
    tip,
    token: value.token,
    total,
    total_before_tip:
      Number(value.total_before_tip ?? Number.NaN) || Math.max(0, total - tip),
    updated_at: value.updated_at,
    version: Number(value.version ?? 0),
  };
}

async function readPortablePosCookieSession() {
  const cookieStore = await cookies();
  if (cookieStore.get("kingpos-portable-local-lock")?.value === "1")
    return null;
  const keyId = cookieStore.get(PORTABLE_POS_KEY_ID_COOKIE)?.value ?? "";
  const signature = cookieStore.get(PORTABLE_POS_SIGNATURE_COOKIE)?.value ?? "";

  if (!keyId || !signature) {
    return null;
  }

  return { keyId, signature };
}

export async function getRememberedPortablePosAccessId() {
  const cookieStore = await cookies();
  return cookieStore.get(PORTABLE_POS_REMEMBERED_ID_COOKIE)?.value ?? "";
}

export async function signInPortablePosAction(
  _state: PortablePosLoginState,
  formData: FormData,
): Promise<PortablePosLoginState> {
  // Reject cached clients before they can reserve an ID and then fail its
  // authority-bound writer protocol. Existing admitted sessions are unchanged.
  if (!supportsPortableSessionProtocol(formData.get("client_protocol"))) {
    return { error: PORTABLE_SESSION_UPGRADE_MESSAGE, requiresReload: true };
  }
  const accessId = readString(formData, "access_id");
  const passcode = readString(formData, "passcode");
  const rememberId = formData.get("remember_id") === "on";
  const returnTo = readPortableReturnTo(formData);
  const transferRequestId = readString(formData, "transfer_request_id").trim();
  const modernAdmission = formData.has("transfer_request_id");
  const transferConfirm = formData.get("transfer_confirm") === "yes";
  const expectedGeneration = readString(formData, "transfer_expected_generation").trim();
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
  if ((modernAdmission && !uuid.test(transferRequestId)) || (transferConfirm && (!modernAdmission || !uuid.test(expectedGeneration)))) {
    return { error: "Reconnect and confirm this POS sign-in again." };
  }

  if (!accessId || !/^\d{4}$/.test(passcode)) {
    return { error: "Enter the pair ID and 4-digit passcode." };
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return {
      error: "This feature is temporarily unavailable. Please try again later.",
    };
  }

  const requestHeaders = await headers();
  const deviceCookies = await cookies();
  const deviceId = deviceCookies.get("kingpos-workspace-device")?.value;
  const deviceSecret = deviceCookies.get("reylumi-portable-device-secret")?.value;
  if(!deviceId||!deviceSecret)return{error:'Reconnect and try signing in again.'};
  const deviceLabel = readString(formData, "device_label").trim() || accessId;
  if (!deviceLabel || deviceLabel.length > 64) return { error: "Enter a device name (1–64 characters)." };
  let enrollment;
  try {
    const { admitPortablePosRole } = await import("@/lib/portable-workstation-server");
    enrollment = await admitPortablePosRole({
      accessId, passcode, deviceId, deviceSecret, label: deviceLabel,
      userAgent: requestHeaders.get("user-agent") ?? "",
      requestId: modernAdmission ? transferRequestId : randomUUID(),
      confirm: transferConfirm, expectedGeneration: transferConfirm ? expectedGeneration : undefined,
      legacyResume: !modernAdmission,
    });
  } catch {
    return { error: "The sign-in result could not be confirmed. Reconnect and retry with the same ID and passcode.", retryable: true };
  }
  const { data: admission, error } = enrollment;

  if (error) {
    if (enrollment.status === 0) return { error: "The sign-in result could not be confirmed. Reconnect and retry with the same ID and passcode.", retryable: true };
    return { error: error.message };
  }

  if (!admission) {
    return { error: "POS ID or passcode is incorrect." };
  }

  if (admission.error) {
    const message = String(admission.error);
    return { error: message.startsWith("This POS ID is registered to ")
      ? "This ID is already in use. Open the Owner app to sign out this ID or create another ID."
      : message };
  }

  if (admission.kind === "transfer_required") {
    if (admission.role !== "staff" || !uuid.test(String(admission.expectedGeneration ?? ""))) {
      return { error: "The POS transfer could not be confirmed. Reconnect and try again." };
    }
    if (!modernAdmission) return { error: "This ID is already in use. Open the Owner app to sign out this ID or create another ID." };
    return { error: null, transferRequestId, admission: {
      kind: "transfer_required", role: "staff", expectedGeneration: admission.expectedGeneration,
      ...(typeof admission.deviceLabel === "string" ? { deviceLabel: admission.deviceLabel.slice(0, 64) } : {}),
    } };
  }
  const data = admission.data;
  if (admission.kind !== "ready" || admission.role !== "staff" || !data ||
    !uuid.test(String(data.key_id ?? "")) || typeof data.signature !== "string" || !data.signature ||
    typeof data.access_id !== "string" || !/^[a-f0-9]{64}$/.test(String(admission.handoffNonce ?? ""))) {
    return { error: "The sign-in result could not be confirmed. Reconnect and retry with the same ID and passcode.", retryable: true };
  }
  const result = data as PortablePosSignInResult;
  const cookieStore = await cookies();
  // A new ID or authority generation cannot reuse the revoked writer cookie.
  // A retry of the same valid session keeps its selected counter unchanged.
  if(cookieStore.get(PORTABLE_POS_KEY_ID_COOKIE)?.value!==result.key_id ||
    cookieStore.get(PORTABLE_POS_SIGNATURE_COOKIE)?.value!==result.signature)cookieStore.delete("reylumi-portable-workstation");
  cookieStore.set("kingpos-workspace-device", deviceId, cookieOptions(31536000));
  cookieStore.set("reylumi-portable-device-secret", deviceSecret, cookieOptions(31536000));
  cookieStore.delete("kingpos-portable-local-lock");
  cookieStore.set(PORTABLE_POS_KEY_ID_COOKIE, result.key_id, cookieOptions(31536000));
  cookieStore.set(
    PORTABLE_POS_SIGNATURE_COOKIE,
    result.signature,
    cookieOptions(31536000),
  );

  if (rememberId) {
    cookieStore.set(
      PORTABLE_POS_REMEMBERED_ID_COOKIE,
      result.access_id,
      cookieOptions(60 * 60 * 24 * 365),
    );
  } else {
    cookieStore.delete(PORTABLE_POS_REMEMBERED_ID_COOKIE);
  }

  // Each ID has one counter. Bind it before checkout can mount; Owner cookies
  // never participate in this selection and the original draft is preserved.
  try {
    const { getPortableWorkstationSession, handlePortableWorkstationRequest } = await import("@/lib/portable-workstation-server");
    const req = new Request(`${process.env.NODE_ENV === "production" ? "https" : "http"}://${requestHeaders.get("host") || "localhost"}/api/pos/workstation`);
    const state = await getPortableWorkstationSession(req, "staff");
    const selectedStation = state.workstations?.find(station => station.id === data.workstation_id);
    if (!state.current && !selectedStation && (state.workstations?.length ?? 0) > 1) return { error: "This POS ID has multiple existing counters. In Owner Settings, select its counter and release the device, then sign in again. No receipts were moved." };
    if (!state.current) await handlePortableWorkstationRequest(req, state.workstations?.length
      ? { action: "select", workstationId: selectedStation?.id ?? state.workstations[0].id }
      : { action: "create", label: deviceLabel });
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : "Reconnect to finish registering this POS." };
  }
  // Only a real successful PIN submission may mint a document handoff. Its
  // private session signature stays in HttpOnly cookies, never action state.
  // Redirect from the cookie-writing action itself. A returned client effect
  // can be unmounted by Next's cookie-triggered Server Component refresh.
  redirect(returnTo + "?" + new URLSearchParams({ portable_reentry: randomUUID(), portable_handoff: admission.handoffNonce }));
}

export async function logoutPortablePosAction() {
  // Cached clients cannot release ID authority with a Portable credential.
  throw new Error("Open the Owner app to sign out this ID, change its passcode or delete it.");
}

export async function forgetPortablePosAccessIdAction() {
  const cookieStore = await cookies();
  cookieStore.delete(PORTABLE_POS_REMEMBERED_ID_COOKIE);
  // Forgetting an input preference never revokes or releases ID authority.
  redirect("/pos/portable");
}

export async function getCurrentPortablePosSession() {
  const session = await readPortablePosCookieSession();

  if (!session) {
    return null;
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return null;
  }

  const { data, error } = await supabase.rpc(
    "get_pos_portable_access_context",
    {
      p_key_id: session.keyId,
      p_session_signature: session.signature,
    },
  );

  if (error || !data) {
    return null;
  }

  return admittedPortableSession(data,session,supabase);
}

async function admittedPortableSession(data:unknown,session:{keyId:string;signature:string},supabase:NonNullable<ReturnType<typeof createSupabaseServerClient>>){
 const {data:admission,error}=await supabase.rpc('get_portable_device_admission',{p_key:session.keyId,p_signature:session.signature});
 if(error)throw Error('Update Portable and reconnect to confirm this device registration.');
 return normalizePortableSession({...data as Record<string,unknown>,enrollment_generation:admission?.generation,device_id:admission?.deviceId,legacy_draft_tokens:admission?.legacyDraftTokens});
}

async function requirePortablePosSession() {
  const session = await readPortablePosCookieSession();

  if (!session) {
    throw new Error("Portable POS is logged out.");
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    throw new Error(
      "This feature is temporarily unavailable. Please try again later.",
    );
  }

  await assertPortableWorkstationWriter({ keyId: session.keyId });
  return {
    ...session,
    supabase: portableWorkstationRpcClient(supabase, {keyId:session.keyId}),
  };
}

const requirePortablePosSessionContext = cache(
  async function requirePortablePosSessionContext() {
    const session = await readPortablePosCookieSession();

    if (!session) {
      throw new Error("Portable POS is logged out.");
    }

    const supabase = createSupabaseServerClient();

    if (!supabase) {
      throw new Error(
        "This feature is temporarily unavailable. Please try again later.",
      );
    }

    const { data, error } = await supabase.rpc(
      "get_pos_portable_access_context",
      {
        p_key_id: session.keyId,
        p_session_signature: session.signature,
      },
    );
    const portableSession = await admittedPortableSession(data,session,supabase);

    if (error || !portableSession) {
      throw new Error("Portable POS session expired. Log in again.");
    }

    await assertPortableWorkstationWriter({ keyId: session.keyId });

    return {
      ...session,
      portableSession,
      supabase: portableWorkstationRpcClient(supabase, {keyId:session.keyId}),
    };
  },
);

async function requirePortableCapability(capability: PortablePosCapability) {
  const context = await requirePortablePosSessionContext();

  if (!hasPortableCapability(context.portableSession, capability)) {
    if (capability === PORTABLE_POS_CAPABILITIES.turnAdjust) {
      throw new Error(PORTABLE_TURN_ADJUST_DISABLED_MESSAGE);
    }
    throw new Error(
      "This Portable POS device is not allowed to open that area.",
    );
  }

  return context;
}

async function getPortableBusinessDate(input: {
  fallback?: string;
  salonId: string;
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
}) {
  const fallback = input.fallback ?? getTodayDate();

  if (!input.supabase) {
    return fallback;
  }

  const { data, error } = await input.supabase.rpc("get_salon_business_date", {
    p_salon_id: input.salonId,
  });

  if (error || typeof data !== "string") {
    return fallback;
  }

  return data;
}

async function loadPortablePosDeskData(): Promise<{
  pairedWorkstation: boolean;
  salonId: string;
  defaults: typeof POS_DESK_DEFAULTS;
  liveDraft: PosLiveDraftView | null;
  salonLogoUrl: string | null;
  salonName: string;
  services: PosDeskService[];
  staff: PosDeskStaff[];
  today: string;
  waitingVisits: CustomerVisitQueueItem[];
}> {
  const { keyId, portableSession, signature, supabase } =
    await requirePortablePosSessionContext();
  const today = await getPortableBusinessDate({
    salonId: portableSession.salon_id,
    supabase,
  });
  const { data, error } = await supabase.rpc("get_pos_portable_desk_data", {
    p_key_id: keyId,
    p_session_signature: signature,
    p_work_date: today,
  });

  if (error) {
    throw new Error(error.message);
  }

  if (!data) {
    throw new Error("Portable POS session expired. Log in again.");
  }

  const payload = data as PortableDeskRpcData;
  const settings = normalizePosSettingsPayload(payload.settings);

  const deviceId = (await cookies()).get("kingpos-workspace-device")?.value;
  if (deviceId) {
    const bound = await supabase.rpc("get_pos_workspace_draft", {
      p_key: keyId,
      p_signature: signature,
      p_device: deviceId,
    });
    if (bound.error) throw new Error(bound.error.message);
    payload.liveDraft = bound.data;
  }
  // The final resolver already verifies this device/writer and reads its exact
  // bound draft. Use that same result for presentation instead of validating
  // the identical writer a second time immediately before it.
  const [draft, services] = await Promise.all([
    resolvePortableWorkstationDraftState({ keyId, deviceId, liveDraft: normalizeLiveDraft((payload.liveDraft ?? payload.live_draft ?? null) as PosLiveDraftView | null) }),
    withPortableServiceAddOns(payload.services ?? [], portableSession.salon_id),
  ]);

  return {
    pairedWorkstation: draft.pairedWorkstation,
    defaults: getPosDeskDefaults(settings),
    salonId: portableSession.salon_id,
    liveDraft: draft.liveDraft,
    salonLogoUrl: settings.salonLogoUrl,
    salonName:
      normalizePortableString(payload.salonName ?? payload.salon_name) ||
      portableSession.salon_name,
    services,
    staff: normalizePortableDeskStaffRows(payload.staff),
    today,
    waitingVisits: normalizePortableWaitingVisits(
      payload.waitingVisits ?? payload.waiting_visits,
    ),
  };
}

async function loadPortableReferenceData(input: {
  keyId: string;
  salonName: string;
  signature: string;
  supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>;
}) {
  const { data, error } = await input.supabase.rpc(
    "get_pos_portable_reference_data",
    {
      p_key_id: input.keyId,
      p_session_signature: input.signature,
    },
  );

  if (error || !data) {
    throw new Error(
      error?.message ?? "Portable reference data is unavailable.",
    );
  }

  const payload = data as PortableDeskRpcData;

  return {
    salonName:
      normalizePortableString(payload.salonName ?? payload.salon_name) ||
      input.salonName,
    services: payload.services ?? [],
    staff: normalizePortableDeskStaffRows(payload.staff),
  };
}

export async function getPortablePosDeskData(protocolVersion: 1 | 2 = 1): Promise<{
  pairedWorkstation: boolean;
  canAdjustStaffTurn: boolean;
  salonId: string;
  defaults: typeof POS_DESK_DEFAULTS;
  liveDraft: PosLiveDraftView | null;
  salonLogoUrl: string | null;
  salonName: string;
  services: PosDeskService[];
  staff: PosDeskStaff[];
  today: string;
  waitingVisits: CustomerVisitQueueItem[];
}> {
  // Both supported wire versions now expose physical check-ins only.
  void protocolVersion;
  const { portableSession, keyId, signature, supabase } = await requirePortableCapability(
    PORTABLE_POS_CAPABILITIES.posUse,
  );
  const [deskData, queue] = await Promise.all([
    loadPortablePosDeskData(),
    supabase.rpc("get_pos_portable_waiting_queue_v2", {p_key_id:keyId,p_session_signature:signature}),
  ]);
  if(queue.error) throw new Error("Could not load the current waiting list.");
  return {
    ...deskData,
    waitingVisits:normalizePortableWaitingVisits(queue.data).filter(visit=>visit.queueKind!=="booking"),
    canAdjustStaffTurn: hasPortableCapability(
      portableSession,
      PORTABLE_POS_CAPABILITIES.turnAdjust,
    ),
  };
}

export async function getPortableWorkspaceStaff(ids?: string[]) {
  const { keyId, signature, supabase } =
    await requirePortablePosSessionContext();
  const { data, error } = await supabase.rpc("get_pos_workspace_staff", {
    p_key: keyId,
    p_signature: signature,
    p_ids: ids ?? null,
  });
  if (error || !data) throw new Error("Unable to refresh staff");
  return { ...data, staff: normalizePortableDeskStaffRows(data.staff) };
}

export async function getPortableTodayData(): Promise<PortableTodayData> {
  await requirePortableCapability(PORTABLE_POS_CAPABILITIES.todayView);
  const deskData = await loadPortablePosDeskData();

  return {
    currentTotal: deskData.liveDraft?.total ?? 0,
    openReceiptLines: deskData.liveDraft?.staff_lines.length ?? 0,
    salonName: deskData.salonName,
    staff: deskData.staff.map((member) => ({
      displayName: member.display_name,
      id: member.id,
      jobTitle: member.job_title,
      largeTurns: member.turns.largeTurns,
      smallTurns: member.turns.smallTurns,
      status: member.today_status,
      totalTurns: member.turns.totalTurns,
    })),
    today: deskData.today,
  };
}

function normalizePortableCheckInRow(
  value: unknown,
): PortableCheckInStaffRow | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const payload = value as Record<string, unknown>;
  const id = normalizePortableString(payload.id);
  const displayName = normalizePortableString(payload.displayName);

  if (!id || !displayName) {
    return null;
  }

  return {
    avatarUrl: getStaffProfileAvatarUrl({
      accountAvatarUrl: normalizePortableNullableString(
        payload.accountAvatarUrl ?? payload.account_avatar_url,
      ),
      beautyAvatarUrl: normalizePortableNullableString(
        payload.beautyAvatarUrl ?? payload.beauty_avatar_url,
      ),
      staffProfilePhotoPath: normalizePortableNullableString(
        payload.staffProfilePhotoPath ??
          payload.staff_profile_photo_path ??
          payload.avatarPath ??
          payload.avatar_path,
      ),
    }),
    checkInAt: normalizePortableNullableString(payload.checkInAt),
    checkInSequence:
      payload.checkInSequence === null || payload.checkInSequence === undefined
        ? null
        : normalizePortableNumber(payload.checkInSequence),
    displayName,
    id,
    isPasscodeDefault: Boolean(payload.isPasscodeDefault),
    jobTitle: normalizePortableNullableString(payload.jobTitle),
    queueTurnCount: normalizePortableNumber(payload.queueTurnCount),
    leaveCohortStaffIds: Array.isArray(payload.leaveCohortStaffIds)
      ? payload.leaveCohortStaffIds.filter(
          (id): id is string => typeof id === "string",
        )
      : undefined,
    leaveBaselineTurnCount:
      payload.leaveBaselineTurnCount == null
        ? null
        : normalizePortableNumber(payload.leaveBaselineTurnCount),
    status: normalizePortableString(payload.status) || "not_checked_in",
  };
}

function getPortableSalonLogoUrlFromPayload(payload: Record<string, unknown>) {
  const directUrl = normalizePortableNullableString(
    payload.salonLogoUrl ?? payload.salon_logo_url,
  );

  if (directUrl?.startsWith("http://") || directUrl?.startsWith("https://")) {
    return directUrl;
  }

  return getPosDisplaySalonLogoUrl(
    normalizePortableNullableString(
      payload.salonLogoPath ?? payload.salon_logo_path,
    ),
  );
}

export async function getPortableCheckInData(): Promise<PortableCheckInData> {
  const { keyId, portableSession, signature, supabase } =
    await requirePortableCapability(PORTABLE_POS_CAPABILITIES.checkInUse);
  const { data, error } = await supabase.rpc("get_pos_portable_check_in_data", {
    p_key_id: keyId,
    p_session_signature: signature,
  });

  if (error || !data) {
    if (error) {
      console.error("Supabase load Portable Check-in data failed", {
        code: error.code,
        details: error.details,
        hint: error.hint,
        message: error.message,
      });
    }

    return {
      checkInEnabled: false,
      salonId: portableSession.salon_id,
      salonLogoUrl: null,
      salonName: portableSession.salon_name,
      staff: [],
      today: getTodayDate(),
      timezone: "America/Chicago",
    };
  }

  const payload = data as Record<string, unknown>;
  const staff = Array.isArray(payload.staff)
    ? payload.staff
        .map(normalizePortableCheckInRow)
        .filter((row): row is PortableCheckInStaffRow => Boolean(row))
    : [];
  let salonLogoUrl = getPortableSalonLogoUrlFromPayload(payload);

  if (!salonLogoUrl) {
    const settingsResult = await supabase.rpc("get_pos_setting_payload", {
      target_salon_id: portableSession.salon_id,
    });

    if (!settingsResult.error) {
      salonLogoUrl = normalizePosSettingsPayload(
        settingsResult.data,
      ).salonLogoUrl;
    }
  }

  return {
    checkInEnabled: Boolean(payload.checkInEnabled),
    salonId: portableSession.salon_id,
    salonLogoUrl,
    salonName:
      normalizePortableString(payload.salonName) || portableSession.salon_name,
    staff,
    today:
      normalizePortableString(payload.today) ||
      getTodayDate(portableSession.salon_timezone),
    timezone: normalizePortableString(payload.timezone) || "America/Chicago",
  };
}

export async function portableSubmitAttendanceEvent(
  input: PortableAttendanceEventInput,
): Promise<ActionResult<PortableAttendanceEventUpdate>> {
  try {
    const { keyId, portableSession, signature, supabase } =
      await requirePortableCapability(PORTABLE_POS_CAPABILITIES.checkInUse);
    const eventType = input.eventType;

    if (
      eventType !== "CHECK_IN" &&
      eventType !== "LEAVE_OUT" &&
      eventType !== "RETURN_TO_WORK" &&
      eventType !== "CHECK_OUT"
    ) {
      throw new Error("Choose a valid attendance action.");
    }

    const { data, error } = await supabase.rpc(
      "submit_pos_portable_attendance_event",
      {
        p_event_type: eventType,
        p_key_id: keyId,
        p_passcode: input.passcode,
        p_session_signature: signature,
        p_staff_id: input.staffId,
      },
    );

    if (error) {
      throw new Error(error.message);
    }

    if (!data) {
      throw new Error("Portable POS session expired. Log in again.");
    }

    const payload = data as Record<string, unknown>;
    const staffId = normalizePortableString(payload.staffId);

    if (!staffId) {
      throw new Error("Unable to read the updated staff attendance.");
    }

    revalidatePath("/pos/portable/check-in");
    after(() =>
      broadcastPosStaffChange(portableSession.salon_id, "attendance"),
    );

    return {
      data: {
        checkInSequence:
          payload.checkInSequence === null ||
          payload.checkInSequence === undefined
            ? null
            : normalizePortableNumber(payload.checkInSequence),
        isPasscodeDefault: Boolean(payload.isPasscodeDefault),
        queueTurnCount: normalizePortableNumber(payload.queueTurnCount),
        staffId,
        status: normalizePortableString(payload.status) || "not_checked_in",
        today:
          normalizePortableString(payload.today) ||
          getTodayDate(portableSession.salon_timezone),
      },
      ok: true,
    };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Unable to update staff attendance.",
      ok: false,
    };
  }
}

export async function correctPortableClosedPosTicketInline(formData: FormData) {
  const returnPath = readPortableTicketReturnTo(formData);
  const ticketId = readString(formData, "ticket_id");
  let salonId: string | null = null;

  try {
    const reason = readString(formData, "correction_reason");

    if (!ticketId) {
      throw new Error("Ticket id is required.");
    }

    if (!reason) {
      throw new Error("Correction reason is required.");
    }

    const tipTotal = Number(readString(formData, "tip_total") || "0");

    if (!Number.isFinite(tipTotal) || tipTotal < 0) {
      throw new Error("Total tip must be zero or greater.");
    }

    const itemUpdates = readPortableJsonArray(formData, "item_updates");
    const itemParts = readPortableJsonArray(formData, "item_parts");
    const addedItems = readPortableJsonArray(formData, "added_items");
    const staffTipOverrides = readPortableJsonArray(
      formData,
      "staff_tip_overrides",
    );
    const { keyId, portableSession, signature, supabase } =
      await requirePortableCapability(PORTABLE_POS_CAPABILITIES.posUse);

    if (
      !hasPortableCapability(
        portableSession,
        PORTABLE_POS_CAPABILITIES.todayView,
      )
    ) {
      throw new Error(
        "This Portable POS device is not allowed to view ticket history.",
      );
    }

    salonId = portableSession.salon_id;

    const { data, error } = await supabase.rpc("save_pos_ticket_inputs", {
      p_added_items: addedItems,
      p_item_parts: itemParts,
      p_item_updates: itemUpdates,
      p_key: keyId,
      p_salon: null,
      p_expected: readString(formData, "expected_revision")
        ? Number(readString(formData, "expected_revision"))
        : null,
      p_reason: reason,
      p_signature: signature,
      p_staff_tip_overrides: staffTipOverrides,
      p_ticket: ticketId,
      p_tip_total: tipTotal,
      p_discount_type: readString(formData, "discount_type") || null,
      p_discount_value: readString(formData, "discount_value")
        ? Number(readString(formData, "discount_value"))
        : null,
      p_request: readString(formData, "request_id") || null,
    });

    if (error) {
      throw new Error(error.message);
    }

    if (!data) {
      throw new Error("Portable POS session expired. Log in again.");
    }

    const payload = readPortableResultPayload(data);

    if (payload.ok !== true) {
      throw new Error(
        normalizePortableString(payload.message) ||
          "Unable to correct closed ticket.",
      );
    }

    revalidatePath("/pos");
    revalidatePath("/pos-tickets");
    revalidatePath("/pos/portable");
    revalidatePath("/pos/portable/ticket");
    revalidatePath("/reports");
    revalidatePath("/staff/today");
    revalidatePath("/staff/my-work");
    revalidatePath(returnPath);
    after(() => broadcastPosStaffChange(portableSession.salon_id, "pos"));
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Unable to correct closed ticket.";

    console.error("Supabase Portable inline correct closed POS ticket failed", {
      message,
      salonId,
      ticketId,
    });
    redirectWithPortableTicketError(message, returnPath);
  }

  redirect(returnPath);
}

export async function getPortableTicketData(
  date?: string,
): Promise<PortableTicketData> {
  const { keyId, portableSession, signature, supabase } =
    await requirePortableCapability(PORTABLE_POS_CAPABILITIES.todayView);
  date ??= getTodayDate(portableSession.salon_timezone);
  const canUsePortablePos = hasPortableCapability(
    portableSession,
    PORTABLE_POS_CAPABILITIES.posUse,
  );
  const rpcResult = await supabase.rpc("get_pos_portable_ticket_data", {
    p_date: date,
    p_key_id: keyId,
    p_session_signature: signature,
  });

  if (rpcResult.error || !rpcResult.data) {
    return {
      canEdit: false,
      date,
      isBusinessDateLocked: false,
      salonName: portableSession.salon_name,
      services: [],
      setupMessage:
        "Portable tickets are temporarily unavailable. Please try again later.",
      staff: [],
      tickets: [],
      timezone: "America/Chicago",
    };
  }

  const payload = rpcResult.data as {
    canEdit?: unknown;
    can_edit?: unknown;
    isBusinessDateLocked?: unknown;
    is_business_date_locked?: unknown;
    salonName?: unknown;
    salon_name?: unknown;
    tickets?: unknown;
    timezone?: unknown;
  };
  const tickets = Array.isArray(payload.tickets)
    ? payload.tickets
        .map(normalizePortableTicket)
        .filter((ticket): ticket is PortableTicketRow => Boolean(ticket))
    : [];
  const isBusinessDateLocked = Boolean(
    payload.isBusinessDateLocked ?? payload.is_business_date_locked,
  );
  let canEdit =
    canUsePortablePos && date === getTodayDate(portableSession.salon_timezone);
  let editOptions: {
    services: PosDeskService[];
    staff: PosDeskStaff[];
  } = { services: [], staff: [] };

  if (canEdit) {
    try {
      const deskData = await loadPortableReferenceData({
        keyId,
        salonName: portableSession.salon_name,
        signature,
        supabase,
      });
      editOptions = {
        services: deskData.services,
        staff: deskData.staff,
      };
    } catch (error) {
      canEdit = false;
      console.warn("Portable Ticket edit options unavailable.", {
        message: error instanceof Error ? error.message : "Unknown error",
      });
    }
  }

  const financialSources=await loadTicketFinancialSourceMap(supabase,portableSession.salon_id,tickets.map(ticket=>ticket.id),{keyId,signature});
  return {
    canEdit,
    date,
    isBusinessDateLocked,
    salonName:
      normalizePortableString(payload.salonName ?? payload.salon_name) ||
      portableSession.salon_name,
    services: editOptions.services,
    setupMessage: null,
    staff: editOptions.staff,
    tickets: tickets.map(ticket=>{const sources=financialSources[ticket.id];const gift=(sources?.giftSales??[]).reduce((sum,sale)=>sum+sale.amountCents/100,0);return {...ticket,financial_sources:sources,subtotal:ticket.subtotal+gift,total:ticket.total+gift,paid:ticket.paid+gift};}),
    timezone: normalizePortableString(payload.timezone) || "America/Chicago",
  };
}

export async function getPortableBookData(
  date?: string,
): Promise<PortableBookData> {
  const { keyId, portableSession, signature, supabase } =
    await requirePortableCapability(PORTABLE_POS_CAPABILITIES.bookView);
  date ??= getTodayDate(portableSession.salon_timezone);
  const [deskData, rpcResult, policyResult] = await Promise.all([
    loadPortableReferenceData({
      keyId,
      salonName: portableSession.salon_name,
      signature,
      supabase,
    }),
    supabase.rpc("get_pos_portable_book_data", {
      p_date: date,
      p_key_id: keyId,
      p_session_signature: signature,
    }),
    supabase.rpc("get_pos_portable_booking_policy", {
      p_key_id: keyId,
      p_session_signature: signature,
    }),
  ]);

  if (rpcResult.error || !rpcResult.data) {
    return {
      appointments: [],
      canCancel: hasPortableCapability(
        portableSession,
        PORTABLE_POS_CAPABILITIES.bookCancel,
      ),
      canCreate: false,
      date,
      salonName: deskData.salonName,
      services: deskData.services,
      setupMessage:
        "Portable appointments are temporarily unavailable. Please try again later.",
      staff: deskData.staff,
      timezone: "America/Chicago",
    };
  }

  const payload = rpcResult.data as {
    appointments?: PortableBookAppointment[];
    staffServiceAssignments?: PortableBookData["staffServiceAssignments"];
    timezone?: string;
  };

  return {
    appointments: Array.isArray(payload.appointments)
      ? payload.appointments
      : [],
    staffServiceAssignments: payload.staffServiceAssignments,
    bookingPolicy: policyResult.data as BookingTimePolicy | undefined,
    canCreateTicket: hasPortableCapability(
      portableSession,
      PORTABLE_POS_CAPABILITIES.posUse,
    ),
    notificationSetup:
      "Booking messages are queued according to salon settings. Delivery requires configured email/SMS providers and the notification worker.",
    canCancel: hasPortableCapability(
      portableSession,
      PORTABLE_POS_CAPABILITIES.bookCancel,
    ),
    canCreate:
      !policyResult.error &&
      !!policyResult.data &&
      hasPortableCapability(
        portableSession,
        PORTABLE_POS_CAPABILITIES.bookCreate,
      ),
    date,
    salonName: deskData.salonName,
    services: deskData.services,
    setupMessage:
      policyResult.error || !policyResult.data
        ? "Booking rules could not be loaded. Reconnect before creating appointments."
        : null,
    staff: deskData.staff,
    timezone: payload.timezone ?? "America/Chicago",
  };
}

export async function portableBookingNotifications(): Promise<
  PortableBookAppointment[]
> {
  const { keyId, signature, supabase } = await requirePortableCapability(
    PORTABLE_POS_CAPABILITIES.bookView,
  );
  const { data, error } = await supabase.rpc(
    "get_pos_portable_booking_notifications",
    { p_key_id: keyId, p_session_signature: signature },
  );
  if (error || !Array.isArray(data))
    throw new Error(
      "Appointment notifications could not be loaded. Please try again.",
    );
  return data;
}

export async function portableCounterAttention(input: { before?: string; id?: string; limit?: number } = {}): Promise<CounterAttentionPage> {
  const { keyId, signature, supabase } = await requirePortableCapability(PORTABLE_POS_CAPABILITIES.bookView);
  const { data, error } = await supabase.rpc("get_pos_portable_counter_attention", {
    p_key_id: keyId, p_session_signature: signature,
    p_before: input.before ?? null, p_before_id: input.id ?? null, p_limit: input.limit ?? 20,
  });
  if (error || !data || !Array.isArray(data.items)) throw new Error("Counter appointments could not be refreshed. Reconnect and try again.");
  return data as CounterAttentionPage;
}

export async function portableViewCounterEvents(ids: string[]) {
  if (!Array.isArray(ids) || ids.length > 30 || ids.some(id => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)))
    throw new Error("Invalid appointment events.");
  const { keyId, signature, supabase } = await requirePortableCapability(PORTABLE_POS_CAPABILITIES.bookView);
  const { error } = await supabase.rpc("view_pos_portable_counter_events", { p_key_id: keyId, p_session_signature: signature, p_ids: ids });
  if (error) throw new Error("Could not save viewed appointments. Your appointment actions have not changed.");
  return { ok: true };
}

export async function portableBookingAppointments(
  date: string,
): Promise<PortableBookAppointment[]> {
  const { keyId, signature, supabase } = await requirePortableCapability(
    PORTABLE_POS_CAPABILITIES.bookView,
  );
  const { data, error } = await supabase.rpc("get_pos_portable_book_data", {
    p_date: date,
    p_key_id: keyId,
    p_session_signature: signature,
  });
  if (error || !Array.isArray(data?.appointments))
    throw new Error("Appointments could not be refreshed.");
  return data.appointments;
}

export async function portableBookingHours(
  date: string,
): Promise<import("@/lib/booking-calendar-window").BookingOpeningHours> {
  const { keyId, signature, supabase } = await requirePortableCapability(
    PORTABLE_POS_CAPABILITIES.bookView,
  );
  const { data, error } = await supabase.rpc("get_pos_portable_booking_hours", {
    p_key_id: keyId,
    p_session_signature: signature,
    p_date: date,
  });
  if (error) throw new Error("Opening hours could not be loaded.");
  return data;
}

export type PortableStaffOption = {
  staffId: string;
  available: boolean | null;
  endAt?: string;
};
export async function portableBookingStaffOptions(input: {
  serviceIds: string[];
  staffIds: (string | null)[];
  startAt: string;
  index: number;
  bookingId?: string;
}): Promise<PortableStaffOption[]> {
  const { keyId, signature, supabase } = await requirePortableCapability(
    PORTABLE_POS_CAPABILITIES.bookCreate,
  );
  const { data, error } = await supabase.rpc(
    "get_pos_portable_booking_staff_options",
    {
      p_key_id: keyId,
      p_session_signature: signature,
      p_service_ids: input.serviceIds,
      p_staff_ids: input.staffIds,
      p_start: input.startAt,
      p_index: input.index,
      p_booking_id: input.bookingId ?? null,
    },
  );
  if (error) throw new Error("Availability could not be checked.");
  return data ?? [];
}

export async function portableBookingSlots(input: {
  serviceId: string;
  serviceIds?: string[];
  staffIds?: (string | null)[];
  staffId: string;
  date: string;
  bookingId?: string;
}): Promise<PortableBookingSlot[]> {
  const { keyId, signature, supabase } = await requirePortableCapability(
    PORTABLE_POS_CAPABILITIES.bookCreate,
  );
  const { data, error } = await supabase.rpc(
    "get_pos_portable_booking_slots_v3",
    {
      p_staff_ids: input.staffIds ?? null,
      p_key_id: keyId,
      p_session_signature: signature,
      p_service_ids: input.serviceIds ?? [input.serviceId],
      p_staff_id: input.staffId || null,
      p_date: input.date,
      p_booking_id: input.bookingId || null,
    },
  );
  if (error) throw new Error("Available times could not be loaded.");
  return data ?? [];
}

export async function portableManageBooking(input: {
  bookingId: string;
  action:
    | "read"
    | "edit"
    | "confirm"
    | "cancel"
    | "ticket"
    | "mark_no_show"
    | "mark_no_show_excused";
  payload?: Record<string, unknown>;
}): Promise<ActionResult<PortableBookAppointment>> {
  try {
    const { keyId, signature, supabase } = await requirePortableCapability(
      PORTABLE_POS_CAPABILITIES.bookView,
    );
    const { data, error } = await supabase.rpc("manage_pos_portable_booking", {
      p_key_id: keyId,
      p_session_signature: signature,
      p_booking_id: input.bookingId,
      p_action: input.action,
      p_payload: input.payload ?? {},
    });
    if (error || !data)
      throw new Error(error?.message ?? "Appointment unavailable.");
    if (
      input.action !== "read" &&
      !(data as PortableBookAppointment).requiresNoShowReview
    )
      revalidatePath("/pos/portable/book");
    return { ok: true, data: data as PortableBookAppointment };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Unable to update appointment.",
    };
  }
}

export async function portableCreateAppointment(
  input: PortableCreateAppointmentInput,
): Promise<ActionResult<PortableBookAppointment | PortableBookingPaymentRequired>> {
  try {
    const { keyId, signature, supabase } = await requirePortableCapability(
      PORTABLE_POS_CAPABILITIES.bookCreate,
    );
    const requestId = input.requestId || crypto.randomUUID();
    const { data, error } = await supabase.rpc(
      "replay_pos_portable_operation",
      {
        p_key_id: keyId,
        p_session_signature: signature,
        p_operation_id: requestId,
        p_kind: "booking",
        p_occurred_at: input.requestedAt || new Date().toISOString(),
        p_payload: {
          customerId: input.customerId || null,
          customerEmail: input.customerEmail?.trim() || null,
          customerName: input.customerName.trim(),
          customerPhone: input.customerPhone?.trim() || null,
          serviceId: input.serviceId,
          serviceIds: input.serviceIds ?? [input.serviceId],
          staffId: input.staffId || null,
          staffIds: input.staffIds,
          notes: input.notes,
          reviewedLines: input.reviewedLines,
          startAt: input.startAt,
          idempotencyKey: input.idempotencyKey || requestId,
        },
      },
    );

    if (error || !data) {
      throw new Error(error?.message ?? "Unable to create appointment.");
    }

    if (data.paymentRequired === true) {
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuid.test(data.orderToken ?? "") || !uuid.test(data.bookingId ?? "") || !Number.isFinite(Date.parse(data.expiresAt ?? ""))) throw new Error("The appointment payment link could not load. Please retry.");
      revalidatePath("/pos/portable/book");
      return {ok: true, data: {paymentRequired: true, bookingId: data.bookingId,
        checkoutUrl: new URL(`/booking-payment/${data.orderToken}`, REYLUMI_METADATA_BASE).href, expiresAt: data.expiresAt,
        message: "Appointment held while the customer completes payment. Share the secure checkout link with the customer."}};
    }
    const appointment = data as PortableBookAppointment;
    revalidatePath("/pos/portable/book");

    return { data: appointment, ok: true };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Unable to create appointment.",
      ok: false,
    };
  }
}

export async function readPortableAppointmentPaymentLink(bookingId: string): Promise<ActionResult<PortableBookingPaymentRequired | null>> {
  try {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuid.test(bookingId)) throw new Error("Choose a valid appointment.");
    const {keyId, signature, supabase} = await requirePortableCapability(PORTABLE_POS_CAPABILITIES.bookCreate);
    const {data, error} = await supabase.rpc("read_pos_portable_manual_booking_deposit", {p_key_id: keyId, p_session_signature: signature, p_booking: bookingId});
    if (error) throw new Error("The appointment payment link could not load. Please retry.");
    if (!data?.orderToken || data.status === "complete") return {ok: true, data: null};
    if (!uuid.test(data.orderToken) || !Number.isFinite(Date.parse(data.expiresAt ?? ""))) throw new Error("The appointment payment link could not load. Please retry.");
    return {ok: true, data: {paymentRequired: true, bookingId,
      checkoutUrl: new URL(`/booking-payment/${data.orderToken}`, REYLUMI_METADATA_BASE).href, expiresAt: data.expiresAt,
      message: data.status === "expired" ? "This payment hold has ended. Create a new appointment." : "Appointment is waiting for customer payment."}};
  } catch (error) {
    return {ok: false, error: error instanceof Error ? error.message : "The appointment payment link could not load. Please retry."};
  }
}

export async function getPortableReportInputHistory(
  reportDate: string,
): Promise<{ rows: PayrollLiveChange[] }> {
  const { keyId, portableSession, signature, supabase } =
    await requirePortableCapability(PORTABLE_POS_CAPABILITIES.reportView);
  if (reportDate !== getTodayDate(portableSession.salon_timezone))
    throw new Error("Portable Report is available for today only.");
  const { data, error } = await supabase.rpc(
    "get_pos_portable_daily_input_history",
    {
      p_key_id: keyId,
      p_session_signature: signature,
      p_report_date: reportDate,
    },
  );
  if (error || !Array.isArray(data))
    throw new Error("Saved report changes could not be loaded. Please retry.");
  return {
    rows: data
      .filter(
        (row) =>
          row.salon_id === portableSession.salon_id &&
          row.business_date === reportDate,
      )
      .map((row) => ({
        id: row.id,
        salon_id: row.salon_id,
        staff_id: null,
        source_table: "daily_report",
        source_id: row.source_id,
        period_start: row.business_date,
        period_end: row.business_date,
        before_values: row.before_values,
        after_values: row.after_values,
        actor_id: null,
        actor_name: row.actor_name,
        note: row.note,
        created_at: row.created_at,
        event_action: row.event_action,
        business_timezone: row.business_timezone,
      })),
  };
}

export async function getPortableReportData(
  reportDate?: string,
): Promise<PortableReportData> {
  const { keyId, portableSession, signature, supabase } =
    await requirePortableCapability(PORTABLE_POS_CAPABILITIES.reportView);
  const today = getTodayDate(portableSession.salon_timezone);
  if (reportDate && reportDate !== today)
    throw new Error("Portable Report is available for today only.");
  reportDate = today;
  const rpcResult = await supabase.rpc("get_pos_portable_report_data", {
    p_key_id: keyId,
    p_report_date: reportDate,
    p_session_signature: signature,
  });

  if (rpcResult.error || !rpcResult.data) {
    if (rpcResult.error) {
      console.error("Supabase load Portable Report data failed", {
        code: rpcResult.error.code,
        details: rpcResult.error.details,
        hint: rpcResult.error.hint,
        message: rpcResult.error.message,
        reportDate,
      });
    }

    return {
      closingScope: `${portableSession.salon_id}:${keyId}`,
      closingInputs: {
        cashAmount: 0,
        creditCardAmount: 0,
        note: null,
        otherAmount: 0,
        status: "draft",
      },
      lock: {
        isLocked: false,
        status: "draft",
      },
      reportDate,
      salonName: portableSession.salon_name,
      setupMessage:
        "Portable reports are temporarily unavailable. Please try again later.",
      timezone: "America/Chicago",
      totals: {
        actualTotal: 0,
        discounts: 0,
        difference: 0,
        expectedTotal: 0,
        finalizedTicketCount: 0,
        reconciliationStatus: "balanced",
        serviceCount: 0,
        taxes: 0,
        ticketCount: 0,
        tips: 0,
      },
    };
  }

  const payload = rpcResult.data as {
    closingInputs?: unknown;
    lock?: unknown;
    salonName?: string;
    timezone?: string;
    totals?: Partial<PortableReportData["totals"]>;
  };
  const totals = payload.totals ?? {};

  return {
    closingScope: `${portableSession.salon_id}:${keyId}`,
    closingInputs: normalizePortableReportClosingInputs(payload.closingInputs),
    lock: normalizePortableReportLock(payload.lock),
    reportDate,
    salonName: payload.salonName ?? portableSession.salon_name,
    setupMessage: null,
    timezone: normalizePortableString(payload.timezone) || "America/Chicago",
    totals: {
      actualTotal: Number(totals.actualTotal ?? 0),
      expectedTip: Number(totals.expectedTip ?? totals.tips ?? 0),
      grossService: Number(totals.grossService ?? 0),
      giftSales: Number(totals.giftSales ?? 0),
      giftServicePaid: Number(totals.giftServicePaid ?? 0),
      giftTipPaid: Number(totals.giftTipPaid ?? 0),
      earnedTip: Number(totals.earnedTip ?? totals.tips ?? 0),
      rewardDiscount: Number(totals.rewardDiscount ?? 0),
      ordinaryDiscount: Number(totals.ordinaryDiscount ?? totals.discounts ?? 0),
      serviceDifference: totals.serviceDifference ?? null,
      tipDifference: totals.tipDifference ?? null,
      discounts: Number(totals.discounts ?? 0),
      difference: Number(totals.serviceDifference ?? totals.difference ?? 0),
      expectedTotal: Number(totals.expectedTotal ?? 0),
      finalizedTicketCount: Number(totals.finalizedTicketCount ?? 0),
      reconciliationStatus: normalizePortableReconciliationStatus(
        totals.reconciliationStatus,
      ),
      serviceCount: Number(totals.serviceCount ?? 0),
      taxes: Number(totals.taxes ?? 0),
      ticketCount: Number(totals.ticketCount ?? 0),
      tips: Number(totals.earnedTip ?? totals.tips ?? 0),
    },
  };
}

export async function savePortableReportClosing(
  input: PortableReportClosingSaveInput,
): Promise<ActionResult<PortableReportData>> {
  try {
    if (!input.reportDate.match(/^\d{4}-\d{2}-\d{2}$/)) {
      throw new Error("Report date is required.");
    }

    const { keyId, portableSession, signature, supabase } =
      await requirePortableCapability(PORTABLE_POS_CAPABILITIES.reportView);
    if (
      input.expectedScope &&
      input.expectedScope !== `${portableSession.salon_id}:${keyId}`
    ) {
      throw new Error(
        "The Portable salon session changed. Reopen this report before saving.",
      );
    }
    if (input.reportDate !== getTodayDate(portableSession.salon_timezone)) {
      throw new Error(
        "Portable Report is available for today only. Reload Report to continue.",
      );
    }
    const values = closingPayload({
      cashAmount: input.cashAmount,
      creditCardAmount: input.creditCardAmount,
      otherAmount: input.otherAmount,
      tipInput: input.tipInput ?? "",
      note: input.note ?? "",
    });
    const { error } = await supabase.rpc(
      "save_pos_workspace_report_closing_v2",
      {
        p_expected: input.expectedClosing ?? null,
        p_key: keyId,
        p_signature: signature,
        p_date: input.reportDate,
        p_values: values,
      },
    );

    if (error) {
      throw new Error(error.message);
    }

    revalidatePath("/reports");
    revalidatePath("/pos/portable/report");

    return {
      data: await getPortableReportData(input.reportDate),
      ok: true,
    };
  } catch (error) {
    return {
      error:
        error instanceof Error && error.message
          ? error.message
          : "Unable to save portable report closing.",
      ok: false,
    };
  }
}

export async function portableSearchPosDeskCustomers(search: string) {
  const { keyId, signature, supabase } = await requirePortablePosSession();
  const { data, error } = await supabase.rpc("search_pos_portable_customers", {
    p_key_id: keyId,
    p_search: search,
    p_session_signature: signature,
  });

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []) as PosDeskCustomer[];
}

export async function portableSearchBookingCustomers(
  search: string,
): Promise<PosDeskCustomer[]> {
  const { keyId, signature, supabase } = await requirePortableCapability(
    PORTABLE_POS_CAPABILITIES.bookCreate,
  );
  const query = search.trim().slice(0, 120);
  if (query.length < 2) return [];
  // Salon scope comes from the authenticated Portable key, never a client-supplied salon ID.
  const { data, error } = await supabase.rpc("search_pos_portable_customers", {
    p_key_id: keyId,
    p_session_signature: signature,
    p_search: query,
  });
  if (error) throw new Error("Unable to search customers in this salon.");
  return ((data ?? []) as PosDeskCustomer[]).slice(0, 10);
}

export async function portableCreatePosDeskCustomer(input: {
  email?: string | null;
  name: string;
  phone?: string | null;
}): Promise<ActionResult<PosDeskCustomer>> {
  try {
    const { keyId, signature, supabase } = await requirePortablePosSession();
    const { data, error } = await supabase.rpc("create_pos_portable_customer", {
      p_email: input.email ?? null,
      p_key_id: keyId,
      p_name: input.name,
      p_phone: input.phone ?? null,
      p_session_signature: signature,
    });

    if (error) {
      throw new Error(error.message);
    }

    if (!data) {
      throw new Error("Portable POS session expired. Log in again.");
    }

    revalidatePath("/customers");
    return { data: data as PosDeskCustomer, ok: true };
  } catch (error) {
    return {
      error:
        error instanceof Error ? error.message : "Unable to create customer.",
      ok: false,
    };
  }
}

export async function portableUpdatePosActiveDraft(input: {
  discount?: number;
  selectedStaffId: string | null;
  staffLines: PosLiveDraftReceiptLine[];
  subtotal: number;
  tax?: number;
  tip: number;
  token: string;
  total: number;
  totalBeforeTip?: number;
}): Promise<ActionResult<PosLiveDraftView>> {
  try {
    const { keyId, signature, supabase } = await requirePortablePosSession();
    const { data, error } = await supabase.rpc(
      "update_pos_portable_live_draft",
      {
        p_key_id: keyId,
        p_discount: input.discount ?? 0,
        p_selected_staff_id: input.selectedStaffId,
        p_session_signature: signature,
        p_staff_lines: input.staffLines,
        p_subtotal: input.subtotal,
        p_tax: input.tax ?? 0,
        p_tip: input.tip,
        p_token: input.token,
        p_total: input.total,
        p_total_before_tip:
          input.totalBeforeTip ?? Math.max(0, input.total - input.tip),
      },
    );

    if (error) {
      throw new Error(error.message);
    }

    const liveDraft = normalizeLiveDraft(data as PosLiveDraftView | null);

    if (!liveDraft) {
      throw new Error("Portable POS session expired. Log in again.");
    }

    after(() => broadcastPosLiveDraftSnapshot(liveDraft, "pos"));

    return { data: liveDraft, ok: true };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Unable to update live receipt.",
      ok: false,
    };
  }
}

export async function portableSyncDraftOperation(input: {
  token: string;
  id: string;
  expectedVersion: number;
  payload: Parameters<typeof portableUpdatePosActiveDraft>[0];
  enrollmentGeneration?:string;originDeviceId?:string;occurredAt?:string;recoveryApproval?:{generation:string;proof:string};
}) {
  try {
    const { keyId, signature, supabase, portableSession } = await requirePortableCapability(
      PORTABLE_POS_CAPABILITIES.posUse,
    );
    const authority={generation:portableSession.enrollment_generation??'',deviceId:portableSession.device_id??''};
    const operation:RecoverableOperation={...input,scope:portableSession.salon_id+':'+keyId,kind:'draft',occurredAt:input.occurredAt??'',payload:{token:input.token,expectedVersion:input.expectedVersion,snapshot:input.payload}};
    const mode=!authority.generation?await supabase.rpc('get_portable_connection_policy'):null;
    const legacyCompatible=!authority.generation&&!mode?.error&&mode?.data?.mode==='prepare';
    const recovery=!legacyCompatible&&operationNeedsRecovery({...operation,recoveryApproval:undefined},authority);
    if(recovery&&!verifyOperationRecovery(operation,authority))return {kind:'blocked' as const,message:OPERATION_RECOVERY_MESSAGE};
    const token=recovery?await resolveRecoveredPortableToken(input.token,keyId,authority.deviceId):input.token;
    const { data, error } = await supabase.rpc("sync_pos_portable_draft", {
      p_key_id: keyId,
      p_session_signature: signature,
      p_token: token,
      p_operation_id: input.id,
      p_expected_version: input.expectedVersion,
      p_payload: {...input.payload,token},
    });
    if (error) {
      // Retry only transport/availability failures; permissions and validation
      // errors need attention, not an infinite retry loop.
      if (
        [
          "08000",
          "08006",
          "53300",
          "57P01",
          "PGRST000",
          "PGRST001",
          "PGRST002",
        ].includes(error.code)
      ) {
        return { kind: "retry" as const };
      }
      return {
        kind: "blocked" as const,
        message:
          "This draft could not be synced. Check your connection and access, then try again.",
      };
    }
    if (data?.conflict)
      return {
        kind: "blocked" as const,
        code: "conflict" as const,
        message:
          "This receipt changed on another screen. Your local draft is retained. Review the current receipt before submitting.",
      };
    const snapshot = normalizeLiveDraft(
      data?.snapshot as PosLiveDraftView | null,
    );
    if (!snapshot)
      return {
        kind: "blocked" as const,
        code: "auth_required" as const,
        message: "POS session expired. Sign in again.",
      };
    after(() => broadcastPosLiveDraftSnapshot(snapshot, "pos"));
    return { kind: "ok" as const, version: snapshot.version, snapshot };
  } catch (error) {
    const failure = portableSyncFailure(error);
    return failure.code === "retryable" ? { kind: "retry" as const, message: failure.message } :
      { kind: "blocked" as const, code: failure.code, message: failure.message };
  }
}

export async function portableUpdatePosLiveDraftCustomer(input: {
  customer: PosLiveDraftCustomer | null;
  token: string;
}): Promise<ActionResult<PosLiveDraftView>> {
  try {
    const { keyId, signature, supabase } = await requirePortablePosSession();
    const { data, error } = await supabase.rpc(
      "update_pos_portable_live_draft_customer",
      {
        p_customer: input.customer,
        p_key_id: keyId,
        p_session_signature: signature,
        p_token: input.token,
      },
    );

    if (error) {
      throw new Error(error.message);
    }

    const liveDraft = normalizeLiveDraft(data as PosLiveDraftView | null);

    if (!liveDraft) {
      throw new Error("Portable POS session expired. Log in again.");
    }

    after(() => broadcastPosLiveDraftSnapshot(liveDraft, "pos"));

    return { data: liveDraft, ok: true };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Unable to update live customer.",
      ok: false,
    };
  }
}

export async function portableGetPosLiveDraft(
  token: string,
): Promise<ActionResult<PosLiveDraftView | null>> {
  return getPosLiveDraft(token);
}

export async function portableGetWaitingQueue(protocolVersion: 1 | 2 = 1) {
  void protocolVersion;
  try {
    const { keyId, signature, supabase } = await requirePortableCapability(
      PORTABLE_POS_CAPABILITIES.posUse,
    );
    const { data, error } = await supabase.rpc(
      "get_pos_portable_waiting_queue_v2",
      { p_key_id: keyId, p_session_signature: signature },
    );
    if (error) throw error;
    return { ok: true as const, data: normalizePortableWaitingVisits(data).filter(visit=>visit.queueKind!=="booking") };
  } catch {
    return { ok: false as const };
  }
}

export async function portableResolveScannedCheckinReceipt(code: string) {
  try {
    const { portableSession } = await requirePortableCapability(
      PORTABLE_POS_CAPABILITIES.posUse,
    );
    const match =
      /^reylumi:checkin:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(
        code.trim(),
      );
    if (!match) throw new Error("Scan a Reylumi check-in receipt.");
    const { data, error } = await marketServiceClient().rpc(
      "resolve_checkin_receipt",
      { p_salon: portableSession.salon_id, p_visit: match[1] },
    );
    if (error || !data)
      throw new Error(
        "Receipt is unavailable: check the salon, subscription, or whether this customer already has a ticket.",
      );
    return { visit: data as CustomerVisitQueueItem };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Receipt could not be scanned.",
    };
  }
}

export async function portableSelectWaitingVisitForPos(input: {
  token: string;
  visitId: string;
}): Promise<WaitingVisitActionResult> {
  try {
    const { keyId, portableSession, signature, supabase } =
      await requirePortableCapability(PORTABLE_POS_CAPABILITIES.posUse);
    const token = input.token.trim();
    const visitId = input.visitId.trim();

    if (!token || !visitId) {
      throw new Error("Choose a waiting client first.");
    }

    const { data, error } = await supabase.rpc(
      "select_pos_portable_customer_visit_for_live_draft",
      {
        p_key_id: keyId,
        p_session_signature: signature,
        p_token: token,
        p_visit_id: visitId,
      },
    );

    if (error) {
      throw new Error(error.message);
    }

    if (!data) {
      throw new Error("Portable POS session expired. Log in again.");
    }

    const payload = readPortableResultPayload(data);

    if (payload.ok !== true) {
      throw new Error(
        normalizePortableString(payload.message) ||
          "Unable to select waiting client.",
      );
    }

    const snapshot = normalizeLiveDraft(
      payload.snapshot as PosLiveDraftView | null,
    );

    if (!snapshot) {
      throw new Error("Live draft was not found.");
    }

    after(() => broadcastPosLiveDraftSnapshot(snapshot, "pos"));
    revalidatePath("/pos");
    revalidatePath("/pos/portable");
    revalidatePath("/staff/today");
    after(() => broadcastPosStaffChange(portableSession.salon_id, "waiting"));

    return {
      data: {
        snapshot,
        visit: normalizePortableDisplayVisit(payload.visit),
      },
      ok: true,
    };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Unable to select waiting client.",
      ok: false,
    };
  }
}

export async function portableCancelWaitingVisitForPos(input: {
  visitId: string;
}): Promise<WaitingVisitActionResult> {
  try {
    const { keyId, portableSession, signature, supabase } =
      await requirePortableCapability(PORTABLE_POS_CAPABILITIES.posUse);
    const visitId = input.visitId.trim();

    if (!visitId) {
      throw new Error("Choose a waiting client first.");
    }

    const { data, error } = await supabase.rpc(
      "cancel_pos_portable_customer_visit",
      {
        p_key_id: keyId,
        p_reason: "Removed from Portable POS waiting list.",
        p_session_signature: signature,
        p_visit_id: visitId,
      },
    );

    if (error) {
      throw new Error(error.message);
    }

    if (!data) {
      throw new Error("Portable POS session expired. Log in again.");
    }

    const payload = readPortableResultPayload(data);

    if (payload.ok !== true) {
      throw new Error(
        normalizePortableString(payload.message) ||
          "Unable to remove waiting client.",
      );
    }

    revalidatePath("/pos");
    revalidatePath("/pos/portable");
    revalidatePath("/staff/today");
    after(() => broadcastPosStaffChange(portableSession.salon_id, "waiting"));

    return {
      data: {
        status: normalizePortableVisitStatus(payload.status),
        visitId: normalizePortableNullableString(payload.visitId),
      },
      ok: true,
    };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Unable to remove waiting client.",
      ok: false,
    };
  }
}

export async function portableSubmitPosDeskReceipt(
  input: PosDeskSubmitInput,
): Promise<PosDeskActionResult> {
  try {
    const { keyId, portableSession, signature, supabase } =
      await requirePortableCapability(PORTABLE_POS_CAPABILITIES.posUse);
    const today = await getPortableBusinessDate({
      salonId: portableSession.salon_id,
      supabase,
    });
    const {liveDraftVersion,...receipt}=input;
    if(liveDraftVersion!==undefined&&(!Number.isSafeInteger(liveDraftVersion)||liveDraftVersion<0))throw new Error("Open the current receipt before submitting.");
    let expectedVersion=liveDraftVersion??null;
    if(input.liveDraftToken&&liveDraftVersion===undefined){
      const previous=await supabase.rpc("get_pos_live_draft_by_token",{p_token:input.liveDraftToken});
      if(previous.error)throw new Error(previous.error.message);
      const snapshot=Array.isArray(previous.data)?previous.data[0]:previous.data;
      expectedVersion=typeof snapshot?.version==="number"?snapshot.version:null;
    }
    const { data, error } = await supabase.rpc("submit_pos_portable_receipt_and_finalize", {
      p_key_id: keyId,
      p_receipt: receipt,
      p_session_signature: signature,
      p_work_date: today,
      p_expected_version: expectedVersion,
      p_reset_seconds: CUSTOMER_DISPLAY_COMPLETED_RESET_SECONDS,
    });

    if (error) {
      throw new Error(error.message);
    }

    if (!data?.ticketId) {
      throw new Error("Portable POS session expired. Log in again.");
    }

    const result = data as {
      ticketId: string;
      ticketNumber: string;
      liveDraft?: PosLiveDraftView|null;
    };
    let liveDraft:PosLiveDraftView|null=null;
    try{liveDraft=normalizeLiveDraft(result.liveDraft??null);}catch{console.warn("Saved Portable receipt display snapshot is temporarily unavailable.");}
    try{after(async()=>{await Promise.allSettled([...(liveDraft?[broadcastPosLiveDraftSnapshot(liveDraft,"pos")]:[]),broadcastPosStaffChange(portableSession.salon_id,"pos")]);});}catch{console.warn("Saved Portable receipt live hints will reconcile on the next read.");}
    for(const path of ["/pos","/pos-tickets","/pos/portable","/pos/portable/check-in","/pos/portable/ticket","/staff/today","/staff/my-work"]){try{revalidatePath(path);}catch{console.warn("Saved Portable receipt views will reconcile on the next read.");}}

    return {
      customerClaim: null,
      ok: true,
      ticketId: result.ticketId,
      ticketNumber: result.ticketNumber,
    };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Unable to submit POS receipt.",
      ok: false,
    };
  }
}

export async function portableAdjustStaffTurn(
  input: PortableTurnAdjustmentInput,
): Promise<
  ActionResult<{
    delta: number;
    isOperatorPasscodeDefault: boolean;
    newTurn: number;
    oldTurn: number;
    operatorStaffId: string;
    targetStaffId: string;
    today: string;
  }>
> {
  try {
    const { keyId, portableSession, signature, supabase } =
      await requirePortableCapability(PORTABLE_POS_CAPABILITIES.turnAdjust);
    const delta = Math.trunc(input.delta);

    if (!Number.isFinite(delta) || delta === 0) {
      throw new Error("Choose a plus or minus turn adjustment.");
    }

    if (!input.reason.trim()) {
      throw new Error("Reason is required.");
    }

    const { data, error } = await supabase.rpc(
      "adjust_pos_portable_staff_turn",
      {
        p_delta: delta,
        p_key_id: keyId,
        p_operator_passcode: input.operatorPasscode,
        p_operator_staff_id: input.operatorStaffId,
        p_reason: input.reason.trim(),
        p_session_signature: signature,
        p_target_staff_id: input.targetStaffId,
      },
    );

    if (error) {
      throw new Error(error.message);
    }

    if (!data) {
      throw new Error("Portable POS is not authorized for turn adjustment.");
    }

    revalidatePath("/pos/portable");
    revalidatePath("/pos/portable/check-in");
    revalidatePath("/pos/portable/ticket");
    after(() =>
      broadcastPosStaffChange(portableSession.salon_id, "turn_adjust"),
    );

    const payload = data as Record<string, unknown>;

    return {
      data: {
        delta: normalizePortableNumber(payload.delta),
        isOperatorPasscodeDefault: Boolean(payload.isOperatorPasscodeDefault),
        newTurn: normalizePortableNumber(payload.newTurn),
        oldTurn: normalizePortableNumber(payload.oldTurn),
        operatorStaffId: normalizePortableString(payload.operatorStaffId),
        targetStaffId: normalizePortableString(payload.targetStaffId),
        today: normalizePortableString(payload.today),
      },
      ok: true,
    };
  } catch (error) {
    return {
      error:
        error instanceof Error ? error.message : "Unable to adjust staff turn.",
      ok: false,
    };
  }
}

export async function getPortableOfflineStaffBundle() {
  const { keyId, signature, portableSession, supabase } =
    await requirePortableCapability(PORTABLE_POS_CAPABILITIES.checkInUse);
  const privateKey = process.env.KINGPOS_OFFLINE_PRIVATE_KEY;
  if (!privateKey)
    throw new Error(
      "Offline check-in is unavailable. Connect to the internet to check in.",
    );
  const { data, error } = await supabase.rpc("get_pos_portable_offline_staff", {
    p_key_id: keyId,
    p_session_signature: signature,
  });
  if (error) throw new Error("Unable to prepare offline check-in.");
  const staff = await Promise.all(
    (data as { id: string; salt: string; digest: string }[]).map(
      async (row) => {
        const verifierSalt = createHash("sha256")
          .update(keyId + ":" + row.id + ":" + row.salt)
          .digest("hex");
        const verifier = await new Promise<string>((resolve, reject) =>
          pbkdf2(
            row.digest,
            verifierSalt,
            100000,
            32,
            "sha256",
            (error, result) =>
              error ? reject(error) : resolve(result.toString("hex")),
          ),
        );
        return { id: row.id, salt: row.salt, verifierSalt, verifier };
      },
    ),
  );
  return {
    scope: portableSession.salon_id + ":" + keyId,
    salonId: portableSession.salon_id,
    expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    staff,
    publicKey: createPublicKey(Buffer.from(privateKey, "base64"))
      .export({ type: "spki", format: "der" })
      .toString("base64"),
  };
}

/** Shared request-local admission also used by conditional read endpoints. */
export async function getPortableWorkspaceReadIdentity() {
  const { keyId, portableSession } = await requirePortablePosSessionContext();
  return JSON.stringify([portableSession.salon_id + ":" + keyId, portableSession.enrollment_generation ?? null, portableSession.device_id ?? null]);
}

export async function getPortableWorkspaceSettings() {
  const { keyId, signature, supabase } =
    await requirePortablePosSessionContext();
  const { data, error } = await supabase.rpc("get_pos_workspace_settings", {
    p_key: keyId,
    p_signature: signature,
  });
  if (error) throw Error("Unable to refresh settings");
  return data as Record<string, unknown>;
}

export async function replayPortableOperation(input: {
  scope: string;
  id: string;
  kind: "receipt" | "attendance" | "booking" | "visit";
  occurredAt: string;
  payload: Record<string, unknown>;
  enrollmentGeneration?:string;originDeviceId?:string;recoveryApproval?:{generation:string;proof:string};
}) {
  try {
    const capability =
      input.kind === "attendance"
        ? PORTABLE_POS_CAPABILITIES.checkInUse
        : input.kind === "booking"
          ? PORTABLE_POS_CAPABILITIES.bookCreate
          : PORTABLE_POS_CAPABILITIES.posUse;
    const { keyId, signature, portableSession, supabase } =
      await requirePortableCapability(capability);
    if (input.scope !== portableSession.salon_id + ":" + keyId)
      return {
        kind: "blocked",
        message: "Sign in with the original POS ID to upload these items.",
      };
    const authority={generation:portableSession.enrollment_generation??'',deviceId:portableSession.device_id??''};
    const mode=!authority.generation?await supabase.rpc('get_portable_connection_policy'):null;
    const legacyCompatible=!authority.generation&&!mode?.error&&mode?.data?.mode==='prepare';
    if((!authority.generation||!authority.deviceId)&&!legacyCompatible)return{kind:'blocked',message:'Register this device before uploading saved work.'};
    const needsRecovery=!legacyCompatible&&operationNeedsRecovery({...input,recoveryApproval:undefined},authority);
    if(needsRecovery&&!verifyOperationRecovery(input,authority))return{kind:'blocked',message:OPERATION_RECOVERY_MESSAGE};
    const payload = { ...input.payload };
    if(needsRecovery){
      const oldToken=typeof payload.liveDraftToken==='string'?payload.liveDraftToken:typeof payload.token==='string'?payload.token:null;
      if(oldToken){
        const alias=await marketServiceClient().from('portable_retired_draft_tokens').select('draft_id').eq('token_hash',createHash('sha256').update(oldToken).digest('hex')).eq('key_id',keyId).eq('device_id',authority.deviceId).maybeSingle();
        if(alias.error)return{kind:'retry'};
        if(alias.data){const station=await assertPortableWorkstationWriter({keyId});if(!station||station.draft_id!==alias.data.draft_id)return{kind:'blocked',message:'This saved item belongs to another counter. Ask the owner to restore its original counter.'};
          const target=await marketServiceClient().from('pos_live_drafts').select('token').eq('id',alias.data.draft_id).single();if(target.error||!target.data)return{kind:'retry'};
          if(payload.liveDraftToken===oldToken)payload.liveDraftToken=target.data.token;if(payload.token===oldToken)payload.token=target.data.token;
        }
      }
    }
    if (input.kind === "attendance") {
      const privateKey = process.env.KINGPOS_OFFLINE_PRIVATE_KEY;
      if (!privateKey) return { kind: "blocked", code: "configuration", message: "Offline staff check-in is unavailable until the salon's server configuration is restored. This saved check-in has been kept." };
      payload.passcode = privateDecrypt(
        {
          key: Buffer.from(privateKey, "base64"),
          padding: cryptoConstants.RSA_PKCS1_OAEP_PADDING,
          oaepHash: "sha256",
        },
        Buffer.from(String(payload.sealedPasscode), "base64"),
      ).toString("utf8");
      delete payload.sealedPasscode;
    }
    const { data, error } = await supabase.rpc(
      "replay_pos_portable_operation",
      {
        p_key_id: keyId,
        p_session_signature: signature,
        p_operation_id: input.id,
        p_kind: input.kind,
        p_occurred_at: input.occurredAt,
        p_payload: payload,
      },
    );
    if (error) {
      if (
        !error.code ||
        error.code.startsWith("08") ||
        ["PGRST000", "PGRST001", "PGRST002", "53300", "57P01"].includes(
          error.code,
        )
      )
        return { kind: "retry" };
      return {
        kind: "blocked",
        message: error.message,
        rejected: error.code === "P0001",
      };
    }
    after(() =>
      broadcastPosStaffChange(
        portableSession.salon_id,
        input.kind === "attendance" ? "attendance" : "pos",
      ),
    );
    return { kind: "ok", data };
  } catch (error) {
    const failure = portableSyncFailure(error);
    return { kind: failure.code === "retryable" ? "retry" : "blocked", code: failure.code, message: failure.message };
  }
}

export async function getPortableWorkspaceCatalog() {
  const { keyId, signature, supabase } = await requirePortableCapability(
    PORTABLE_POS_CAPABILITIES.posUse,
  );
  const { data, error } = await supabase.rpc("get_pos_workspace_catalog", {
    p_key: keyId,
    p_signature: signature,
  });
  if (error) throw Error("Unable to refresh services");
  return data as PosDeskService[];
}

export async function portablePosHeldTicketState(
  visitId: string,
): Promise<{ data?: HeldVisitState; error?: string }> {
  try {
    const { keyId, signature, portableSession, supabase } =
      await requirePortableCapability(PORTABLE_POS_CAPABILITIES.posUse);
    const { data, error } = await supabase.rpc("phone_checkin_visit_state", {
      p_salon: portableSession.salon_id,
      p_visit: visitId,
      p_key: keyId,
      p_signature: signature,
    });
    if (error) throw new Error(error.message);
    return { data: data as HeldVisitState };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Could not refresh this visit.",
    };
  }
}

export async function portableCancelPosHeldTicket(input: { visitId: string; revision: number }): Promise<{ ok?: boolean; error?: string }> {
  try {
    const { keyId, signature, portableSession, supabase: client } = await requirePortableCapability(PORTABLE_POS_CAPABILITIES.posUse);
    const salonId = portableSession.salon_id;
    const { error } = await client.rpc("phone_checkin_cancel_pos_ticket", {
      p_salon: salonId, p_visit: input.visitId, p_expected: input.revision, p_key: keyId, p_signature: signature
    });
    if (error) throw new Error(error.message);
    await broadcastPosStaffChange(salonId, "pos");
    return { ok: true };
  } catch (error) { return { error: error instanceof Error ? error.message : "Could not delete saved ticket." }; }
}

export async function authorizePortableOperationRecovery(input:RecoverableOperation){
 try{
  const capability=input.kind==='attendance'?PORTABLE_POS_CAPABILITIES.checkInUse:input.kind==='booking'?PORTABLE_POS_CAPABILITIES.bookCreate:PORTABLE_POS_CAPABILITIES.posUse;
  const {portableSession,keyId}=await requirePortableCapability(capability);
  if(input.scope!==portableSession.salon_id+':'+keyId) return {message:'Sign in with the original POS ID to recover this work.'};
  const authority={generation:portableSession.enrollment_generation??'',deviceId:portableSession.device_id??''};
  if(!authority.generation||!authority.deviceId)return {message:'Register this device before recovering saved work.'};
  if(input.originDeviceId&&input.originDeviceId!==authority.deviceId)return {message:'This saved work must be recovered on its original device.'};
  return {recoveryApproval:authorizeOperationRecovery(input,authority)};
 }catch{return{message:'Recovery could not be authorized. Your saved work has been kept.'};}
}

async function resolveRecoveredPortableToken(token:string,keyId:string,deviceId:string){
 const service=marketServiceClient();const alias=await service.from('portable_retired_draft_tokens').select('draft_id').eq('token_hash',createHash('sha256').update(token).digest('hex')).eq('key_id',keyId).eq('device_id',deviceId).maybeSingle();
 if(alias.error)throw Error('Could not resolve the original saved draft.');
 if(!alias.data)return token;
 const station=await assertPortableWorkstationWriter({keyId});if(!station||station.draft_id!==alias.data.draft_id)throw Error('Restore the original counter before recovering this draft.');
 const target=await service.from('pos_live_drafts').select('token').eq('id',alias.data.draft_id).single();if(target.error||!target.data?.token)throw Error('The original draft is unavailable. Saved work has been kept.');return String(target.data.token);
}
