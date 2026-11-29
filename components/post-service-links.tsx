import Link from "next/link";
import type { PostServiceLink } from "@/lib/post-seo";
export function PostServiceLinks({ services, salonName, salonHref }: { services: PostServiceLink[]; salonName?: string; salonHref?: string }) {
  if (!services.length) return salonHref ? <Link prefetch={false} href={`${salonHref}#services`} className="inline-flex min-h-11 items-center py-2 text-sm font-semibold text-brand-teal underline-offset-4 hover:underline">View services{salonName ? ` at ${salonName}` : ""}</Link> : null;
  return <nav aria-label={salonName ? `Services at ${salonName}` : "Related services"} className="grid gap-1">
    <p className="text-xs text-text-secondary">{salonName ? `Services at ${salonName}` : "Related services"}</p>
    <ul className="flex flex-wrap gap-x-4">{services.map(service => <li key={service.id}><Link prefetch={false} href={service.href} className="inline-flex min-h-11 items-center py-2 text-sm font-semibold text-brand-teal underline-offset-4 hover:underline">{service.name}</Link></li>)}</ul>
  </nav>;
}
