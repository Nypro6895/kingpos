import { BookingAgendaFallback } from "@/app/bookings/booking-glance";
import "@/app/bookings/booking-workspace.css";

export default function BookingsLoading() {
  return <BookingAgendaFallback hosted feedback={{ checking: true }} />;
}
