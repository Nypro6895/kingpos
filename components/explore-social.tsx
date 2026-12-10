"use client";
import { useTransientOverlay } from "@/components/overlay-dismissal";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { AuthIntentPrompt } from "@/components/auth-intent-prompt";
import { ReylumiIcon } from "@/components/reylumi-icons";
import { WorkspaceText } from "@/components/workspace-language";
import { ActionFeedback } from "@/components/action-feedback";
import { ExploreBookButton } from "@/components/explore-account-actions";
import { PostActions } from "@/app/salon-profile/post-actions";
import { SavePostButton } from "@/app/saved-post/save-post-button";
import { setExploreSalonPreferenceAction } from "@/app/explore/social-actions";
import { EMPTY_SALON_SOCIAL, isSalonId, type ExploreSocialSalon, type SalonSocialField, type SalonSocialState } from "@/lib/explore-social";
import type { AccountSavedPostStateTarget } from "@/types/saved-post";
import type { PostCommentTarget } from "@/types/post-comments";
import styles from "./explore-social.module.css";
import { sharePostLink } from "@/lib/post-share";
import { SALON_FOLLOW_CHANGED, publishSalonFollowChange, salonFollowChange } from "@/lib/salon-follow-state";

const socialFields: SalonSocialField[] = ["following", "loved", "saved", "hidden"];

type SocialContext = { states: Record<string, SalonSocialState>; busy: Set<string>; register: (id: string) => void; change: (id: string, field: SalonSocialField, active: boolean) => Promise<void>; authenticated: boolean; viewerId: string | null };
const Context = createContext<SocialContext | null>(null);
export function ExploreSocialProvider({ viewerId, children }: { viewerId: string | null; children: ReactNode }) {
  return <SocialProvider key={viewerId ?? "guest"} viewerId={viewerId}>{children}</SocialProvider>;
}
function SocialProvider({ viewerId, children }: { viewerId: string | null; children: ReactNode }) {
  const [states, setStates] = useState<Record<string, SalonSocialState>>({});
  const [busy, setBusy] = useState(new Set<string>());
  const [message, setMessage] = useState("");
  const [undo, setUndo] = useState<string | null>(null);
  const [prompt, setPrompt] = useState(false);
  useTransientOverlay(() => setPrompt(false), prompt);
  const registered = useRef(new Set<string>()), pending = useRef(new Set<string>()), locks = useRef(new Set<string>());
  const revisions = useRef(new Map<string, Partial<Record<SalonSocialField, number>>>());
  const readEpoch = useRef(0), requests = useRef(new Set<AbortController>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null), alive = useRef(true);
  const flush = useRef<() => void>(() => {});
  const cancelReads = useCallback(() => {
    readEpoch.current++;
    requests.current.forEach(request => request.abort()); requests.current.clear();
  }, []);
  const markField = useCallback((id: string, field: SalonSocialField) => {
    const previous = revisions.current.get(id) ?? {};
    revisions.current.set(id, { ...previous, [field]: (previous[field] ?? 0) + 1 });
  }, []);
  useEffect(() => {
    const followed = (event: Event) => {
      const value = salonFollowChange(event, viewerId);
      if (!value) return;
      markField(value.salonId, "following");
      setStates(current => ({ ...current, [value.salonId]: { ...(current[value.salonId] ?? EMPTY_SALON_SOCIAL), following: value.following } }));
    };
    window.addEventListener(SALON_FOLLOW_CHANGED, followed);
    return () => window.removeEventListener(SALON_FOLLOW_CHANGED, followed);
  }, [viewerId, markField]);
  useEffect(() => {
    alive.current = true;
    const refresh = () => {
      if (!viewerId || document.visibilityState === "hidden") return;
      cancelReads();
      registered.current.forEach(id => pending.current.add(id));
      if (timer.current) clearTimeout(timer.current);
      timer.current = pending.current.size ? setTimeout(() => flush.current(), 30) : null;
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    refresh();
    const frame = !viewerId ? requestAnimationFrame(() => { try { const ids: unknown = JSON.parse(localStorage.getItem("reylumi-hidden-salons:guest") ?? "[]"); if (Array.isArray(ids)) setStates(Object.fromEntries(ids.filter(isSalonId).map(id => [id, { ...EMPTY_SALON_SOCIAL, hidden: true }]))); } catch {} }) : null;
    return () => { alive.current = false; cancelReads(); if (timer.current) clearTimeout(timer.current); timer.current = null; if (frame !== null) cancelAnimationFrame(frame); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, [viewerId, cancelReads]);
  const register = useCallback((id: string) => {
    if (!viewerId || !isSalonId(id) || registered.current.has(id)) return;
    registered.current.add(id); pending.current.add(id);
    if (!timer.current) timer.current = setTimeout(() => flush.current(), 30);
  }, [viewerId]);
  useEffect(() => {
    flush.current = () => {
      timer.current = null;
      const ids = [...pending.current].slice(0, 60); ids.forEach(id => pending.current.delete(id));
      if (!ids.length) return;
      const epoch = readEpoch.current, before = new Map(ids.map(id => [id, { ...revisions.current.get(id) }]));
      const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 12000);
      requests.current.add(controller);
      void fetch(`/api/explore/salon-social?ids=${ids.join(",")}`, { cache: "no-store", signal: controller.signal }).then(async response => {
        const result = await response.json(); if (!response.ok) throw Error(result.error);
        if (alive.current && epoch === readEpoch.current) setStates(current => {
          const next = { ...current };
          for (const [id, remote] of Object.entries(result.states as Record<string, SalonSocialState>)) {
            if (!before.has(id)) continue;
            const accepted = { ...remote };
            for (const field of socialFields) if ((revisions.current.get(id)?.[field] ?? 0) !== (before.get(id)?.[field] ?? 0)) accepted[field] = current[id]?.[field] ?? EMPTY_SALON_SOCIAL[field];
            next[id] = accepted;
          }
          return next;
        });
      }).catch(() => { if (alive.current && epoch === readEpoch.current) { ids.forEach(id => registered.current.delete(id)); setMessage("Preferences could not be loaded. Try the action again."); } }).finally(() => { clearTimeout(timeout); requests.current.delete(controller); });
      if (pending.current.size) timer.current = setTimeout(() => flush.current(), 30);
    };
  }, []);
  async function change(id: string, field: SalonSocialField, active: boolean) {
    if (!isSalonId(id) || locks.current.has(id)) return;
    if (!viewerId && field !== "hidden") { setPrompt(true); return; }
    if (viewerId && !states[id]) { registered.current.delete(id); register(id); setMessage("Preferences could not be loaded. Try the action again."); return; }
    locks.current.add(id); setBusy(new Set(locks.current)); setMessage("");
    try {
      if (viewerId) { const result = await setExploreSalonPreferenceAction(id, field, active); if (result.error) throw Error(result.error); }
      if (!alive.current) return;
      if (viewerId && field === "following") publishSalonFollowChange({ viewerId, salonId: id, following: active });
      else markField(id, field);
      setStates(current => {
        const next = { ...current, [id]: { ...(current[id] ?? EMPTY_SALON_SOCIAL), [field]: active } };
        if (!viewerId) { try { localStorage.setItem("reylumi-hidden-salons:guest", JSON.stringify(Object.keys(next).filter(key => next[key].hidden))); } catch {} }
        return next;
      });
      if (field === "hidden") { setUndo(active ? id : null); setMessage(active ? "Salon hidden from your Explore." : "Salon is visible again."); }
      if (field === "saved") setMessage(active ? "Salon saved to your favorites." : "Salon removed from saved places.");
    } catch (error) { if (alive.current) setMessage(error instanceof Error ? error.message : "Please try again."); }
    finally { locks.current.delete(id); if (alive.current) setBusy(new Set(locks.current)); }
  }
  return <Context.Provider value={{ states, busy, register, change, authenticated: Boolean(viewerId), viewerId }}>
    {children}
    {message || (undo && busy.has(undo)) ? <div role="status" className={styles.notice}><WorkspaceText text={message} />{undo ? <button type="button" disabled={busy.has(undo)} aria-busy={busy.has(undo)} onClick={() => void change(undo, "hidden", false)}><ActionFeedback pending={busy.has(undo)} pendingLabel="Updating…"><WorkspaceText text="Undo" /></ActionFeedback></button> : null}<button type="button" aria-label="Dismiss" onClick={() => setMessage("")}>×</button></div> : null}
    {prompt ? <AuthIntentPrompt kicker="Your salons" title="Keep your favorites together" onClose={() => setPrompt(false)}><WorkspaceText text="Sign in to love, follow or save this salon." /></AuthIntentPrompt> : null}
  </Context.Provider>;
}
export function useExploreSocial() {
  const context = useContext(Context);
  return { states: context?.states ?? {} };
}
export function useSalonSocial(id?: string) {
  const context = useContext(Context), register = context?.register;
  useEffect(() => { if (id) register?.(id); }, [id, register]);
  return { state: id ? context?.states[id] ?? EMPTY_SALON_SOCIAL : EMPTY_SALON_SOCIAL, busy: Boolean(id && context?.busy.has(id)), change: context?.change, authenticated: context?.authenticated ?? false, viewerId: context?.viewerId ?? null };
}
export function ExploreSalonFollow({ salon }: { salon: ExploreSocialSalon }) {
  const social = useSalonSocial(salon.id);
  if (!isSalonId(salon.id)) return null;
  return <button type="button" className={styles.follow} disabled={social.busy} aria-pressed={social.state.following} aria-label={`${social.state.following ? "Unfollow" : "Follow"} ${salon.name}`} onClick={() => void social.change?.(salon.id, "following", !social.state.following)}><WorkspaceText text={social.state.following ? "Following" : "Follow"} /></button>;
}
export function ExploreSalonMenu({ salon, target, onHidden }: { salon: ExploreSocialSalon; target?: PostCommentTarget; onHidden?: () => void }) {
  const social = useSalonSocial(salon.id), [message, setMessage] = useState("");
  const href = salon.href ?? `/explore/salons/${salon.id}`;
  const copy = async () => { try { await navigator.clipboard.writeText(new URL(href, window.location.origin).href); setMessage("Link copied."); } catch { setMessage("Could not copy the link. Please try again."); } };
  const directions = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent([salon.name, salon.address, salon.city, salon.state].filter(Boolean).join(", "))}`;
  return <><PostActions plain salon={salon} target={target} viewerId={social.viewerId} onHidden={onHidden} extraActions={[
    ...(isSalonId(salon.id) ? [{ label: social.state.following ? "Unfollow salon" : "Follow salon", action: () => social.change?.(salon.id, "following", !social.state.following), icon: <ReylumiIcon name="user-plus" /> }] : []),
    ...(isSalonId(salon.id) ? [{ label: social.state.saved ? "Unsave salon" : "Save salon", action: () => social.change?.(salon.id, "saved", !social.state.saved), icon: <ReylumiIcon name="bookmark" /> }] : []),
    { label: "Copy profile link", action: copy, icon: <ReylumiIcon name="link" /> },
    { label: "Get directions", action: () => { window.open(directions, "_blank", "noopener,noreferrer"); }, icon: <ReylumiIcon name="map-pin" /> },
    ...(isSalonId(salon.id) ? [{ label: "Hide this salon", action: () => social.change?.(salon.id, "hidden", true), icon: <ReylumiIcon name="eye-off" /> }] : []),
  ]}/>{message ? <span role="status" className={styles.menuMessage} onClick={() => setMessage("")}><WorkspaceText text={message} /></span> : null}</>;
}
export function ExploreSocialActions({ salon, href, target, onComment, commentCount = 0 }: { salon?: ExploreSocialSalon | null; href: string; target?: AccountSavedPostStateTarget | null; onComment?: () => void; commentCount?: number }) {
  const social = useSalonSocial(salon?.id), [message, setMessage] = useState("");
  const [manualUrl, setManualUrl] = useState("");
  async function share() {
    setMessage(""); setManualUrl("");
    try {
      const result = await sharePostLink(href, salon?.name ?? "Reylumi");
      if (result.status === "copied") setMessage("Link copied.");
      if (result.status === "manual") setManualUrl(result.url);
    }
    catch (error) { if (!(error instanceof Error && error.name === "AbortError")) setMessage("Could not share this link. Please try again."); }
  }
  return <><div className={styles.actions} data-social-actions>
    {target ? <SavePostButton target={target} initialSaved={target.saved} saveCount={target.saveCount} isAuthenticated={social.authenticated} size="toolbar" showTooltip={false} /> : salon ? <button type="button" aria-label={`Love ${salon.name}`} aria-pressed={social.state.loved} disabled={social.busy} onClick={() => void social.change?.(salon.id, "loved", !social.state.loved)}><ReylumiIcon name="heart" fill={social.state.loved ? "currentColor" : "none"}/><WorkspaceText text="Love" /></button> : null}
    {onComment ? <button type="button" aria-label="Comment" onClick={onComment}><ReylumiIcon name="message"/><WorkspaceText text="Comment" />{commentCount > 0 ? <span data-post-action-count className={styles.count}>{commentCount}</span> : null}</button> : !target && salon?.href?.startsWith('/explore/salons/') ? <Link prefetch={false} href={`${salon.href.split('#')[0]}#customer-experiences`} aria-label="Customer experiences"><ReylumiIcon name="message"/><WorkspaceText text="Experiences" /></Link> : null}
    <button type="button" onClick={() => void share()} aria-label="Share"><ReylumiIcon name="share"/><WorkspaceText text="Share" /></button>
    {salon ? <ExploreBookButton href={salon.bookingHref} name={salon.name} contactHref={salon.href ?? href} phoneHref={salon.phone ? `tel:${salon.phone}` : null} /> : null}
  </div>{message ? <p role="status" className={styles.feedback}><WorkspaceText text={message}/></p> : null}
  {manualUrl ? <label className={styles.feedback}><WorkspaceText text="Copy link" /><input className="w-full rounded border p-2" readOnly value={manualUrl} onFocus={event => event.currentTarget.select()} /></label> : null}</>;
}
