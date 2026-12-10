import {SettingsChildPage} from "@/app/settings/settings-child-pages";
import {SettingsDetails} from "@/app/settings/settings-child-pages";
import { AddressAutocomplete } from "@/components/address-autocomplete";
import { withExperiencePage } from "@/components/experience-page";
import { CompactSettingsWorkspace, CompactSettingsPane, CompactSaveBar } from "@/app/settings/compact-settings-workspace";
export const metadata = { title: "Salon settings | Reylumi" };
import { WorkspaceText } from "@/components/workspace-language";
import { salonSetupHref } from "@/lib/salon-setup-navigation";

import { SubmitButton } from "@/components/submit-button";
import { getSalonOwnerRoster } from "@/lib/owner-transfer";
import {
  refreshSalonMapLocation,
  updateSalonSettings,
} from "@/app/salon-settings/actions";
import { SalonOperatingStatusBadge } from "@/components/salon-operating-status-badge";
import { MapLocationPreview } from "@/app/salon-settings/map-location-preview";
import { SalonOwnershipSection } from "@/app/salon-settings/ownership-section";
import {
  PublicTeamSettingsEditor,
  type PublicTeamSettingsMember,
} from "@/app/salon-settings/public-team-settings-editor";
import { SalonLifecycleSection } from "@/app/salon-settings/salon-lifecycle-section";
import { isOwnerMembership } from "@/lib/current-context";
import {
  getCurrentSalonMapLocationState,
  type SalonMapLocationState,
} from "@/lib/location/salon-map-location";
import { hasPermission } from "@/lib/permissions";
import { requireSalonManagePageContext } from "@/lib/route-context-guards";
import {
  getSalonClosureReview,
  getSalonLifecycle,
} from "@/lib/salon-lifecycle";
import {
  getCurrentSalonDiscoveryReadiness,
  getCurrentSalonSetting,
  type SalonDiscoveryReadiness,
} from "@/lib/salon-settings";
import { getCurrentSalonOperatingHoursSettings } from "@/lib/salon-operating-status";
import {
  getCurrentSalonStaffDirectory,
  type StaffDirectoryMember,
} from "@/lib/staff";
import type { SalonOperatingHoursSettings } from "@/types/salon-operating-status";
import type { SalonSetting } from "@/types/salon-setting";
import Link from "next/link";
import { StaffCreationPermission } from "@/app/staff/appointments/staff-create-appointment";

type SalonSettingsPageProps = {
  searchParams: Promise<{
    error?: string;
    lifecycle_error?: string;
    notice?: string;
    operating_notice?: string;
  }>;
};


function Field({
  label,
  name,
  autoComplete,
  defaultValue,
  required = false,
  type = "text",
}: {
  label: string;
  name: string;
  autoComplete?: string;
  defaultValue?: string | null;
  required?: boolean;
  type?: string;
}) {
  return (
    <label className="salon-compact-field grid gap-1.5">
      <span className="text-sm font-semibold text-zinc-700"><WorkspaceText text={label} /></span>
      <input
        autoComplete={autoComplete}
        className="min-h-11 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-950 outline-none transition focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
        defaultValue={defaultValue ?? ""}
        name={name}
        required={required}
        type={type}
      />
    </label>
  );
}

function StatusPill({
  className,
  label,
}: {
  className: string;
  label: string;
}) {
  return (
    <span
      className={[
        "inline-flex min-h-7 w-fit items-center rounded-full px-2.5 text-xs font-semibold ring-1 ring-inset",
        className,
      ].join(" ")}
    >
      <WorkspaceText text={label} />
    </span>
  );
}

function SectionHeader({
  description,
  id,
  status,
  statusClass,
  title,
}: {
  description: string;
  id?: string;
  status?: string;
  statusClass?: string;
  title: string;
}) {
  return (
    <div
      className="mb-2 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between"
      id={id}
    >
      <div>
        <h2 className="text-base font-semibold text-zinc-950"><WorkspaceText text={title} /></h2>
        <p className="mt-1 text-sm leading-6 text-zinc-500">{description}</p>
      </div>
      {status ? (
        <StatusPill
          className={statusClass ?? "bg-zinc-100 text-zinc-600 ring-zinc-200"}
          label={status}
        />
      ) : null}
    </div>
  );
}

function PublicTeamSettingsSection({
  canManageSettings,
  staff,
}: {
  canManageSettings: boolean;
  staff: StaffDirectoryMember[];
}) {
  const members: PublicTeamSettingsMember[] = staff.map((member) => ({
    avatarUrl: member.staff_profile_avatar_url,
    displayName: member.staff_profile_display_name,
    id: member.id,
    isActive: member.is_active,
    jobTitle: member.job_title,
    onlineBookingEnabled: member.online_booking_enabled,
    profileDisplayOrder: member.profile_display_order,
    salonProfileContentPostingEnabled:
      member.salon_profile_content_posting_enabled,
  }));

  return (
    <section className="scroll-mt-6" id="public-team">
      <SectionHeader
        description=""

        title="Public team"
      />

      <PublicTeamSettingsEditor
        canManageSettings={canManageSettings}
        members={members}
      />
    </section>
  );
}

function MapLocationSection({
  canManageSettings,
  mapLocation,
  operatingStatus,
  salonName,
}: {
  canManageSettings: boolean;
  mapLocation: SalonMapLocationState;
  operatingStatus: SalonOperatingHoursSettings["status"];
  salonName: string;
}) {
  const publicMapConfigured = Boolean(
    process.env.NEXT_PUBLIC_MAPTILER_KEY?.trim(),
  );
  const mapUnavailable = !mapLocation.providerConfigured || !publicMapConfigured;
  if (mapUnavailable) {
    return null;
  }
  const statusClass =
    mapLocation.status === "mapped"
      ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
      : mapLocation.status === "provider_unavailable"
        ? "bg-zinc-100 text-zinc-600 ring-zinc-200"
        : "bg-amber-50 text-amber-700 ring-amber-200";

  return (
    <SettingsChildPage title={<WorkspaceText text="Map location"/>} ><div className="border-t border-zinc-100 px-4 py-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h3 className="text-sm font-semibold text-zinc-950"><WorkspaceText text="Map location" /></h3>
          <p className="mt-1 text-sm leading-6 text-zinc-600">
            <WorkspaceText text={mapLocation.address.formattedAddress || "No public address yet."} />
          </p>
          <p className="mt-1 text-sm leading-6 text-zinc-500">
            {mapLocation.statusDescription}
          </p>
        </div>
        <StatusPill className={statusClass} label={mapLocation.statusLabel} />
      </div>

      {mapLocation.coordinates ? (
        <p className="mt-3 text-xs font-medium text-zinc-500">
          <WorkspaceText text="Coordinates are stored for the current mapped address. Last geocoded:" />{" "}
          <WorkspaceText text={mapLocation.geocodedAt
            ? new Intl.DateTimeFormat("en-US", {
                dateStyle: "medium",
                timeStyle: "short",
              }).format(new Date(mapLocation.geocodedAt))
            : "not recorded"} />
          .
        </p>
      ) : null}
      {mapUnavailable ? (
        <p className="mt-2 text-xs font-medium text-zinc-500">
          <WorkspaceText text="The map is temporarily unavailable. You can still save your address. Contact Reylumi support if this continues." />
        </p>
      ) : null}
      {mapLocation.providerConfigured &&
      publicMapConfigured &&
      mapLocation.coordinates &&
      mapLocation.status === "mapped" ? (
        <div className="mt-4">
          <MapLocationPreview
            coordinates={mapLocation.coordinates}
            locationLabel={mapLocation.address.cityStateLabel || null}
            operatingStatus={operatingStatus}
            salonName={salonName}
          />
        </div>
      ) : null}
      <div className="mt-4">
        <SubmitButton pendingLabel="Processing…"
          className="min-h-10 rounded-md border border-zinc-300 px-3 text-sm font-semibold text-zinc-950 transition hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50"
          disabled={!canManageSettings || !mapLocation.refreshEnabled}
          formAction={refreshSalonMapLocation}
          type="submit"
        >
          <WorkspaceText text="Refresh map location" />
        </SubmitButton>
      </div>
    </div></SettingsChildPage>
  );
}

function OperatingHoursSection({
  salonId,
  operatingSettings,
}: {
  salonId: string;
  operatingSettings: SalonOperatingHoursSettings;
}) {
  return (
    <section id="operating-hours" className="grid gap-3">
      <SalonOperatingStatusBadge className="max-w-full" showDetail status={operatingSettings.status} />
      <nav className="flex flex-wrap gap-x-4" aria-label="Operating hours">
        <Link className="inline-flex min-h-11 items-center text-sm font-medium text-brand-teal" href={salonSetupHref(salonId, "booking", "opening-hours")}>
          <WorkspaceText text="Opening hours" />
        </Link>
        <Link className="inline-flex min-h-11 items-center text-sm font-medium text-brand-teal" href={salonSetupHref(salonId, "booking", "special-hours")}>
          <WorkspaceText text="Holiday & special hours" />
        </Link>
      </nav>
    </section>
  );
}

function SalonSettingsForm({
  canManageSettings,
  discoveryReadiness,
  error,
  mapLocation,
  notice,
  operatingSettings,
  setting,
}: {
  canManageSettings: boolean;
  discoveryReadiness: SalonDiscoveryReadiness;
  error?: string;
  mapLocation: SalonMapLocationState;
  notice?: string;
  operatingSettings: SalonOperatingHoursSettings;
  setting: SalonSetting;
}) {
  const canToggleDiscovery =
    canManageSettings &&
    (discoveryReadiness.canEnable || setting.public_discovery_enabled);
  const discoveryStatus =
    setting.public_discovery_enabled ? "Public visibility enabled" : "Not public";
  const discoveryStatusClass =
    setting.public_discovery_enabled
      ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
      : discoveryReadiness.canEnable
        ? "bg-sky-50 text-sky-700 ring-sky-200"
        : "bg-amber-50 text-amber-700 ring-amber-200";

  return (
    <form
      action={canManageSettings ? updateSalonSettings : undefined}
      className="salon-main-form grid gap-5"
    >
      {error ? (
        <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
          <WorkspaceText text={error} />
        </p>
      ) : null}

      {notice ? (
        <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
          <WorkspaceText text={notice} />
        </p>
      ) : null}

      {!canManageSettings ? (
        <p className="rounded-lg border border-zinc-200 bg-white px-4 py-3 text-sm text-zinc-600">
          <WorkspaceText text="You do not have permission to manage salon settings." />
        </p>
      ) : null}

      <CompactSettingsPane id="business-information"><section className="scroll-mt-6">
        <SectionHeader
          description="Core business details customers and staff see across booking, receipts, and public pages."
          id="business-information"
          title="Business info"
        />
        <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
          <div className="grid gap-4 px-4 py-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field
                autoComplete="organization-title"
                defaultValue={setting.business_name}
                label="Business name"
                name="business_name"
                required
              />
            </div>
            <Field
              autoComplete="tel"
              defaultValue={setting.phone}
              label="Phone"
              name="phone"
            />
            <Field
              autoComplete="email"
              defaultValue={setting.email}
              label="Email"
              name="email"
              type="email"
            />
            <Field
              autoComplete="url"
              defaultValue={setting.website}
              label="Website"
              name="website"
              type="url"
            />
            <SettingsDetails className="salon-address-details sm:col-span-2"><summary><WorkspaceText text="Address" /> <span className="text-xs text-zinc-500">{[setting.city,setting.state].filter(Boolean).join(", ")}</span></summary><AddressAutocomplete defaultValue={setting.address_line1} label="Address line 1" />
            <Field
              autoComplete="address-line2"
              defaultValue={setting.address_line2}
              label="Address line 2"
              name="address_line2"
            />
            <Field
              autoComplete="address-level2"
              defaultValue={setting.city}
              label="City"
              name="city"
            />
            <Field
              autoComplete="address-level1"
              defaultValue={setting.state}
              label="State"
              name="state"
            />
            <Field
              autoComplete="postal-code"
              defaultValue={setting.postal_code}
              label="Postal code"
              name="postal_code"
            />
            <Field
              autoComplete="country-name"
              defaultValue={setting.country}
              label="Country"
              name="country"
            />
            </SettingsDetails><SettingsDetails className="sm:col-span-2"><summary><WorkspaceText text="Business description" /></summary><label className="grid gap-1.5 sm:col-span-2">
              <span className="text-sm font-semibold text-zinc-700">
                <WorkspaceText text="Business description" />
              </span>
              <textarea
                className="min-h-28 w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-950 outline-none transition focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
                defaultValue={setting.business_description ?? ""}
                name="business_description"
              />
            </label></SettingsDetails>
          </div>
        </div>
      </section>

      </CompactSettingsPane><CompactSettingsPane id="public-profile-discovery"><section className="scroll-mt-6">
        <SectionHeader
          description="Publish the salon on Explore, keep map details accurate, and control staff application visibility."
          id="public-profile-discovery"
          status={discoveryStatus}
          statusClass={discoveryStatusClass}
          title="Public profile & discovery"
        />
        <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
          <label className="flex items-start gap-3 px-4 py-4 text-sm">
            <input
              className="mt-1 size-4 rounded border-zinc-300 disabled:cursor-not-allowed disabled:opacity-60"
              defaultChecked={setting.public_discovery_enabled}
              disabled={!canToggleDiscovery}
              name="public_discovery_enabled"
              type="checkbox"
            />
            <span>
              <span className="block font-semibold text-zinc-950">
                <WorkspaceText text="Show salon on Explore" />
              </span>
              <span className="mt-1 block leading-6 text-zinc-600">
                <WorkspaceText text="Requires active location details, a public description, and at least one active service." />
              </span>
            </span>
          </label>

          <div className="border-t border-zinc-100 px-4 py-4">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-sm font-semibold text-zinc-950">
                  <WorkspaceText text="Readiness checklist" />
                </h3>
                <p className="mt-1 text-sm leading-6 text-zinc-500">
                  <WorkspaceText text="Fix missing items directly from each row." />
                </p>
              </div>
              {!discoveryReadiness.canEnable ? (
                <span className="text-xs font-semibold text-amber-700">
                  <WorkspaceText text="Complete missing rows to publish" />
                </span>
              ) : null}
            </div>
            <SettingsChildPage title={<WorkspaceText text="Publishing requirements"/>} ><div className="mt-3 overflow-hidden rounded-lg border border-zinc-200">
              {discoveryReadiness.items.map((item) => (
                <div
                  className="flex min-h-14 items-center justify-between gap-3 border-b border-zinc-100 px-3 py-2 last:border-b-0"
                  key={item.id}
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-zinc-950">
                      <WorkspaceText text={item.label} />
                    </p>
                    <p
                      className={[
                        "mt-0.5 text-xs font-semibold",
                        item.complete ? "text-emerald-700" : "text-amber-700",
                      ].join(" ")}
                    >
                      <WorkspaceText text={item.complete ? "Complete" : "Missing"} />
                    </p>
                  </div>
                  {!item.complete ? (
                    item.href.startsWith("#") ? (
                      <a
                        className="shrink-0 text-sm font-semibold text-zinc-950 underline-offset-4 hover:underline"
                        href={item.href}
                      >
                        <WorkspaceText text="Update" />
                      </a>
                    ) : (
                      <Link
                        className="shrink-0 text-sm font-semibold text-zinc-950 underline-offset-4 hover:underline"
                        href={item.href}
                      >
                        <WorkspaceText text="Open" />
                      </Link>
                    )
                  ) : null}
                </div>
              ))}
            </div></SettingsChildPage>
          </div>

          <MapLocationSection
            canManageSettings={canManageSettings}
            mapLocation={mapLocation}
            operatingStatus={operatingSettings.status}
            salonName={setting.business_name}
          />

          <label className="flex items-start gap-3 border-t border-zinc-100 px-4 py-4 text-sm">
            <input
              className="mt-1 size-4 rounded border-zinc-300"
              defaultChecked={setting.allow_staff_applications}
              disabled={!canManageSettings}
              name="allow_staff_applications"
              type="checkbox"
            />
            <span>
              <span className="block font-semibold text-zinc-950">
                <WorkspaceText text="Allow staff applications" />
              </span>
              <span className="mt-1 block leading-6 text-zinc-600">
                <WorkspaceText text="Show this active salon in staff application search." />
              </span>
            </span>
          </label>
        </div>
      </section>

      </CompactSettingsPane><CompactSettingsPane id="operating-hours"><OperatingHoursSection
        salonId={setting.salon_id}
        operatingSettings={operatingSettings}
      /></CompactSettingsPane>

      <CompactSaveBar>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-zinc-600">
            <WorkspaceText text="Saves changes to salon details." />
          </p>
          <SubmitButton pendingLabel="Saving…"
            className="min-h-10 rounded-md bg-zinc-950 px-4 text-sm font-semibold text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:bg-zinc-300"
            disabled={!canManageSettings}
            type="submit"
          >
            <WorkspaceText text="Save settings" />
          </SubmitButton>
        </div>
      </CompactSaveBar>
    </form>
  );
}

async function SalonSettingsPage({
  searchParams,
}: SalonSettingsPageProps) {

  const [
    {
      error,
      lifecycle_error: lifecycleError,
      notice,
      operating_notice: operatingNotice,
    },
    context,
  ] =
    await Promise.all([
      searchParams,
      requireSalonManagePageContext("/salon-settings"),
    ]);

  const canViewSettings = await hasPermission("salon_settings.view", context);

  if (!canViewSettings) {
    return (
      <div className="settings-style settings-style-page"><main className="min-h-screen bg-surface-muted px-4 py-5 sm:px-6 lg:px-8">
        <div className="mx-auto w-full max-w-3xl rounded-lg border border-zinc-200 bg-white px-4 py-3 text-sm text-zinc-600">
          <WorkspaceText text="You do not have permission to view salon settings." />
        </div>
      </main></div>
    );
  }

  const [
    { setting },
    canManageSettings,
    canViewStaff,
    lifecycle,
    operatingSettings,
  ] =
    await Promise.all([
      getCurrentSalonSetting(),
      hasPermission("salon_settings.manage", context),
      hasPermission("staff.view", context),
      getSalonLifecycle(context.currentSalon.id),
      getCurrentSalonOperatingHoursSettings(context),
    ]);

  if (!setting || !lifecycle) {
    throw new Error("Salon settings could not be loaded.");
  }

  const canManageLifecycle =
    canManageSettings &&
    lifecycle.lifecycleStatus !== "permanently_closed" &&
    (isOwnerMembership(context.currentMembership) ||
      context.permissionCodes.includes("account.manage"));
  const canManageOwnership =
    canManageSettings &&
    (isOwnerMembership(context.currentMembership) ||
      context.permissionCodes.includes("account.manage"));
  const [discoveryReadiness,mapLocation,staffDirectory,ownerRoster,closureReview] = await Promise.all([
    getCurrentSalonDiscoveryReadiness(setting,context),
    getCurrentSalonMapLocationState({context,setting}),
    canViewStaff ? getCurrentSalonStaffDirectory(context) : Promise.resolve({staff:[] as StaffDirectoryMember[]}),
    isOwnerMembership(context.currentMembership) ? getSalonOwnerRoster(context.currentSalon.id) : Promise.resolve(null),
    canManageLifecycle ? getSalonClosureReview({context,salonId:context.currentSalon.id}) : Promise.resolve(null),
  ]);

  const items = [
 {id:"business-information",label:"Business info",group:"Salon profile"},
 {id:"public-profile-discovery",label:"Public profile",group:"Salon profile"},
 {id:"operating-hours",label:"Opening hours",group:"Salon profile"},
 ...(isOwnerMembership(context.currentMembership)?[{id:"staff-appointment-permission",label:"Staff appointments",group:"Team & access"}]:[]),
 ...(canViewStaff?[{id:"public-team",label:"Public team",group:"Team & access"}]:[]),
 {id:"ownership-admins",label:"Ownership",group:"Team & access"},
 {id:"salon-status",label:"Salon status",group:"Advanced",danger:true},
 ];
 return <CompactSettingsWorkspace items={items} name={setting.business_name} initialPage={lifecycleError || notice ? "salon-status" : operatingNotice ? "operating-hours" : error ? "business-information" : ""}>
          <SalonSettingsForm
            canManageSettings={canManageSettings}
            discoveryReadiness={discoveryReadiness}
            error={error}
            mapLocation={mapLocation}
            notice={operatingNotice}
            operatingSettings={operatingSettings}
            setting={setting}
          />

          {isOwnerMembership(context.currentMembership) ? <CompactSettingsPane id="staff-appointment-permission"><StaffCreationPermission salonId={context.currentSalon.id} /></CompactSettingsPane> : null}
          <CompactSettingsPane id="ownership-admins"><SalonOwnershipSection
            canManageOwnership={canManageOwnership}
            ownerRoster={ownerRoster}
            permissionsHref="/permissions"
            rolesHref="/roles"
            salon={{
              id: context.currentSalon.id,
              name: setting.business_name,
            }}
          />

          </CompactSettingsPane><CompactSettingsPane id="salon-status"><SalonLifecycleSection
            canManageLifecycle={canManageLifecycle}
            closureReview={closureReview}
            error={lifecycleError}
            notice={notice}
            salon={{
              closedAt: lifecycle.closed_at,
              disabledAt: lifecycle.disabled_at,
              lifecycleStatus: lifecycle.lifecycleStatus,
              name: lifecycle.name,
              status: lifecycle.status,
            }}
          />

          </CompactSettingsPane>{canViewStaff ? (
            <CompactSettingsPane id="public-team"><PublicTeamSettingsSection
              canManageSettings={canManageSettings}
              staff={staffDirectory.staff}
            /></CompactSettingsPane>
          ) : null}
    </CompactSettingsWorkspace>;
}

export default withExperiencePage(SalonSettingsPage);
