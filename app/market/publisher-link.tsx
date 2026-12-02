"use client";

import Link from "next/link";
import { WorkspaceText } from "@/components/workspace-language";
import { internalPublisherId, developerPublisherKey, publisherHref } from "@/lib/market-publishers";
import { marketTargetHref } from "@/lib/market-target-url";

export function PublisherLink({ moduleId, organizationId, name, salonId, onNavigate }: { moduleId?: string; organizationId?: string; name?: string; salonId?: string; onNavigate?: () => void }) {
  const official = moduleId ? internalPublisherId(moduleId) : undefined;
  const key = official ?? developerPublisherKey(organizationId);
  if (!key) return <span><WorkspaceText text="By" /> {name ?? "External publisher"}</span>;
  return <Link href={marketTargetHref(publisherHref(key), salonId)} prefetch={false} onClick={event => {
    if (!event.button && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onNavigate?.();
  }}>
    {official ? <WorkspaceText text="Created by Reylumi" /> : <><WorkspaceText text="By" /> {name ?? "External developer"}</>}
  </Link>;
}
