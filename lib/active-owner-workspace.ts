import "server-only";
import { isOwnerMembership, isSalonManageContext, type CurrentBusinessContext } from "./current-context";

/** Initial page gate for tools whose actions also require an active salon owner.
 * Resource reads and mutations retain their own independent authorization. */
export function isActiveOwnerWorkspace(context: CurrentBusinessContext) {
  return context.user?.status === "active" && isSalonManageContext(context) &&
    isOwnerMembership(context.currentMembership) && context.currentAccount?.status === "active" &&
    context.currentSalon?.status === "active";
}
