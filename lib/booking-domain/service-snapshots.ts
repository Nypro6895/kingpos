import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  BookingDomainError,
  bookingFailureFromUnknown,
  bookingOk,
  type BookingDomainResult,
} from "@/lib/booking-domain/errors";
import type {
  BookingDomainLineInput,
  CanonicalBookingRpcLine,
} from "@/lib/booking-domain/types";
import type { Service } from "@/types/service";
import type { StaffServiceAssignment } from "@/types/booking";
import { bookingDate } from "@/lib/portable-booking-layout";

const SERVICE_SELECT =
  "id, salon_id, name, category, base_price, duration_minutes, description, is_active, online_booking_enabled, created_at, updated_at";

function uniqueValues(values: (string | null | undefined)[]) {
  return [...new Set(values.filter((value): value is string => Boolean(value)))];
}

export async function deriveBookingLineSnapshots(input: {
  lines: BookingDomainLineInput[];
  salonId: string;
  supabase: SupabaseClient;
}): Promise<BookingDomainResult<CanonicalBookingRpcLine[]>> {
  try {
    if (input.lines.length === 0) {
      throw new BookingDomainError(
        "invalid_input",
        "At least one booking line is required.",
        { field: "lines" },
      );
    }

    const serviceIds = uniqueValues(input.lines.map((line) => line.serviceId));
    const servicesById = new Map<string, Service>();
    const assignedLines = input.lines.filter(line => line.serviceId && line.assignedStaffId && line.scheduledStartAt);
    let assignments: StaffServiceAssignment[] = [];
    let timezone = "";

    if (serviceIds.length > 0) {
      const { data, error } = await input.supabase
        .from("services")
        .select(SERVICE_SELECT)
        .eq("salon_id", input.salonId)
        .eq("is_active", true)
        .in("id", serviceIds)
        .returns<Service[]>();

      if (error) {
        throw new BookingDomainError("database_error", error.message);
      }

      for (const service of data ?? []) {
        servicesById.set(service.id, service);
      }
    }

    if (assignedLines.length > 0) {
      const [assignmentResult, settingsResult] = await Promise.all([
        input.supabase.from("staff_service_assignments")
          .select("salon_id,staff_id,service_id,is_active,custom_duration_minutes,custom_price,effective_start_date,effective_end_date")
          .eq("salon_id", input.salonId).eq("is_active", true)
          .in("service_id", uniqueValues(assignedLines.map(line => line.serviceId)))
          .in("staff_id", uniqueValues(assignedLines.map(line => line.assignedStaffId)))
          .returns<StaffServiceAssignment[]>(),
        input.supabase.from("booking_settings").select("timezone_iana")
          .eq("salon_id", input.salonId).maybeSingle<{ timezone_iana: string | null }>(),
      ]);
      if (assignmentResult.error || settingsResult.error) {
        throw new BookingDomainError("database_error", "Professional service settings could not load. Please retry.");
      }
      assignments = assignmentResult.data ?? [];
      timezone = settingsResult.data?.timezone_iana?.trim() ?? "";
      if (!timezone) {
        const clock = await input.supabase.rpc("get_salon_business_timezone", { p_salon_id: input.salonId });
        if (clock.error || typeof clock.data !== "string" || !clock.data.trim()) {
          throw new BookingDomainError("database_error", "Salon clock could not load. Please retry.");
        }
        timezone = clock.data;
      }
    }

    const rpcLines = input.lines.map((line, index): CanonicalBookingRpcLine => {
      const service = line.serviceId ? servicesById.get(line.serviceId) : null;

      if (line.serviceId && !service) {
        throw new BookingDomainError(
          "relationship_invalid",
          "Booking service must be active for this salon.",
          { field: "serviceId" },
        );
      }

      if (!service && !line.serviceNameSnapshot?.trim()) {
        throw new BookingDomainError(
          "invalid_input",
          "Custom booking lines require a service name snapshot.",
          { field: "serviceNameSnapshot" },
        );
      }

      let assignment: StaffServiceAssignment | undefined;
      if (service && line.assignedStaffId && line.scheduledStartAt) {
        if (!Number.isFinite(Date.parse(line.scheduledStartAt))) {
          throw new BookingDomainError("invalid_input", "Choose a valid appointment start.", { field: "scheduledStartAt" });
        }
        const date = bookingDate(line.scheduledStartAt, timezone);
        assignment = assignments.find(row => row.salon_id === input.salonId && row.is_active
          && row.staff_id === line.assignedStaffId && row.service_id === service.id
          && (!row.effective_start_date || row.effective_start_date <= date)
          && (!row.effective_end_date || row.effective_end_date >= date));
      }
      const durationMinutes = assignment?.custom_duration_minutes ?? service?.duration_minutes ?? line.durationMinutes;
      const unitPrice = assignment?.custom_price != null ? Number(assignment.custom_price) : service?.base_price ?? line.unitPrice ?? 0;

      if (!durationMinutes || durationMinutes <= 0) {
        throw new BookingDomainError(
          "invalid_input",
          "Booking line duration must be positive.",
          { field: "durationMinutes" },
        );
      }
      if (assignment?.custom_price != null && (!Number.isFinite(unitPrice) || unitPrice < 0)) {
        throw new BookingDomainError("invalid_input", "Booking line price must be a valid nonnegative amount.", { field: "unitPrice" });
      }

      return {
        assigned_staff_id: line.assignedStaffId ?? null,
        cleanup_buffer_minutes: Math.max(0, line.cleanupBufferMinutes ?? 0),
        display_order: line.displayOrder ?? index,
        duration_minutes: durationMinutes,
        line_type: line.lineType ?? "service",
        parent_booking_line_id: line.parentBookingLineId ?? null,
        parent_display_order: line.parentDisplayOrder ?? null,
        quantity: line.quantity ?? 1,
        scheduled_end_at: line.scheduledEndAt ?? null,
        scheduled_start_at: line.scheduledStartAt ?? null,
        service_category_snapshot:
          service?.category ?? line.serviceCategorySnapshot ?? null,
        service_description_snapshot:
          service?.description ?? line.serviceDescriptionSnapshot ?? null,
        service_id: line.serviceId ?? null,
        service_name_snapshot:
          service?.name ?? line.serviceNameSnapshot?.trim() ?? "Custom service",
        unit_price: unitPrice,
      };
    });

    return bookingOk(rpcLines);
  } catch (error) {
    return bookingFailureFromUnknown(error);
  }
}
