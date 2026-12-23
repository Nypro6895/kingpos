"use client";

import { SettingsIcon } from "@/components/settings-icon";
import { useTransientOverlay } from "@/components/overlay-dismissal";
import { AdminIcon, ADMIN_ICON_PATHS, type AdminIconName } from "./admin-icon";
import Link from "@/components/feedback-link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

export type AdminNavigationItem = { href: string; label: string; group: string; count?: number };

function AdminNavIcon({ href }: { href: string }) {
  const section = href.split("/")[2] || "dashboard";
  if (section === "system") return <SettingsIcon className="h-[18px] w-[18px] shrink-0" strokeWidth="1.7" />;
  const names: Record<string, AdminIconName> = { locations: "business", inbox: "mail", recovery: "history", "post-safety": "flag" };
  const name = names[section] ?? (section in ADMIN_ICON_PATHS ? section as AdminIconName : "dashboard");
  return <AdminIcon name={name} size={18} className="shrink-0" />;
}

export function AdminNavigation({ items, mobile = false, children }: {
  items: AdminNavigationItem[]; mobile?: boolean; children?: ReactNode;
}) {
  const pathname = usePathname();
  const dialog = useRef<HTMLDialogElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [groupsOpen, setGroupsOpen] = useState<Record<string, boolean>>({});
  const [collapsedPath, setCollapsedPath] = useState<string | null>(null);
  const sectionPath = pathname.startsWith("/admin/businesses/") ? "/admin/locations" :
    pathname === "/admin/market/tax" ? "/admin/system" : pathname;
  const current = items.find(item => sectionPath === item.href || (item.href !== "/admin" && sectionPath.startsWith(item.href + "/")));
  const groups = [...new Set(items.map(item => item.group))];
  const dismiss = () => dialog.current?.close();
  useTransientOverlay(dismiss, expanded);
  useEffect(() => {
    if (!expanded) return;
    const desktop = window.matchMedia("(min-width: 1024px)");
    const resize = () => { if (desktop.matches) dialog.current?.close(); };
    desktop.addEventListener("change", resize);
    return () => desktop.removeEventListener("change", resize);
  }, [expanded]);

  const links = <nav aria-label={mobile ? "Admin mobile" : "Admin"} className="admin-navigation">
    {groups.map(group => {
      const entries = items.filter(item => item.group === group);
      const activeGroup = current?.group === group;
      const open = !group || (activeGroup ? collapsedPath !== pathname : (groupsOpen[group] ?? (group === "Users & businesses" || group === "Support")));
      const pending = entries.some(item => (item.count ?? 0) > 0);
      return <div key={group || "home"}>
        {group && <button type="button" className="admin-nav-group" aria-expanded={open}
          onClick={() => { if (activeGroup) setCollapsedPath(open ? pathname : null); else setGroupsOpen(before => ({ ...before, [group]: !open })); }}>
          <span>{group}</span>
          {!open && pending && <span className="admin-group-alert" aria-label="Pending work" />}
          <AdminIcon name="next" size={14} />
        </button>}
        {open && entries.map(item =>
          <Link key={item.href} href={item.href} aria-current={current?.href === item.href ? "page" : undefined}
            onClick={() => { setCollapsedPath(null); dismiss(); }} className="admin-nav-link">
            <AdminNavIcon href={item.href}/><span>{item.label}</span>
            {item.count != null && item.count > 0 && <span className="admin-nav-count" aria-label={item.count + " pending"}>{item.count > 99 ? "99+" : item.count}</span>}
          </Link>
        )}
      </div>;
    })}
  </nav>;

  if (!mobile) return <div className="admin-rail-scroll">{links}</div>;
  return <>
    <button type="button" aria-label="Open admin menu" aria-expanded={expanded} aria-controls="admin-mobile-menu" className="admin-menu-trigger"
      onClick={() => { dialog.current?.showModal(); setExpanded(true); }}>
      <AdminIcon name="menu" size={22}/>
    </button>
    <dialog id="admin-mobile-menu" className="admin-mobile-sheet" aria-label="Admin menu" ref={dialog}
      onClose={() => setExpanded(false)} onClick={event => {
        if ((event.target as HTMLElement).closest("a")) dismiss();
        if (event.target === event.currentTarget && event.clientX > event.currentTarget.getBoundingClientRect().right) dismiss();
      }}>
      <div className="admin-menu-heading"><strong>Reylumi Admin</strong><button type="button" onClick={dismiss} aria-label="Close menu"><AdminIcon name="close" size={20}/></button></div>
      {links}
      {children}
    </dialog>
  </>;
}
