import {paymentConfig,paymentStripe} from "./platform-payment";
import "server-only";
import { createHmac,timingSafeEqual } from "node:crypto";
import { advertisingClient } from "@/lib/explore-advertising";
import { REYLUMI_METADATA_BASE } from "@/lib/reylumi-config";
import type { requireCampaignOwner } from "@/lib/owner-campaigns";
import { formatCredits } from "@/lib/campaign-credit-display";
import { runCampaignCreditQueue } from "@/lib/campaign-credit-queue";

// The shared integration settles live purchases only. A dedicated test key
// may exercise an isolated development checkout, never production credits.
function campaignProviderMode(): "live" | "test" | "disabled" {
  if (!/^(sk|rk)_test_/.test(process.env.CAMPAIGN_STRIPE_SECRET_KEY ?? "")) return "live";
  return process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production" ? "disabled" : "test";
}
export function matchesCampaignPaymentMode(livemode: unknown) {
  const mode = campaignProviderMode();
  return mode !== "disabled" && livemode === (mode === "live");
}
// Never start a direct checkout on the strength of the shared webhook's
// configuration. Existing payments can still be reconciled during key rotation.
function dedicatedCampaignReadiness(): boolean | undefined {
  const key = process.env.CAMPAIGN_STRIPE_SECRET_KEY;
  const webhook = process.env.CAMPAIGN_STRIPE_WEBHOOK_SECRET;
  if (!key && !webhook) return undefined;
  return Boolean(key && webhook) && campaignProviderMode() !== "disabled";
}
export async function campaignPaymentReady(){
  const dedicated=dedicatedCampaignReadiness();
  if(dedicated!==undefined)return dedicated;
  const c=await paymentConfig();return c.enabled && c.mode==="live" && Boolean(c.webhookSecret);
}
async function stripe(path:string,form?:URLSearchParams,key?:string):Promise<Record<string,unknown>>{
  if(campaignProviderMode()==="disabled")throw new Error("Campaign payments are unavailable.");
  const secret=process.env.CAMPAIGN_STRIPE_SECRET_KEY;
  if(!secret)return paymentStripe(path,form,key);
  // Keep the card-only Checkout form on the same API contract as platform billing.
  const response=await fetch(`https://api.stripe.com/v1/${path}`,{method:form?"POST":"GET",headers:{
    Authorization:`Bearer ${secret}`,
    ...(path==="checkout/sessions" && form?.has("payment_method_types[0]") ? {"Stripe-Version":"2024-06-20"} : {}),
    ...(form?{"Content-Type":"application/x-www-form-urlencoded"}:{}),...(key?{"Idempotency-Key":key}:{})
  },body:form?.toString(),cache:"no-store",signal:AbortSignal.timeout(20000)});
  const data=await response.json();
  if(!response.ok)throw new Error("Payment needs attention. Please check your card or try again.");
  return data;
}
type CreditOwner = Pick<Awaited<ReturnType<typeof requireCampaignOwner>>, "client" | "salonId" | "userId">;
function checkedCreditSession(session: Record<string, unknown>, orderId: string, cents: number, expectedId?: string) {
  const metadata = session.metadata as Record<string, string> | undefined;
  if (typeof session.id !== "string" || !/^cs_[a-zA-Z0-9_]{1,237}$/.test(session.id) ||
      (expectedId !== undefined && session.id !== expectedId) ||
      session.mode !== "payment" || !matchesCampaignPaymentMode(session.livemode) ||
      !metadata || metadata.campaign_credit_order !== orderId ||
      !Number.isSafeInteger(cents) || cents <= 0 || session.amount_total !== cents || session.currency !== "usd") {
    throw new Error("Credit checkout could not be verified.");
  }
  return { id: session.id, saveCard: metadata.campaign_save_card };
}

// A different checkout, automatic top-up or completed payment must win over
// a delayed cancellation. A concurrent webhook may already have cancelled it.
async function markCreditCheckoutCancelled(owner: CreditOwner, orderId: string, sessionId: string) {
  const scoped = () => owner.client.from("campaign_credit_orders");
  const {data, error} = await scoped().update({status:"cancelled"})
    .eq("id",orderId).eq("owner_id",owner.userId).eq("salon_id",owner.salonId)
    .eq("checkout_session_id",sessionId).eq("automatic",false).eq("status","pending")
    .select("id").maybeSingle();
  if (error) throw new Error("Payment cancellation needs retry.");
  if (data?.id === orderId) return true;
  const current = await scoped().select("status").eq("id",orderId).eq("owner_id",owner.userId)
    .eq("salon_id",owner.salonId).eq("checkout_session_id",sessionId).eq("automatic",false).maybeSingle();
  if (!current.error && current.data?.status === "cancelled") return true;
  if (!current.error && current.data?.status === "paid") return false;
  throw new Error("Payment is still being checked. Please retry shortly.");
}

async function resumeCreditCheckout(owner: CreditOwner, orderId: string, sessionId: string, cents: number, saveCard: boolean) {
  if (!/^cs_[a-zA-Z0-9_]{1,237}$/.test(sessionId)) throw new Error("Credit checkout reference is invalid.");
  const session = await stripe(`checkout/sessions/${sessionId}`);
  const checked = checkedCreditSession(session, orderId, cents, sessionId);
  if (session.status === "expired" && session.payment_status === "unpaid" &&
      await markCreditCheckoutCancelled(owner, orderId, sessionId)) {
    throw new Error("The previous checkout expired. Start a new purchase to continue.");
  }
  if (session.status !== "open" || session.payment_status !== "unpaid") {
    throw new Error("The previous payment is being checked. Refresh your credit balance before trying again.");
  }
  // Old sessions have no consent marker. Do not infer an off-session choice
  // from a new click or ask Stripe to create another checkout for this order.
  if (checked.saveCard !== String(saveCard)) {
    throw new Error("Finish or cancel the earlier checkout with its original save-card choice, or wait for it to expire.");
  }
  const { data, error } = await owner.client.from("campaign_credit_orders").select("id")
    .eq("id",orderId).eq("owner_id",owner.userId).eq("salon_id",owner.salonId).eq("status","pending")
    .eq("automatic",false).eq("checkout_session_id",sessionId).maybeSingle();
  if (error || data?.id !== orderId) throw new Error("Credit checkout changed. Refresh your balance before continuing.");
  return secureCheckoutUrl(session.url);
}

export async function createCreditCheckout(owner:Awaited<ReturnType<typeof requireCampaignOwner>>,credits:number,saveCard:boolean){
  const {client,salonId,userId}=owner;
  const {data:id,error}=await client.rpc("campaign_credit_order",{p_salon:salonId,p_owner:userId,p_amount:credits,p_auto:false});
  if(error||!id)throw new Error(error?.message??"Could not prepare your credit purchase.");
  const {data:order,error:orderError}=await client.from("campaign_credit_orders").select("*").eq("id",id).single();
  if(orderError||order?.id!==id||order.owner_id!==userId||order.salon_id!==salonId||order.automatic!==false||
     order.status!=="pending"||order.credits!==credits||order.amount_cents!==credits)throw new Error("Another credit purchase is waiting. Finish it before starting a new one.");
  if(order.checkout_session_id!=null)return resumeCreditCheckout(owner,id,order.checkout_session_id,order.amount_cents,saveCard);
  const {data:wallet,error:walletError}=await client.from("campaign_wallets").select("stripe_customer,payment_owner").eq("salon_id",salonId).single();
  if(walletError||!wallet)throw new Error("Payment settings could not load.");
  const customer=wallet?.payment_owner===userId?wallet?.stripe_customer:null;
  const form=new URLSearchParams({mode:"payment",success_url:new URL(`/campaigns?payment=received&salon=${encodeURIComponent(owner.salonId)}&credit_session={CHECKOUT_SESSION_ID}`,REYLUMI_METADATA_BASE).href.replace(/%7B/g,"{").replace(/%7D/g,"}"),cancel_url:new URL(`/campaigns?payment=cancelled&salon=${encodeURIComponent(owner.salonId)}&credit_order=${id}`,REYLUMI_METADATA_BASE).href,
    "line_items[0][price_data][currency]":"usd","line_items[0][price_data][unit_amount]":String(order.amount_cents),"line_items[0][price_data][product_data][name]":`${formatCredits(credits)} Reylumi ad credits`,"line_items[0][quantity]":"1",
    "metadata[campaign_credit_order]":String(id),"payment_intent_data[metadata][campaign_credit_order]":String(id),"payment_method_types[0]":"card"});
  if(customer)form.set("customer",customer);else form.set("customer_creation","always");
  form.set("metadata[campaign_save_card]",String(saveCard));
  if(saveCard)form.set("payment_intent_data[setup_future_usage]","off_session");
  const session=await stripe("checkout/sessions",form,`campaign-checkout:${id}`);
  const checked=checkedCreditSession(session,id,order.amount_cents);
  if(session.status!=="open"||session.payment_status!=="unpaid"||checked.saveCard!==String(saveCard))throw new Error("Secure payment could not open.");
  secureCheckoutUrl(session.url);
  const {error:saveSession}=await client.from("campaign_credit_orders").update({checkout_session_id:checked.id})
    .eq("id",id).eq("owner_id",userId).eq("salon_id",salonId).eq("automatic",false)
    .eq("status","pending").is("checkout_session_id",null);
  if(saveSession)throw new Error("Payment could not be prepared. Please retry.");
  // Stripe may replay its original response to a retried POST. Re-read both
  // the current session and its binding before handing the URL to the browser.
  return resumeCreditCheckout(owner,id,checked.id,order.amount_cents,saveCard);
}

export async function confirmCampaignCheckout(owner: Awaited<ReturnType<typeof requireCampaignOwner>>, sessionId: string) {
 if(!/^cs_[a-zA-Z0-9_]+$/.test(sessionId)||sessionId.length>240)throw new Error("Reopen payment methods to check your purchase.");
 const session=await stripe(`checkout/sessions/${sessionId}`), metadata=session.metadata as Record<string,string>|undefined;
 if(session.id!==sessionId||!matchesCampaignPaymentMode(session.livemode)||session.mode!=="payment"||!metadata?.campaign_credit_order)throw new Error("Payment could not be confirmed.");
 const {data,error}=await owner.client.from("campaign_credit_orders").select("id,amount_cents").eq("id",metadata.campaign_credit_order).eq("owner_id",owner.userId).eq("salon_id",owner.salonId).eq("checkout_session_id",sessionId).eq("automatic",false).single();
 if(error||!data)throw new Error("Payment could not be confirmed.");
 checkedCreditSession(session,data.id,data.amount_cents,sessionId);
 if(session.status!=="complete"||session.payment_status!=="paid"||typeof session.payment_intent!=="string")return false;
 await fulfillCreditPayment(session.payment_intent,metadata.campaign_credit_order);return true;
}
export async function cancelCampaignCheckout(owner: CreditOwner,orderId: string) {
 if(!/^[0-9a-f-]{36}$/i.test(orderId))throw new Error("Payment could not be cancelled.");
 const {data,error}=await owner.client.from("campaign_credit_orders").select("checkout_session_id,status,automatic,amount_cents").eq("id",orderId).eq("owner_id",owner.userId).eq("salon_id",owner.salonId).single();
 if(error||!data||data.automatic)throw new Error("Payment could not be cancelled.");
 if(data.status==="paid")return false;
 if(data.status==="cancelled")return true;
 if(data.status!=="pending"||!/^cs_[a-zA-Z0-9_]{1,237}$/.test(data.checkout_session_id??""))throw new Error("Payment is still being checked. Please retry shortly.");
 let session=await stripe(`checkout/sessions/${data.checkout_session_id}`);
 checkedCreditSession(session,orderId,data.amount_cents,data.checkout_session_id);
 if(session.status==="complete")return false;
 if(session.status==="open"&&session.payment_status==="unpaid"){
   session=await stripe(`checkout/sessions/${data.checkout_session_id}/expire`,new URLSearchParams(),`campaign-cancel:${orderId}`);
   checkedCreditSession(session,orderId,data.amount_cents,data.checkout_session_id);
 }
 if(session.status!=="expired"||session.payment_status!=="unpaid")throw new Error("Payment is still being checked. Please retry shortly.");
 return markCreditCheckoutCancelled(owner,orderId,data.checkout_session_id);
}
/** Admin reconciliation only reads a provider payment and replays verified settlement.
 * It never creates or confirms a new charge, including unknown automatic outcomes. */
export async function reconcileCampaignCreditOrder(orderId:string,reference?:string){
 if(!/^[0-9a-f-]{36}$/i.test(orderId))throw new Error("Choose a valid credit order.");
 const client=advertisingClient();
 const {data:order,error}=await client.from("campaign_credit_orders").select("id,status,automatic,checkout_session_id,provider_reference,amount_cents").eq("id",orderId).single();
 if(error||!order)throw new Error("Credit order could not load.");
 let intent=reference?.trim()||order.provider_reference;
 if(intent&&!/^pi_[a-zA-Z0-9]+$/.test(intent))throw new Error("Use the payment reference from your payment provider.");
 if(!intent&&order.checkout_session_id){
  if(!/^cs_[a-zA-Z0-9_]+$/.test(order.checkout_session_id))throw new Error("Credit checkout reference is invalid.");
  const session=await stripe(`checkout/sessions/${order.checkout_session_id}`);
  checkedCreditSession(session,orderId,order.amount_cents,order.checkout_session_id);
  if(session.status!=="complete"||session.payment_status!=="paid"||typeof session.payment_intent!=="string")throw new Error("Payment is not complete. No credits were added.");
  intent=session.payment_intent;
 }
 if(!intent)throw new Error("Check the payment provider and supply its payment reference. No new charge was sent.");
 if(!/^pi_[a-zA-Z0-9]+$/.test(intent))throw new Error("Credit payment reference is invalid.");
 const payment=await stripe(`payment_intents/${intent}`);
 if((payment.metadata as Record<string,string>|undefined)?.campaign_credit_order!==orderId)throw new Error("Payment does not belong to this order.");
 if(payment.id!==intent||!matchesCampaignPaymentMode(payment.livemode))throw new Error("Payment reference could not be verified.");
 if(payment.status==="canceled"){
  if(!order.automatic||(order.provider_reference&&order.provider_reference!==intent))throw new Error("Verified automatic payment reference required.");
  const {data:cancelled,error:cancelError}=await client.rpc("campaign_credit_cancelled",{p_order:orderId,p_reference:intent});
  if(cancelError)throw new Error("Payment cancellation needs reconciliation.");
  return cancelled?"Verified canceled payment. No credits were added and no new charge was created.":"Payment was already recorded. No credits were changed.";
 }
 await fulfillCreditPayment(intent,orderId);
 return "Verified payment and credits synchronized. No new charge was created.";
}
export function verifyCampaignWebhook(payload:string,signature:string){
  const secret=process.env.CAMPAIGN_STRIPE_WEBHOOK_SECRET;if(!secret)return false;
  const parts=signature.split(",");const timestamp=parts.find(v=>v.startsWith("t="))?.slice(2);
  if(!timestamp||!Number.isFinite(Number(timestamp))||Math.abs(Date.now()/1000-Number(timestamp))>300)return false;
  const expected=createHmac("sha256",secret).update(`${timestamp}.${payload}`).digest();
  return parts.filter(v=>v.startsWith("v1=")).some(v=>{const actual=Buffer.from(v.slice(3),"hex");return actual.length===expected.length&&timingSafeEqual(actual,expected);});
}
export async function fulfillCreditPayment(intentId:string,expectedOrderId?:string){
  return recordCreditPayment(intentId,expectedOrderId,stripe);
}
async function recordCreditPayment(intentId:string,expectedOrderId:string|undefined,readProvider:typeof stripe,queueClient?:ReturnType<typeof advertisingClient>,queueDeadline?:number){
  if(!/^pi_[a-zA-Z0-9]+$/.test(intentId))throw new Error("Invalid payment.");
  const intent=await readProvider(`payment_intents/${intentId}`);
  if(intent.id!==intentId||!matchesCampaignPaymentMode(intent.livemode))throw new Error("Payment reference could not be verified.");
  const metadata=intent.metadata as Record<string,string>|undefined;
  if(expectedOrderId&&metadata?.campaign_credit_order!==expectedOrderId)throw new Error("Payment does not belong to this order.");
  if(intent.status!=="succeeded"||intent.currency!=="usd"||!metadata?.campaign_credit_order)throw new Error("Payment is not complete.");
  const client=queueClient??advertisingClient();
  const query=client.rpc("campaign_credit_paid",{p_order:metadata.campaign_credit_order,p_reference:intentId,p_amount:intent.amount_received,p_customer:typeof intent.customer==="string"?intent.customer:null,p_method:intent.setup_future_usage==="off_session"&&typeof intent.payment_method==="string"?intent.payment_method:null});
  const {error}=await (queueClient?query.abortSignal(queueTimeout(queueDeadline!)):query);
  if(error)throw new Error("Credits could not be recorded. Payment will be retried.");
}
export async function processCampaignCreditQueue(){
  const client=advertisingClient();
  let queueConfig:Awaited<ReturnType<typeof paymentConfig>>|undefined;
  return runCampaignCreditQueue({client,paymentReady:async()=>{
    const dedicated=dedicatedCampaignReadiness();
    if(dedicated!==undefined)return dedicated;
    queueConfig=await paymentConfig();
    return queueConfig.enabled&&queueConfig.mode==="live"&&Boolean(queueConfig.webhookSecret);
  },topUp:async(salonId,deadline)=>{
    const timeout=()=>queueTimeout(deadline);
    const queueStripe:typeof stripe=async(path,form,key)=>{
      // Read the config once before this phase. Every provider request and DB
      // write is bounded by the same absolute deadline; no payment promise is
      // left running by a Promise.race after the worker proceeds to settlement.
      const directSecret=process.env.CAMPAIGN_STRIPE_SECRET_KEY;
      const secret=directSecret??queueConfig?.secretKey;
      if(!secret)throw new Error("Campaign payment configuration unavailable.");
      const response=await fetch(`https://api.stripe.com/v1/${path}`,{method:form?"POST":"GET",headers:{Authorization:`Bearer ${secret}`,...(!directSecret?{"Stripe-Version":"2024-06-20"}:{}),...(form?{"Content-Type":"application/x-www-form-urlencoded"}:{}),...(key?{"Idempotency-Key":key}:{})},body:form?.toString(),cache:"no-store",signal:queueTimeout(deadline,20000)});
      if(!response.ok)throw new Error("Campaign payment needs attention.");
      return response.json();
    };
    const {data:wallet,error:walletError}=await client.from("campaign_wallets").select("salon_id,payment_owner,topup_credits,installed,auto_topup_enabled").eq("salon_id",salonId).abortSignal(timeout()).maybeSingle();
    if(walletError)throw new Error("Campaign wallet could not load.");
    if(!wallet?.installed||!wallet.auto_topup_enabled)return;
    const {data:id,error}=await client.rpc("campaign_credit_order",{p_salon:wallet.salon_id,p_owner:wallet.payment_owner,p_amount:wallet.topup_credits,p_auto:true}).abortSignal(timeout());
    if(error)throw new Error("Campaign credit order could not load.");
    if(!id)return;
    const {data:order,error:orderError}=await client.from("campaign_credit_orders").select("*").eq("id",id).abortSignal(timeout()).single();
    if(orderError)throw new Error("Campaign credit order could not load.");
    if(!order?.automatic||order.status==="paid"||order.owner_id!==wallet.payment_owner||(order.status!=="processing"&&order.credits!==wallet.topup_credits))return;
    const {data:claim,error:claimError}=await client.rpc("campaign_credit_claim",{p_order:id}).abortSignal(timeout());
    if(claimError)throw new Error("Campaign payment claim failed.");
    if(!claim)return;
    try{
      // Once a provider reference is known, only read that intent. A pending or
      // unknown result is not proof of failure and must not free the order slot
      // for another charge. The claim RPC also bounds unknown retries to the
      // provider's idempotency retention window and freezes their payload.
      const reference=typeof claim.provider_reference==="string"?claim.provider_reference:null;
      if(reference&&!/^pi_[a-zA-Z0-9]+$/.test(reference))throw new Error("Campaign payment requires reconciliation.");
      const intent=reference?await queueStripe(`payment_intents/${reference}`)
        :await queueStripe("payment_intents",new URLSearchParams({amount:String(claim.amount),currency:"usd",customer:claim.customer,payment_method:claim.method,confirm:"true",off_session:"true","metadata[campaign_credit_order]":String(id)}),`campaign-topup:${id}`);
      if(typeof intent.id!=="string"||!/^pi_[a-zA-Z0-9]+$/.test(intent.id)||(reference&&intent.id!==reference)||!matchesCampaignPaymentMode(intent.livemode))throw new Error("Campaign payment requires reconciliation.");
      if((intent.metadata as Record<string,string>|undefined)?.campaign_credit_order!==String(id))throw new Error("Payment does not belong to this order.");
      const {error:referenceError}=await client.from("campaign_credit_orders").update({provider_reference:intent.id}).eq("id",id).eq("status","processing").abortSignal(timeout());
      if(referenceError)throw new Error("Campaign payment reference needs reconciliation.");
      if(intent.status==="succeeded")await recordCreditPayment(String(intent.id),String(id),queueStripe,client,deadline);
      else if(intent.status==="canceled"){
        const {error:cancelError}=await client.rpc("campaign_credit_cancelled",{p_order:id,p_reference:intent.id}).abortSignal(timeout());
        if(cancelError)throw new Error("Campaign payment cancellation needs reconciliation.");
        throw new Error("Campaign payment was canceled by the payment provider.");
      }else {
        throw new Error("Campaign payment is awaiting confirmation or reconciliation.");
      }
    }catch{
      // Keep any unresolved processing reservation, same request key and owner's
      // preference. Verified fulfillment can still arrive after Pause or a
      // timeout. The queue reports this failure instead of hiding it as done.
      const {error:saveError}=await client.from("campaign_credit_orders").update({error:"Payment needs confirmation or reconciliation. Check its status before starting another purchase."}).eq("id",id).eq("status","processing").abortSignal(timeout());
      if(saveError)throw new Error("Campaign payment outcome needs retry.");
      throw new Error("Campaign payment needs attention.");
    }
  }});
}
function queueTimeout(deadline:number,maximum=10000){
  const remaining=deadline-Date.now();
  if(remaining<=0)throw new Error("Campaign queue deadline reached.");
  return AbortSignal.timeout(Math.min(maximum,remaining));
}

type CampaignOwner = Awaited<ReturnType<typeof requireCampaignOwner>>;
function secureCheckoutUrl(value: unknown) {
 if(typeof value!=="string") throw new Error("Secure payment could not open.");
 const u=new URL(value);if(u.protocol!=="https:"||u.hostname!=="checkout.stripe.com"||u.username||u.password||u.port)throw new Error("Secure payment could not open.");
 return value;
}
export async function createCampaignCardSetup(owner: CampaignOwner) {
 if(!await campaignPaymentReady())throw new Error("Payment methods are not available yet.");
 const {client,salonId,userId}=owner;
 const {data:wallet,error}=await client.from("campaign_wallets").select("stripe_customer,payment_owner,payment_revision").eq("salon_id",salonId).single();
 if(error)throw new Error("Payment settings could not load.");
 let customer=wallet.payment_owner===userId?wallet.stripe_customer:null;
 const setup=crypto.randomUUID();
 if(!customer){const result=await stripe("customers",new URLSearchParams({"metadata[campaign_owner]":userId}),`campaign-customer:${salonId}:${userId}`);customer=result.id;}
 if(typeof customer!=="string"||!/^cus_[a-zA-Z0-9]+$/.test(customer))throw new Error("Your card could not be prepared.");
 const {error:recordError}=await client.from("campaign_card_setups").insert({id:setup,salon_id:salonId,owner_id:userId,payment_revision:wallet.payment_revision});
 if(recordError)throw new Error("Your card could not be prepared.");
 const form=new URLSearchParams({mode:"setup",customer,"payment_method_types[0]":"card",
 success_url:new URL(`/campaigns?salon=${encodeURIComponent(salonId)}&card_session={CHECKOUT_SESSION_ID}`,REYLUMI_METADATA_BASE).href.replace(/%7B/g,"{").replace(/%7D/g,"}"),
 cancel_url:new URL(`/campaigns?card=cancelled&salon=${encodeURIComponent(salonId)}`, REYLUMI_METADATA_BASE).href,
 "metadata[campaign_card_setup]":setup,"metadata[campaign_salon]":salonId,"metadata[campaign_owner]":userId,
 "setup_intent_data[metadata][campaign_card_setup]":setup});
 return secureCheckoutUrl((await stripe("checkout/sessions",form,`campaign-card:${setup}`)).url);
}
export async function finishCampaignCardSetup(owner: CampaignOwner,sessionId:string) {
 if(!/^cs_[a-zA-Z0-9_]+$/.test(sessionId)||sessionId.length>240)throw new Error("Reopen payment methods to check your card.");
 const session=await stripe(`checkout/sessions/${sessionId}`);
 if(session.id!==sessionId||!matchesCampaignPaymentMode(session.livemode))throw new Error("Your card setup is not complete.");
 const metadata=session.metadata as Record<string,string>|undefined;
 if(session.mode!=="setup"||session.status!=="complete"||metadata?.campaign_owner!==owner.userId||metadata?.campaign_salon!==owner.salonId||!metadata?.campaign_card_setup)throw new Error("Your card setup is not complete.");
 if(typeof session.setup_intent!=="string"||!/^seti_[a-zA-Z0-9]+$/.test(session.setup_intent))throw new Error("Your card setup is not complete.");
 const intent=await stripe(`setup_intents/${session.setup_intent}`);
 if(intent.id!==session.setup_intent||!matchesCampaignPaymentMode(intent.livemode))throw new Error("Your card setup is not complete.");
 if(intent.status!=="succeeded"||intent.customer!==session.customer||typeof intent.customer!=="string"||typeof intent.payment_method!=="string")throw new Error("Your card setup is not complete.");
 const {error}=await owner.client.rpc("campaign_save_card",{p_setup:metadata.campaign_card_setup,p_owner:owner.userId,p_customer:intent.customer,p_method:intent.payment_method});
 if(error)throw new Error("Your card could not be saved. Please retry.");
}
/** Verified provider callbacks work even when Safari and the native app have separate login cookies. */
export async function fulfillCampaignCardSetup(sessionId: string) {
 if(!/^cs_[a-zA-Z0-9_]+$/.test(sessionId)||sessionId.length>240)throw new Error("Invalid card setup.");
 const session=await stripe(`checkout/sessions/${sessionId}`);
 if(session.id!==sessionId||!matchesCampaignPaymentMode(session.livemode))throw new Error("Invalid card setup.");
 const metadata=session.metadata as Record<string,string>|undefined;
 if(!metadata?.campaign_card_setup||!metadata.campaign_owner||!metadata.campaign_salon)throw new Error("Invalid card setup.");
 const client=advertisingClient();
 const {data:setup,error}=await client.from("campaign_card_setups").select("owner_id,salon_id,status,payment_revision").eq("id",metadata.campaign_card_setup).single();
 if(error||!setup||setup.owner_id!==metadata.campaign_owner||setup.salon_id!==metadata.campaign_salon)throw new Error("Invalid card setup.");
 if(setup.status!=="pending")return;
 const {data:wallet,error:walletError}=await client.from("campaign_wallets").select("payment_revision").eq("salon_id",setup.salon_id).single();
 if(walletError)throw new Error("Card setup needs retry.");
 // An obsolete setup is acknowledged, without replacing a newer payment choice.
 if(wallet.payment_revision!==setup.payment_revision)return;
 await finishCampaignCardSetup({client,salonId:setup.salon_id,userId:setup.owner_id} as CampaignOwner,sessionId);
}
export async function getCampaignCardSummary(owner: CampaignOwner) {
 const {data,error}=await owner.client.from("campaign_wallets").select("stripe_payment_method,payment_owner").eq("salon_id",owner.salonId).single();
 if(error)throw new Error("Payment methods could not load.");
 if(!data.stripe_payment_method||data.payment_owner!==owner.userId)return null;
 if(!/^pm_[a-zA-Z0-9]+$/.test(data.stripe_payment_method))throw new Error("Update your payment method.");
 const method=await stripe(`payment_methods/${data.stripe_payment_method}`);
 const card=method.card as {brand?:string;last4?:string;exp_month?:number;exp_year?:number}|undefined;
 return card?{brand:card.brand??"Card",last4:card.last4??"",expMonth:card.exp_month,expYear:card.exp_year}:null;
}

export async function expireCreditCheckout(orderId:string,sessionId:string){
 if(!/^[0-9a-f-]{36}$/i.test(orderId)||!/^cs_[a-zA-Z0-9_]+$/.test(sessionId)||sessionId.length>240)return;
 const {error}=await advertisingClient().from("campaign_credit_orders").update({status:"cancelled"})
   .eq("id",orderId).eq("checkout_session_id",sessionId).eq("automatic",false).eq("status","pending");
 // A replay after a successful update affects zero rows and remains safe.
 // A database error must propagate to both webhooks so Stripe can retry.
 if(error)throw new Error("Expired credit checkout could not be recorded.");
}
