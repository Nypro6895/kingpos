"use client";

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { useFormStatus } from "react-dom";
import { useRouter } from "next/navigation";
import { Sheet, inputClass, primaryButton } from "@/app/my-place/place-ui";
import { staffTeamSettingsHref } from "@/lib/staff-settings-navigation";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { useSettingsChildNavigation } from "@/app/settings/settings-child-pages";
import { StaffLinkCodeDialog, type StaffLinkCodeTarget } from "./staff-link-code-dialog";

type Entry = {
  id: string;
  group: "applications" | "invitations" | "history";
  name: string;
  contact: string;
  status: string;
  date: string;
  kind: string;
  detail: ReactNode;
  linkCode?: StaffLinkCodeTarget;
};
const BusyContext = createContext<((value: boolean) => void) | null>(null);

export function RequestForm({
  action,
  children,
  className,
}: {
  action: (form: FormData) => Promise<void>;
  children: ReactNode;
  className?: string;
}) {
  return (
    <form className={className} action={action}>
      <RequestFormContents>{children}</RequestFormContents>
    </form>
  );
}

function RequestFormContents({ children }: { children: ReactNode }) {
  const { pending } = useFormStatus();
  const setDrawerBusy = useContext(BusyContext);
  useLayoutEffect(() => {
    setDrawerBusy?.(pending);
    return () => setDrawerBusy?.(false);
  }, [pending, setDrawerBusy]);
  return (
    <>
      <fieldset disabled={pending} className="contents">
        {children}
      </fieldset>
      {pending ? (
        <p role="status" className="text-sm text-zinc-500">
          Saving...
        </p>
      ) : null}
    </>
  );
}

export function RequestsWorkspace({
  feedback,
  entries,
  invite,
  initialInvite,
  initialRequest,
  settingsPane = false,
  canManageLinkCodes = false,
}: {
  feedback?: ReactNode;
  entries: Entry[];
  invite: ReactNode;
  initialInvite: boolean;
  initialRequest?: string;
  settingsPane?: boolean;
  canManageLinkCodes?: boolean;
}) {
  const t = useWorkspaceTranslation();
  const router = useRouter();
  const navigation = useSettingsChildNavigation();
  const open = navigation?.open;
  const adopt = navigation?.adopt;
  const inRequests = navigation?.inPath("staff-requests");
  const handledIntent = useRef(false);
  const hasFeedback = Boolean(feedback);
  useEffect(() => {
    if (!settingsPane || !open || !adopt || handledIntent.current || !(initialInvite || initialRequest || hasFeedback)) return;
    handledIntent.current = true;
    if (inRequests) return;
    // A Next query navigation can commit the URL without a hashchange event.
    // Adopt that entry instead of pushing a second copy or leaving Staff open.
    if (window.location.hash === "#staff-requests") adopt("staff-requests");
    else open("staff-requests");
  }, [adopt, hasFeedback, initialInvite, initialRequest, inRequests, open, settingsPane]);
  const initialEntry = entries.find(item => item.id === initialRequest);
  const [tab, setTab] = useState<Entry["group"]>(initialEntry?.group ?? "applications");
  const initialLinkCode = canManageLinkCodes ? initialEntry?.linkCode ?? null : null;
  const [selected, setSelected] = useState<string | null>(
    initialLinkCode ? null : initialRequest ?? (initialInvite ? "invite" : null),
  );
  const [linkCode, setLinkCode] = useState<StaffLinkCodeTarget | null>(initialLinkCode);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const entry = entries.find((item) => item.id === selected);
  const visible = entries.filter((item) => item.group === tab);
  return (
    <section className="grid gap-4">
      <div className="flex items-center justify-between gap-3">
        {!settingsPane && <div>
          <h2 className="text-xl font-semibold">Requests</h2>
          <p className="mt-1 text-sm text-zinc-500">Staff applications and invitations.</p>
        </div>}
        <button
          className={settingsPane ? "settings-team-new ml-auto" : "min-h-11 shrink-0 text-sm font-semibold text-teal-700 hover:underline"}
          onClick={() => {
            setDirty(false);
            setSelected("invite");
          }}
        >
          + <WorkspaceText text="Invite staff" />
        </button>
      </div>
      {!selected || !entry && selected !== "invite" ? feedback : null}
      <nav
        aria-label={t("Request views")}
        className="flex gap-4 border-b border-zinc-200 sm:gap-6"
      >
        {(["applications", "invitations", "history"] as const).map((group) => (
          <button
            key={group}
            aria-pressed={tab === group}
            onClick={() => setTab(group)}
            className={`min-h-11 border-b-2 text-xs sm:text-sm ${tab === group ? "border-teal-700 font-semibold text-teal-700" : "border-transparent text-zinc-500"}`}
          >
            <WorkspaceText text={group === "applications" ? "Applications" : group === "invitations" ? "Invitations" : "History"} />{" "}
            <span className="ml-1 text-xs">
              {entries.filter((item) => item.group === group).length}
            </span>
          </button>
        ))}
      </nav>
      {visible.length ? (
        <ul className="divide-y divide-zinc-100">
          {visible.map((item) => (
            <li key={item.id}>
              <button
                className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-4 text-left hover:bg-zinc-50 focus-visible:outline-teal-700"
                onClick={() => {
                  setDirty(false);
                  if (canManageLinkCodes && item.linkCode) setLinkCode(item.linkCode);
                  else setSelected(item.id);
                }}
              >
                <span className="min-w-0">
                  <span className="block truncate font-semibold">
                    {item.name}
                  </span>
                  <span className="mt-1 block truncate text-xs text-zinc-500">
                    <WorkspaceText text={item.kind} /> · {item.date}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span
                    className={`block text-xs font-medium capitalize ${item.status === "accepted" ? "text-teal-700" : item.status === "pending" ? "text-amber-700" : "text-zinc-500"}`}
                  >
                    <WorkspaceText text={item.status} />
                  </span>
                  <span className="mt-1 block text-xs text-teal-700">
                    <WorkspaceText text="View" /> →
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-5 text-sm text-zinc-500">
          <WorkspaceText text={tab === "applications" ? "No applications awaiting review." : tab === "invitations" ? "No outgoing invitations." : "No connection history yet."} />
        </p>
      )}
      {canManageLinkCodes && linkCode ? (
        <StaffLinkCodeDialog target={linkCode} onClose={() => setLinkCode(null)} onIssued={() => router.refresh()} onEditContact={() => {
          const id = "staff-" + linkCode.staffId;
          setLinkCode(null);
          open?.(id);
          requestAnimationFrame(() => requestAnimationFrame(() =>
            document.getElementById(id)?.querySelector<HTMLInputElement>('input[name="email"]')?.focus(),
          ));
        }} />
      ) : selected === "invite" || entry ? (
        <Sheet
          title={entry?.name ?? t("Invite staff")}
          subtitle={
            entry
              ? `${t(entry.kind)} · ${t(entry.status)}`
              : settingsPane ? undefined : t("Find an account and send an invitation.")
          }
          busy={busy}
          dirty={dirty}
          onClose={() => setSelected(null)}
        >
          <BusyContext.Provider value={setBusy}>
            {feedback ? <div className="mb-4">{feedback}</div> : null}
            <div
              className="min-w-0 break-words"
              onChange={() => setDirty(true)}
            >
              <fieldset disabled={busy} className="min-w-0">
                {entry?.detail ?? invite}
              </fieldset>
            </div>
          </BusyContext.Provider>
        </Sheet>
      ) : null}
    </section>
  );
}

export function RequestAccountSearch({
  email,
  phone,
  salonId,
  targetStaffId,
}: {
  email: string;
  phone: string;
  salonId?: string;
  targetStaffId?: string;
}) {
  const t = useWorkspaceTranslation();
  const [mode, setMode] = useState<"email" | "phone">(
    phone && !email ? "phone" : "email",
  );
  const [busy, start] = useTransition();
  const router = useRouter();
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const value = String(form.get(salonId ? "contact" : `invite_${mode}`) ?? "").trim();
        if (!value) return;
        const contactMode = salonId ? (/[@a-z]/i.test(value) ? "email" : "phone") : mode;
        const params = new URLSearchParams({ [`invite_${contactMode}`]: value });
        if (targetStaffId) params.set("invite_staff", targetStaffId);
        const staffQuery = new URLSearchParams(window.location.search).get("q");
        if (staffQuery) params.set("q", staffQuery);
        const href = salonId ? staffTeamSettingsHref(salonId, Object.fromEntries(params), "staff-requests") : `/staff?${params}`;
        start(() => router.push(href, { scroll: false }));
      }}
    >
      <fieldset disabled={busy} className="grid gap-3">
        {salonId ? <label className="grid gap-2 text-sm">
          <WorkspaceText text="Email or phone" />
          <input
            className={inputClass}
            type="text"
            name="contact"
            defaultValue={email || phone}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
          />
        </label> : <>
        <legend className="mb-2 text-sm text-zinc-500">
          <WorkspaceText text="Search by exact email or phone" />
        </legend>
        <div className="flex gap-5">
          {(["email", "phone"] as const).map((value) => (
            <label
              key={value}
              className="flex min-h-10 cursor-pointer items-center gap-2 text-sm capitalize"
            >
              <input
                type="radio"
                name="search_mode"
                value={value}
                checked={mode === value}
                onChange={() => setMode(value)}
                className="accent-teal-700"
              />
              <WorkspaceText text={value === "email" ? "Email" : "Phone"} />
            </label>
          ))}
        </div>
        <label className="grid gap-2 text-sm capitalize">
          <WorkspaceText text={mode === "email" ? "Email" : "Phone"} />
          <input
            key={mode}
            className={inputClass}
            type={mode === "email" ? "email" : "tel"}
            name={`invite_${mode}`}
            defaultValue={mode === "email" ? email : phone}
            required
          />
        </label>
        </>}
        <button className={primaryButton} type="submit">
          {t(busy ? "Searching…" : "Search account")}
        </button>
      </fieldset>
    </form>
  );
}
