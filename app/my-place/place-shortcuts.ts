import type { CurrentWorkspaceOption } from "@/lib/current-context";
import { salonSettingsEntry, salonSettingsHome, staffSettingsEntry } from "@/lib/settings-entry";

export function placeWorkspaceHref(workspaceId: string, destination: string) {
  return `/workspace/open?${new URLSearchParams({ workspace_id: workspaceId, destination })}`;
}

export function placeShortcuts(workspace: CurrentWorkspaceOption) {
  const actions = [...workspace.quickActions, ...workspace.menuActions];
  const has = (id: string) => actions.some((a) => a.id === id);
  const links: { id: string; label: string; destination: string; activeOnly?: boolean }[] = [];
  const salonId = workspace.salonId;
  // A missing salon identifier must never fall back to the currently selected salon.
  if (!salonId || workspace.type !== "salon") return [];
  if (workspace.salonMode === "staff") {
    if (has("today"))
      links.push({
        id: "staff-profile", label: "My profile",
        destination: staffSettingsEntry(salonId, "profile"),
      });
    if (has("schedule"))
      links.push({
        id: "appointments", label: "My appointments",
        destination: "/staff/appointments",
      });
    if (has("payroll"))
      links.push({
        id: "payroll", label: "My payroll",
        destination: "/staff/my-work?tab=payroll",
      });
  } else if (workspace.salonMode === "manage") {
    if (has("salon-settings"))
      links.push({
        id: "hours", label: "Working hours",
        destination: salonSettingsEntry(salonId, "booking", "opening-hours"),
      });
    if (has("book") && (workspace.canManageBooking ?? workspace.roleCode === "OWNER"))
      links.push({
        id: "booking", activeOnly: true, label: "Booking settings",
        destination: salonSettingsEntry(salonId, "booking", "booking-access", { bookingAccess: "booking-page" }),
      });
    if (has("profile"))
      links.push({ id: "profile", label: "View salon profile", destination: "/salon-profile" });
    if (has("salon-settings"))
      links.push({
        id: "business", label: "Business settings",
        destination: salonSettingsHome(salonId),
      });
    if (has("services"))
      links.push({ id: "services", label: "Services", destination: salonSettingsEntry(salonId, "services") });
    if (has("staff")) links.push({ id: "staff-team", label: "Staff", destination: salonSettingsEntry(salonId, "staff-team") });
    if (has("pos"))
      links.push({ id: "pos", activeOnly: true, label: "POS settings", destination: salonSettingsEntry(salonId, "pos-display") });
    if (has("salon-settings"))
      links.push({ id: "details", label: "Details", destination: salonSettingsEntry(salonId, "salon-profile") });
  }
  return links.map((link) => ({
    ...link,
    href: placeWorkspaceHref(workspace.id, link.destination),
  }));
}
