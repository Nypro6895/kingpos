"use client";

import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { staffCustomerContactPolicyStore } from "@/lib/staff-customer-contact-policy-store";

const Visibility = createContext(false);
export function useStaffCustomerContactVisibility() { return useContext(Visibility); }

/** An offline display lease never authorizes contact disclosure. */
export function StaffCustomerContactPrivacy({ salonId, scope, children }: { salonId: string; scope: string; children: ReactNode }) {
  const policy = staffCustomerContactPolicyStore(scope, salonId);
  const visible = useSyncExternalStore(policy.subscribe, policy.getSnapshot, policy.getServerSnapshot);
  useEffect(() => policy.retain(), [policy]);
  return <Visibility.Provider value={visible}>{children}</Visibility.Provider>;
}
