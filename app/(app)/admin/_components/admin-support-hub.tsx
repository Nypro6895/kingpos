"use client";
import { useTransientOverlay } from "@/components/overlay-dismissal";
import { useOverlayViewport } from "@/components/use-overlay-viewport";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AdminIcon } from "./admin-icon";
import { ActionFeedback } from "@/components/action-feedback";
import { AdminConversationChat } from "./admin-conversation-chat";
import type { SupportConversation } from "@/lib/support-cases";
import { ADMIN_SUPPORT_OPEN } from "@/lib/admin-support-client";
import { canPollAdmin, scheduleAdminPoll, SUPPORT_ROUTE_REFRESH } from "../inbox/inbox-refresh";

type Activity = { id: string; report_id: string | null; kind: string; title: string; href: string; created_at: string; can_chat: boolean; unread: boolean };
type Feed = { items: Activity[]; unread_count: number };
type PollReason = "timer" | "resume" | "check" | "write" | "retry";

export function AdminSupportHub({ canReadReports }: { canReadReports: boolean }) {
  const router = useRouter();
  const routerRef = useRef(router);
  useEffect(() => { routerRef.current = router; }, [router]);
  const [feed, setFeed] = useState<Feed>({ items: [], unread_count: 0 });
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  useTransientOverlay(() => setNotificationsOpen(false), notificationsOpen);
  const [reportId, setReportId] = useState<string | null>(null);
  const [conversation, setConversation] = useState<SupportConversation | null>(null);
  const [error, setError] = useState("");
  const [chatError, setChatError] = useState("");
  const deferredRefresh = useRef(false);
  const [incoming, setIncoming] = useState<Activity | null>(null);
  const [minimized,setMinimized]=useState(false);
  const chatRef = useRef<HTMLElement>(null);
  useOverlayViewport(chatRef, Boolean(reportId), "panel", 12);
  const [marking,setMarking]=useState(0);
  const cache=useRef(new Map<string,{data:SupportConversation;etag:string;at:number}>());
  const requests=useRef(new Map<string,Promise<void>>());
  const current = useRef<string | null>(null), draft = useRef(false), seen = useRef<Set<string> | null>(null);
  const feedRequest = useRef<AbortController | null>(null);
  const invalidated = useRef(false), lastRead = useRef(0);
  const active = useRef(false), chatVersion = useRef(0);
  const draftChanged = useCallback((value: boolean) => {
    draft.current = value;
    if (chatRef.current) chatRef.current.dataset.adminDraft = String(value);
  }, []);
  const loadConversation = useCallback(async (id: string, afterSend = false) => {
    const pending = requests.current.get(id);
    if (pending) {
      if (!afterSend) return pending;
      // A read started before the send may still have the old conversation.
      await pending;
      if (!active.current || current.current !== id) return;
      if (requests.current.has(id)) return requests.current.get(id)!;
    }
    const version = chatVersion.current;
    const task=(async()=>{
      try {
        const stored=cache.current.get(id), headers:Record<string,string>={};
        if(stored&&Date.now()-stored.at<480000)headers["If-None-Match"]=stored.etag;
        const response=await fetch(`/admin/api/support-conversation?case=${id}`,{cache:"no-store",headers,signal:AbortSignal.timeout(10000)});
        if (!active.current || version !== chatVersion.current) return;
        if(response.status===304){if(current.current===id)setChatError("");return;}
        if (response.redirected || [401, 403, 404].includes(response.status)) {
          cache.current.delete(id);
          if (current.current === id) { draftChanged(false); setConversation(null); }
          throw Error("Conversation unavailable or access denied.");
        }
        const data=await response.json();
        if (!active.current || version !== chatVersion.current) return;
        if(!response.ok)throw Error(data.error||"Conversation unavailable.");
        cache.current.set(id,{data,etag:response.headers.get("etag")||"",at:Date.now()});
        if(cache.current.size>10)cache.current.delete(cache.current.keys().next().value!);
        if(current.current===id){setConversation(data);setChatError("");}
      }catch(error){if(active.current && version===chatVersion.current && current.current===id)setChatError(error instanceof Error?error.message:"Could not load conversation.");}
    })();
    requests.current.set(id,task);
    try{await task;}finally{requests.current.delete(id);}
  }, [draftChanged]);
  const open = useCallback((id: string, automatic = false) => {
    if (id !== current.current && draft.current) {
      if (automatic || !window.confirm("Discard the unsent reply and open another conversation?")) return;
    }
    if (id !== current.current) {
      const stored = cache.current.get(id);
      // Attachment URLs expire after ten minutes; never reopen an older snapshot.
      setConversation(stored && Date.now() - stored.at < 480000 ? stored.data : null);
      draftChanged(false);
    }
    current.current = id; setReportId(id); setMinimized(false); setChatError(""); setNotificationsOpen(false); setIncoming(null); void loadConversation(id);
  }, [loadConversation, draftChanged]);
  const refresh = useCallback(async function readFeed(reason: PollReason = "check") {
    if (!active.current || !canPollAdmin()) return;
    if (feedRequest.current) {
      if (reason === "write") invalidated.current = true;
      return;
    }
    // Focus and bell events frequently arrive together. The fixed five-second poll never waits for this guard.
    if (reason === "check" && Date.now() - lastRead.current < 1000) return;
    const controller = new AbortController();
    feedRequest.current = controller;
    invalidated.current = false;
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch("/admin/api/support-activity", { cache: "no-store", signal: controller.signal });
      if (feedRequest.current !== controller) return;
      if (response.redirected || [401, 403, 404].includes(response.status)) {
        chatVersion.current++;
        cache.current.clear();
        draftChanged(false);
        if (current.current) setChatError("Conversation unavailable. Check your admin access.");
        setConversation(null);
        setFeed({ items: [], unread_count: 0 });
        setIncoming(null);
        throw Error("Team notifications unavailable. Check your admin access.");
      }
      const data: Feed & { error?: string } = await response.json();
      if (feedRequest.current !== controller || invalidated.current || !canPollAdmin()) return;
      if (!response.ok || !Array.isArray(data.items)) throw Error(data.error || "Team notifications unavailable.");
      lastRead.current = Date.now();
      setFeed(data); setError("");
      const fresh = seen.current ? data.items.filter(item => !seen.current!.has(item.id)) : [];
      seen.current = new Set(data.items.map(item => item.id));
      const reply = fresh.find(item => item.can_chat && item.report_id && ["user_reply", "user_attachment"].includes(item.kind));
      const isEditing = draft.current || Boolean(document.querySelector('[data-admin-draft="true"], textarea:focus, input:focus, select:focus'));
      if (reply || deferredRefresh.current) {
        deferredRefresh.current = isEditing;
        if (!isEditing) {
          window.dispatchEvent(new Event(SUPPORT_ROUTE_REFRESH));
          routerRef.current.refresh();
        }
      }
      if (reply?.report_id) {
        if (!current.current && !isEditing) open(reply.report_id, true);
        else if (current.current !== reply.report_id) setIncoming(reply);
      }
      // A send/upload and an explicit open already fetch their own conversation.
      // Keep live customer replies and revalidate active chats even when only another thread changed.
      const id = current.current;
      if (id && (reply?.report_id === id || ((reason === "timer" || reason === "resume") &&
          !chatRef.current?.classList.contains("is-minimized")))) void loadConversation(id);
    } catch (error) {
      if (feedRequest.current === controller) setError(error instanceof Error ? error.message : "Team notifications unavailable.");
    } finally {
      window.clearTimeout(timeout);
      if (feedRequest.current === controller) {
        feedRequest.current = null;
        if (invalidated.current) void readFeed("write");
      }
    }
  }, [loadConversation, open, draftChanged]);

  useEffect(() => {
    active.current = true;
    const requested = (event: Event) => { const id = (event as CustomEvent<string>).detail; if (/^[0-9a-f-]{36}$/i.test(id)) open(id); };
    const stop = scheduleAdminPoll(5000, () => void refresh("timer"), {
      resume: () => void refresh("resume"),
      pause: () => {
        feedRequest.current?.abort();
        feedRequest.current = null;
      },
    });
    const focus = () => { void refresh(); };
    window.addEventListener(ADMIN_SUPPORT_OPEN, requested);
    window.addEventListener("focus", focus);
    return () => {
      active.current = false;
      stop();
      window.removeEventListener(ADMIN_SUPPORT_OPEN, requested);
      window.removeEventListener("focus", focus);
    };
  }, [open, refresh]);
  async function mark(ids: string[]) {
    if (!ids.length) return;
    setMarking(count=>count+1);
    try {
      const response = await fetch("/admin/api/support-activity", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) });
      if (!response.ok) throw Error("Could not mark notifications read.");
      void refresh("write");
    } catch { setError("Could not mark notifications read. Please retry."); }
    finally { setMarking(count=>Math.max(0,count-1)); }
  }
  function choose(item: Activity) { if (item.unread) void mark([item.id]); if (item.can_chat && item.report_id) open(item.report_id); else setNotificationsOpen(false); }
  const close = () => { if (draft.current && !window.confirm("Discard the unsent reply?")) return; current.current = null; draft.current = false; setReportId(null); setConversation(null); };
  return <div className="admin-support-hub">
    <button type="button" aria-label="Team notifications" aria-expanded={notificationsOpen} className="dashboard-icon-button admin-team-bell" onClick={() => { if (!notificationsOpen) void refresh(); setNotificationsOpen(value => !value); }}><AdminIcon name="notifications" size={20} />{feed.unread_count > 0 && <span className="admin-team-count">{feed.unread_count > 99 ? "99+" : feed.unread_count}</span>}</button>
    {notificationsOpen && <section className="admin-team-feed" aria-label="Team notifications"><header><strong>Team notifications</strong><button type="button" aria-label="Close team notifications" onClick={() => setNotificationsOpen(false)}>×</button></header><p className="admin-team-hint">New requests, replies and evidence · refreshes every 5 seconds</p>{error && <p role="alert">{error} <button type="button" onClick={() => void refresh("retry")}>Retry</button></p>}<div className="admin-team-events">{feed.items.map(item => item.can_chat ? <button type="button" key={item.id} className={item.unread ? "is-unread" : ""} onClick={() => choose(item)}><strong>{item.title}</strong><small>{new Date(item.created_at).toLocaleString()}</small></button> : <Link key={item.id} className={item.unread ? "is-unread" : ""} href={item.href} prefetch={false} onClick={() => choose(item)}><strong>{item.title}</strong><small>{new Date(item.created_at).toLocaleString()}</small></Link>)}{!feed.items.length && <p>No team notifications.</p>}</div><footer><button type="button" disabled={marking>0} aria-busy={marking>0} onClick={() => void mark(feed.items.filter(item => item.unread).map(item => item.id))}><ActionFeedback pending={marking>0} pendingLabel="Marking as read…">Mark shown as read</ActionFeedback></button>{canReadReports && <Link href="/admin/reports">All support cases</Link>}</footer></section>}
    {incoming && <div role="status" className="admin-support-incoming"><strong>{incoming.title}</strong><button type="button" onClick={() => choose(incoming)}>Open conversation</button><button type="button" aria-label="Dismiss new reply" onClick={() => setIncoming(null)}>×</button></div>}
    {reportId && <aside ref={chatRef} role="dialog" aria-label="Reporter conversation" className={`admin-support-chat ${minimized?"is-minimized":""}`}><header><strong>Support conversation</strong><button type="button" aria-label={minimized?"Restore conversation":"Minimize conversation"} onClick={()=>{if(minimized) void loadConversation(reportId); setMinimized(v=>!v);}}>{minimized?"□":"−"}</button><button type="button" aria-label="Close conversation" onClick={close}>×</button></header><div className="admin-support-chat-body">{chatError && <p role="alert">{chatError} <button type="button" onClick={() => void loadConversation(reportId)}>Retry</button></p>}{conversation ? <AdminConversationChat key={reportId} conversation={conversation} onRefresh={async()=>{await loadConversation(reportId,true);void refresh("write");}} onDraftChange={draftChanged} /> : !chatError && <p role="status">Loading conversation…</p>}</div><footer><Link href={conversation?.review?.kind === "claim" ? `/admin/claims?status=all&case=${encodeURIComponent(conversation.review.id)}` : `/admin/reports/${reportId}`}>Open case in Platform Admin</Link></footer></aside>}
  </div>;
}
