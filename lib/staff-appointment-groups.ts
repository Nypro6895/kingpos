import type { StaffAppointmentLine } from "./staff-appointments";

// Only group already-authorized staff lines. Never fetch another professional's services.
export function groupStaffAppointments(lines: StaffAppointmentLine[]): StaffAppointmentLine[] {
  const groups = new Map<string, StaffAppointmentLine[]>();
  for (const line of lines) {
    const key = line.bookingId || line.id;
    const group = groups.get(key) ?? [];
    group.push(line);
    groups.set(key, group);
  }
  return [...groups.values()].map(members => {
    const services = [...members].sort((a, b) => a.startAt.localeCompare(b.startAt) || a.id.localeCompare(b.id));
    const first = services[0];
    return {
      ...first,
      services,
      endAt: services.reduce((end, line) => line.endAt > end ? line.endAt : end, first.endAt),
      price: services.reduce((total, line) => total + line.price, 0),
      serviceName: services.filter(line => line.lineType !== "add_on").map(line => line.serviceName).join(", ") || first.serviceName,
      noShowEligible: services.every(line => line.noShowEligible),
      lineStatus: services.every(line => line.lineStatus === "scheduled") ? "scheduled" : services.find(line => line.lineStatus !== "scheduled")!.lineStatus,
    };
  }).sort((a, b) => a.startAt.localeCompare(b.startAt) || a.bookingId.localeCompare(b.bookingId));
}

// Limit bookings, then retain every visible service belonging to those bookings.
export function staffAppointmentPreview(lines: StaffAppointmentLine[], limit: number) {
  const groups = groupStaffAppointments(lines);
  const ids = new Set(groups.slice(0, limit).map(line => line.bookingId));
  return { appointments: lines.filter(line => ids.has(line.bookingId)), hasMore: groups.length > limit };
}
