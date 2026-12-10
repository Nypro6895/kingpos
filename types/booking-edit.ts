export type BookingEditDraftLine = {
  key: string;
  lineId?: string | null;
  serviceId: string | null;
  staffId: string | null;
  parentKey?: string | null;
};
export type BookingEditDraft = {
  /** Salon-local input only. Omit when unchanged to retain the exact saved instant. */
  startLocal?: string;
  lines: BookingEditDraftLine[];
  publicNotes?: string;
  internalNotes?: string;
  overrideReason?: string;
};
export type BookingEditLine = {
  key: string; lineId: string | null; serviceId: string | null; parentKey: string | null;
  lineType: "service" | "add_on" | "custom"; name: string; category: string | null; description: string | null;
  staffId: string | null; unitPrice: number; quantity: number; lineTotal: number;
  durationMinutes: number; cleanupBufferMinutes: number; startAt: string | null; endAt: string | null;
  availability?: "unassigned" | "checked";
  serviceNote: string | null; internalStaffNote: string | null; retained: boolean;
};
export type BookingEditChanges = { services: boolean; time: boolean; staff: boolean; publicNotes: boolean; internalNotes: boolean };
export type BookingEditConflict = { key: string | null; code: string; message: string };
export type BookingEditContext = {
  scopeKey: string;
  booking: { id: string; salonId: string; expectedUpdatedAt: string; startAt: string; endAt: string; timeZone: string;
    status: string; confirmationStatus: string; publicNotes: string | null; internalNotes: string | null; ticketId?: string | null; visitId?: string | null };
  editable: boolean; notesEditable: boolean; editMode: "full" | "notes" | "none";
  blockedReason: string | null; ticketHref?: string | null; anyProfessionalEnabled: boolean; overrideAllowed: boolean;
  lines: BookingEditLine[];
  services: { id: string; name: string; category: string | null; description: string | null; basePrice: number;
    durationMinutes: number; addOnGroup: "one" | "many" | null; parentServiceId?: string | null }[];
  staff: { id: string; name: string }[];
  assignments: { serviceId: string; staffId: string; customPrice: number | null; customDurationMinutes: number | null;
    effectiveStartDate: string | null; effectiveEndDate: string | null }[];
  addOnLinks: { parentServiceId: string; addOnServiceId: string; displayOrder: number }[];
};
export type BookingEditPreviewRequest = { bookingId: string; expectedUpdatedAt: string; draft: BookingEditDraft };
export type BookingEditPreview = {
  scopeKey: string; bookingId: string; expectedUpdatedAt: string; startAt: string; endAt: string;
  lines: BookingEditLine[]; total: number; planHash: string; available: boolean;
  conflicts: BookingEditConflict[]; warnings?: BookingEditConflict[]; changed: BookingEditChanges;
};
export type BookingEditCandidatesRequest = BookingEditPreviewRequest & { lineKey: string; query?: string };
export type BookingEditCandidates = {
  scopeKey: string; key: string;
  candidates: { staffId: string; available: boolean; selectable: boolean; startAt: string | null; endAt: string | null; durationMinutes: number;
    lineTotal: number; conflicts: BookingEditConflict[]; ownConflicts: BookingEditConflict[] }[];
  hasMore: boolean;
  alternativeTimes: { startAt: string; endAt: string; available: boolean }[];
};
export type BookingEditSaveRequest = BookingEditPreviewRequest & { requestId: string; planHash: string };
export type BookingEditCommittedPlan = Omit<BookingEditPreview, "scopeKey"> & {
  booking: Pick<BookingEditContext["booking"], "id" | "salonId" | "startAt" | "endAt" | "expectedUpdatedAt" | "status" | "confirmationStatus" | "publicNotes" | "internalNotes">;
};
export type BookingEditSaveResult = { ok: true; scopeKey: string; bookingId: string; revisionId: string; updatedAt: string;
  committedPlan?: BookingEditCommittedPlan;
  superseded?: boolean; currentUpdatedAt?: string;
  changed: BookingEditChanges; oldStaffIds: string[]; newStaffIds: string[]; replayed: boolean }
  | { ok: false; message: string; code?: string };
