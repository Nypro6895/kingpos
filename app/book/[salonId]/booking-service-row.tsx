"use client";

import { useId, useState, type ReactNode } from "react";
import { isDefaultNailImage } from "@/lib/default-nail-images";
import type { PublicBookingService } from "@/lib/public-booking";
import { ServicePhoto } from "@/components/service-photo";
import styles from "./booking-wizard.module.css";

export function BookingServiceRow({ service, imageUrl, selected, expanded, disabled, price, duration, onSelect, onToggle, children }: {
  service: PublicBookingService;
  imageUrl?: string | null;
  selected: boolean;
  expanded: boolean;
  disabled?: boolean;
  price: string;
  duration: string;
  onSelect: () => void;
  onToggle: () => void;
  children?: ReactNode;
}) {
  const id = useId();
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const description = service.description?.trim();
  const thumbnail = imageUrl && imageUrl !== failedImage && !isDefaultNailImage(imageUrl) ? imageUrl : null;

  return <div className={styles.service} data-booking-service={service.id}>
    <div className={styles.serviceSummary}>
      <label className={styles.serviceLabel} htmlFor={`${id}-select`}>
        <span className={styles.serviceIdentity}>
          {service.imageEnabled && service.imagePath ? <ServicePhoto enabled={service.imageEnabled} path={service.imagePath}/> : thumbnail ? (
            // Existing public salon media, with a fixed-size lazy thumbnail.
            // eslint-disable-next-line @next/next/no-img-element
            <img className={styles.serviceThumbnail} src={thumbnail} alt="" width={48} height={48} loading="lazy" decoding="async" onError={() => setFailedImage(thumbnail)} />
          ) : null}
          <span className={styles.serviceName}><strong id={`${id}-name`}>{service.name}</strong><small className={styles.muted}>{duration}</small></span>
        </span>
        <span className={styles.servicePrice}>{price}</span>
      </label>
      <label className={styles.checkTarget}>
        <input id={`${id}-select`} aria-label={service.name} className={styles.check} type="checkbox" checked={selected} disabled={disabled} onChange={onSelect} />
      </label>
      {description ? <button className={styles.serviceDisclosure} type="button" aria-label={`${expanded ? "Hide" : "Show"} description for ${service.name}`} aria-expanded={expanded} aria-controls={`${id}-description`} onClick={onToggle}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={expanded ? "m6 15 6-6 6 6" : "m6 9 6 6 6-6"}/></svg>
      </button> : <span aria-hidden="true" />}
    </div>
    {description ? <div id={`${id}-description`} className={styles.serviceDescription} hidden={!expanded} aria-labelledby={`${id}-name`}><p>{description}</p></div> : null}
    {children}
  </div>;
}
