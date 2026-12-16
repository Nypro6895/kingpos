import { withExperiencePage } from "@/components/experience-page";
import { WorkspaceText } from "@/components/workspace-language";
import { OwnerLiveBookingWorkspace } from "@/app/bookings/owner-live-booking-workspace";
import { BookingGlance } from "@/app/bookings/booking-glance";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { salonSetupHref } from "@/lib/salon-setup-navigation";
import {
  BOOKING_PERMISSIONS,
  getCurrentSalonBookingGlance,
  getCurrentSalonBookingWorkspace,
  type BookingWorkspaceSearchParams,
} from "@/lib/bookings";
import { hasPermission } from "@/lib/permissions";
import { requireSalonManagePageContext } from "@/lib/route-context-guards";

type BookingsPageProps = {
  searchParams: Promise<BookingWorkspaceSearchParams>;
};

type BookingPageContext = Awaited<ReturnType<typeof requireSalonManagePageContext>>;

function CheckingSchedule() {
  return <main className="mx-auto w-full max-w-7xl px-4 py-4 sm:px-6" aria-busy="true">
    <h1 className="text-xl font-semibold"><WorkspaceText text="Bookings" /></h1>
    <p className="py-4 text-sm text-zinc-600" role="status"><WorkspaceText text="Checking the latest schedule…" /></p>
  </main>;
}

async function SchedulePreview({ params, context }: { params: BookingWorkspaceSearchParams; context: BookingPageContext }) {
  let data: Awaited<ReturnType<typeof getCurrentSalonBookingGlance>> | undefined;
  try {
    data = await getCurrentSalonBookingGlance(params, context);
  } catch { /* The original full read owns terminal route errors. */ }
  if (!data) {
    // A failed preview cannot imply an empty day or fail the complete read.
    return <main className="mx-auto w-full max-w-7xl px-4 py-4 sm:px-6" aria-busy="true">
      <h1 className="text-xl font-semibold"><WorkspaceText text="Bookings" /></h1>
      <p className="py-4 text-sm text-zinc-600" role="status"><WorkspaceText text="The latest schedule could not be checked. Appointment details are still loading." /></p>
      <a href="" className="inline-flex min-h-11 items-center text-sm underline"><WorkspaceText text="Try again" /></a>
    </main>;
  }
  return <main className="mx-auto w-full max-w-7xl px-4 py-4 sm:px-6" aria-busy="true">
    <h1 className="text-xl font-semibold"><WorkspaceText text="Bookings" /></h1>
    <p className="py-2 text-sm text-zinc-600">{data.range.label}</p>
    {data.filters.tab === "calendar" ? <BookingGlance data={data} /> : <p role="status"><WorkspaceText text="Appointment details are loading." /></p>}
  </main>;
}

async function CompleteBookingWorkspace({ params, context }: { params: BookingWorkspaceSearchParams; context: BookingPageContext }) {
  const workspace = await getCurrentSalonBookingWorkspace(params, context);
  // eslint-disable-next-line react-hooks/purity -- Authorized server response timestamp.
  const snapshotAt = Date.now();
  return <OwnerLiveBookingWorkspace snapshotAt={snapshotAt}
    salonId={context.currentSalon.id}
    bookings={workspace.bookings}
    canManageBookings={workspace.canManageBookings}
    canViewBookings={workspace.canViewBookings}
    filters={workspace.filters}
    options={workspace.options}
    accountName={context.currentAccount.name}
    publicBookingHref={`/book/${context.currentSalon.id}`}
    range={workspace.range}
    requests={workspace.requests}
    salonName={context.currentSalon.name}
    setupPermissions={workspace.setupPermissions}
    settings={workspace.settings}
    timezone={workspace.timezone}
    warnings={workspace.warnings}
  />;
}

async function BookingsPage({ searchParams }: BookingsPageProps) {
  const [params, context] = await Promise.all([
    searchParams,
    requireSalonManagePageContext("/bookings"),
  ]);
  const canViewBookings = await hasPermission(BOOKING_PERMISSIONS.view, context);

  if (!canViewBookings) {
    return (
      <main className="mx-auto w-full max-w-3xl px-6 py-12">
        <p className="rounded-lg border border-zinc-200 bg-zinc-50 p-5 text-sm text-zinc-600">
          <WorkspaceText text="You do not have permission to view bookings." />
        </p>
      </main>
    );
  }

  const section = Array.isArray(params.section) ? params.section[0] : params.section;
  const tab = section === "availability" ? section : Array.isArray(params.tab) ? params.tab[0] : params.tab;
  if (tab === "settings" || tab === "availability") {
    const staffId = Array.isArray(params.staffId) ? params.staffId[0] : params.staffId;
    redirect(salonSetupHref(
      context.currentSalon.id,
      "booking",
      tab === "settings" ? "booking-access" : "booking-hours",
      tab === "availability" ? staffId : undefined,
    ));
  }

  // React must own the request-bound read inside Suspense. An eager promise
  // here can outlive an abandoned render before the child ever observes it.
  // The independent preview still streams while the complete child is pending.
  return (
    <Suspense fallback={<Suspense fallback={<CheckingSchedule />}><SchedulePreview params={params} context={context} /></Suspense>}>
      <CompleteBookingWorkspace params={params} context={context} />
    </Suspense>
  );
}

export default withExperiencePage(BookingsPage);
