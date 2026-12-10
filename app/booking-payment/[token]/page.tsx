import { withExperiencePage } from "@/components/experience-page";
import { BookingPaymentStatus } from "@/components/booking-payment-status";
import { ManualBookingPayment } from "@/components/manual-booking-payment";
import { manualBookingDepositView } from "@/lib/manual-booking-deposit";
import type { Metadata } from "next";
export const metadata: Metadata = { title: "Booking payment | Reylumi", robots: { index: false, follow: false }, referrer: "no-referrer" };
async function BookingPaymentPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ cancelled?: string }> }) {
  const { token } = await params, query = await searchParams;
  let manual = null;
  try { manual = await manualBookingDepositView(token); } catch { /* The existing receipt surface provides its retry/error state. */ }
  return <main className="mx-auto grid max-w-xl gap-4 p-6"><h1 className="text-2xl font-semibold">Booking payment</h1>{query.cancelled ? <p>Checkout closed. Your appointment requires successful payment before confirmation.</p> : null}{manual ? <ManualBookingPayment view={manual} /> : <BookingPaymentStatus token={token} />}</main>;
}

export default withExperiencePage(BookingPaymentPage);
