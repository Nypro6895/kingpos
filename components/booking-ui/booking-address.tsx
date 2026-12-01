"use client";

import {useEffect,useRef} from "react";
import {SalonAddressLink} from "@/components/salon-address-link";
import styles from "./booking-address.module.css";

export function BookingAddress({ address }: { address: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = ref.current;
    const link = container?.querySelector("a");
    if (!container || !link) return;
    const fit = () => {
      link.style.fontSize = "12px";
      const available = container.clientWidth - 24;
      const natural = link.scrollWidth;
      if (natural > available) link.style.fontSize = `${Math.max(10, 12 * available / natural)}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(container);
    document.fonts.ready.then(fit);
    return () => observer.disconnect();
  }, [address]);
  return <div className={styles.address} ref={ref} title={address}><SalonAddressLink address={address} className={styles.link} /></div>;
}
