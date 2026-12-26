import type { CustomerVisitQueueItem } from "@/types/customer-visit";
import type { AppointmentVisitAssignment } from "@/types/service-relay";

export type AppointmentSelectionAssignment = AppointmentVisitAssignment;

type AssignmentSource = {
  appointmentAssignments?: AppointmentSelectionAssignment[];
  requestedServices: {
    id: string;
    name: string;
    assignedStaffId?: string | null;
    assignedStaffName?: string | null;
  }[];
  assignedStaffId?: string | null;
  assignedStaffName?: string | null;
};

/** Keep effective service assignments with the draft after it leaves Waiting. */
export function appointmentSelectionAssignments(source: AssignmentSource): AppointmentSelectionAssignment[] {
  if (source.appointmentAssignments?.length) return source.appointmentAssignments;
  return source.requestedServices.map(service => ({
    bookingLineId: "",
    serviceId: service.id,
    serviceName: service.name,
    staffId: service.assignedStaffId !== undefined ? service.assignedStaffId : source.assignedStaffId ?? null,
    staffName: service.assignedStaffName !== undefined ? service.assignedStaffName : source.assignedStaffName ?? null,
  }));
}

type PricedLine = { service_id: string | null; staff_id: string | null };

/** A priced line accounts for one request, even if the same service was booked twice. */
export function remainingRequestedServices<T extends {id: string}>(
  requested: readonly T[],
  priced: readonly PricedLine[],
) {
  const counts = new Map<string, number>();
  for (const {service_id} of priced) {
    if (service_id) counts.set(service_id, (counts.get(service_id) ?? 0) + 1);
  }
  return requested.filter(({id}) => {
    const count = counts.get(id) ?? 0;
    if (!count) return true;
    counts.set(id, count - 1);
    return false;
  });
}

/** An explicit Any staff choice must not inherit another service's staff. */
export function appointmentServiceStaffId(
  assignments: AppointmentSelectionAssignment[] | undefined,
  serviceId: string | null,
  availableStaffIds: ReadonlySet<string>,
  priced: readonly PricedLine[] = [],
): string | null | undefined {
  if (!serviceId) return undefined;
  const remaining = assignments?.filter(assignment => assignment.serviceId === serviceId);
  if (!remaining?.length) return undefined;
  if (remaining.length > 1) {
    // Old drafts can lack booking-line IDs. Never infer a mixed assignment
    // from their array position, or silently reuse a consumed staff choice.
    const ids = new Set(remaining.map(row => row.bookingLineId).filter(Boolean));
    if (ids.size !== remaining.length && new Set(remaining.map(row => row.staffId)).size > 1) return null;
    for (const line of priced) {
      if (line.service_id !== serviceId) continue;
      const index = remaining.findIndex(row => row.staffId && row.staffId === line.staff_id);
      if (index < 0) return null;
      remaining.splice(index, 1);
    }
  }
  const assigned = remaining[0];
  if (!assigned) return null;
  return assigned.staffId && availableStaffIds.has(assigned.staffId) ? assigned.staffId : null;
}

export function appointmentWaitingSelection(
  visit: CustomerVisitQueueItem & { appointmentAssignments?: AppointmentSelectionAssignment[] },
  availableServiceIds: ReadonlySet<string>,
  availableStaffIds: ReadonlySet<string>,
) {
  if (!visit.appointmentId) return {
    appointmentAssignments: undefined,
    appointmentStaffSelectionExplicit: undefined,
  };
  return appointmentSourceSelection(visit, availableServiceIds, availableStaffIds);
}

function appointmentSourceSelection(
  source: AssignmentSource,
  availableServiceIds: ReadonlySet<string>,
  availableStaffIds: ReadonlySet<string>,
) {
  const appointmentAssignments = appointmentSelectionAssignments(source);
  const selectedServiceId = source.requestedServices.find(service => availableServiceIds.has(service.id))?.id ?? null;
  const assigned = appointmentServiceStaffId(appointmentAssignments, selectedServiceId, availableStaffIds);
  const selectedStaffId = assigned !== undefined ? assigned :
    source.assignedStaffId && availableStaffIds.has(source.assignedStaffId) ? source.assignedStaffId : null;
  // Existing priced lines belong to the current cart and remain untouched.
  // Stop editing its prior staff's line before opening the booked selection.
  return { appointmentAssignments, appointmentStaffSelectionExplicit: false,
    selectedServiceId, selectedStaffId, editingLineId: null, amountInput: "" };
}

/** A physical check-in may arrive over the paired display before Waiting refreshes. */
export function appointmentCustomerSelection(
  customer: { id: string | null; visitId?: string | null; requestedServices?: AssignmentSource["requestedServices"] },
  current: { customerId: string | null; customerVisitId: string | null;
    appointmentAssignments?: AppointmentSelectionAssignment[]; appointmentStaffSelectionExplicit?: boolean },
  availableServiceIds: ReadonlySet<string>,
  availableStaffIds: ReadonlySet<string>,
) {
  const sameVisit = current.customerId === customer.id && current.customerVisitId === (customer.visitId ?? null);
  if (sameVisit && (current.appointmentAssignments?.length || current.appointmentStaffSelectionExplicit)) return {};
  const requestedServices = customer.requestedServices ?? [];
  // Null metadata is also sent for ordinary walk-ins. It must not reset their
  // selected staff, service, amount, or active line on a display update.
  if (!requestedServices.some(service => service.assignedStaffId)) return sameVisit ? {} : {
    appointmentAssignments: undefined, appointmentStaffSelectionExplicit: undefined,
  };
  return appointmentSourceSelection({requestedServices}, availableServiceIds, availableStaffIds);
}
