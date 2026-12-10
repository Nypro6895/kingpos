"use client";
import { useState } from "react";
import type { GiftSession } from "@/types/gift-card";
import { getAppLocalHost } from "@/lib/app-local-host";
import { giftCheckoutUrl, GIFT_CHECKOUT_EXPIRED_MESSAGE } from "@/lib/gift-checkout-fallback";
import "./gift-card.css";

/** Opening the hosted checkout never repeats an approval. Its fresh view still
 * requires the owner's explicit confirmation of the current session/total. */
export function GiftCheckoutFallback({session}:{session?:GiftSession}) {
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const href=giftCheckoutUrl(session);
  return <div className="gc gc-checkout-fallback">
    {href?<a className="gc-text-action" href={href} target="_blank" rel="noopener noreferrer" aria-disabled={busy} onClick={async event=>{
      if(busy){event.preventDefault();return;}
      if(!giftCheckoutUrl(session)){event.preventDefault();setError(GIFT_CHECKOUT_EXPIRED_MESSAGE);return;}
      const host=getAppLocalHost();if(!host.isNative)return;
      event.preventDefault();setBusy(true);setError("");
      try{const url=new URL(href);await host.openOnline(url.pathname+url.hash);}
      catch{setError("The online checkout could not open. Scan the salon's gift card QR in your browser.");}
      finally{setBusy(false);}
    }}>{busy?"Opening checkout…":"Open this checkout online"}</a>:<p>{GIFT_CHECKOUT_EXPIRED_MESSAGE}</p>}
    {error?<p role="status">{error}</p>:null}
  </div>;
}
