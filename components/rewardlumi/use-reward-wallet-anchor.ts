"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { rewardWalletNotificationTarget } from "@/lib/reward-wallet-anchor";

/** A fragment only reveals a card already returned for the current account.
 * It never loads a salon, joins a program, or grants access to a balance.
 */
export function useRewardWalletAnchor({ root, salonIds, identity, enabled, path, recordsKey = "" }: {
  root: RefObject<HTMLElement | null>; salonIds: readonly string[];
  identity: string; enabled: boolean; path?: string; recordsKey?: string;
}) {
  const cardsKey = salonIds.join(",");
  const focused = useRef(""), intent = useRef("");
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const returnedCards = new Set(cardsKey ? cardsKey.split(",") : []);
    let frame = 0, active = true;
    const clear = () => node.querySelectorAll('[data-notification-focus="true"]').forEach(row => row.removeAttribute("data-notification-focus"));
    const reveal = () => {
      frame = 0;
      if (!active) return;
      const url = new URL(path ?? location.href, location.origin);
      const target = url.pathname === "/rewards" ? rewardWalletNotificationTarget(url) : null;
      const key = `${identity}:${target?.salonId ?? ""}:${target?.ledgerId ?? ""}`;
      if (intent.current !== key) { clear(); intent.current = key; focused.current = ""; }
      setUnavailable(false);
      if (!enabled || !target || !node.getClientRects().length || node.closest('[inert],[aria-hidden="true"]')) return;
      const card = returnedCards.has(target.salonId) ? node.querySelector<HTMLElement>(`[data-reward-salon="${target.salonId}"]`) : null;
      const row = target.ledgerId ? card?.querySelector<HTMLElement>(`[data-reward-ledger="${target.ledgerId}"]`) : card;
      if (!row) { clear(); focused.current = ""; setUnavailable(true); return; }
      if (focused.current === key) return;
      if (target.ledgerId) {
        for (let ancestor = row.parentElement; ancestor && card?.contains(ancestor); ancestor = ancestor.parentElement) if (ancestor instanceof HTMLDetailsElement) ancestor.open = true;
      } else {
        const details = card?.querySelector<HTMLDetailsElement>("details");
        if (details) details.open = true;
      }
      if (row.closest('[inert],[aria-hidden="true"]') || !row.getClientRects().length) return;
      clear(); row.dataset.notificationFocus = "true";
      row.scrollIntoView({ block: "start", behavior: "auto" }); row.focus({ preventScroll: true });
      focused.current = key;
    };
    const schedule = () => { if (active && !frame) frame = requestAnimationFrame(reveal); };
    const reset = () => { active = false; clear(); focused.current = ""; if (frame) cancelAnimationFrame(frame); frame = 0; };
    window.addEventListener("hashchange", schedule);
    window.addEventListener("reylumi:screen-ready", schedule);
    window.addEventListener("reylumi:experience-reset", reset);
    // The effect reruns when an authoritative wallet reply renders its cards,
    // after the browser's initial fragment lookup may already have failed.
    schedule();
    return () => {
      active = false; if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", schedule);
      window.removeEventListener("reylumi:screen-ready", schedule);
      window.removeEventListener("reylumi:experience-reset", reset);
    };
  }, [root, cardsKey, identity, enabled, path, recordsKey]);
  return unavailable;
}
