const staffQueryKeys = [
  "add", "connection_error", "connection_notice", "error", "filter",
  "invite", "invite_email", "invite_phone", "invite_request", "invite_staff", "invite_token", "q", "setup", "staff",
] as const;

export type StaffWorkspaceSearchParams = Partial<Record<(typeof staffQueryKeys)[number], string | string[]>>;

export function firstStaffParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export function getStaffTeamSectionSalonId(section?: string) {
  return /^salon-([\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})-staff-team$/i.exec(section ?? "")?.[1] ?? null;
}

export function staffTeamSettingsHref(salonId: string, input: StaffWorkspaceSearchParams = {}, fragment = "") {
  const params = new URLSearchParams({ section: `salon-${salonId}-staff-team` });
  for (const key of staffQueryKeys) {
    const value = firstStaffParam(input[key]);
    if (value) params.set(key, value);
  }
  return `/settings?${params}${fragment ? `#${encodeURIComponent(fragment)}` : ""}`;
}

export function staffOwnSettingsHref(salonId: string, destination: "profile" | "schedule" = "profile") {
  return `/settings?${new URLSearchParams({ section: `staff-${salonId}-${destination}` })}`;
}

export function staffLinkCodeHref(staffId: string) {
  return `/my-place?${new URLSearchParams({ staff: staffId })}#staff`;
}
