import { BookingAppChoice } from "@/app/book/[salonId]/booking-app-choice";
import { withExperiencePage } from "@/components/experience-page";
import { PublicBookingClient } from "@/app/book/[salonId]/public-booking-client";
import { publicBookingEntryReadOptions } from "@/lib/public-booking-link-selection";
import {
  getPublicBookingPageData,
  type PublicBookingSearchParams,
} from "@/lib/public-booking";

type PublicBookingPageProps = {
  params: Promise<{
    salonId: string;
  }>;
  searchParams: Promise<PublicBookingSearchParams>;
};

async function PublicBookingPage({
  params,
  searchParams,
}: PublicBookingPageProps) {
  const [{ salonId }, query] = await Promise.all([params, searchParams]);
  const data = await getPublicBookingPageData(salonId, query, publicBookingEntryReadOptions(query));

  return <>
    {data.state === "ready" ? <BookingAppChoice /> : null}
    <PublicBookingClient data={data} />
  </>;
}

export default withExperiencePage(PublicBookingPage);
