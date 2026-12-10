import { isReylumiIOSClient } from "./ios-client";
import { PORTABLE_POS_ROUTES } from "./pos-portable-routes";

const browserDestinations = new Map<string, string>([
  ["/pos", PORTABLE_POS_ROUTES.pos],
  ["/pos/book", PORTABLE_POS_ROUTES.book],
  ["/pos/check-in", PORTABLE_POS_ROUTES.checkIn],
  ["/pos/ticket", PORTABLE_POS_ROUTES.ticket],
  ["/pos/report", PORTABLE_POS_ROUTES.report],
  ["/pos/more", "/more"],
]);

/** Presentation routing only. Each destination retains its own authentication. */
export function ownerPosBrowserDestination(
  pathname: string,
  method: string,
  userAgent: string | null,
): string | null {
  // Server Actions must reach their original route and authorization boundary.
  if (method !== "GET" && method !== "HEAD") return null;
  // Preserve both the bundled and hosted Owner app, including its Android host.
  if (isReylumiIOSClient(userAgent) || /(?:^|\s)ReylumiAndroid\/\d+(?:\.\d+)*(?:\s|$)/.test(userAgent ?? "")) return null;

  const destination = browserDestinations.get(pathname);
  if (destination) return destination;

  // Portable has no ticket-detail route. Keep the existing protected Owner
  // detail page available through its standalone URL, outside the POS shell.
  const ticket = /^\/pos\/ticket\/([^/]+)$/.exec(pathname);
  return ticket ? `/pos-tickets/${ticket[1]}` : null;
}
