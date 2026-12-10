"use client";
import Link from "next/link";
import Image from "next/image";
import {BeautyHomeIcon} from "@/app/beauty/beauty-home-icon";
import { BeautyProfileClient } from "@/app/beauty/beauty-profile-client";
import { NotificationCenterClient, NotificationCenterLoading } from "@/app/notifications/notification-center-client";
import { getAppLocalHost } from "./app-local-host";
import { AppLocalRewardWallet } from "./app-local-reward-wallet";
import { rewardWalletSalonAnchor } from "./reward-wallet-anchor";
import { useAppLocalResource } from "./app-local-resource";
import type { AppLocalPage,AppLocalPageProps } from "./app-local-page-registry";
import type { AppLocalBeautyData,AppLocalNotificationData } from "./app-local-personal-metadata";
import { postBookingPersonalPath, postBookingSelection } from "./post-booking-account";
import { PostBookingPhoneNoticeView } from "@/components/booking-ui/post-booking-phone-notice-view";
function NextAppointment({booking,compact=false,saved=false}:{booking:AppLocalBeautyData["booking"];compact?:boolean;saved?:boolean}){
 if(compact)return <Link className="beauty-home-booking" href={booking?`/my-bookings/${booking.id}`:"/my-bookings"}><span className="beauty-home-booking-icon"><BeautyHomeIcon name="calendar"/></span><div className="beauty-home-booking-copy"><p>{saved?"Appointment saved to your account":"Next appointment"}</p>{booking?<><h3>{new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZone:booking.salon_timezone_snapshot}).format(new Date(booking.start_at))}</h3><p>{booking.salon?.displayName??"Salon appointment"}</p><p>{booking.lines?.filter(line=>line.line_type==="service").map(line=>line.service_name_snapshot).join(" · ")}</p></>:<><h3>No upcoming appointments</h3><p>View your bookings</p></>}</div><BeautyHomeIcon name="arrow"/></Link>;
  return <section className="relative border-border-subtle bg-surface p-4 rounded-none border-0 shadow-none" aria-label="Your next appointment">
    <span role="img" className="absolute right-3 top-3 text-text-secondary" title="Only you can see your appointment" aria-label="Only you can see your appointment"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg></span>
    <p className="text-xs font-semibold text-text-secondary">Next appointment</p>
    {booking?<><h2 className="mt-2 pr-6 text-lg font-semibold">{new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZone:booking.salon_timezone_snapshot}).format(new Date(booking.start_at))}</h2><p className="mt-1 text-sm text-text-secondary"><Link href={`/explore/salons/${booking.salon_id}`} className="hover:underline">{booking.salon?.displayName??"Salon appointment"}</Link></p><p className="mt-1 text-xs text-text-secondary">{booking.lines?.filter(line=>line.line_type==="service").map(line=>line.service_name_snapshot).join(" · ")}</p><div className="mt-3 flex items-center justify-between gap-3"><span className="text-xs capitalize text-brand-teal">{booking.status.replaceAll("_"," ")}</span><Link className="inline-flex min-h-10 items-center text-sm font-semibold text-brand-teal" href={`/my-bookings/${booking.id}`}>View booking →</Link></div></>:<p className="mt-2 text-sm text-text-secondary">No upcoming appointments. <Link href="/my-bookings" className="text-brand-teal">View bookings</Link></p>}
  </section>;
}
function PersonalPage(props:AppLocalPageProps){
  const url=new URL(props.path,"https://reylumi.com"),rewards=url.pathname==="/rewards",beauty=url.pathname==="/beauty"||url.pathname==="/beauty/library",args:Record<string,string>=beauty?(url.pathname==="/beauty"?postBookingSelection(Object.fromEntries(url.searchParams))??{}:{}):{filter:url.searchParams.get("filter")==="unread"?"unread":"all",...(url.searchParams.get("digest")?{digest:url.searchParams.get("digest")!}:{})};
  const resource=useAppLocalResource<AppLocalBeautyData|AppLocalNotificationData>(props.context?.context.scope,beauty?"page.beauty":"page.notifications",args,{enabled:!rewards&&Boolean(props.context?.context.authenticated)});
  const title=rewards?"My Rewards":beauty?"Beauty":"Notifications";
  if(!props.context?.context.authenticated)return <main className="p-6"><h1 className="text-2xl font-semibold">{title}</h1><button className="mt-4 rounded border px-4 py-2" onClick={()=>void getAppLocalHost().openOnline("/login?next="+encodeURIComponent(url.pathname+(beauty?url.search:"")+(rewards?url.hash:"")))}>Sign in</button></main>;
  if(rewards)return <AppLocalRewardWallet key={props.context.context.scope} path={props.path} viewerId={props.context.context.viewerId??undefined}/>;
  if(!beauty&&!resource.data)return <NotificationCenterLoading initialFilter={args.filter as "all"|"unread"} error={resource.error} onRetry={()=>void resource.refresh()}/>;
  if(!resource.data)return <main className="p-6" aria-busy={resource.loading||resource.refreshing}><h1 className="text-2xl font-semibold">{title}</h1>{resource.error?<><p role="alert">{resource.error}</p><button className="mt-4 rounded border px-4 py-2" onClick={()=>void resource.refresh()}>Try again</button></>:<p className="mt-4">Opening…</p>}</main>;
  if(beauty){const data=resource.data as AppLocalBeautyData;return <BeautyProfileClient key={url.pathname} home={url.pathname==="/beauty"} libraryPage={url.pathname==="/beauty/library"} initialSection={url.pathname==="/beauty/library"?"library":"overview"} appointment={url.pathname==="/beauty"?<><NextAppointment compact saved={data.bookingIsSaved} booking={data.booking}/>{data.showPhoneVerification?<PostBookingPhoneNoticeView returnPath={args.booking?postBookingPersonalPath(args.booking):"/beauty"}/>:null}</>:undefined} favorites={<NativeFavorites posts={data.favorites}/>} commentViewer={data.commentViewer} initialTimeline={data.profile.timeline} profile={data.profile.profile} visitCandidates={data.profile.visitCandidates}/>;}
  return <NotificationCenterClient key={`${props.context.context.scope}:${url.searchParams.get("digest")??"feed"}`} {...resource.data as AppLocalNotificationData}/>;
}
export function getAppLocalPersonalPage(path:string):AppLocalPage|null{
  if(!path.startsWith("/")||path.startsWith("//")||/[\\\u0000-\u001f]/.test(path)||path.length>4096)return null;
  if(path.startsWith("/")&&!path.startsWith("//")&&!/[\\\u0000-\u001f]/.test(path)&&path.length<=4096){
    const url=new URL(path,"https://reylumi.com");
    if(url.pathname==="/rewards")return ([...url.searchParams].some(([key,value])=>key!=="from"||value!=="beauty"))||url.hash&&!rewardWalletSalonAnchor(url.hash)?null:{id:"personal.rewards",title:"My Rewards",requiresContext:true,Component:PersonalPage,features:["original-wallet","existing-scoped-post-transport","exact-salon-anchor"]};
    if(url.pathname==="/beauty"){
      const keys=[...url.searchParams.keys()];
      if(url.hash||new Set(keys).size!==keys.length||!postBookingSelection(Object.fromEntries(url.searchParams)))return null;
      return{id:"personal.beauty",title:"Beauty",requiresContext:true,Component:PersonalPage,features:["complete-original-view","scoped-retained-data","existing-guarded-actions","owned-saved-appointment"]};
    }
  }
  const pathname=path.split("?")[0];if(pathname!=="/beauty"&&pathname!=="/beauty/library"&&pathname!=="/notifications")return null;
  return{id:pathname.startsWith("/beauty")?"personal.beauty":"personal.notifications",title:pathname.startsWith("/beauty")?"Beauty":"Notifications",requiresContext:true,Component:PersonalPage,features:["complete-original-view","scoped-retained-data","existing-guarded-actions"]};
}

function NativeFavorites({posts}:{posts:AppLocalBeautyData["favorites"]}){if(!posts)return <p className="beauty-home-empty">Favorites could not be loaded. <Link href="/more/saved-post">Open saved posts</Link></p>;if(!posts.length)return <p className="beauty-home-empty">Save a look you love to see it here. <Link href="/explore">Explore looks</Link></p>;return <div className="beauty-home-favorites">{posts.map(post=><Link key={post.id} href={post.href} className="beauty-home-favorite" aria-label={`Open saved post: ${post.title}`}>{post.imageUrl?<Image src={post.imageUrl} alt={post.title} width={240} height={300} sizes="30vw"/>:<span>{post.title}</span>}<span className="beauty-home-favorite-heart"><BeautyHomeIcon name="heart"/></span></Link>)}</div>;}
