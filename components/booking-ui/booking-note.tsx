import Link from "next/link";
import { WorkspaceText } from "@/components/workspace-language";
import { canonicalBookingPostHref } from "@/lib/booking-post-note";
import styles from "./booking-note.module.css";

/** Render persisted notes as text; only supported original-post URLs are links. */
export function BookingNote({ text }: { text: string }) {
  return (
    <span className={styles.root}>
      {text.split(/(\s+)/).map((part, index) => {
        const href = canonicalBookingPostHref(part);

        return href ? (
          <Link className={styles.postLink} href={href} key={index} prefetch={false}>
            <WorkspaceText text="View original post" />
          </Link>
        ) : part;
      })}
    </span>
  );
}
