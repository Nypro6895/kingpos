import { WorkspaceText } from "@/components/workspace-language";
import { getCustomerDisplayName, isAnonymousWalkInCustomer, type CustomerIdentityFields } from "@/lib/customer-identity";
/** Keep the generic walk-in label secondary wherever a customer name is shown. */
export function CustomerName({
  name,
  customer,
  fallback = "Walk-in Customer",
}: {
  name?: string | null;
  customer?: CustomerIdentityFields | null;
  fallback?: string;
}) {
  const identity = customer ?? { name };
  // Name-only snapshots cannot prove whether "Guest" belongs to a real account.
  // Normalize those aliases only when the caller supplies its identity fields.
  const isWalkIn = customer !== undefined
    ? isAnonymousWalkInCustomer(identity)
    : !name?.trim() || /^walk[\s-]?in(?:\s+customer)?$/i.test(name.trim());
  const label = isWalkIn ? getCustomerDisplayName(identity, fallback) : identity.name?.trim() || fallback;

  return isWalkIn ? (
    <span className="font-normal text-zinc-500"><WorkspaceText text={label} /></span>
  ) : (
    <><WorkspaceText text={label} /></>
  );
}
