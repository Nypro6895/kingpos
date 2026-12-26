import { PERSONAL_MORE_GROUPS, OWNER_MORE_GROUPS, ROLE_MORE_ITEMS, type RoleMoreItem, type RoleNavigationKind } from "@/app/role-navigation";
import type { CurrentWorkspaceOption } from "@/lib/current-context";

export type RoleMoreGroup = { id: string; title: string; summary: string; items: RoleMoreItem[] };
type MoreWorkspace = Pick<CurrentWorkspaceOption, "canUseOwnerTools" | "salonMode" | "roleCode" | "roleLabel" | "quickActions" | "menuActions">;
const activeOwnerItems = new Set(["owner-gift-cards", "owner-campaigns", "owner-rewards"]);

/** Display only. Older snapshots lack the explicit flag. For those snapshots,
 * buildManageWorkspaceActions includes Today for active Owners only when
 * the salon is active. Managers may also have Today without being Owners. */
export function showOwnerTools(workspace?: MoreWorkspace | null) {
  if (workspace?.salonMode !== "manage") return false;
  if (workspace.canUseOwnerTools !== undefined) return workspace.canUseOwnerTools === true;
  return (workspace.roleCode?.toUpperCase() === "OWNER" || workspace.roleLabel === "Owner") &&
    [...(workspace.quickActions ?? []), ...(workspace.menuActions ?? [])].some(action => action.id === "today");
}

export function roleMoreGroups(kind: RoleNavigationKind, ownerTools: boolean): RoleMoreGroup[] {
  const definitions = kind === "owner" ? OWNER_MORE_GROUPS : kind === "staff" ? [
    { id: "work", title: "My work", summary: "Review your pay and performance.", ids: ["staff-payroll", "staff-statistics"] },
    { id: "saved", title: "Saved & following", summary: "Saved posts and followed profiles.", ids: ["staff-saved-post", "staff-following"] },
    { id: "support", title: "Workspace & support", summary: "Switch workplaces and get help.", ids: ["staff-my-place", "staff-help", "staff-support"] },
  ] : PERSONAL_MORE_GROUPS;
  // Filter before creating the catch-all group so denied links cannot reappear there.
  const items = ROLE_MORE_ITEMS[kind].filter(item => ownerTools || !activeOwnerItems.has(item.id));
  const used = new Set<string>();
  const groups = definitions.map(group => ({
    id: group.id, title: group.title, summary: group.summary,
    items: group.ids.flatMap(id => {
      const item = items.find(candidate => candidate.id === id);
      if (!item || used.has(id)) return [];
      used.add(id);
      return [item];
    }),
  })).filter(group => group.items.length);
  const remaining = items.filter(item => !used.has(item.id));
  if (remaining.length) groups.push({ id: "other", title: "More tools", summary: "Additional tools for your workspace.", items: remaining });
  return groups;
}
