import {timingSafeEqual} from 'node:crypto';
import {marketServiceClient} from '@/lib/market-payments';
import {paymentConfig,paymentStripe} from '@/lib/platform-payment';
import {processCardEvent,syncCardSubscription,syncCardInvoice} from '@/lib/market-card';
import {refreshMarketTaxProvider} from '@/lib/market-tax';

export const maxDuration=300;
export async function GET(request:Request){
 const expected=process.env.CRON_SECRET?Buffer.from(`Bearer ${process.env.CRON_SECRET}`):null,actual=Buffer.from(request.headers.get('authorization')??'');
 if(!expected||actual.length!==expected.length||!timingSafeEqual(actual,expected))return Response.json({error:'Unauthorized'},{status:401});
 const config=await paymentConfig();if(!config.secretKey||config.mode!=='live')return Response.json({checked:0});
 const client=marketServiceClient(),started=Date.now();let checked=0,failed=0;
 try{await refreshMarketTaxProvider(config);}catch{failed++;}
 const {data:events,error}=await client.from('market_card_events').select('id').neq('status','processed').order('updated_at').limit(20);if(error)return Response.json({error:'Queue unavailable'},{status:503});
 // Keep part of the 240-second work budget for each independent queue.
 for(const event of events??[]){if(Date.now()-started>100000)break;try{await processCardEvent(event.id);checked++;}catch{failed++;}}
 const {data:taxInvoices,error:taxError}=await client.from('market_tax_invoices').select('invoice_id').eq('reconciliation_required',true).order('updated_at').limit(10);
 if(taxError)failed++;
 for(const invoice of taxInvoices??[]){if(Date.now()-started>165000)break;try{await syncCardInvoice(invoice.invoice_id);checked++;}catch{failed++;}}
 const queue=await client.rpc('market_card_reconcile_queue');
 if(queue.error || !Array.isArray(queue.data?.purchases))return Response.json({error:'Purchase queue unavailable',checked,failed:failed+1},{status:503});
 const {purchases,awaitingIds,oldestAwaitingAt,linked,oldestDueAt}=queue.data;
 let lastProgressAt=queue.data.lastProgressAt,attempted=0,storageError=Boolean(taxError);
 for(const candidate of purchases){
  if(Date.now()-started>240000)break;
  // Claim only when ready to call the provider. An overlapping cron must
  // match the same previous attempt, and a webhook may have closed the row.
  const at=new Date().toISOString();
  const claim=client.from('market_card_purchases').update({reconcile_attempted_at:at,reconcile_outcome:'started'})
   .eq('id',candidate.id).not('status','in','(expired,canceled,refunded)').or('session_id.not.is.null,subscription_id.not.is.null');
  const current=candidate.attemptedAt===null?claim.is('reconcile_attempted_at',null):claim.eq('reconcile_attempted_at',candidate.attemptedAt);
  const {data:purchase,error:claimError}=await current.select('id,session_id,subscription_id').maybeSingle();
  if(claimError){failed++;storageError=true;continue;}
  if(!purchase)continue;
  attempted++;
  let outcome='open';
  try{
   let sub=purchase.subscription_id;
   if(!sub&&purchase.session_id){
    const session=await paymentStripe(`checkout/sessions/${purchase.session_id}`);
    sub=session.subscription;
    if(session.status==='expired'){
     const expired=await client.from('market_card_purchases').update({status:'expired',updated_at:new Date().toISOString()})
      .eq('id',purchase.id).eq('session_id',purchase.session_id).is('subscription_id',null).in('status',['creating','open']).select('id').maybeSingle();
     if(expired.error){storageError=true;throw Error('Unable to record expired session.');}
     if(expired.data)outcome='expired';
    }
   }
   if(sub){await syncCardSubscription(sub,purchase.id);outcome='synced';}
   checked++;
  }catch{failed++;outcome='failed';}
  const progress=outcome==='synced'||outcome==='expired'?new Date().toISOString():null;
  const saved=await client.from('market_card_purchases').update({reconcile_outcome:outcome,...(progress?{reconcile_progress_at:progress}:{})})
   .eq('id',purchase.id).eq('reconcile_attempted_at',at).select('id').single();
  if(saved.error){failed++;storageError=true;}
  else if(progress)lastProgressAt=progress;
 }
 return Response.json({checked,failed,attempted,awaitingIds,oldestAwaitingAt,linked,oldestDueAt,lastProgressAt},{status:storageError?503:200});
}
