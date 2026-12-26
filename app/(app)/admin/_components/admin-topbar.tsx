"use client";

import { AdminIcon } from "./admin-icon";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { matchingAdminTools, type AdminTool } from "@/lib/admin-tool-search";
import { openDashboardRecord } from "@/lib/admin-record-navigation";
import { CampaignReviewAlerts } from "./campaign-review-alerts";
import { AdminSupportHub } from "./admin-support-hub";

type SearchGroup = { label: string; items: Array<{ id: string; label: string; detail: string; href: string }>; unavailable: boolean };
export function AdminGlobalSearch({ tools = [] }: { tools?: AdminTool[] }) {
  const router = useRouter();
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [groups, setGroups] = useState<SearchGroup[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [active, setActive] = useState(-1);
  const term = query.trim();
  const visible = open && term.length >= 2;
  const shortcuts = visible ? matchingAdminTools(tools, term).slice(0, 4) : [];
  const sections = shortcuts.length ? [{ label: "Go to", items: shortcuts, unavailable: false }, ...groups] : groups;
  const results = sections.flatMap(group => group.items);
  function dismiss() {
    setOpen(false);
    setActive(-1);
    setGroups([]);
    setError("");
    setLoading(false);
  }
  function beginSearch() {
    setOpen(true);
    setLoading(true);
  }
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      if (document.querySelector('dialog:modal, [aria-modal="true"]')) return;
      const input = inputRef.current;
      input?.focus();
      if (input?.getAttribute("aria-expanded") !== "true") beginSearch();
      input?.select();
    };
    const close = () => dismiss();
    document.addEventListener("keydown", shortcut); window.addEventListener("admin:record", close);
    return () => { document.removeEventListener("keydown", shortcut); window.removeEventListener("admin:record", close); };
  }, []);
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/admin/dashboard/search?q=${encodeURIComponent(term)}`, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error("Search unavailable. Please retry.");
        const data = await response.json();
        if (!controller.signal.aborted) setGroups(data.groups);
      } catch (error) { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Search unavailable."); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [term, visible]);
  useEffect(() => {
    if (open && active >= 0) document.getElementById(id + "-" + active)?.scrollIntoView({ block: "nearest" });
  }, [active, id, open]);
  return <form action="/admin/search" className="admin-global-search" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) dismiss(); }} onSubmit={event => {
    event.preventDefault();
    if (term.length < 2) return;
    const chosen = visible && active >= 0 ? results[active] : null;
    dismiss();
    if (chosen && openDashboardRecord(chosen.href)) return;
    router.push(chosen && (chosen.href === "/admin" || chosen.href.startsWith("/admin/")) ? chosen.href : `/admin/search?q=${encodeURIComponent(term)}`);
  }}>
    <AdminIcon name="search" size={17} />
    <input ref={inputRef} name="q" type="search" role="combobox" aria-label="Search admin records" aria-autocomplete="list" aria-expanded={visible} aria-controls={id} aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined} autoComplete="off" placeholder="Search admin" title="Search admin tools, users, salons, email, phone, or case ID" minLength={2} maxLength={100} value={query} onFocus={() => { if (!open) beginSearch(); }} onClick={() => { if (!open) beginSearch(); }} onChange={event => {
      const value = event.target.value;
      setQuery(value);
      if (open && value.trim() === term) return;
      setGroups([]); setError(""); setActive(-1); beginSearch();
    }} onKeyDown={event => {
      if (event.key === "Escape") { event.preventDefault(); dismiss(); }
      if (event.key === "ArrowDown") { event.preventDefault(); if (!open) beginSearch(); setActive(index => Math.min(results.length - 1, index + 1)); }
      if (event.key === "ArrowUp") { event.preventDefault(); setActive(index => Math.max(-1, index - 1)); }
    }} />
    <kbd className="admin-search-shortcut">Ctrl K</kbd>{visible && <div className="admin-search-results"
      onMouseDown={event => {
        // WebKit blurs the input before click when an option is not focusable by mouse.
        // Keep focus through activation, but leave touch scrolling and auxiliary clicks native.
        if (event.button === 0 && event.target instanceof Element && event.target.closest("a")) event.preventDefault();
      }}><div role="listbox" id={id} aria-label="Matching admin records">{sections.map(group => <div role="group" key={group.label} aria-label={group.label}><p>{group.label}</p>{group.items.map(item => { const index = results.indexOf(item); return <Link prefetch={false} id={`${id}-${index}`} role="option" aria-selected={index === active} className={index === active ? "is-active" : ""} key={item.id} href={item.href} onClick={dismiss}><strong>{item.label}</strong><small>{item.detail}</small></Link>; })}{group.unavailable && <span className="admin-search-message">This group is temporarily unavailable.</span>}</div>)}</div>{loading && <p role="status" className="admin-search-message">Searching…</p>}{error && <p role="alert" className="admin-search-message">{error}</p>}{!loading && !error && !results.length && !groups.some(group => group.unavailable) && <p className="admin-search-message">No matching records.</p>}<Link prefetch={false} className="admin-search-all" href={`/admin/search?q=${encodeURIComponent(term)}`} onClick={dismiss}>View all search results →</Link></div>}
  </form>;
}

export function AdminTopbar({ tools, roleName, canReadReports, canNotifications, canReviewAds, canConfigure, children }: {
  tools: AdminTool[]; roleName: string; canReadReports: boolean; canNotifications: boolean; canReviewAds: boolean; canConfigure: boolean; children: ReactNode;
}) {
  return <header className="admin-topbar">
    {children}
    <AdminGlobalSearch tools={tools} />
    <div className="admin-topbar-account">
      <AdminSupportHub canReadReports={canReadReports} />
      {canReviewAds && <CampaignReviewAlerts/>}
      <details data-dismissible-popover className="admin-account-menu admin-profile-menu">
        <summary aria-label={"Account menu for " + roleName}>
          <span className="admin-avatar" aria-hidden="true">{roleName.split(" ").map(word => word[0]).slice(0, 2).join("")}</span>
          <span>{roleName}</span>
          <AdminIcon name="next" size={14}/>
        </summary>
        <div>
          <Link href="/settings?section=personal-profile">My account</Link>
          {canNotifications && <Link href="/admin/notifications">Notification history</Link>}
          {canConfigure && <Link href="/admin/system">Admin settings</Link>}
        </div>
      </details>
    </div>
  </header>;
}
