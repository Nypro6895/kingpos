/** Structured contact fields only. Names, notes, service plans and money remain intact. */
export const STAFF_CONTACTS_WITHDRAWN_EVENT = "reylumi:staff-contact-policy-withdrawn";
export const STAFF_CONTACTS_VERIFIED_EVENT = "reylumi:staff-contact-policy-verified";
export const STAFF_CONTACT_POLICY_MAX_AGE_MS = 15_000;
export const STAFF_CONTACT_POLICY_POLL_MS = 10_000;
const withdrawnScopes = new Set<string>();
export function withdrawStaffCustomerContacts(scope: string) { withdrawnScopes.add(scope); }
export function verifyStaffCustomerContacts(scope: string) { withdrawnScopes.delete(scope); }
export function staffCustomerContactsWithdrawn(scope: string) { return withdrawnScopes.has(scope); }

export function isStaffContactResource(name: string) {
  return ["staff.schedule", "staff.my-work", "staff-schedule", "staff-my-work"].includes(name);
}

export function withoutStaffCustomerContacts<T>(value: T): T {
  const scrub = (item: unknown, customer = false): unknown => {
    if (Array.isArray(item)) return item.map(child => scrub(child, customer));
    if (!item || typeof item !== "object") return item;
    return Object.fromEntries(Object.entries(item).map(([key, child]) => {
      const field = key.replaceAll("_", "").toLowerCase();
      if (["customerphone", "customeremail", "customercontactlink", "customercontacturl"].includes(field)
        || customer && ["phone", "email", "contactlink", "contacturl"].includes(field)) return [key, null];
      if (field === "customercontactvisible") return [key, false];
      return [key, scrub(child, ["customer", "customers", "customercontact", "customercontacts"].includes(field))];
    }));
  };
  const safe = scrub(value);
  if (safe && typeof safe === "object" && !Array.isArray(safe)) {
    const snapshot = safe as Record<string, unknown>;
    // Sanitized data no longer matches its original conditional-read hashes.
    // An allowed policy must obtain a full projection before showing contacts.
    if ("etag" in snapshot) snapshot.etag = "";
    if ("sections" in snapshot && "data" in snapshot) snapshot.sections = {};
  }
  return safe as T;
}
