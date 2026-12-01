import { marketAccessActive, marketPaidActive } from "@/lib/market-access";
import 'server-only';
import {marketServiceClient} from '@/lib/market-payments';
import { membershipPluginActive, membershipResourceBalance, reylumiMembershipRuntime } from "@/lib/reylumi-membership-runtime";
import {marketPluginContext} from '@/lib/market-plugins';
import {decryptTwilioSettings} from '@/lib/twilio-settings';
import {EMPTY_BOOKSMS,type BookSmsState} from '@/types/booksms';

export async function bookSmsState():Promise<BookSmsState> {
 const {client,salonId}=await marketPluginContext();
 const {data,error}=await client.rpc('booksms_owner_state',{p_salon:salonId});
 if(error) throw new Error('BookSMS settings are unavailable.');
 const membership=await reylumiMembershipRuntime(salonId);
 return {...EMPTY_BOOKSMS,...data,active:Boolean(data?.active||membershipPluginActive(membership,'booksms')),membershipActive:membershipPluginActive(membership,'booksms'),membershipBalance:membershipResourceBalance(membership,'sms'),membershipUntil:membership.ends_at,paid:marketPaidActive({paid_until:data?.paidUntil})};
}
export async function bookSmsConfig(salonId:string) {
 const {data,error}=await marketServiceClient().from('booksms_subscriptions').select('installed,paid_until,trial_ends_at,encrypted_config,monthly_limit').eq('salon_id',salonId).maybeSingle();
 const membership=await reylumiMembershipRuntime(salonId);
 const memberSms=membershipPluginActive(membership,'booksms')&&membershipResourceBalance(membership,'sms')>0;
 if(error || !data?.installed || !(memberSms || marketAccessActive(data)&&data.monthly_limit>0) || !data.encrypted_config) return null;
 const config=decryptTwilioSettings(data.encrypted_config);
 return config.enabled && config.accountSid && config.authToken && (config.messagingServiceSid || config.from)?config:null;
}
