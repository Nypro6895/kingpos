export const SERVICE_RELAY_PLUGIN = "service-relay";
export type AppointmentVisitAssignment = {
  bookingLineId: string;
  serviceId: string;
  serviceName: string;
  staffId: string | null;
  staffName: string | null;
  canReassign?: boolean;
};
export type AppointmentVisitAssignmentState = {
  ticket: RelayTicket | null;
  revision: number;
  appointmentAssignments: AppointmentVisitAssignment[];
  staff: { id: string; name: string; serviceIds: string[] }[];
};
export type AppointmentVisitStaffInput = { visitId: string; staffId: string; bookingLineId: string; revision: number };
export type AppointmentVisitStaffResult = { data?: AppointmentVisitAssignmentState; error?: string };
export type RelayLine = { id: string; offerId: string; staffId: string; staffName: string; serviceId: string; serviceName: string; amount: number };
export type RelayOffer = { id: string; staffId: string; staffName: string; serviceId: string | null; serviceName: string; status: "offered" | "working" | "done"; expiresAt: string };
export type RelayTicket = { appointmentAssignments?: AppointmentVisitAssignment[]; appointmentId?: string | null; visitId: string; queueNumber: number; customerId?: string; customerName: string; status: string; revision: number; draftNote?: string; draftTip?: number; draftDiscount?: number; scanMode?: boolean; canNotifyReady?: boolean; lines: RelayLine[]; offers: RelayOffer[]; requestedServices: { id: string; name: string }[] };
export type RelayWorkspace = { installed: boolean; staffId?: string; tickets: RelayTicket[]; services: { id: string; name: string; price: number }[]; staff?: { id: string; name: string }[] };
