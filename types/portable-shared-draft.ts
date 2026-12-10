export type PortableSharedDraft = {
  id: string;
  salonId: string;
  revision: number;
  state: "active" | "saved" | "completed" | "cancelled";
  payload: unknown;
  label: string;
  visitId: string | null;
  bookingId: string | null;
  createdAt: string;
  updatedAt: string;
  receiptId?: string | null;
  booking?: {
    id: string;
    updatedAt: string;
    startAt: string;
    status: string;
    confirmationStatus?: string | null;
    customerId: string;
    receiptId: string | null;
  };
};

export type SharedDraftSaveInput = {
  id: string;
  expectedRevision: number;
  payload: unknown;
  label: string;
  state?: "active" | "saved";
  visitId?: string | null;
  bookingId?: string | null;
};
