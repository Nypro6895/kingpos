"use client";
import {WorkspaceText} from "@/components/workspace-language";
import { WorkspaceNavigationIcon } from "@/components/workspace-navigation-icon";
import type { RoleMoreItem } from "@/app/role-navigation";
import { roleMoreGroups } from "@/app/role-more-groups";
import { useOwnerToolsVisibility } from "./role-more-access";
import Link from "next/link";

import type{AppLocalMoreData}from"@/lib/app-local-platform-types";
import { moreSettingsEntry } from "@/lib/settings-entry";
type MoreItem = RoleMoreItem;
function formatItemCount(count: number) {
  return `${count} ${count === 1 ? "item" : "items"}`;
}

function MoreItemLink({ item, salonId }: { item: MoreItem; salonId?: string | null }) {
  const isSavedPostItem = item.href === "/more/saved-post";

  return (
    <Link
      className="content-surface group grid min-h-[88px] grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 border-b border-border-subtle bg-surface px-4 text-left transition hover:border-brand-orange/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-orange"
      data-saved-post-target={isSavedPostItem ? "true" : undefined}
      href={moreSettingsEntry(item.id, item.href, salonId)}
    >
      <span className="grid h-11 w-11 place-items-center rounded-lg bg-brand-orange-soft text-brand-orange transition group-hover:bg-brand-orange group-hover:text-white">
        <WorkspaceNavigationIcon name={item.navigationIcon} className="h-5 w-5" />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-extrabold text-text-primary">
          <WorkspaceText text={item.label} />
        </span>
        <span className="mt-0.5 block line-clamp-1 text-xs font-semibold text-text-secondary">
          {item.description}
        </span>
      </span>
      <span
        aria-hidden="true"
        className="text-xl text-text-secondary transition group-hover:translate-x-0.5 group-hover:text-brand-orange"
      >
        {">"}
      </span>
    </Link>
  );
}


export function AppLocalMore({ roleKind, salonId }: AppLocalMoreData & { salonId?: string | null }) {
  // An active Owner can open the activation page even before installing Advertising.
  const sections = roleMoreGroups(roleKind, useOwnerToolsVisibility() === true);
  return (
    <main className="min-h-screen overflow-x-hidden bg-surface-muted px-4 py-5 sm:px-6 lg:px-8">
      <div className="mx-auto grid w-full max-w-5xl gap-5">
        <div className="grid gap-7">
          {sections.map((section) => (
            <section
              aria-labelledby={`more-${section.id}-title`}
              className="grid gap-3"
              key={section.id}
            >
              <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <h2
                    className="text-base font-extrabold text-text-primary"
                    id={`more-${section.id}-title`}
                  >
                    <WorkspaceText text={section.title} />
                  </h2>
                  <p className="mt-1 text-sm font-semibold text-text-secondary">
                    {section.summary}
                  </p>
                </div>
                <p className="text-xs font-bold uppercase text-text-secondary">
                  <WorkspaceText text={formatItemCount(section.items.length)} />
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {section.items.map((item) => (
                  <MoreItemLink item={item} salonId={salonId} key={item.href} />
                ))}
              </div>
            </section>
          ))}
        </div>
        <Link
          className="inline-flex min-h-11 w-fit items-center justify-center rounded-md border border-border-subtle bg-surface px-4 text-sm font-extrabold text-text-primary transition hover:border-brand-orange/40 hover:bg-brand-orange-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-orange"
          href="/settings"
        >
          <WorkspaceText text="All Settings" />
        </Link>
      </div>
    </main>
  );
}
