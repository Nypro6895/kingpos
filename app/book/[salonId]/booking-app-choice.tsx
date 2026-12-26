"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { bookingAppLinks, bookingLinkPlatform } from "@/lib/booking-app-links";
import styles from "./booking-app-choice.module.css";

const subscribe = () => () => {};
const serverSnapshot = () => "";
const browserSnapshot = () => navigator.userAgent;

export function BookingAppChoice() {
  const dialog = useRef<HTMLDialogElement>(null);
  const userAgent = useSyncExternalStore(subscribe, browserSnapshot, serverSnapshot);
  const [dismissed, setDismissed] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const platform = userAgent ? bookingLinkPlatform(
    userAgent,
    window.matchMedia("(display-mode: standalone)").matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone),
    navigator.maxTouchPoints,
  ) : null;
  const links = userAgent ? bookingAppLinks(window.location.href) : null;
  const browserPreferred = Boolean(userAgent && new URLSearchParams(window.location.search).get("openIn") === "browser");
  const visible = Boolean(platform && links && !dismissed && !browserPreferred);
  useEffect(() => {
    if (visible && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [visible]);
  if (!visible || !platform || !links) return null;

  return <dialog ref={dialog} className={styles.choice} aria-label="Open this booking" onCancel={() => setDismissed(true)}>
    <div><strong>Open this booking in Reylumi?</strong><p>Use the app or continue in your browser.</p></div>
    <div className={styles.actions}>
      <a className={styles.open} href={links[platform]} onClick={() => setAttempted(true)}>Open in Reylumi</a>
      <button type="button" onClick={() => setDismissed(true)}>Continue in browser</button>
    </div>
    {attempted ? <p role="status">If the app doesn’t open, install or update Reylumi, or continue in your browser.</p> : null}
  </dialog>;
}
