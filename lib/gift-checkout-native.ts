import type { AppLocalHost } from "./app-local-host";
import type { AppLocalHttpResponse } from "./app-local-http-client";
import { readGiftApprovalQuote } from "./gift-approval";
import { giftCheckoutPath, giftCheckoutUrl, GIFT_CHECKOUT_COMPATIBILITY_MESSAGE, GIFT_CHECKOUT_EXPIRED_MESSAGE } from "./gift-checkout-fallback";
import type { GiftSession } from "@/types/gift-card";

/** A new adapter can rescue an older quote-less caller before attempting its
 * unsupported confirmation. Existing installed adapters still need an update;
 * their recovery remains the salon's same checkout QR or presentation code. */
export async function handoffLegacyGiftCheckout(host:AppLocalHost,input:Record<string,unknown>,scope:string,currentScope:()=>string|undefined,signal?:AbortSignal|null):Promise<AppLocalHttpResponse|null> {
  const args=input.args&&typeof input.args==="object"&&!Array.isArray(input.args)?input.args as Record<string,unknown>:{};
  const wallet=input.scope==="wallet"&&input.op==="approve",visit=input.scope==="personal"&&input.op==="gift-approve";
  if(!wallet&&!visit||readGiftApprovalQuote(args))return null;
  const unavailable=():AppLocalHttpResponse=>({status:400,body:JSON.stringify({error:GIFT_CHECKOUT_EXPIRED_MESSAGE,code:"gift_checkout_unavailable"}),headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
  const check=()=>{if(signal?.aborted)throw signal.reason??new DOMException("Cancelled","AbortError");if(scope!==currentScope())throw new Error("Your account has changed. Please reopen this page.");};
  check();
  if(wallet&&!giftCheckoutPath(args.mobile)||visit&&(typeof args.visitId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(args.visitId)))return unavailable();
  // Both operations are existing read-only branches, under the same native
  // scope/cookies. No approval/card operation or automatic command retry occurs.
  const read=await host.command<AppLocalHttpResponse>(wallet?"http.benefits.gift-cards":"http.benefits.rewards",{input:wallet
    ?{scope:"public",op:"mobile",token:args.mobile,args:{}}
    :{scope:"personal",op:"gift-load",args:{visitId:args.visitId}}},{scope});
  check();if(read.status!==200)return unavailable();
  let session:GiftSession|undefined;try{session=JSON.parse(read.body)?.session;}catch{return unavailable();}
  const href=giftCheckoutUrl(session);if(!href)return unavailable();
  const url=new URL(href);check();await host.openOnline(url.pathname+url.hash);check();
  return {status:409,body:JSON.stringify({error:GIFT_CHECKOUT_COMPATIBILITY_MESSAGE,code:"gift_checkout_online_required",checkoutUrl:href}),headers:{"Content-Type":"application/json","Cache-Control":"no-store","Referrer-Policy":"no-referrer"}};
}
