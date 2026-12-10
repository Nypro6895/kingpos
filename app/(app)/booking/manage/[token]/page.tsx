import { withExperiencePage } from "@/components/experience-page";
import type { Metadata } from "next";
import { GuestManageClient } from "@/app/booking/manage/[token]/guest-manage-client";
import { getGuestManagePageData } from "@/lib/public-booking";
import { getCurrentKingUser } from "@/lib/users/current-user";
import { PostBookingAccount } from "@/components/booking-ui/post-booking-account";
import { postBookingClaimPath } from "@/lib/post-booking-account";
import { redirect } from "next/navigation";
import styles from "@/components/booking-ui/post-booking-account.module.css";

export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

type GuestManagePageProps = {
  params: Promise<{
    token: string;
  }>;
  searchParams: Promise<{
    claim?: string;
    account?: string;
  }>;
};

async function GuestManagePage({
  params,
  searchParams,
}: GuestManagePageProps) {
  const [{ token }, { claim, account }] = await Promise.all([params, searchParams]);
  const [data, currentUser] = await Promise.all([
    getGuestManagePageData(token, { deferSlots: true }),
    getCurrentKingUser(),
  ]);

  if (account === "1" && data.ok) {
    // The token is validated by the original read before displaying contacts.
    // A signed-in continuation uses the existing authenticated POST claim.
    if (currentUser) redirect(postBookingClaimPath(token)!);
    const booking = data.booking;
    return <main className={styles.entry}><h1>Your appointment is saved</h1><div className={styles.receipt}><strong>{booking.salon.name}</strong><p>{new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: booking.booking.timezone }).format(new Date(booking.booking.startAt))}</p></div><PostBookingAccount token={token} contact={booking.customer} salonPhone={booking.salon.phone} skipHref={`/booking/manage/${token}`} /><a className={styles.secondary} href={`/booking/manage/${token}`}>Manage booking</a></main>;
  }

  return (
    <GuestManageClient
      claimIntent={claim === "1"}
      currentUser={
        currentUser
          ? {
              displayName: currentUser.display_name,
              email: currentUser.email,
              id: currentUser.id,
            }
          : null
      }
      data={data}
      token={token}
    />
  );
}

export default withExperiencePage(GuestManagePage);
