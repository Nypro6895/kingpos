"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { WorkspaceText } from "@/components/workspace-language";

export function NotificationCenterFrame({ filter, onFilterChange, language, actions, children, title = "Notifications" }: {
  filter: "all" | "unread";
  title?: string;
  onFilterChange?: (filter: "all" | "unread") => void;
  language?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return <main className="mx-auto max-w-3xl space-y-4 px-3 py-4">
    <section className="content-surface overflow-hidden border-zinc-200 bg-white rounded-none border-y shadow-none">
      <header className="flex flex-wrap items-center gap-2 border-b border-zinc-100 px-4 py-2">
        <h1 className="min-w-0 flex-1 text-xl font-bold [overflow-wrap:anywhere]"><WorkspaceText text={title} /></h1>
        <Link prefetch={false} className="inline-flex min-h-11 min-w-11 items-center text-sm font-semibold text-blue-700 hover:underline" href="/settings?section=notifications"><WorkspaceText text="Settings" /></Link>
      </header>
      {language}
      {actions}
      {onFilterChange && <div className="flex flex-wrap gap-2 px-3 py-2">
        {(["all", "unread"] as const).map(value => <button key={value} type="button" aria-pressed={filter === value} disabled={!onFilterChange}
          className={`min-h-11 min-w-11 rounded-full px-4 text-sm font-semibold ${filter === value ? "bg-blue-50 text-blue-700" : "text-zinc-600 hover:bg-zinc-100"}`}
          onClick={() => onFilterChange?.(value)}><WorkspaceText text={value === "all" ? "All" : "Unread"} /></button>)}
      </div>}
      {children}
    </section>
  </main>;
}

/** Neutral frame only: mounting this never reads, seeds an empty feed or marks viewed. */
export function NotificationCenterLoading({ initialFilter = "all", error, onRetry }: { initialFilter?: "all" | "unread"; error?: string; onRetry?: () => void }) {
  return <NotificationCenterFrame filter={initialFilter}>
    {error ? <div role="alert" className="m-3 rounded-md bg-red-50 p-3 text-sm text-red-700"><WorkspaceText text={error} />{onRetry && <button type="button" className="ml-2 min-h-11 min-w-11 font-semibold underline" onClick={onRetry}><WorkspaceText text="Retry" /></button>}</div>
      : <p role="status" className="p-4 text-sm text-zinc-500"><WorkspaceText text="Loading notifications…" /></p>}
  </NotificationCenterFrame>;
}
