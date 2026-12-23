"use client";
import {useEffect, useRef, useState} from "react";
import Link from "next/link";
import { canPollAdmin, scheduleAdminPoll } from "../inbox/inbox-refresh";
import {AdminIcon} from "./admin-icon";
import {useRouter} from "next/navigation";
import {campaignAdminNoticesAction,type CampaignAdminNotices} from "../advertising/reviews/actions";
export function CampaignReviewAlerts(){
  const router = useRouter();
  const routerRef = useRef(router);
  useEffect(() => { routerRef.current = router; }, [router]);
  const [notices, setNotices] = useState<CampaignAdminNotices | null>(null);
  const [error, setError] = useState(false);
  const readNotice = useRef<((id: string, href: string) => void) | null>(null);
  useEffect(() => {
    let active = true;
    let reading = false, writing = false, invalidated = false;
    let version = 0;
    async function load(force = false) {
      if (!active || !canPollAdmin()) return;
      if (reading || writing) {
        if (force) invalidated = true;
        return;
      }
      reading = true;
      invalidated = false;
      const started = version;
      try {
        const next = await campaignAdminNoticesAction();
        if (active && started === version && !invalidated) { setNotices(next); setError(false); }
      } catch {
        if (active && started === version && !invalidated) { setNotices(null); setError(true); }
      } finally {
        reading = false;
        if (invalidated && !writing) void load();
      }
    }
    readNotice.current = async (id, href) => {
      if (writing) return;
      writing = true;
      // Ignore any older background read that completes after this acknowledgement.
      version++;
      try {
        const next = await campaignAdminNoticesAction(id);
        if (active) { setNotices(next); setError(false); }
      } catch {
        if (active) setError(true);
      } finally {
        writing = false;
        if (invalidated && !reading) void load();
        if (active) routerRef.current.push(href);
      }
    };
    const reviewed = () => { void load(true); };
    const stop = scheduleAdminPoll(30_000, () => void load(), {
      resume: reviewed,
      pause: () => { version++; },
    });
    window.addEventListener("campaign:reviewed", reviewed);
    return () => {
      active = false;
      readNotice.current = null;
      stop();
      window.removeEventListener("campaign:reviewed", reviewed);
    };
  }, []);
  return <details data-dismissible-popover className="admin-account-menu admin-ad-alerts"><summary aria-label={`Ad review notifications${notices?`: ${notices.unread} unread`:""}`}><AdminIcon name="advertising" size={18}/><span className="sr-only">Ad reviews</span>{notices?.unread?<span className="admin-nav-count" aria-hidden="true">{notices.unread>99?"99+":notices.unread}</span>:null}</summary><div style={{maxHeight:420,overflow:"auto",minWidth:240}}>{error?<p role="status">Review notifications could not load.</p>:!notices?<p>Loading…</p>:!notices.items.length?<p>No ad review notifications yet.</p>:notices.items.map(item=><Link key={item.id} href={`/admin/plugins/campaigns?campaign=${item.campaign_id}`} prefetch={false} onClick={event=>{if(item.read_at || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); readNotice.current?.(item.id, `/admin/plugins/campaigns?campaign=${item.campaign_id}`);}}><strong>{item.title}</strong><br/><small>{item.resolved_at?"No longer awaiting review":item.read_at?"Awaiting review":"New · awaiting review"} · {new Date(item.created_at).toLocaleString()}</small></Link>)}<Link href="/admin/plugins/campaigns">Open all ad reviews →</Link></div></details>;
}
