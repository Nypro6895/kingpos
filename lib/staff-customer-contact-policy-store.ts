"use client";

import { subscribePosChanges } from "./pos-workspace-sync";
import { subscribeReadRefresh } from "./read-refresh-scheduler";
import { nativeStaffContactsBackgrounded, subscribeStaffContactNativeLifecycle } from "./staff-contact-native-lifecycle";
import { STAFF_CONTACTS_WITHDRAWN_EVENT, STAFF_CONTACTS_VERIFIED_EVENT, STAFF_CONTACT_POLICY_MAX_AGE_MS, STAFF_CONTACT_POLICY_POLL_MS, withdrawStaffCustomerContacts, verifyStaffCustomerContacts } from "./staff-customer-contact-privacy";

/** Shared by retained Schedule/My Work pages in one exact authorized workspace. */
function createPolicyStore(scope: string, salonId: string) {
  let owners = 0, generation = 0, revision = -1, policyVisible: boolean | undefined;
  let allowed = false, withdrawn = false, until = 0, controller: AbortController | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined, poll: ReturnType<typeof setInterval> | undefined;
  let detach: (() => void) | undefined;
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach(listener => listener());
  const withdraw = () => {
    ++generation; controller?.abort(); controller = undefined;
    if (expiry) clearTimeout(expiry);
    allowed = false; until = 0; withdrawStaffCustomerContacts(scope);
    if (!withdrawn) {
      withdrawn = true; emit();
      window.dispatchEvent(new CustomEvent(STAFF_CONTACTS_WITHDRAWN_EVENT, { detail: { scope, salonId } }));
    }
  };
  const read = async (invalidate = false) => {
    if (invalidate) withdraw();
    if (!owners || nativeStaffContactsBackgrounded() || !navigator.onLine || document.visibilityState !== "visible") { withdraw(); return; }
    controller?.abort(); controller = new AbortController();
    const request = ++generation, started = Date.now(), signal = controller.signal;
    try {
      // "scope" is reserved by the native envelope and removed before dispatch.
      const response = await fetch(`/api/staff/customer-contact-policy?${new URLSearchParams({ salonId, expectedScope: scope })}`, {
        cache: "no-store", credentials: "same-origin", signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]),
      });
      const policy = await response.json() as { salonId?: string; scope?: string; visible?: boolean; revision?: number };
      if (!owners || request !== generation || signal.aborted) return;
      if (!response.ok || policy.scope !== scope || policy.salonId !== salonId || typeof policy.visible !== "boolean"
        || !Number.isSafeInteger(policy.revision) || policy.revision! < revision
        || policy.revision === revision && policyVisible !== undefined && policyVisible !== policy.visible
        || Date.now() - started >= STAFF_CONTACT_POLICY_MAX_AGE_MS) throw new Error("Contact access must be verified.");
      const changed = revision !== policy.revision;
      revision = policy.revision!; policyVisible = policy.visible;
      if (!policy.visible) { withdraw(); return; }
      const wasAllowed = allowed;
      allowed = true; withdrawn = false; until = started + STAFF_CONTACT_POLICY_MAX_AGE_MS;
      verifyStaffCustomerContacts(scope); emit();
      if (!wasAllowed || changed) window.dispatchEvent(new CustomEvent(STAFF_CONTACTS_VERIFIED_EVENT, { detail: { scope, salonId } }));
      if (expiry) clearTimeout(expiry);
      expiry = setTimeout(withdraw, Math.max(0, until - Date.now()));
    } catch { if (owners && request === generation) withdraw(); }
  };
  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getSnapshot() { return allowed && until > Date.now() && !nativeStaffContactsBackgrounded() && typeof navigator !== "undefined" && navigator.onLine && document.visibilityState === "visible"; },
    getServerSnapshot() { return false; },
    retain() {
      if (++owners === 1) {
        withdraw(); void read();
        const unsubscribe = subscribePosChanges(salonId, change => { if (change.resource === "settings" && !change.reason) void read(true); });
        const wake = subscribeReadRefresh(() => { void read(true); });
        const offline = () => withdraw();
        const nativeLifecycle = subscribeStaffContactNativeLifecycle(offline);
        const visibility = () => { if (document.visibilityState !== "visible") withdraw(); };
        const resets = ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:experience-scope-changed", "reylumi:experience-access-changed", "reylumi:app-local-access-changed"];
        window.addEventListener("offline", offline); document.addEventListener("visibilitychange", visibility);
        resets.forEach(name => window.addEventListener(name, offline));
        poll = setInterval(() => { void read(); }, STAFF_CONTACT_POLICY_POLL_MS);
        detach = () => {
          unsubscribe(); wake(); nativeLifecycle(); window.removeEventListener("offline", offline); document.removeEventListener("visibilitychange", visibility);
          resets.forEach(name => window.removeEventListener(name, offline));
        };
      }
      return () => {
        if (--owners) return;
        withdraw(); if (poll) clearInterval(poll); detach?.(); detach = undefined;
      };
    },
    active() { return owners > 0; },
  };
}
const policies = new Map<string, ReturnType<typeof createPolicyStore>>();
export function staffCustomerContactPolicyStore(scope: string, salonId: string) {
  const key = JSON.stringify([scope, salonId]);
  let store = policies.get(key);
  if (!store) {
    if (policies.size >= 128) for (const [old, candidate] of policies) if (!candidate.active()) { policies.delete(old); break; }
    store = createPolicyStore(scope, salonId); policies.set(key, store);
  }
  return store;
}
