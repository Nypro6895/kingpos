"use client";

import { appLocalRequestId, getAppLocalHost } from "@/lib/app-local-host";
import { desktopDevice } from "@/lib/portable-device-storage";
import { portableNativePlatform } from "@/lib/portable-native-platform";
import { workstationRequest, type PortableCustomerSessionSnapshot } from "@/lib/portable-workstation-client";
import type { PortableStaffSessionSnapshot } from "@/types/portable-workstation";
import { PORTABLE_HANDOFF_PARAMETER, PORTABLE_REENTRY_PARAMETER } from "@/lib/portable-session-reentry";
import { resetPortablePreparedSession } from "@/lib/portable-session-cache";

export { PORTABLE_HANDOFF_PARAMETER } from "@/lib/portable-session-reentry";
export type PortableBrowserAuthority = { role: "staff" | "customer"; scope: string; expectedStaff?: PortableStaffSessionSnapshot; expectedCustomer?: PortableCustomerSessionSnapshot };
const admissions = new Set<string>(), listeners = new Set<() => void>();
let documentId: string | undefined;
const pending = new Map<string, Promise<void>>();
const exitRequests = new Map<string, string>();
let preparedDocument = false, preparingDocument: Promise<void> | undefined;
export const portableBrowserAuthorityKey = (value: PortableBrowserAuthority) => JSON.stringify([value.role, value.scope, value.expectedStaff ?? null, value.expectedCustomer ?? null]);
export function isPortableBrowserClient() { return typeof window !== "undefined" && !getAppLocalHost().isNative && !desktopDevice() && !window.kingposDisplay?.session && !portableNativePlatform(navigator.userAgent); }
export function portableBrowserDocumentId() { return documentId ??= appLocalRequestId(); }
/** A browser document cannot revive a previously prepared document behind its
 * PIN gate. This affects only Portable HTML, never live editors or saved work. */
export function preparePortableBrowserDocument(): Promise<void> {
  if (!isPortableBrowserClient() || preparedDocument) return Promise.resolve();
  if (preparingDocument) return preparingDocument;
  const operation = resetPortablePreparedSession().then(() => { preparedDocument = true; });
  preparingDocument = operation;
  void operation.finally(() => { if (preparingDocument === operation) preparingDocument = undefined; }).catch(() => {});
  return operation;
}
export function portableBrowserAdmitted(value: PortableBrowserAuthority) { return admissions.has(portableBrowserAuthorityKey(value)); }
export function subscribePortableBrowserAdmission(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
function publish() { for (const listener of listeners) listener(); }
export function forgetPortableBrowserAdmission(value: PortableBrowserAuthority) { admissions.delete(portableBrowserAuthorityKey(value)); publish(); }
export function clearPortableEntryQuery() {
  const url = new URL(location.href);
  if (!url.searchParams.has(PORTABLE_REENTRY_PARAMETER) && !url.searchParams.has(PORTABLE_HANDOFF_PARAMETER)) return;
  url.searchParams.delete(PORTABLE_REENTRY_PARAMETER); url.searchParams.delete(PORTABLE_HANDOFF_PARAMETER);
  // Next copies its router state. Passing history.state (__NA) bypasses that
  // integration and leaves useSearchParams pointing at the old admission URL.
  history.replaceState(null, "", url.pathname + url.search + url.hash);
}
/** The receipt is consumed by the server, not by copied session/local storage. */
export function consumePortableBrowserEntry(value: PortableBrowserAuthority, nonce: string): Promise<void> {
  if (!/^[a-f0-9]{64}$/.test(nonce)) return Promise.reject(Error("Sign in again to open this screen."));
  const key = portableBrowserAuthorityKey(value), existing = pending.get(key);
  if (existing) return existing;
  const operation = (async () => {
    const result = await workstationRequest<{ authorized: boolean }>({ action: "consumeEntry", role: value.role, nonce, documentId: portableBrowserDocumentId(), ...(value.expectedStaff ? { expectedStaff: value.expectedStaff } : {}), ...(value.expectedCustomer ? { expectedCustomer: value.expectedCustomer } : {}) });
    if (result.authorized !== true) throw Error("Sign in again to open this screen.");
    admissions.add(key); publish();
  })();
  pending.set(key, operation);
  void operation.finally(() => { if (pending.get(key) === operation) pending.delete(key); }).catch(() => {});
  return operation;
}
export async function exitPortableBrowserRole(value: PortableBrowserAuthority) {
  const key=portableBrowserAuthorityKey(value),requestId=exitRequests.get(key)??appLocalRequestId();exitRequests.set(key,requestId);
  await workstationRequest({ action: "ownExit", role: value.role, requestId, documentId: portableBrowserDocumentId(), ...(value.expectedStaff ? { expectedStaff: value.expectedStaff } : {}), ...(value.expectedCustomer ? { expectedCustomer: value.expectedCustomer } : {}) });
}
