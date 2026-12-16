import { effectiveRequestOrigin, isSameOriginMutation } from "@/lib/request-origin";
import "server-only";
import { GET as ownerAttentionGET, POST as ownerAttentionPOST } from "@/app/api/owner-attention/route";
import { NextRequest } from "next/server";
import { POST as giftPOST } from "@/app/api/gift-cards/route";
import { POST as rewardPOST } from "@/app/api/rewards/route";
import { GET as rewardDiscoveryGET } from "@/app/api/rewards/owner-discovery/route";
import { GET as shopMoneyGET, POST as shopMoneyPOST } from "@/app/api/shop-money/route";

import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { getRequestBusinessContext } from "./request-business-context";
import { getExperienceContext } from "./experience-context";
import { getStaffPortalIdentity } from "./staff-portal-identity";
import { GET as creationGET, POST as creationPOST } from "@/app/api/staff/create-appointment/route";
import { GET as contactPolicyGET } from "@/app/api/staff/customer-contact-policy/route";
import { POST as noShowPOST } from "@/app/api/staff/report-no-show/route";
import { POST as confirmPOST } from "@/app/api/staff/confirm-booking/route";
import { POST as cancelBookingRequestPOST } from "@/app/api/staff/cancel-booking-request/route";
import { POST as staffPreferencesPOST } from "@/app/api/staff/booking-preferences/route";
import { GET as preferencesGET, POST as preferencesPOST } from "@/app/api/notifications/preferences/route";
import { GET as closingGET, POST as closingPOST } from "@/app/api/pos/closing/route";
import { GET as closingHistoryGET } from "@/app/api/pos/closing/history/route";
import {GET as financialHistoryGET} from "@/app/api/financial-input-history/route";
import {GET as reconciliationCasesGET} from "@/app/api/reports/reconciliation-cases/route";
import { GET as bookingEditContextGET } from "@/app/api/bookings/edit/context/route";
import { POST as bookingEditPreviewPOST } from "@/app/api/bookings/edit/preview/route";
import { POST as bookingEditCandidatesPOST } from "@/app/api/bookings/edit/staff-candidates/route";
import { ROLE_READS, ROLE_COMMANDS } from "./app-local-platform-types";
import type { AppLocalRead } from "./app-local-host";
import type { AppLocalHttpResponse } from "./app-local-http-client";

const fail = (status: number, message: string): never => { throw Object.assign(new Error(message), { status }); };
async function authorized(scope?: string) {
  const current = await headers();
  if (current.get("x-reylumi-auth-unavailable") === "1") fail(503, "Please reconnect and try again.");
  const context = await getRequestBusinessContext();
  if (!context.user) fail(401, "Sign in required.");
  if (!scope) fail(409, "Your account has changed.");
  if (getExperienceContext(context).scope !== scope) {
    const staff = await getStaffPortalIdentity();
    if (staff.context.user?.id !== context.user!.id || !staff.staff || getExperienceContext(staff.context).scope !== scope) fail(409, "Your account has changed.");
  }
  return current;
}
async function wire(response: Response): Promise<AppLocalHttpResponse> {
  const selected: Record<string, string> = {};
  for (const name of ["content-type", "cache-control", "etag", "server-timing"]) { const value = response.headers.get(name); if (value) selected[name] = value; }
  return { status: response.status, headers: selected, body: await response.text() };
}
export async function readAppLocalRoleHttpResource(name: string, args: Record<string, unknown> = {}, options: { scope?: string; etag?: string; signal?: AbortSignal } = {}): Promise<AppLocalRead<AppLocalHttpResponse> | null> {
  if (!Object.hasOwn(ROLE_READS, name)) return null;
  const rule = ROLE_READS[name as keyof typeof ROLE_READS], allowed: readonly string[] = rule.argumentKeys;
  const bodyRead = "bodyArgument" in rule;
  if (!args || typeof args !== "object" || Array.isArray(args) || Object.entries(args).some(([key, value]) => !allowed.includes(key) || typeof value !== "string" || (bodyRead ? new TextEncoder().encode(value).byteLength > 64 * 1024 : value.length > 512)) || bodyRead && typeof args.input !== "string") fail(400, "Unsupported application query");
  if (options.signal?.aborted) throw options.signal.reason;
  const current = await authorized(options.scope), url = new URL(rule.path, "https://reylumi.com");
  if (!bodyRead) url.search = new URLSearchParams(args as Record<string, string>).toString();
  if (options.signal?.aborted) throw options.signal.reason;
  const forwarded = new Headers(); if (current.get("cookie")) forwarded.set("cookie", current.get("cookie")!);
  if (bodyRead) { forwarded.set("Content-Type", "application/json"); forwarded.set("Origin", url.origin); }
  const readRequest = new Request(url, { method: bodyRead ? "POST" : "GET", headers: forwarded, signal: options.signal, ...(bodyRead ? { body: args.input as string } : {}) });
  const response = name === "http.staff.customer-contact-policy" ? await contactPolicyGET(readRequest) : name === "http.bookings.edit.context" ? await bookingEditContextGET(readRequest) : name === "http.bookings.edit.preview" ? await bookingEditPreviewPOST(readRequest) : name === "http.bookings.edit.staff-candidates" ? await bookingEditCandidatesPOST(readRequest) : name === "http.owner.reward-discovery" ? await rewardDiscoveryGET() : name === "http.owner.shop-money" ? await shopMoneyGET(new NextRequest(readRequest)) : name === "http.owner.attention" ? await ownerAttentionGET(new NextRequest(readRequest)) : name === "http.financial-input-history" ? await financialHistoryGET(readRequest) : name === "http.owner.reconciliation-cases" ? await reconciliationCasesGET(readRequest) : name === "http.staff.creation" ? await creationGET(readRequest) : name === "http.owner.closing" ? await closingGET(readRequest) : name === "http.owner.closing-history" ? await closingHistoryGET(readRequest) : await preferencesGET();
  const result = await wire(response);
  if (options.signal?.aborted) throw options.signal.reason;
  // These control DTOs are never retained by native. Preserve their actual wire status/body.
  const etag = '"' + createHash("sha256").update(JSON.stringify([options.scope, name, args, result])).digest("hex") + '"';
  return { schemaVersion: 1, status: 200, scope: options.scope!, etag, updatedAt: Date.now(), data: result };
}
export async function runAppLocalRoleHttpCommand(name: string, args: Record<string, unknown>, request: Request, scope: string): Promise<{ handled: boolean; data?: AppLocalHttpResponse; status?: number }> {
  if (!Object.hasOwn(ROLE_COMMANDS, name)) return { handled: false };
  const origin = effectiveRequestOrigin(request);
  if (!isSameOriginMutation(request)) fail(403, "Please open the form again.");
  if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).some(key => key !== "input") || !args.input || typeof args.input !== "object" || Array.isArray(args.input)) fail(400, "Invalid application request");
  const body = JSON.stringify(args.input); if (body.length > 64 * 1024) fail(413, "This request is too large.");
  const current = await authorized(scope), forwarded = new Headers({ "Content-Type": "application/json", Origin: origin, Host: new URL(origin).host });
  const cookie = request.headers.get("cookie") ?? current.get("cookie"); if (cookie) forwarded.set("cookie", cookie);
  const handlers = { "http.owner.attention": ownerAttentionPOST, "http.owner.shop-money": shopMoneyPOST, "http.benefits.gift-cards": giftPOST, "http.benefits.rewards": rewardPOST, "http.staff.create-appointment": creationPOST, "http.staff.report-no-show": noShowPOST, "http.staff.confirm-booking": confirmPOST, "http.staff.cancel-booking-request": cancelBookingRequestPOST, "http.staff.booking-preferences": staffPreferencesPOST, "http.notifications.preferences": preferencesPOST, "http.owner.closing": closingPOST };
  const rule = ROLE_COMMANDS[name as keyof typeof ROLE_COMMANDS], handler = handlers[name as keyof typeof handlers];
  const result = await wire(await handler(new NextRequest(new URL(rule.path, origin), { method: "POST", headers: forwarded, body })));
  return { handled: true, data: result, status: result.status };
}
