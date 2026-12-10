import { withExperiencePage } from "@/components/experience-page";
import { BookingLinkRecoveryForm } from "@/app/booking/recover/recovery-form";
import styles from "@/components/booking-ui/post-booking-account.module.css";

function BookingLinkRecoveryPage() {
  return <main className={styles.entry}><h1>Find your booking link</h1><section className={styles.root}><p>Use the email or phone number saved with your appointment. You can manage it without creating an account.</p><BookingLinkRecoveryForm /></section></main>;
}
export default withExperiencePage(BookingLinkRecoveryPage);
