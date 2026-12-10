import { withExperiencePage } from "@/components/experience-page";
import { getCustomerBookingDetail } from "@/lib/customer-bookings";
import { notFound, redirect } from "next/navigation";
import { notificationReadId, NOTIFICATION_READ_QUERY } from "@/lib/notification-read-state";

async function MyBookingDetailPage({ params, searchParams }: {
  params: Promise<{ bookingId: string }>;
  searchParams: Promise<{ message?: string; error?: string; notificationReadId?: string | string[] }>;
}) {
  const [{ bookingId }, messages] = await Promise.all([params, searchParams]);
  const receipt = typeof messages.notificationReadId === "string" ? notificationReadId(messages.notificationReadId) : null;
  const result = await getCustomerBookingDetail(bookingId);
  const next = `/my-bookings/${bookingId}${receipt ? `?${NOTIFICATION_READ_QUERY}=${receipt}` : ""}`;
  if (!result.ok && result.code === "sign_in_required") redirect(`/login?next=${encodeURIComponent(next)}`);
  if (!result.ok || !result.data) notFound();
  const booking = result.data;
  const tab = booking.status === "cancelled" ? "cancelled" : new Date(booking.start_at).getTime() <= Date.now() || booking.historyEvidence?.ticket ? "past" : "upcoming";
  const query = new URLSearchParams({ details: booking.id, tab });
  if (messages.message) query.set("message", messages.message);
  if (messages.error) query.set("error", messages.error);
  if (receipt) query.set(NOTIFICATION_READ_QUERY, receipt);
  redirect(`/my-bookings?${query.toString()}`);
}

export default withExperiencePage(MyBookingDetailPage);
