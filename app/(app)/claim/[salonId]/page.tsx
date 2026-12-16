
import { SalonName } from "@/components/salon-member-badge";
import { SalonAddressLink } from "@/components/salon-address-link";
import { withExperiencePage } from "@/components/experience-page";
import {notFound,redirect} from 'next/navigation';
import Link from 'next/link';
import {getCurrentKingUser} from '@/lib/users/current-user';
import {getPublicSalonProfileData} from '@/lib/salon-profile';
import {createAuthenticatedSupabaseServerClient} from '@/lib/supabase/server';
import {businessClaimMessagingReady,businessClaimDeliveryMethods} from '@/lib/business-claim-provider';
import type {BusinessClaimRequest} from '@/lib/business-claims';
import {ClaimPanel} from '@/app/claim/claim-panel';

async function BusinessClaimPage({params,searchParams}:{params:Promise<{salonId:string}>;searchParams:Promise<{setup?:string|string[]}>}) {
 const {salonId}=await params;
 const query=await searchParams;
 const returnToSetup=query.setup==='1';
 const user=await getCurrentKingUser();
 if(!user)redirect(`/login?next=${encodeURIComponent(`/claim/${salonId}${returnToSetup?'?setup=1':''}`)}`);
 const data=await getPublicSalonProfileData(salonId);
 if(!data)notFound();
 const client=await createAuthenticatedSupabaseServerClient();
 const {data:rows,error}=await client!.rpc('get_business_claim_requests',{p_salon:salonId});
 const requests=(rows??[]) as BusinessClaimRequest[];
 const request=requests.find(r=>r.applicant_user_id===user.id)??null;
 const {data:claimMode,error:modeError}=await client!.rpc('get_business_claim_mode',{p_salon:salonId});
 const phoneClaimAvailable=claimMode==='phone';
 return <main className="mx-auto w-full max-w-xl px-4 py-8">
 <Link href={`/explore/salons/${salonId}`} className="text-sm text-zinc-500 underline">Back to salon</Link>
 <h1 className="mt-4 text-2xl font-semibold">{data.directoryListing?.claimState==='unclaimed'?'Claim your salon':'Request management access'}</h1>
 <div className="mt-4 rounded-2xl bg-zinc-50 p-4"><h2 className="font-semibold"><SalonName name={data.profile.name} salonId={data.profile.salonId}/></h2><p className="mt-1 text-sm text-zinc-600"><SalonAddressLink address={[data.profile.addressLine1,data.profile.addressLine2,data.profile.city,data.profile.state].filter(Boolean).join(", ")} /></p><p className="text-sm text-zinc-600">{data.profile.phone}</p></div>
 {error || modeError || claimMode==='unavailable'?<p role="alert" className="mt-4 rounded-xl bg-amber-50 p-4 text-sm">Ownership requests are temporarily unavailable. Please try again later.</p>:<ClaimPanel key={`${request?.id??"new"}:${request?.status??"new"}:${claimMode}`} salonId={salonId} phone={data.profile.phone} unclaimed={phoneClaimAvailable} messagingReady={await businessClaimMessagingReady()} deliveryMethods={await businessClaimDeliveryMethods()} uploadsReady={Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY)} initialRequest={request} returnToSetup={returnToSetup}/>}
 </main>;
}

export default withExperiencePage(BusinessClaimPage);
