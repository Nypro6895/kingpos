"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isReylumiIOSClient } from "./ios-client";
import { useWorkspaceTranslation } from "@/components/workspace-language";

type CampaignBridge = {
  postMessage(command: "available" | "open"): Promise<unknown>;
};
const subscribe = () => () => {};
const nativeClient = () => isReylumiIOSClient(navigator.userAgent);
// Until hydration, never show a purchase control to an unidentified client.
const serverClient = () => true;

function bridge() {
  if (!nativeClient()) return undefined;
  const host = window as unknown as {
    webkit?: { messageHandlers?: { reylumiCampaignWebsite?: CampaignBridge } };
  };
  return host.webkit?.messageHandlers?.reylumiCampaignWebsite;
}

/** StoreKit eligibility stays native. No storefront, salon, session or checkout URL leaves the phone. */
export function useCampaignWebHandoff() {
  const isNative = useSyncExternalStore(subscribe, nativeClient, serverClient);
  const t = useWorkspaceTranslation();
  const [allowed, setAllowed] = useState(false);
  const active = useRef(false);
  const opening = useRef(false);
  useEffect(() => {
    if (!isNative) return;
    active.current = true;
    let revision = 0;
    const clear = () => { revision++; setAllowed(false); };
    const check = async () => {
      clear();
      const request = revision;
      try {
        const available = await bridge()?.postMessage("available");
        if (active.current && revision === request && available === true) setAllowed(true);
      } catch { /* Missing or unavailable StoreKit leaves management controls only. */ }
    };
    const visibility = () => { if (document.hidden) clear(); else void check(); };
    visibility();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("reylumi:background", clear);
    window.addEventListener("reylumi:foreground", check);
    return () => {
      active.current = false;
      revision++;
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("reylumi:background", clear);
      window.removeEventListener("reylumi:foreground", check);
    };
  }, [isNative]);

  const openWebsite = useCallback(() => {
    const handler = bridge();
    if (!allowed || !active.current || opening.current || document.hidden || !handler) return false;
    opening.current = true;
    void (async () => {
      let opened = false;
      try { opened = await handler.postMessage("open") === true; }
      catch { /* Present the same recovery for a failed or stale bridge. */ }
      finally { opening.current = false; }
      if (!opened && active.current && !document.hidden) {
        setAllowed(false);
        window.alert(t("The campaign website could not open. Please reopen Campaigns and try again."));
      }
    })();
    return true;
  }, [allowed, t]);
  return { isNative, canOpenWebsite: isNative && allowed, openWebsite };
}
