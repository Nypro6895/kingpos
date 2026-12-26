"use server";

import { validOnlineBookingWindow } from "@/lib/online-booking-window-form";
import type { BookingEditSaveRequest, BookingEditSaveResult } from "@/types/booking-edit";

import {
  createCanonicalBookingForCurrentSalon,
} from "@/lib/booking-domain/mutations";
import { readBookingAvailability, type BookingAvailabilityLine, type BookingAvailabilityResult } from "@/lib/booking-availability";
import { BOOKING_QUOTE_CHANGED, type ReviewedBookingLine } from "@/lib/booking-reviewed-lines";
import { prepareManualBookingDeposit, readManualBookingDepositLink } from "@/lib/manual-booking-deposit";
import {
  BOOKING_PERMISSIONS,
  BOOKING_SETTINGS_SELECT,
  deriveBookingCreationSchedule,
  localDateTimeToUtcIso,
} from "@/lib/bookings";
import {
  getCurrentBusinessContext,
  isSalonManageContext,
} from "@/lib/current-context";
import { requirePermission } from "@/lib/permissions";
import { SERVICE_PERMISSIONS } from "@/lib/services";
import {
  STAFF_PERMISSIONS,
  createStaff as createStaffRecord,
} from "@/lib/staff";
import { broadcastPosStaffChange } from "@/lib/pos-staff-realtime-server";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import type {
  BookingConfirmationMode,
  BookingSource,
  BookingTicketCreationMode,
} from "@/types/booking";
import { BOOKING_SOURCES, BOOKING_TICKET_CREATION_MODES } from "@/types/booking";
import { revalidatePath } from "next/cache";
import { after } from "next/server";

export type BookingActionResult = {
  noShowHistory?: import("@/lib/booking-no-show").NoShowHistoryItem[];
  bookingId?: string;
  code?: string;
  field?: string;
  message: string;
  ok: boolean;
  paymentRequired?: boolean;
  checkoutUrl?: string;
  staffId?: string;
  ticketId?: string;
  committedBooking?: {
    id: string;
    status: string;
    confirmationStatus: string;
    updatedAt: string;
  };
};

export type OwnerAppointmentLineInput = {
  serviceId: string;
  staffId?: string | null;
  parentServiceId?: string | null;
};

export type CreateOwnerAppointmentInput = {
  confirmationMode?: BookingConfirmationMode;
  customerEmail?: string | null;
  customerId?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  customerUserId?: string | null;
  idempotencyKey: string;
  internalNotes?: string | null;
  lines: OwnerAppointmentLineInput[];
  reviewedLines?: ReviewedBookingLine[];
  overbookingOverrideReason?: string | null;
  publicNotes?: string | null;
  source?: BookingSource;
  sourceReferenceId?: string | null;
  sourceReferenceType?: string | null;
  startLocal: string;
  selectedStartAt?: string | null;
};

export async function readOwnerAppointmentAvailabilityAction(input: {
  date: string; lines: BookingAvailabilityLine[];
}): Promise<{ok:true;data:BookingAvailabilityResult}|{ok:false;message:string}> {
  try {
    const context = await requireBookingActionContext();
    if (!context.ok) return {ok:false,message:context.error.message};
    const data = await readBookingAvailability({
      supabase:context.data.supabase,salonId:context.data.salon.id,date:input.date,lines:input.lines,
    });
    return {ok:true,data};
  } catch (error) {
    return {ok:false,message:error instanceof Error?error.message:"Could not load available times. Try again."};
  }
}

export async function readOwnerAppointmentPaymentLinkAction(bookingId: string): Promise<BookingActionResult> {
  try {
    const context=await requireBookingActionContext();
    if (!context.ok) return context.error;
    const id=cleanId(bookingId);if(!id)return failure("Open an appointment first.");
    const link=await readManualBookingDepositLink({salonId:context.data.salon.id,bookingId:id,creatorUserId:context.data.user.id,authenticatedClient:context.data.supabase});
    return link ? {ok:true,checkoutUrl:link.checkoutUrl,message:"Share this secure payment link with the customer."}
      : failure("This appointment has no active payment link.");
  } catch { return failure("The payment link could not load. Try again."); }
}

export type BookingStatusActionInput = {
  expectedUpdatedAt: string;
  bookingId: string;
  command:
    | "cancel"
    | "check_in"
    | "complete"
    | "confirm"
    | "mark_no_show"
    | "mark_no_show_excused"
    | "start_service";
  reason?: string | null;
  acknowledgeNoShow?: boolean;
};

export type BookingRescheduleActionInput = {
  expectedUpdatedAt: string;
  bookingId: string;
  endLocal: string;
  overbookingOverrideReason?: string | null;
  startLocal: string;
};

export type BookingReassignActionInput = {
  expectedUpdatedAt: string;
  bookingId: string;
  lineAssignments: {
    bookingLineId: string;
    staffId: string | null;
  }[];
  overbookingOverrideReason?: string | null;
};

export type BookingServicesActionInput = {
  expectedUpdatedAt: string;
  bookingId: string;
  overbookingOverrideReason?: string | null;
  serviceIds: string[];
  staffIds?: (string | null)[];
};

export type UpdateBookingSettingsInput = {
  autoAssignEnabled: boolean;
  reminderEnabled: boolean;
  confirmationEmailEnabled: boolean;
  confirmationSmsEnabled: boolean;
  anyProfessionalEnabled: boolean;
  bookingEnabled: boolean;
  cancellationWindowMinutes: number;
  confirmationMode: BookingConfirmationMode;
  defaultCleanupBufferMinutes: number;
  guestBookingEnabled: boolean;
  onlineBookingWindowEnabled?: boolean;
  maximumAdvanceWindowDays: number;
  minimumLeadTimeMinutes: number;
  onlineBookingVisible: boolean;
  sameDayBookingEnabled: boolean;
  slotIntervalMinutes: number;
  splitStaffAppointmentEnabled: boolean;
  ticketCreationMode: BookingTicketCreationMode;
  timezoneIana: string;
};

export type UpdateQuickSetupServiceOnlineInput = {
  onlineBookingEnabled: boolean;
  serviceId: string;
};

export type UpdateQuickSetupStaffOnlineInput = {
  onlineBookingEnabled: boolean;
  staffId: string;
};

export type UpdateQuickSetupAssignmentInput = {
  selected: boolean;
  serviceId: string;
  staffId: string;
};

export type CreateQuickSetupStaffInput = {
  displayName: string;
  jobTitle?: string | null;
  onlineBookingEnabled: boolean;
  serviceIds?: string[];
};

type BookingActionContext = {
  Account: NonNullable<
    Awaited<ReturnType<typeof getCurrentBusinessContext>>["currentAccount"]
  >;
  salon: NonNullable<
    Awaited<ReturnType<typeof getCurrentBusinessContext>>["currentSalon"]
  >;
  supabase: NonNullable<
    Awaited<ReturnType<typeof createAuthenticatedSupabaseServerClient>>
  >;
  user: NonNullable<Awaited<ReturnType<typeof getCurrentBusinessContext>>["user"]>;
};

function failure(
  message: string,
  options?: { code?: string; field?: string },
): BookingActionResult {
  return {
    ...(options?.code ? { code: options.code } : {}),
    ...(options?.field ? { field: options.field } : {}),
    message,
    ok: false,
  };
}

function success(
  message: string,
  bookingId?: string,
  ticketId?: string,
): BookingActionResult {
  return {
    bookingId,
    message,
    ok: true,
    ticketId,
  };
}

function cleanString(value: string | null | undefined) {
  const trimmed = value?.trim() ?? "";
  return trimmed || null;
}

function cleanId(value: string | null | undefined) {
  const trimmed = cleanString(value);

  return trimmed || null;
}

function cleanIdList(values: string[] | null | undefined) {
  return Array.from(
    new Set(
      (values ?? [])
        .map((value) => cleanId(value))
        .filter((value): value is string => Boolean(value)),
    ),
  );
}

function normalizeSource(value: BookingSource | undefined) {
  if (value && BOOKING_SOURCES.includes(value)) {
    return value;
  }

  return "owner_manual";
}

async function requireBookingActionContext(): Promise<
  | { data: BookingActionContext; ok: true }
  | { error: BookingActionResult; ok: false }
> {
  const [context, supabase] = await Promise.all([
    getCurrentBusinessContext(),
    createAuthenticatedSupabaseServerClient(),
  ]);

  if (!context.user || !supabase) {
    return {
      error: failure("Sign in required.", { code: "unauthenticated" }),
      ok: false,
    };
  }

  if (
    !isSalonManageContext(context) ||
    !context.currentAccount ||
    !context.currentSalon
  ) {
    return {
      error: failure("Open bookings from a Business workspace.", {
        code: "invalid_context",
      }),
      ok: false,
    };
  }

  try {
    await requirePermission(BOOKING_PERMISSIONS.manage, context);
  } catch {
    return {
      error: failure("You do not have permission to manage bookings.", {
        code: "forbidden",
      }),
      ok: false,
    };
  }

  return {
    data: {
      Account: context.currentAccount,
      salon: context.currentSalon,
      supabase,
      user: context.user,
    },
    ok: true,
  };
}

async function requireBookingSetupMutationContext(
  permission: string,
): Promise<
  | { data: BookingActionContext; ok: true }
  | { error: BookingActionResult; ok: false }
> {
  const [context, supabase] = await Promise.all([
    getCurrentBusinessContext(),
    createAuthenticatedSupabaseServerClient(),
  ]);

  if (!context.user || !supabase) {
    return {
      error: failure("Sign in required.", { code: "unauthenticated" }),
      ok: false,
    };
  }

  if (
    !isSalonManageContext(context) ||
    !context.currentAccount ||
    !context.currentSalon
  ) {
    return {
      error: failure("Open bookings from a Business workspace.", {
        code: "invalid_context",
      }),
      ok: false,
    };
  }

  try {
    await requirePermission(permission, context);
  } catch {
    return {
      error: failure("You do not have permission to manage this setup area.", {
        code: "forbidden",
      }),
      ok: false,
    };
  }

  return {
    data: {
      Account: context.currentAccount,
      salon: context.currentSalon,
      supabase,
      user: context.user,
    },
    ok: true,
  };
}

function revalidateBookingSetupChange(salonId: string) {
  revalidatePath("/bookings");
  revalidatePath("/services");
  revalidatePath("/staff");
  revalidatePath("/staff/appointments");
  revalidatePath("/salon-profile");
  revalidatePath("/explore");
  revalidatePath(`/book/${salonId}`);
}

export async function createQuickSetupStaffAction(
  input: CreateQuickSetupStaffInput,
): Promise<BookingActionResult> {
  const displayName = cleanString(input.displayName);
  const jobTitle = cleanString(input.jobTitle);
  const serviceIds = cleanIdList(input.serviceIds);

  if (!displayName) {
    return failure("Professional name is required.", { field: "displayName" });
  }

  if (displayName.length > 120) {
    return failure("Professional name must be 120 characters or fewer.", {
      field: "displayName",
    });
  }

  if (jobTitle && jobTitle.length > 120) {
    return failure("Job title must be 120 characters or fewer.", {
      field: "jobTitle",
    });
  }

  try {
    const context = await requireBookingSetupMutationContext(
      STAFF_PERMISSIONS.manage,
    );

    if (!context.ok) {
      return context.error;
    }

    if (serviceIds.length > 0) {
      const assignmentContext = await requireBookingSetupMutationContext(
        BOOKING_PERMISSIONS.manage,
      );

      if (!assignmentContext.ok) {
        return assignmentContext.error;
      }

      const { data: services, error } = await context.data.supabase
        .from("services")
        .select("id")
        .eq("salon_id", context.data.salon.id)
        .eq("is_active", true)
        .in("id", serviceIds);

      if (error) {
        throw error;
      }

      if ((services ?? []).length !== serviceIds.length) {
        return failure("Choose active services from this salon.", {
          field: "serviceIds",
        });
      }
    }

    const staff = await createStaffRecord({
      display_name: displayName,
      is_active: true,
      job_title: jobTitle,
      online_booking_enabled: input.onlineBookingEnabled,
      pos_enabled: true,
      salon_profile_content_posting_enabled: false,
    });

    if (serviceIds.length > 0) {
      const { error } = await context.data.supabase
        .from("staff_service_assignments")
        .insert(
          serviceIds.map((serviceId) => ({
            created_by_user_id: context.data.user.id,
            is_active: true,
            online_bookable: true,
            salon_id: context.data.salon.id,
            service_id: serviceId,
            staff_id: staff.id,
            updated_by_user_id: context.data.user.id,
          })),
        );

      if (error) {
        throw error;
      }
    }

    revalidateBookingSetupChange(context.data.salon.id);
    after(() => broadcastPosStaffChange(context.data.salon.id, "staff"));
    return {
      message:
        serviceIds.length > 0
          ? "Professional created and matched to services."
          : "Professional created.",
      ok: true,
      staffId: staff.id,
    };
  } catch (error) {
    return failure(
      error instanceof Error
        ? error.message
        : "Professional could not be created.",
      { code: "database_error" },
    );
  }
}

export async function updateQuickSetupServiceOnlineAction(
  input: UpdateQuickSetupServiceOnlineInput,
): Promise<BookingActionResult> {
  const serviceId = cleanId(input.serviceId);

  if (!serviceId) {
    return failure("Service id is required.", { field: "serviceId" });
  }

  try {
    const context = await requireBookingSetupMutationContext(
      SERVICE_PERMISSIONS.manage,
    );

    if (!context.ok) {
      return context.error;
    }

    const { data: service, error: loadError } = await context.data.supabase
      .from("services")
      .select("id, is_active")
      .eq("id", serviceId)
      .eq("salon_id", context.data.salon.id)
      .maybeSingle<{ id: string; is_active: boolean }>();

    if (loadError) {
      throw loadError;
    }

    if (!service) {
      return failure("Service was not found.", { code: "not_found" });
    }

    if (input.onlineBookingEnabled && !service.is_active) {
      return failure("Activate this service before offering it online.", {
        field: "serviceId",
      });
    }

    const { error } = await context.data.supabase
      .from("services")
      .update({
        online_booking_enabled: input.onlineBookingEnabled,
      })
      .eq("id", serviceId)
      .eq("salon_id", context.data.salon.id);

    if (error) {
      throw error;
    }

    revalidateBookingSetupChange(context.data.salon.id);
    after(() => broadcastPosStaffChange(context.data.salon.id, "booking"));
    return success(
      input.onlineBookingEnabled
        ? "Service is bookable online."
        : "Service removed from online booking.",
    );
  } catch (error) {
    return failure(
      error instanceof Error
        ? error.message
        : "Service online booking could not be updated.",
      { code: "database_error" },
    );
  }
}

export async function updateQuickSetupStaffOnlineAction(
  input: UpdateQuickSetupStaffOnlineInput,
): Promise<BookingActionResult> {
  const staffId = cleanId(input.staffId);

  if (!staffId) {
    return failure("Professional id is required.", { field: "staffId" });
  }

  try {
    const context = await requireBookingSetupMutationContext(
      STAFF_PERMISSIONS.manage,
    );

    if (!context.ok) {
      return context.error;
    }

    const { data: staff, error: loadError } = await context.data.supabase
      .from("staff")
      .select("id, is_active")
      .eq("id", staffId)
      .eq("salon_id", context.data.salon.id)
      .maybeSingle<{ id: string; is_active: boolean }>();

    if (loadError) {
      throw loadError;
    }

    if (!staff) {
      return failure("Professional was not found.", { code: "not_found" });
    }

    if (input.onlineBookingEnabled && !staff.is_active) {
      return failure("Activate this professional before online booking.", {
        field: "staffId",
      });
    }

    const { error } = await context.data.supabase
      .from("staff")
      .update({
        online_booking_enabled: input.onlineBookingEnabled,
      })
      .eq("id", staffId)
      .eq("salon_id", context.data.salon.id);

    if (error) {
      throw error;
    }

    revalidateBookingSetupChange(context.data.salon.id);
    after(() => broadcastPosStaffChange(context.data.salon.id, "booking"));
    return success(
      input.onlineBookingEnabled
        ? "Professional is available online."
        : "Professional removed from online booking.",
    );
  } catch (error) {
    return failure(
      error instanceof Error
        ? error.message
        : "Professional online booking could not be updated.",
      { code: "database_error" },
    );
  }
}

export async function updateQuickSetupAssignmentAction(
  input: UpdateQuickSetupAssignmentInput,
): Promise<BookingActionResult> {
  const serviceId = cleanId(input.serviceId);
  const staffId = cleanId(input.staffId);

  if (!serviceId || !staffId) {
    return failure("Choose a service and professional.", {
      field: !serviceId ? "serviceId" : "staffId",
    });
  }

  try {
    const context = await requireBookingSetupMutationContext(
      BOOKING_PERMISSIONS.manage,
    );

    if (!context.ok) {
      return context.error;
    }

    const [serviceResult, staffResult, assignmentResult] = await Promise.all([
      context.data.supabase
        .from("services")
        .select("id, is_active")
        .eq("id", serviceId)
        .eq("salon_id", context.data.salon.id)
        .maybeSingle<{ id: string; is_active: boolean }>(),
      context.data.supabase
        .from("staff")
        .select("id, is_active")
        .eq("id", staffId)
        .eq("salon_id", context.data.salon.id)
        .maybeSingle<{ id: string; is_active: boolean }>(),
      context.data.supabase
        .from("staff_service_assignments")
        .select("id")
        .eq("salon_id", context.data.salon.id)
        .eq("service_id", serviceId)
        .eq("staff_id", staffId)
        .maybeSingle<{ id: string }>(),
    ]);

    const firstError =
      serviceResult.error ?? staffResult.error ?? assignmentResult.error;

    if (firstError) {
      throw firstError;
    }

    if (!serviceResult.data) {
      return failure("Service was not found.", { code: "not_found" });
    }

    if (!staffResult.data) {
      return failure("Professional was not found.", { code: "not_found" });
    }

    if (
      input.selected &&
      (!serviceResult.data.is_active || !staffResult.data.is_active)
    ) {
      return failure("Only active services and professionals can be matched.", {
        field: "assignment",
      });
    }

    if (assignmentResult.data) {
      const { error } = await context.data.supabase
        .from("staff_service_assignments")
        .update({
          ...(input.selected ? { is_active: true } : {}),
          online_bookable: input.selected,
          updated_by_user_id: context.data.user.id,
        })
        .eq("id", assignmentResult.data.id)
        .eq("salon_id", context.data.salon.id);

      if (error) {
        throw error;
      }
    } else if (input.selected) {
      const { error } = await context.data.supabase
        .from("staff_service_assignments")
        .insert({
          created_by_user_id: context.data.user.id,
          is_active: true,
          online_bookable: true,
          salon_id: context.data.salon.id,
          service_id: serviceId,
          staff_id: staffId,
          updated_by_user_id: context.data.user.id,
        });

      if (error) {
        throw error;
      }
    }

    revalidateBookingSetupChange(context.data.salon.id);
    after(() => broadcastPosStaffChange(context.data.salon.id, "booking"));
    return success(
      input.selected
        ? "Professional can take this service online."
        : "Professional removed from this online service.",
    );
  } catch (error) {
    return failure(
      error instanceof Error
        ? error.message
        : "Booking assignment could not be updated.",
      { code: "database_error" },
    );
  }
}

async function loadBookingSettings(context: BookingActionContext) {
  const { data, error } = await context.supabase
    .from("booking_settings")
    .select(BOOKING_SETTINGS_SELECT)
    .eq("salon_id", context.salon.id)
    .maybeSingle<{
      default_cleanup_buffer_minutes: number;
      ticket_creation_mode: BookingTicketCreationMode;
      timezone_iana: string;
    }>();

  if (error) {
    throw error;
  }

  return {
    cleanupBufferMinutes: Math.max(0, data?.default_cleanup_buffer_minutes ?? 0),
    ticketCreationMode: data?.ticket_creation_mode ?? "manual",
    timezone: data?.timezone_iana || "America/Chicago",
  };
}

async function convertBookingToTicketWithContext(
  context: BookingActionContext,
  bookingId: string,
): Promise<BookingActionResult> {
  const { data, error } = await context.supabase.rpc("convert_booking_to_pos_ticket", {
    p_booking_id: bookingId,
  });

  if (error) {
    return failure(error.message, { code: error.code });
  }

  if (typeof data !== "string") {
    return failure("Ticket conversion returned no ticket id.", {
      code: "database_error",
    });
  }

  revalidateBookingChange(bookingId);
  revalidatePath("/pos");
  revalidatePath("/pos-tickets");
  revalidatePath(`/pos-tickets/${data}`);
  after(() => broadcastPosStaffChange(context.salon.id, "booking"));

  return success("POS ticket is ready.", bookingId, data);
}

function revalidateBookingChange(bookingId: string) {
  revalidatePath("/bookings");
  revalidatePath("/my-bookings");
  revalidatePath(`/my-bookings/${bookingId}`);
  revalidatePath("/staff/appointments");
  revalidatePath("/notifications");
}

function validateAppointmentInput(input: CreateOwnerAppointmentInput) {
  const idempotencyKey = cleanString(input.idempotencyKey);
  const serviceLines = input.lines
    .map((line) => ({
      serviceId: cleanId(line.serviceId),
      staffId: cleanId(line.staffId),
      parentServiceId: cleanId(line.parentServiceId),
    }))
    .filter((line) => line.serviceId);

  if (!idempotencyKey) {
    return failure("Idempotency key is required.", {
      field: "idempotencyKey",
    });
  }

  if (serviceLines.length === 0) {
    return failure("Select at least one service.", { field: "services" });
  }

  if (!cleanId(input.customerId) && !cleanId(input.customerUserId)) {
    const hasQuickCustomer =
      cleanString(input.customerName) ||
      cleanString(input.customerPhone) ||
      cleanString(input.customerEmail);

    if (!hasQuickCustomer) {
      return failure("Choose or quick-create a customer.", { field: "customer" });
    }
  }

  return {
    idempotencyKey,
    serviceLines: serviceLines as { serviceId: string; staffId: string | null;parentServiceId:string|null }[],
  };
}

async function approveOwnerSourceRequest(context: BookingActionContext,input: CreateOwnerAppointmentInput) {
  if (cleanString(input.sourceReferenceType)!=="salon_profile_booking_request" || !cleanId(input.sourceReferenceId)) return;
  const {error}=await context.supabase.from("salon_profile_booking_requests").update({status:"approved"})
    .eq("id",cleanId(input.sourceReferenceId)).eq("salon_id",context.salon.id).eq("status","requested");
  if(error)throw error;
}

export async function createOwnerAppointmentAction(
  input: CreateOwnerAppointmentInput,
): Promise<BookingActionResult> {
  try {
    const context = await requireBookingActionContext();

    if (!context.ok) {
      return context.error;
    }

    const validated = validateAppointmentInput(input);

    if ("message" in validated) {
      return validated;
    }

    const settings = await loadBookingSettings(context.data);
    const startAt = cleanString(input.selectedStartAt) ?? localDateTimeToUtcIso(input.startLocal, settings.timezone);

    if (!startAt) {
      return failure("Select a valid appointment start time.", {
        field: "startLocal",
      });
    }
    const clockParts=new Intl.DateTimeFormat("en-CA",{timeZone:settings.timezone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(startAt));
    const clock=(part:string)=>clockParts.find(item=>item.type===part)?.value??"";
    if (`${clock("year")}-${clock("month")}-${clock("day")}T${clock("hour")}:${clock("minute")}`!==input.startLocal.slice(0,16))
      return failure("Choose a valid appointment date and time.",{field:"startLocal"});

    const confirmationMode = input.confirmationMode ?? "request_confirmation";
    const customer = {customerId:cleanId(input.customerId),customerUserId:cleanId(input.customerUserId),
      email:cleanString(input.customerEmail),name:cleanString(input.customerName),phone:cleanString(input.customerPhone)};
    const {data:existing,error:retryError} = await context.data.supabase.from("bookings")
      .select("id,payment_status,end_at,booking_lines(*)").eq("salon_id",context.data.salon.id)
      .eq("created_by_user_id",context.data.user.id).eq("idempotency_key",validated.idempotencyKey).maybeSingle();
    if (retryError) throw retryError;
    if (existing) {
      if (existing.payment_status === "pending") return failure("This appointment is awaiting a deposit. Open it to recover the payment link.");
      const savedLines=[...(existing.booking_lines ?? [])].sort((left,right)=>left.display_order-right.display_order);
      if (savedLines.length!==validated.serviceLines.length)
        return failure("This request already created an appointment. Close this form and review that appointment before making changes.");
      const {error:replayError}=await context.data.supabase.rpc("assert_owner_booking_retry",{
        p_existing:existing.id,p_customer:{id:customer.customerId,user_id:customer.customerUserId,name:customer.name,phone:customer.phone,email:customer.email},
        p_reference_type:cleanString(input.sourceReferenceType),p_reference_id:cleanId(input.sourceReferenceId),
        p_booking:{p_salon_id:context.data.salon.id,p_start_at:startAt,p_end_at:existing.end_at,p_source:normalizeSource(input.source),
          p_confirmation_mode:confirmationMode,p_confirmation_status:confirmationMode==="instant_booking"?"confirmed":"requested",p_status:confirmationMode==="instant_booking"?"confirmed":"pending",
          p_public_notes:cleanString(input.publicNotes),p_internal_notes:cleanString(input.internalNotes),
          p_lines:validated.serviceLines.map((line,index)=>({...savedLines[index],service_id:line.serviceId,assigned_staff_id:line.staffId??savedLines[index].assigned_staff_id,
            line_type:line.parentServiceId?"add_on":"service",parent_booking_line_id:null,
            parent_display_order:line.parentServiceId?validated.serviceLines.findIndex(parent=>!parent.parentServiceId&&parent.serviceId===line.parentServiceId):null,display_order:index}))},
      });
      if(replayError)return failure(replayError.message);
      await approveOwnerSourceRequest(context.data,input);
      revalidatePath("/bookings");
      after(() => broadcastPosStaffChange(context.data.salon.id,"booking"));
      return success("Appointment created.",existing.id);
    }
    const deposit = await prepareManualBookingDeposit({salonId:context.data.salon.id,creatorUserId:context.data.user.id,entry:"owner",authenticatedClient:context.data.supabase,
      reviewedLines: input.reviewedLines,
      customer,serviceIds:validated.serviceLines.map(line=>line.serviceId),staffIds:validated.serviceLines.map(line=>line.staffId),
      parentServiceIds:validated.serviceLines.map(line=>line.parentServiceId),startAt,idempotencyKey:validated.idempotencyKey,
      confirmationMode,publicNotes:cleanString(input.publicNotes),internalNotes:cleanString(input.internalNotes),
      source:normalizeSource(input.source),sourceReferenceType:cleanString(input.sourceReferenceType),sourceReferenceId:cleanId(input.sourceReferenceId)});
    if (deposit.required) {
      revalidatePath("/bookings");
      return {ok:true,paymentRequired:true,bookingId:deposit.bookingId,checkoutUrl:deposit.checkoutUrl,message:deposit.message};
    }
    const fresh = await readBookingAvailability({supabase:context.data.supabase,salonId:context.data.salon.id,
      date:input.startLocal.slice(0,10),lines:validated.serviceLines,requestedStartAt:startAt});
    const schedule = fresh.requested;
    if (!schedule || schedule.startLocal !== input.startLocal.slice(0,16)) return failure("This time is no longer available. Choose another time or professional. Your details are kept.",{code:"availability_conflict",field:"startLocal"});
    const createResult = await createCanonicalBookingForCurrentSalon({
      reviewedLines: input.reviewedLines,
      confirmationMode,
      confirmationStatus:
        confirmationMode === "instant_booking" ? "confirmed" : "requested",
      customer,
      endAt: schedule.endAt,
      idempotencyKey: validated.idempotencyKey,
      internalNotes: cleanString(input.internalNotes),
      lines: schedule.lines.map((line, index) => ({
        assignedStaffId: line.staffId,
        autoAssigned: !validated.serviceLines[index].staffId && !validated.serviceLines[index].parentServiceId,
        cleanupBufferMinutes: line.bufferMinutes ?? settings.cleanupBufferMinutes,
        displayOrder: index,
        scheduledEndAt: line.endAt,
        scheduledStartAt: line.startAt,
        serviceId: line.serviceId,
        lineType:validated.serviceLines[index].parentServiceId ? "add_on" : "service",
        parentDisplayOrder:validated.serviceLines[index].parentServiceId
          ? validated.serviceLines.findIndex(parent=>!parent.parentServiceId && parent.serviceId===validated.serviceLines[index].parentServiceId) : null,
      })),
      overbookingOverrideReason: cleanString(input.overbookingOverrideReason),
      publicNotes: cleanString(input.publicNotes),
      source: normalizeSource(input.source),
      sourceReferenceId: cleanId(input.sourceReferenceId),
      sourceReferenceType: cleanString(input.sourceReferenceType),
      startAt,
      status: confirmationMode === "instant_booking" ? "confirmed" : "pending",
    });

    if (!createResult.ok) {
      return failure(createResult.error.message, {
        code: createResult.error.code,
        field: createResult.error.field,
      });
    }

    await approveOwnerSourceRequest(context.data,input);

    revalidatePath("/bookings");
    after(() => broadcastPosStaffChange(context.data.salon.id, "booking"));
    return success("Appointment created.", createResult.data.bookingId);
  } catch (error) {
    if (error instanceof Error && error.message === BOOKING_QUOTE_CHANGED) {
      return failure(BOOKING_QUOTE_CHANGED, { code: "availability_conflict", field: "startLocal" });
    }
    return failure(
      error instanceof Error ? error.message : "Appointment could not be created.",
      { code: "database_error" },
    );
  }
}

export async function runBookingStatusAction(input: BookingStatusActionInput): Promise<BookingActionResult> {
  return saveOwnerWorkspaceBookingAction(input);
}

export async function createBookingPosTicketAction(input: {
  bookingId: string;
}): Promise<BookingActionResult> {
  const bookingId = cleanId(input.bookingId);

  if (!bookingId) {
    return failure("Booking id is required.", { field: "bookingId" });
  }

  try {
    const context = await requireBookingActionContext();

    if (!context.ok) {
      return context.error;
    }

    const result = await convertBookingToTicketWithContext(context.data, bookingId);

    if (!result.ok) {
      return result;
    }

    return success("POS ticket is ready.", bookingId, result.ticketId);
  } catch (error) {
    return failure(
      error instanceof Error ? error.message : "POS ticket could not be created.",
      { code: "database_error" },
    );
  }
}

export async function rescheduleOwnerBookingAction(input: BookingRescheduleActionInput): Promise<BookingActionResult> {return saveOwnerWorkspaceBookingAction(input);}
export async function reassignOwnerBookingAction(input: BookingReassignActionInput): Promise<BookingActionResult> {return saveOwnerWorkspaceBookingAction(input);}
export async function replaceOwnerBookingServicesAction(input: BookingServicesActionInput): Promise<BookingActionResult> {return saveOwnerWorkspaceBookingAction(input);}

export async function saveOwnerWorkspaceBookingAction(input: {
  bookingId:string; expectedUpdatedAt:string; startLocal?:string; endLocal?:string; shiftStartLocal?:string;
  serviceIds?:string[];staffIds?:(string|null)[];lineAssignments?:{bookingLineId:string;staffId:string|null}[];
  command?:BookingStatusActionInput['command'];acknowledgeNoShow?:boolean;reason?:string|null;overbookingOverrideReason?:string|null;
  publicNotes?:string|null;internalNotes?:string|null;
}):Promise<BookingActionResult>{
  try{
    const context=await requireBookingActionContext();if(!context.ok)return context.error;
    for(const key of ['publicNotes','internalNotes'] as const){
      const note=input[key];
      if(note!==undefined&&note!==null&&(typeof note!=='string'||note.length>2000))return failure('Keep appointment notes within 2,000 characters.',{field:key});
    }
    if(input.shiftStartLocal!==undefined&&(typeof input.shiftStartLocal!=='string'||input.startLocal!==undefined||input.endLocal!==undefined||input.serviceIds!==undefined))return failure('Choose only the new appointment start time.',{field:'shiftStartLocal'});
    const bookingId=cleanId(input.bookingId);if(!bookingId||!input.expectedUpdatedAt)return failure('Open the latest appointment before saving.');
    const actionContext=context.data;
    async function commit(changes:Record<string,unknown>):Promise<BookingActionResult>{
      const {data,error}=await actionContext.supabase.rpc('save_owner_workspace_booking',{
        p_salon:actionContext.salon.id,p_booking:bookingId,p_expected:input.expectedUpdatedAt,p_changes:changes,
      });
      if(error)return failure(error.message,{code:error.message.includes('changed on another screen')?'conflict':'database_error'});
      const result=data as {ok?:boolean;code?:string;message?:string;booking_id?:string;status?:string;confirmation_status?:string;updated_at?:string;noShowHistory?:import("@/lib/booking-no-show").NoShowHistoryItem[]}|null;
      if(!result?.ok)return {ok:false,code:result?.code,message:result?.message??'Unable to save this appointment. Refresh it before trying again.',noShowHistory:result?.noShowHistory};
      if(result.booking_id!==bookingId||typeof result.status!=='string'||typeof result.confirmation_status!=='string'||typeof result.updated_at!=='string'||!Number.isFinite(Date.parse(result.updated_at))){
        return failure('The appointment response could not be verified. Refresh it before trying again.',{code:'outcome_unknown'});
      }
      const committedBooking={id:bookingId,status:result.status,confirmationStatus:result.confirmation_status,updatedAt:result.updated_at};
      // Cache/transport work follows the acknowledged transaction. Its failure
      // cannot truthfully turn a committed booking back into a failed save.
      try{revalidateBookingChange(bookingId);}catch{console.error('Saved appointment cache refresh failed',{bookingId});}
      try{after(async()=>{try{await broadcastPosStaffChange(actionContext.salon.id,'booking');}catch{console.error('Saved appointment broadcast failed',{bookingId});}});}catch{console.error('Saved appointment broadcast scheduling failed',{bookingId});}
      return {...success('Appointment changes saved.',bookingId),committedBooking};
    }
    // Confirmation needs no settings/catalog/staff preparation. The one RPC
    // rechecks authority, version and no-show review under the booking lock.
    const confirmOnly=input.command==='confirm'&&input.startLocal===undefined&&input.endLocal===undefined&&input.shiftStartLocal===undefined&&input.serviceIds===undefined&&input.lineAssignments===undefined&&input.publicNotes===undefined&&input.internalNotes===undefined;
    if(confirmOnly)return await commit({command:'confirm',reason:cleanString(input.reason),acknowledge_no_show:input.acknowledgeNoShow===true,override_reason:cleanString(input.overbookingOverrideReason)});
    const {data:booking,error:loadError}=await context.data.supabase.from('bookings').select('id,start_at,end_at,updated_at,staff_id').eq('id',bookingId).eq('salon_id',context.data.salon.id).single();
    if(loadError||!booking)return failure('Appointment not found.');
    if(Date.parse(booking.updated_at)!==Date.parse(input.expectedUpdatedAt))return failure('This appointment changed on another screen. Your changes are still here. Review the latest appointment before saving.',{code:'conflict'});
    const settings=await loadBookingSettings(context.data),changes:Record<string,unknown>={};
    let startAt=booking.start_at;
    if(input.shiftStartLocal!==undefined){
      const start=localDateTimeToUtcIso(input.shiftStartLocal,settings.timezone);
      if(!start)return failure('Choose a valid appointment start time.',{field:'shiftStartLocal'});
      changes.shift_start_at=start;
    }
    if(input.startLocal!==undefined){
      const start=localDateTimeToUtcIso(input.startLocal,settings.timezone),end=localDateTimeToUtcIso(input.endLocal??'',settings.timezone);
      if(!start||!end||Date.parse(end)<=Date.parse(start))return failure('Choose a valid appointment time.');
      startAt=start;changes.start_at=start;changes.end_at=end;
    }
    if(input.serviceIds){
      const serviceIds=input.serviceIds.map(cleanId).filter((id):id is string=>Boolean(id));
      if(!serviceIds.length)return failure('Choose at least one service.');
      const {data:existing,error}=await context.data.supabase.from('booking_lines').select('assigned_staff_id').eq('booking_id',bookingId).eq('salon_id',context.data.salon.id).order('display_order');
      if(error)throw error;
      const staffIds=serviceIds.map((_,index)=>input.staffIds&&index<input.staffIds.length?cleanId(input.staffIds[index]):existing?.[index]?.assigned_staff_id??booking.staff_id??null);
      const schedule=await deriveBookingCreationSchedule({accountId:context.data.Account.id,cleanupBufferMinutes:settings.cleanupBufferMinutes,salonId:context.data.salon.id,serviceIds,staffIds,startAt});
      changes.end_at=schedule.endAt;
      changes.lines=schedule.lines.map((line,index)=>({assigned_staff_id:line.staffId,cleanup_buffer_minutes:line.cleanupBufferMinutes,display_order:index,scheduled_end_at:line.scheduledEndAt,scheduled_start_at:line.scheduledStartAt,service_id:line.serviceId}));
    }else if(input.lineAssignments){changes.assignments=input.lineAssignments;}
    if(input.publicNotes!==undefined)changes.public_notes=cleanString(input.publicNotes);
    if(input.internalNotes!==undefined)changes.internal_notes=cleanString(input.internalNotes);
    if(input.command){changes.command=input.command;changes.reason=cleanString(input.reason);changes.acknowledge_no_show=input.acknowledgeNoShow===true;}
    changes.override_reason=cleanString(input.overbookingOverrideReason);
    const committed=await commit(changes);
    if(!committed.ok)return committed;
    if((input.command==='check_in'&&settings.ticketCreationMode==='on_check_in')||(input.command==='start_service'&&settings.ticketCreationMode==='on_service_start')){
      try{
        const ticket=await convertBookingToTicketWithContext(context.data,bookingId);
        if(ticket.ok)return {...committed,message:'Appointment saved and ticket is ready.',ticketId:ticket.ticketId};
        return {...committed,message:'Appointment saved. Open the appointment to prepare its ticket: '+ticket.message};
      }catch{return {...committed,message:'Appointment saved. Reopen it to verify its POS ticket before trying ticket creation again.'};}
    }
    return committed;
  }catch{return failure('Unable to verify the appointment update. Refresh it before trying again.',{code:'outcome_unknown'});}
}

function isValidTimeZone(value: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function validateIntegerRange(input: {
  label: string;
  max: number;
  min: number;
  value: number;
}) {
  if (
    !Number.isInteger(input.value) ||
    input.value < input.min ||
    input.value > input.max
  ) {
    return `${input.label} must be between ${input.min} and ${input.max}.`;
  }

  return null;
}

export async function updateBookingSettingsAction(
  input: UpdateBookingSettingsInput,
): Promise<BookingActionResult> {
  try {
    const context = await requireBookingActionContext();

    if (!context.ok) {
      return context.error;
    }

    const slotIntervals = new Set([5, 10, 15, 20, 30, 60]);
    const rangeErrors = [
      validateIntegerRange({
        label: "Minimum lead time",
        max: 10080,
        min: 0,
        value: input.minimumLeadTimeMinutes,
      }),
      validateIntegerRange({
        label: "Maximum advance window",
        max: 730,
        min: 1,
        value: input.maximumAdvanceWindowDays,
      }),
      validateIntegerRange({
        label: "Cleanup buffer",
        max: 240,
        min: 0,
        value: input.defaultCleanupBufferMinutes,
      }),
      validateIntegerRange({
        label: "Cancellation window",
        max: 10080,
        min: 0,
        value: input.cancellationWindowMinutes,
      }),
    ].filter((message): message is string => Boolean(message));

    if (rangeErrors.length > 0) {
      return failure(rangeErrors[0], { field: "settings" });
    }

    if (input.onlineBookingWindowEnabled !== undefined && typeof input.onlineBookingWindowEnabled !== "boolean") {
      return failure("Invalid online booking window.", { field: "settings" });
    }
    if (input.onlineBookingWindowEnabled && !validOnlineBookingWindow(input.minimumLeadTimeMinutes, input.maximumAdvanceWindowDays)) {
      return failure("The booking window must be longer than the minimum notice.", { field: "settings" });
    }

    if (!slotIntervals.has(input.slotIntervalMinutes)) {
      return failure("Slot interval must be 5, 10, 15, 20, 30, or 60 minutes.", {
        field: "slotIntervalMinutes",
      });
    }

    if (!isValidTimeZone(input.timezoneIana)) {
      return failure("Timezone is invalid.", { field: "timezoneIana" });
    }

    if (!BOOKING_TICKET_CREATION_MODES.includes(input.ticketCreationMode)) {
      return failure("Ticket creation mode is invalid.", {
        field: "ticketCreationMode",
      });
    }

    if (input.confirmationMode === "instant_booking") {
      const [
        assignmentsResult,
        servicesResult,
        staffResult,
        availabilityResult,
      ] = await Promise.all([
        context.data.supabase
          .from("staff_service_assignments")
          .select("service_id, staff_id")
          .eq("salon_id", context.data.salon.id)
          .eq("is_active", true)
          .eq("online_bookable", true),
        context.data.supabase
          .from("services")
          .select("id")
          .eq("salon_id", context.data.salon.id)
          .eq("is_active", true)
          .eq("online_booking_enabled", true),
        context.data.supabase
          .from("staff")
          .select("id")
          .eq("salon_id", context.data.salon.id)
          .eq("is_active", true)
          .eq("online_booking_enabled", true),
        context.data.supabase
          .from("staff_availability_rules")
          .select("id")
          .eq("salon_id", context.data.salon.id)
          .eq("is_active", true)
          .eq("rule_type", "working")
          .limit(1),
      ]);

      for (const result of [
        assignmentsResult,
        servicesResult,
        staffResult,
        availabilityResult,
      ]) {
        if (result.error) {
          throw result.error;
        }
      }

      const onlineServiceIds = new Set(
        (servicesResult.data ?? []).map((service) => service.id),
      );
      const readyStaffIds = new Set(
        (staffResult.data ?? []).map((member) => member.id),
      );
      const hasReadyAssignment = (assignmentsResult.data ?? []).some(
        (assignment) =>
          onlineServiceIds.has(assignment.service_id) &&
          readyStaffIds.has(assignment.staff_id),
      );

      if (
        !hasReadyAssignment ||
        (availabilityResult.data ?? []).length === 0
      ) {
        return failure(
          "Instant booking requires an online service with Booking staff and working hours.",
          { field: "confirmationMode" },
        );
      }
    }

    const { error } = await context.data.supabase
      .from("booking_settings")
      .upsert(
        {
          any_professional_enabled: input.anyProfessionalEnabled,
          auto_assign_enabled: input.autoAssignEnabled,
          reminder_enabled: input.reminderEnabled,
          confirmation_email_enabled: input.confirmationEmailEnabled,
          confirmation_sms_enabled: input.confirmationSmsEnabled,
          booking_enabled: input.bookingEnabled,
          cancellation_window_minutes: input.cancellationWindowMinutes,
          confirmation_mode: input.confirmationMode,
          default_cleanup_buffer_minutes: input.defaultCleanupBufferMinutes,
          guest_booking_enabled: input.guestBookingEnabled,
          // Older clients still echo retired values. Only an explicit edit may
          // change restrictions, including when saving unrelated settings.
          ...(input.onlineBookingWindowEnabled === undefined ? {} : {
            online_booking_window_enabled: input.onlineBookingWindowEnabled,
            ...(input.onlineBookingWindowEnabled ? {
              maximum_advance_window_days: input.maximumAdvanceWindowDays,
              minimum_lead_time_minutes: input.minimumLeadTimeMinutes,
            } : {}),
          }),
          online_booking_visible: input.onlineBookingVisible,
          same_day_booking_enabled: input.sameDayBookingEnabled,
          salon_id: context.data.salon.id,
          slot_interval_minutes: input.slotIntervalMinutes,
          split_staff_appointment_enabled: input.splitStaffAppointmentEnabled,
          ticket_creation_mode: input.ticketCreationMode,
          timezone_iana: input.timezoneIana,
        },
        { onConflict: "salon_id" },
      );

    if (error) {
      throw error;
    }

    revalidatePath("/bookings");
    revalidatePath(`/book/${context.data.salon.id}`);
    after(() => broadcastPosStaffChange(context.data.salon.id, "booking"));
    return success("Booking settings saved.");
  } catch (error) {
    return failure(
      error instanceof Error ? error.message : "Booking settings could not be saved.",
      { code: "database_error" },
    );
  }
}

/** Monthly markers use the same booking view permission and salon clock as the agenda. */
export async function readBookingMonthCounts(month: string): Promise<{counts?: Record<string,number>; error?: string}> {
  try {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw Error("Choose a valid month.");
    const context = await getCurrentBusinessContext();
    await requirePermission(BOOKING_PERMISSIONS.view, context);
    if (!isSalonManageContext(context) || !context.currentSalon) throw Error("Salon access required.");
    const { getContextBusinessTimezone } = await import("@/lib/salon-business-clock");
    const timezone = await getContextBusinessTimezone(context);
    const db = await createAuthenticatedSupabaseServerClient();
    if (!db) throw Error("Reconnect to load booking dates.");
    const { zonedDateTimeToUtcIso } = await import("@/lib/bookings");
    const [year, number] = month.split("-").map(Number);
    const next = new Date(Date.UTC(year, number, 1)).toISOString().slice(0,10);
    const {data,error} = await db.from("bookings").select("start_at").eq("salon_id",context.currentSalon.id).not("status","in","(cancelled,no_show)").gte("start_at",zonedDateTimeToUtcIso({date:month+"-01",time:"00:00",timeZone:timezone})).lt("start_at",zonedDateTimeToUtcIso({date:next,time:"00:00",timeZone:timezone})).limit(5001);
    if(error || !data || data.length>5000) throw Error("Booking markers could not be loaded.");
    const counts: Record<string,number> = {};
    const formatter = new Intl.DateTimeFormat("en-CA",{timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit"});
    for(const row of data){const date=formatter.format(new Date(row.start_at));counts[date]=(counts[date]??0)+1;}
    return {counts};
  }catch(error){return {error:error instanceof Error?error.message:"Booking markers could not be loaded."};}
}

// Explicit sends use saved contacts and the same private outbox as confirmations.
export async function requestBookingLinkAction(input: { bookingId: string; channel: "email" | "sms"; requestId: string }): Promise<BookingActionResult> {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!input || !uuid.test(input.bookingId) || !uuid.test(input.requestId) || !["email", "sms"].includes(input.channel)) return { ok: false, message: "Choose a valid appointment and contact." };
  const client = await createAuthenticatedSupabaseServerClient();
  if (!client) return { ok: false, message: "Sign in again to send the booking link." };
  const { data, error } = await client.rpc("request_salon_booking_manage_link", { p_booking: input.bookingId, p_channel: input.channel, p_request: input.requestId });
  if (error) return { ok: false, message: "The link could not be requested. Check the saved contact and your appointment access." };
  if (data?.ok !== true) return { ok: false, message: data?.code === "messaging_disabled"
    ? "Messages are not available on this channel. Use another saved contact or contact the customer."
    : data?.code === "appointment_changed" ? "This appointment changed. Reload its details before sending a link."
      : "Please wait before requesting another link. A link may already be on its way." };
  return { ok: true, message: "Booking link queued. Check delivery before sending again." };
}

/** One complete reviewed plan, committed atomically by the version/hash RPC. */
export async function saveBookingEditAction(input: BookingEditSaveRequest): Promise<BookingEditSaveResult> {
  const { saveBookingEditForCurrentSalon, BookingEditError } = await import("@/lib/booking-edit-server");
  try {
    const { result, salonId } = await saveBookingEditForCurrentSalon(input);
    if (result.ok) {
      // Revision notifications belong to the same SQL transaction. A replay
      // never repeats a message/provider operation or another business write.
      // Cache/broadcast failures cannot turn an already committed plan into a
      // failed-save response. The result carries its committed snapshot.
      try { revalidateBookingChange(result.bookingId); } catch { /* Next refresh can recover the committed view. */ }
      if (!result.replayed) {
        try { after(() => broadcastPosStaffChange(salonId, "booking")); } catch { /* Realtime is advisory; the save is committed. */ }
      }
    }
    return result;
  } catch (error) {
    return { ok: false, code: error instanceof BookingEditError ? error.code : "unavailable", message: error instanceof BookingEditError ? error.message : "The save result could not be checked. Reopen the appointment before trying again." };
  }
}
