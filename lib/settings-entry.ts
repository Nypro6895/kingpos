export type SettingsWorkspace = { salonId: string; mode: "manage" | "staff" };

export type SettingsSectionGroup = {
  id: string;
  items: readonly { id: string }[];
};

export type SettingsLocation = {
  group: string;
  item: string;
  step: "home" | "group" | "detail";
  unresolved?: boolean;
};

const managedAliases: Readonly<Record<string, string>> = {
  booking: "booking",
  "close-salon": "close-salon",
  hours: "booking",
  ownership: "ownership",
  payroll: "payroll",
  "pos-display": "pos-display",
  "public-profile": "public-profile",
  "salon-profile": "salon-profile",
  services: "services",
  shortcuts: "shortcuts",
  staff: "staff-team",
  "staff-team": "staff-team",
};

const staffAliases: Readonly<Record<string, string>> = {
  "staff-workspace": "profile",
  "staff-schedule": "schedule",
};

export function isLegacySalonSettingsAlias(section: string) {
  return Object.hasOwn(managedAliases, section) || Object.hasOwn(staffAliases, section);
}

export function resolveSettingsSection(
  section: string,
  groups: readonly SettingsSectionGroup[],
  active?: SettingsWorkspace | null,
): SettingsLocation {
  if (!section) return { group: "personal", item: "", step: "home" as const };
  const target = section === "profile" ? "personal-profile" : section === "staff-connections" ? "connections" : section;
  const exactGroup = groups.find(group => group.id === target);
  if (exactGroup) return { group: exactGroup.id, item: "", step: "group" as const };
  const exactItemGroup = groups.find(group => group.items.some(item => item.id === target));
  if (exactItemGroup) return { group: exactItemGroup.id, item: target, step: "detail" as const };

  const isStaff = Object.hasOwn(staffAliases, target);
  const suffix = isStaff ? staffAliases[target] : Object.hasOwn(managedAliases, target) ? managedAliases[target] : undefined;
  const prefix = isStaff ? "staff-" : "salon-";
  if (suffix) {
    // Links without a salon can use the current workspace only in the correct
    // role. A permission failure in that workspace must not open another salon.
    const matchingGroups = active
      ? groups.filter(group => active.mode === (isStaff ? "staff" : "manage") && group.id === `${prefix}${active.salonId}`)
      : groups.filter(group => group.id.startsWith(prefix));
    if (matchingGroups.length === 1) {
      const group = matchingGroups[0];
      const item = `${group.id}-${suffix}`;
      if (group.items.some(candidate => candidate.id === item))
        return { group: group.id, item, step: "detail" as const };
    }
  }
  return { group: "personal", item: "", step: "home" as const, unresolved: true };
}

export function salonSettingsHome(salonId: string) {
  return `/settings?${new URLSearchParams({ section: `salon-${salonId}` })}`;
}

/** The compact switcher also receives legacy paths from cached workspace snapshots. */
export function workspaceSettingsHref(href: string, salonId: string | null, mode: "manage" | "staff" | null) {
  if (href === "/account") return "/settings?section=personal-profile";
  if (href === "/settings/login-security") return "/settings?section=login-security";
  if (!salonId) return href;
  if (mode === "staff" && href === "/staff/my-work?profile=1") return staffSettingsEntry(salonId, "profile");
  if (mode !== "manage") return href;
  switch (href) {
    case "/salon-settings": return salonSettingsHome(salonId);
    case "/salon-settings#operating-hours": return salonSettingsEntry(salonId, "booking", "opening-hours");
    case "/bookings?tab=settings": return salonSettingsEntry(salonId, "booking", "booking-access", { bookingAccess: "booking-page" });
    case "/pos/settings": return salonSettingsEntry(salonId, "pos-display");
    case "/staff": return salonSettingsEntry(salonId, "staff-team");
    case "/services": return servicesSettingsEntry(salonId);
    default: return href;
  }
}

export function salonSettingsEntry(salonId: string, kind: string, child = "", params: Readonly<Record<string, string>> = {}) {
  const search = new URLSearchParams({ ...params, section: `salon-${salonId}-${kind}` });
  return `/settings?${search}${child ? `#${encodeURIComponent(child)}` : ""}`;
}

export function staffSettingsEntry(salonId: string, page: "profile" | "schedule", child = "") {
  return `/settings?${new URLSearchParams({ section: `staff-${salonId}-${page}` })}${child ? `#${encodeURIComponent(child)}` : ""}`;
}

export function servicesSettingsEntry(salonId: string, serviceId?: string | null) {
  return salonSettingsEntry(salonId, "services", "", serviceId ? { service: serviceId } : {});
}

export function moreSettingsEntry(id: string, href: string, salonId?: string | null) {
  const kind = id === "owner-staff" ? "staff-team" : id === "owner-services" ? "services" : null;
  return kind ? salonId ? salonSettingsEntry(salonId, kind) : `/settings?section=${kind}` : href;
}
