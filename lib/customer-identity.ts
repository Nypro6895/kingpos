/** Walk-in describes an unidentified sale, never a shared personal identity. */
export const WALK_IN_CUSTOMER_NAME = "Walk-in Customer";

export type CustomerIdentityFields = {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  customer_user_id?: string | null;
};

const anonymousNames = new Set([
  "anonymous", "guest", "guestcustomer", "walkin", "walkincustomer",
  "walking", "walkingcustomer",
]);

export function isAnonymousWalkInCustomer(customer?: CustomerIdentityFields | null) {
  const name = (customer?.name ?? "").trim();
  const normalizedName = name.toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
  return !customer?.phone?.trim() && !customer?.email?.trim()
    && !customer?.customer_user_id && (!name || anonymousNames.has(normalizedName));
}

export function getCustomerDisplayName(
  customer?: CustomerIdentityFields | null,
  fallback = WALK_IN_CUSTOMER_NAME,
) {
  if (!customer?.name?.trim()) {
    return isAnonymousWalkInCustomer({ name: fallback }) ? WALK_IN_CUSTOMER_NAME : fallback;
  }
  return isAnonymousWalkInCustomer(customer) ? WALK_IN_CUSTOMER_NAME : customer.name.trim();
}
