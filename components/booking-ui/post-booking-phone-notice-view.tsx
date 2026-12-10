import Link from "next/link";
import { signupPhonePath } from "@/lib/signup-phone-routing";
import styles from "./post-booking-account.module.css";

/** Pure presentation shared by hosted and bundled Personal pages. */
export function PostBookingPhoneNoticeView({ returnPath }: { returnPath: string }) {
  return <div className={styles.notice} data-testid="post-booking-phone-notice"><span>Verify your phone for easier check-in and to connect your visits.</span><Link href={signupPhonePath(returnPath)}>Verify phone</Link></div>;
}
