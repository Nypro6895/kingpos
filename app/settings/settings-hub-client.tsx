"use client";
import { LanguageSetting } from "@/components/salon-language-preferences";
import {
  WorkspaceText,
  useWorkspaceTranslation,
} from "@/components/workspace-language";
import { useEffect, useState, type ReactNode } from "react";
import type { KingUser } from "@/types/user";
import { AccountProfileEditor } from "@/app/account/account-profile-editor";
import { PersonalPublicProfilePanel } from "./personal-public-profile-panel";
import { DeferredPersonalSection } from "./deferred-personal-section";
import { NotificationPreferencesPanel } from "./notification-preferences-panel";
import { ConnectionsPanel } from "./connections-panel";
import { SetupStatus } from "@/app/salon-setup/setup-status";
import dynamic from "next/dynamic";
import { SettingsLoading } from "./settings-loading";
import type { DirectSettingsKind } from "./direct-settings-actions";
import { loadSettingsHub, type SettingsHubIndex } from "./settings-hub-actions";
import "./settings-hub.css";
import "./compact-settings.css";
import "./settings-controls.css";
import { SettingsIcon } from "./settings-icon";
import { getSettingCopy, settingsCategories } from "./settings-navigation";
import Link from "next/link";
import { BlockedUsersPanel } from "./blocked-users-panel";
import { SettingContent } from "./setting-content";
import { SettingsChildPages } from "./settings-child-pages";
import { isLegacySalonSettingsAlias, resolveSettingsSection } from "@/lib/settings-entry";
import { getStaffTeamSectionSalonId } from "@/lib/staff-settings-navigation";
import { getAppLocalHost } from "@/lib/app-local-host";
import { useRouter } from "next/navigation";

const DirectSettingsPanel = dynamic(
  () => import("./direct-settings-panel").then(module => module.DirectSettingsPanel),
  { loading: () => <SettingsLoading /> },
);

const manageItems: {
  kind: DirectSettingsKind;
  label: string;
  permission?: string;
  owner?: boolean;
}[] = [
  {
    kind: "salon-profile",
    label: "Salon information",
    permission: "salon_settings.view",
  },
  { kind: "services", label: "Services & prices", permission: "services.view" },
  { kind: "staff-team", label: "Staff", permission: "staff.view" },
  { kind: "booking", label: "Hours & booking", permission: "booking.view" },
  {
    kind: "public-profile",
    label: "Go online",
    permission: "salon_profile.view",
  },
  {
    kind: "payroll",
    label: "Pay cycle & staff payroll",
    permission: "payroll.view",
  },
  {
    kind: "pos-display",
    label: "POS, devices & customer display",
    permission: "tickets.view",
  },
  { kind: "shortcuts", label: "Today shortcuts" },
  {
    kind: "ownership",
    label: "Owners, ownership history & transfer",
    owner: true,
  },
  {
    kind: "close-salon",
    label: "Salon status, backup & permanent closure",
    owner: true,
  },
];
type SettingItem = { id: string; label: string; content: ReactNode };
type SettingGroup = {
  id: string;
  label: string;
  description?: string;
  items: SettingItem[];
};

export function SettingsHubClient({
  user,
  createdAtLabel,
  index: initial,
  initialSection = "",
  initialQuery = "",
  initialGuidedSetup = false,
  initialServiceId = null,
  requestTools,
  staffToolsSalonId,
  initialAddStaff = false,
  initialStaffQuery,
}: {
  user: KingUser;
  createdAtLabel: string;
  index: SettingsHubIndex;
  initialSection?: string;
  initialQuery?: string;
  initialGuidedSetup?: boolean;
  initialServiceId?: string | null;
  requestTools?: ReactNode;
  staffToolsSalonId?: string | null;
  initialAddStaff?: boolean;
  initialStaffQuery?: string;
}) {
  const __vt = useWorkspaceTranslation();
  const router = useRouter();
  const [serviceIntent, setServiceIntent] = useState({section:initialSection,id:initialServiceId});
  const [serviceRouteIntent, setServiceRouteIntent] = useState({section:initialSection,id:initialServiceId});
  if (serviceRouteIntent.id !== initialServiceId || serviceRouteIntent.section !== initialSection) {
    const next = {section:initialSection,id:initialServiceId};
    setServiceRouteIntent(next);
    setServiceIntent(next);
  }

  const [index, setIndex] = useState(initial),
    [query, setQuery] = useState(initialQuery),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [receivedIndex, setReceivedIndex] = useState(initial);
  if (receivedIndex !== initial) {
    setReceivedIndex(initial);
    setIndex(initial);
  }
  async function reload() {
    setBusy(true);
    setError("");
    try {
      setIndex(await loadSettingsHub());
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not reload your salons.",
      );
    } finally {
      setBusy(false);
    }
  }
  const requestedServiceSection = serviceIntent.section === "services" && index.activeWorkspace?.mode === "manage"
    ? `salon-${index.activeWorkspace.salonId}-services`
    : serviceIntent.section === "services" && !index.activeWorkspace && index.managed.length === 1
      ? `salon-${index.managed[0].id}-services`
      : serviceIntent.section;
  const groups: SettingGroup[] = [
    {
      id: "personal",
      label:
        user.display_name ||
        [user.first_name, user.last_name].filter(Boolean).join(" ") ||
        user.email ||
        "Personal",
      description: user.email || undefined,
      items: [
        {
          id: "personal-profile",
          label: "Profile & contact",
          content: (
            <AccountProfileEditor
              user={user}
              createdAtLabel={createdAtLabel}
              embedded
            />
          ),
        },
        { id: "language", label: "Language", content: <LanguageSetting /> },
        {
          id: "personal-public",
          label: "Public profile & visibility",
          content: (
            <PersonalPublicProfilePanel
              user={user}
              createdAtLabel={createdAtLabel}
            />
          ),
        },
        {
          id: "login-security",
          label: "Login, devices & security",
          content: <DeferredPersonalSection kind="security" />,
        },
        {
          id: "notifications",
          label: "Notifications",
          content: <NotificationPreferencesPanel />,
        },
        {
          id: "connections",
          label: "Connections & invitations",
          content: (
            <ConnectionsPanel
              onChanged={reload}
              onManageSalon={(id, mode) =>
                reveal(
                  mode === "manage"
                    ? `salon-${id}-salon-profile`
                    : `staff-${id}-profile`,
                )
              }
            />
          ),
        },
        {
          id: "blocked-users",
          label: "Blocked users",
          content: <BlockedUsersPanel />,
        },
        {
          id: "delete-account",
          label: "Delete personal account",
          content: <DeferredPersonalSection kind="deletion" />,
        },
      ],
    },
    ...index.managed.map((s) => ({
      id: `salon-${s.id}`,
      label: s.name,
      description: [
        s.address,
        s.role,
        `${__vt("Salon status:")} ${__vt(s.status.replaceAll("_", " "))}`,
      ]
        .filter(Boolean)
        .join(" · "),
      items: [
        ...(s.owner && s.status === "active" ? [{
          id: `salon-${s.id}-setup-status`,
          label: "Setup status",
          content: <SetupStatus salonId={s.id} />,
        }] : []),
        ...manageItems
        .filter(
          (item) =>
            (!item.owner || s.owner) &&
            (!item.permission || s.owner || s.permissions[item.permission] ||
              (item.kind === "booking" && (s.permissions["salon_settings.view"] || s.permissions["staff.manage"] || s.permissions["booking.manage"])) ||
              (item.kind === "pos-display" && s.permissions["tickets.manage"]) ||
              (item.kind === "payroll" && s.permissions["payroll.manage"])),
        )
        .map((item) => ({
          id: `salon-${s.id}-${item.kind}`,
          label: item.label,
          content: item.kind === "booking" && !s.owner && !s.permissions["booking.view"] ? <>
            {s.permissions["salon_settings.view"] && <DirectSettingsPanel kind="salon-profile" salonId={s.id} view="hours" />}
            {(s.permissions["staff.manage"] || s.permissions["booking.manage"]) && <DirectSettingsPanel kind="booking-availability" salonId={s.id} />}
          </> : (
            <DirectSettingsPanel
              kind={item.kind}
              salonId={s.id}
              canManageSalonStatus={s.owner}
              initialServiceId={item.kind === "services" && requestedServiceSection === `salon-${s.id}-services` ? serviceIntent.id : undefined}
              requestTools={item.kind === "staff-team" && staffToolsSalonId === s.id ? requestTools : undefined}
              initialAddStaff={item.kind === "staff-team" && initialSection === `salon-${s.id}-staff-team` && initialAddStaff}
              initialStaffQuery={item.kind === "staff-team" && initialSection === `salon-${s.id}-staff-team` ? initialStaffQuery : undefined}
              onChanged={
                ["ownership", "close-salon", "salon-profile"].includes(
                  item.kind,
                )
                  ? reload
                  : undefined
              }
            />
          ),
        })),
      ],
    })),
    ...index.staff.map((s) => ({
      id: `staff-${s.id}`,
      label: s.name,
      description: s.address,
      items: [
        {
          id: `staff-${s.id}-profile`,
          label: "My staff profile & booking preferences",
          content: (
            <DirectSettingsPanel kind="staff-workspace" salonId={s.id} />
          ),
        },
        {
          id: `staff-${s.id}-schedule`,
          label: "My working hours & time off",
          content: <DirectSettingsPanel kind="staff-schedule" salonId={s.id} />,
        },
      ],
    })),
  ];
  if (index.accounts.some((a) => a.canCreate))
    groups.push({
      id: "create",
      label: "Add salon",
      items: [
        {
          id: "create-salon",
          label: "Add salon",
          content: <Link href="/salons/new"><WorkspaceText text="Add salon" /></Link>,
        },
      ],
    });
  groups.push({
    id: "legal",
    label: "Legal & Privacy",
    items: [
      {
        id: "legal-policies",
        label: "Policies & terms",
        content: (
          <nav
            aria-label={__vt("Legal policies")}
            className="settings-legal-links grid text-sm"
          >
            <Link href="/terms">
              <WorkspaceText text="Terms of Service" />
            </Link>
            <Link href="/privacy">
              <WorkspaceText text="Privacy Policy" />
            </Link>
            <Link href="/community">
              <WorkspaceText text="Community Standards" />
            </Link>
            {index.hasBusinessWorkspace ? (
              <Link href="/business-terms">
                <WorkspaceText text="Business & Salon Terms" />
              </Link>
            ) : null}
          </nav>
        ),
      },
    ],
  });
  groups.push({
    id: "help",
    label: "Help & support",
    items: [
      {
        id: "help-support",
        label: "Help & support",
        content: (
          <div className="settings-legal-links grid gap-3 text-sm">
            <p>
              <WorkspaceText text="Contact our team about app functionality, records, calculations or account access." />
            </p>
            <Link className="inline-flex min-h-11 items-center text-orange-700 underline" href="/help">
              <WorkspaceText text="Browse the Help guides" />
            </Link>
            <Link className="text-orange-700 underline" href="/support">
              <WorkspaceText text="Send a request & view my conversations" />
            </Link>
            <Link href="/account-recovery" className="underline">
              <WorkspaceText text="Account recovery" />
            </Link>
          </div>
        ),
      },
    ],
  });
  const all = groups.flatMap((g) => g.items);
  const resolveSection = (section: string) => resolveSettingsSection(section, groups, index.activeWorkspace);
  const [location, setLocation] = useState(() =>
    resolveSection(initialSection),
  );
  const [visited, setVisited] = useState<string[]>(() =>
    location.item ? [location.item] : [],
  );
  const legacyIntent = isLegacySalonSettingsAlias(initialSection)
    ? `${initialSection}:${index.activeWorkspace?.mode ?? ""}:${index.activeWorkspace?.salonId ?? ""}`
    : initialSection;
  const receivedRoute = JSON.stringify([legacyIntent, initialGuidedSetup]);
  const [routeIntent, setRouteIntent] = useState(receivedRoute);
  const [guidedSetup, setGuidedSetup] = useState(initialGuidedSetup);
  if (routeIntent !== receivedRoute) {
    setRouteIntent(receivedRoute);
    setGuidedSetup(initialGuidedSetup);
    const next = resolveSection(initialSection);
    setLocation(next);
    setQuery(initialQuery);
    if (next.item && !visited.includes(next.item))
      setVisited([...visited, next.item]);
  }
  const activeGroup = groups.find((g) => g.id === location.group) || groups[0];
  const activeItem = activeGroup.items.find((i) => i.id === location.item);
  const detail = !!activeItem && location.step === "detail";
  const search = query.trim().toLowerCase();
  const focusedEditor = detail && !search && activeGroup.id.startsWith("salon-") &&
    (activeItem.id === `${activeGroup.id}-staff-team` || activeItem.id === `${activeGroup.id}-services`);
  const showFocusedScope = focusedEditor && (index.activeWorkspace
    ? index.activeWorkspace.mode !== "manage" || activeGroup.id !== `salon-${index.activeWorkspace.salonId}`
    : index.managed.length > 1);
  function navigate(
    group: string,
    item = "",
    step: ReturnType<typeof resolveSettingsSection>["step"] = item ? "detail" : "group",
  ) {
    if (getStaffTeamSectionSalonId(item) && !getAppLocalHost().isNative) {
      router.push(`/settings?section=${encodeURIComponent(item)}`);
      return;
    }
    setQuery("");
    setGuidedSetup(false);
    setServiceIntent({section:"",id:null});
    setLocation({ group, item, step });
    if (item)
      setVisited((previous) =>
        previous.includes(item) ? previous : [...previous, item],
      );
    const section = step === "home" ? "" : item || group;
    window.history.pushState(
      null,
      "",
      section
        ? `/settings?section=${encodeURIComponent(section)}`
        : "/settings",
    );
    requestAnimationFrame(() => {
      document
        .getElementById("settings-view-heading")
        ?.focus({ preventScroll: true });
      document
        .querySelector(".settings-hub")
        ?.scrollIntoView({ block: "start" });
    });
  }
  function reveal(id: string) {
    if (id === "create-salon") { router.push("/salons/new"); return; }
    const group = groups.find((g) => g.items.some((i) => i.id === id));
    if (group) navigate(group.id, id);
  }
  useEffect(() => {
    if (activeGroup.id === "create") router.replace("/salons/new");
  }, [activeGroup.id, router]);
  useEffect(
    () => () => {
      // Preserve navigation when Next updates searchParams after pushState.
      // Reset only when this retained page is deactivated on a plain hub entry.
      if (
        initialSection ||
        new URLSearchParams(window.location.search).has("section")
      )
        return;
      setLocation({ group: "personal", item: "", step: "home" });
      setQuery(initialQuery);
    },
    [initialSection, initialQuery],
  );
  useEffect(() => {
    const restore = () => {
      const params = new URLSearchParams(window.location.search);
      const section = params.get("section") || "";
      const next = resolveSection(section);
      setServiceIntent({section,id:params.get("service")});
      setGuidedSetup(params.get("setup") === "1");
      setQuery("");
      setLocation(next);
      if (next.item)
        setVisited((previous) =>
          previous.includes(next.item) ? previous : [...previous, next.item],
        );
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  const areas = [
    {
      id: "personal",
      label: "Personal",
      groups: groups.filter((g) => g.id === "personal"),
    },
    {
      id: "managed",
      label: "Salons I manage",
      groups: groups.filter(
        (g) => g.id.startsWith("salon-") || g.id === "create",
      ),
    },
    {
      id: "staff",
      label: "My staff workspaces",
      groups: groups.filter((g) => g.id.startsWith("staff-")),
    },
    {
      id: "support",
      label: "Support",
      groups: groups.filter((g) => g.id === "help" || g.id === "legal"),
    },
  ];
  function context(g: SettingGroup) {
    const salon = index.managed.find((s) => g.id === `salon-${s.id}`),
      staff = index.staff.find((s) => g.id === `staff-${s.id}`);
    return {
      role: salon ? (salon.owner ? "Owner" : salon.role) : staff ? "Staff" : "",
      status: salon?.status || staff?.status || "",
      address: salon?.address || staff?.address || "",
    };
  }
  function categories(g: SettingGroup) {
    const definitions = settingsCategories(g.id);
    return definitions.length
      ? definitions
          .map((c) => ({
            ...c,
            items: c.keys.flatMap((k) =>
              g.items.filter((i) => i.id === k || i.id === `${g.id}-${k}`),
            ),
          }))
          .filter((c) => c.items.length)
      : [
          {
            title: g.id.startsWith("staff-") ? "My work" : g.label,
            items: g.items,
          },
        ];
  }
  const matching = (g: SettingGroup, i: SettingItem) => {
    const copy = getSettingCopy(g.id, i.id);
    return [
      g.label,
      g.description || "",
      i.label,
      copy.label,
      copy.description,
      ...[copy.label, copy.description].map(__vt),
    ].some((value) => value.toLocaleLowerCase().includes(search));
  };
  const selectedMeta = activeItem
    ? getSettingCopy(activeGroup.id, activeItem.id)
    : null;
  const meta = context(activeGroup);
  const setupItems = activeGroup.items.filter((i) =>
    [
      "salon-profile",
      "services",
      "staff-team",
      "booking",
      "public-profile",
    ].some((k) => i.id === `${activeGroup.id}-${k}`),
  );
  const setupPosition = setupItems.findIndex((i) => i.id === activeItem?.id);
  const setupHref = (section: string) => `/settings?${new URLSearchParams({ section, setup: "1" })}`;
  const singleItemGroup = ["create", "help", "legal"].includes(activeGroup.id);
  const goBack = () =>
    detail && !singleItemGroup
      ? navigate(activeGroup.id)
      : navigate("personal", "", "home");
  function selectGroup(g: SettingGroup) {
    if (g.id === "create") { router.push("/salons/new"); return; }
    if (["help", "legal"].includes(g.id))
      navigate(g.id, g.items[0].id);
    else navigate(g.id);
  }
  return (
    <div
      onClickCapture={(event) => {
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        const anchor = (event.target as Element).closest<HTMLAnchorElement>(
          "a[href]",
        );
        if (!anchor || anchor.target || anchor.hasAttribute("download")) return;
        const url = new URL(anchor.href, window.location.href);
        if (
          url.origin !== window.location.origin ||
          url.pathname !== "/settings"
        )
          return;
        const section = url.searchParams.get("section");
        if (!section || !all.some((i) => i.id === section)) return;
        event.preventDefault();
        const unsaved = Array.from(
          document.querySelectorAll<HTMLElement>(
            '[data-settings-dirty="true"]',
          ),
        ).some((el) => el.getClientRects().length > 0);
        if (
          unsaved &&
          !window.confirm(__vt("You have unsaved changes. Leave this section?"))
        )
          return;
        if (getStaffTeamSectionSalonId(section) && !getAppLocalHost().isNative) {
          router.push(url.pathname + url.search + url.hash);
          return;
        }
        window.history.pushState(
          null,
          "",
          url.pathname + url.search + url.hash,
        );
        window.dispatchEvent(new PopStateEvent("popstate"));
        requestAnimationFrame(() =>
          window.dispatchEvent(new HashChangeEvent("hashchange")),
        );
      }}
      className="settings-hub compact-settings settings-compact-v2"
      data-detail={detail}
      data-focused-editor={focusedEditor || undefined}
      data-setup-view={activeItem?.id === activeGroup.id + "-setup-status" ? "status"
        : !detail && activeGroup.items.some(i => i.id === activeGroup.id + "-setup-status") ? "overview" : undefined}
      data-mobile-step={search ? "home" : location.step}
    >
      {(location.unresolved || Boolean(location.item && !activeItem)) && <p role="alert" className="px-3 py-2 text-sm"><WorkspaceText text="This setting could not be opened. Choose the correct salon in All Settings." /></p>}
      <header className="settings-page-header" hidden={focusedEditor}>
        <h1>
          <WorkspaceText text="All Settings" />
        </h1>
        <div className="settings-search">
          <label>
            <SettingsIcon name="search" />
            <span className="sr-only">
              <WorkspaceText text="Find a setting or salon" />
            </span>
            <input
              type="search"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={__vt("Find a setting or salon…")}
            />
          </label>
          <button
            type="button"
            aria-label={__vt("Refresh salon list")}
            disabled={busy}
            onClick={() => void reload()}
          >
            ↻
          </button>
        </div>
      </header>
      {error ? (
        <p role="alert" className="text-sm text-red-700">
          <WorkspaceText text={error} />
        </p>
      ) : null}
      {showFocusedScope && (
        <p className="settings-focused-scope">
          <strong>{activeGroup.label}</strong>
          {meta.role && <> · <WorkspaceText text={meta.role} /></>}
        </p>
      )}
      <div className="settings-workbench">
        <nav
          aria-label={__vt("Settings accounts and salons")}
          className="settings-accounts"
          hidden={!!search || focusedEditor}
        >
          {areas
            .filter((a) => a.groups.length)
            .map((area) => (
              <section
                key={area.id}
                className="settings-area"
                aria-label={__vt(area.label)}
              >
                <h2 className="settings-group-label">
                  <WorkspaceText text={area.label} />
                </h2>
                {area.groups.map((g) => {
                  const m = context(g);
                  return (
                    <button
                      key={g.id}
                      type="button"
                      className="settings-account-link"
                      aria-pressed={activeGroup.id === g.id}
                      onClick={() => selectGroup(g)}
                    >
                      <SettingsIcon
                        name={
                          g.id === "create"
                            ? "plus"
                            : area.id === "managed"
                              ? "store"
                              : area.id === "staff"
                                ? "badge"
                                : g.id === "personal"
                                  ? "user"
                                  : g.id === "legal"
                                    ? "document"
                                    : "help"
                        }
                      />
                      <span className="settings-account-copy">
                        <strong>
                          <WorkspaceText text={g.label} />
                        </strong>
                        <small>
                          {m.role ? (
                            <>
                              <WorkspaceText text={m.role} />
                              {m.status ? (
                                <>
                                  {" "}
                                  ·{" "}
                                  <span
                                    className={
                                      m.status === "active"
                                        ? "settings-active"
                                        : ""
                                    }
                                  >
                                    <WorkspaceText
                                      text={m.status.replaceAll("_", " ")}
                                    />
                                  </span>
                                </>
                              ) : null}
                            </>
                          ) : g.id === "personal" ? (
                            user.email || (
                              <WorkspaceText text="Profile, security & notifications" />
                            )
                          ) : null}
                        </small>
                      </span>
                      <span
                        className="settings-account-chevron"
                        aria-hidden="true"
                      >
                        ›
                      </span>
                    </button>
                  );
                })}
              </section>
            ))}
        </nav>
        <main className="settings-editor" hidden={!!search}>
          <button type="button" className="settings-back" onClick={goBack}>
            ‹{" "}
            <WorkspaceText
              text={
                detail && !singleItemGroup
                  ? activeGroup.id === "personal"
                    ? "Personal"
                    : activeGroup.label
                  : "All Settings"
              }
            />
          </button>
          <header
            className={
              detail || activeGroup.id === "personal"
                ? "sr-only"
                : "settings-context-header"
            }
          >
            <div className="settings-context-title">
              <h2 id="settings-view-heading" tabIndex={-1}>
                <WorkspaceText
                  text={detail ? selectedMeta!.label : activeGroup.label}
                />
              </h2>
              {meta.role ? (
                <span className="settings-role">
                  <WorkspaceText text={meta.role} />
                </span>
              ) : null}
              {meta.status ? (
                <span
                  className={
                    meta.status === "active"
                      ? "settings-active"
                      : "settings-status"
                  }
                >
                  <WorkspaceText text={meta.status.replaceAll("_", " ")} />
                </span>
              ) : null}
            </div>
            <p className="settings-context-description">
              {detail ? (
                <>
                  <WorkspaceText text={activeGroup.label} />
                  {meta.address ? ` · ${meta.address}` : ""}
                </>
              ) : (
                meta.address ||
                activeGroup.description || (
                  <WorkspaceText text="Choose a setting to get started" />
                )
              )}
            </p>
            {detail ? (
              <p className="settings-context-description">
                <WorkspaceText text={selectedMeta!.description} />
              </p>
            ) : null}
          </header>
          {!detail && activeGroup.items.some(item => item.id === activeGroup.id + "-setup-status") ? (
            <SetupStatus key={activeGroup.id} salonId={activeGroup.id.slice(6)} open={() => reveal(activeGroup.id + "-setup-status")} />
          ) : null}
          {!detail ? (
            <nav
              className="settings-category-grid"
              aria-label={__vt("Settings sections")}
            >
              {categories(activeGroup).map((c) => (
                <section key={c.title} className="settings-category">
                  <h3>
                    <WorkspaceText text={c.title} />
                  </h3>
                  <div className="settings-category-rows">
                    {c.items.map((i) => {
                      const copy = getSettingCopy(activeGroup.id, i.id);
                      return (
                        <button
                          type="button"
                          key={i.id}
                          className={
                            copy.danger ? "settings-danger-row" : undefined
                          }
                          onClick={() => reveal(i.id)}
                        >
                          <SettingsIcon name={copy.icon} />
                          <span className="settings-row-label">
                            <strong>
                              <WorkspaceText text={copy.label} />
                            </strong>
                            <small>
                              <WorkspaceText text={copy.description} />
                            </small>
                          </span>
                          <span
                            className="settings-row-chevron"
                            aria-hidden="true"
                          >
                            ›
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
            </nav>
          ) : null}
          <div className="settings-inline-sections" hidden={!detail}>
            {groups.map((g) =>
              g.items.map((i) => {
                const active = detail && i.id === activeItem?.id;
                const status = i.id === g.id + "-setup-status";
                return visited.includes(i.id) && (!status || active) ? (
                  <section
                    key={i.id}
                    id={i.id}
                    className="settings-inline-editor"
                    hidden={!active}
                    aria-label={__vt(getSettingCopy(g.id, i.id).label)}
                  >
                    <SettingContent
                      active={active}
                      resetOnHide={
                        i.id === "login-security" || i.id === "delete-account"
                      }
                    >
                      {status ? i.content : <SettingsChildPages
                        showTitle
                        label={getSettingCopy(g.id, i.id).label}
                      >
                        {i.content}
                      </SettingsChildPages>}
                    </SettingContent>
                  </section>
                ) : null;
              }),
            )}
          </div>

          {detail &&
          activeGroup.id.startsWith("salon-") &&
          setupPosition >= 0 && guidedSetup ? (
            <nav
              className="salon-setup-next"
              aria-label={__vt("Set up your salon")}
            >
              <p className="salon-setup-position">
                <WorkspaceText text="Step" /> {setupPosition + 1}/
                {setupItems.length} ·{" "}
                {setupItems.some(
                  (i) => i.id === `${activeGroup.id}-public-profile`,
                ) ? (
                  <a
                    href={setupHref(`${activeGroup.id}-public-profile`)}
                  >
                    <WorkspaceText text="Review setup" />
                  </a>
                ) : null}
              </p>
              {setupPosition > 0 ? (
                <a
                  href={setupHref(setupItems[setupPosition - 1].id)}
                >
                  <WorkspaceText text="Previous" />:{" "}
                  <WorkspaceText
                    text={
                      getSettingCopy(
                        activeGroup.id,
                        setupItems[setupPosition - 1].id,
                      ).label
                    }
                  />
                </a>
              ) : null}
              {setupPosition < setupItems.length - 1 ? (
                <a
                  href={setupHref(setupItems[setupPosition + 1].id)}
                >
                  <WorkspaceText text="Next" />:{" "}
                  <WorkspaceText
                    text={
                      getSettingCopy(
                        activeGroup.id,
                        setupItems[setupPosition + 1].id,
                      ).label
                    }
                  />{" "}
                  →
                </a>
              ) : null}
            </nav>
          ) : null}
        </main>
        {search ? (
          <div
            className="settings-results"
            aria-label={__vt("Matching settings")}
          >
            <h2>
              <WorkspaceText text="Search results" />
            </h2>
            {groups.flatMap((g) =>
              g.items
                .filter((i) => matching(g, i))
                .map((i) => {
                  const copy = getSettingCopy(g.id, i.id);
                  return (
                    <button
                      type="button"
                      key={i.id}
                      className={
                        copy.danger ? "settings-danger-row" : undefined
                      }
                      onClick={() => reveal(i.id)}
                    >
                      <SettingsIcon name={copy.icon} />
                      <span className="settings-row-label">
                        <strong>
                          <WorkspaceText text={copy.label} />
                        </strong>
                        <small>
                          <WorkspaceText text={g.label} />
                        </small>
                      </span>
                      <span aria-hidden="true">›</span>
                    </button>
                  );
                }),
            )}
            {!groups.some((g) => g.items.some((i) => matching(g, i))) ? (
              <p>
                <WorkspaceText text="No matching settings" />
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
