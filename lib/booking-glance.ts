import type { BookingWorkspaceFilters, BookingWorkspaceRange } from "./bookings";
import type { BookingStatus } from "@/types/booking";

/** Read-only first result. It must never seed a complete editable workspace. */
export type BookingGlanceData = {
  salonId: string;
  timezone: string;
  filters: BookingWorkspaceFilters;
  range: BookingWorkspaceRange;
  rows: {
    id: string;
    startAt: string;
    endAt: string;
    customerName: string;
    staffNames: string[];
    serviceNames: string[];
    status: Exclude<BookingStatus, "scheduled">;
  }[];
  /** The original workspace's bounded result was exceeded; empty is inconclusive. */
  hasMore: boolean;
  verifiedAt: number;
};
