import "server-only";
import { cache } from "react";
import {
  getPortablePosDeskData,
  getPortableCheckInData,
  getPortableBookData,
  getPortableTicketData,
  getPortableReportData,
} from "@/app/pos/portable/actions";

/** Request-local RSC reads only. The offline layout and its selected page can
 * render the same panel together; they share one authorized read in that render.
 * Mutations and their follow-up reads continue to call the uncached actions.
 * React discards this cache between requests, users and permission checks.
 */
export const getPortablePosRenderData = cache(getPortablePosDeskData);
export const getPortableCheckInRenderData = cache(getPortableCheckInData);
export const getPortableBookRenderData = cache(getPortableBookData);
export const getPortableTicketRenderData = cache(getPortableTicketData);
export const getPortableReportRenderData = cache(getPortableReportData);
