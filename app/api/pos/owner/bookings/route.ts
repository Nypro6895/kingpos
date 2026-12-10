import { NextResponse } from 'next/server';
import { getCurrentBusinessContext,isSalonManageContext } from '@/lib/current-context';
import { getCurrentSalonBookingWorkspace,getCurrentSalonBookingGlance,BOOKING_PERMISSIONS } from '@/lib/bookings';
import { hasPermission } from '@/lib/permissions';
import { headers } from 'next/headers';
import { getExperienceContext } from '@/lib/experience-context';
import { workspaceResourceResponse } from '@/lib/workspace-resource-response';
import { createReadRequestTiming } from '@/lib/read-request-timing';
export async function GET(request:Request){
 const timing=createReadRequestTiming();
 if((await timing.measure('auth',()=>headers())).get('x-reylumi-auth-unavailable')==='1')return timing.finish(new NextResponse(null,{status:503,headers:{'Cache-Control':'private, no-store'}}));
 const context=await timing.measure('auth',()=>getCurrentBusinessContext());
 if(!context.user||!context.currentSalon||!isSalonManageContext(context)||!await timing.measure('auth',()=>hasPermission(BOOKING_PERMISSIONS.view,context)))return timing.finish(new NextResponse(null,{status:401}));
 const params=new URL(request.url).searchParams;
 if(params.has('scope')&&params.get('scope')!==getExperienceContext(context).scope)return timing.finish(new NextResponse(null,{status:409,headers:{'Cache-Control':'private, no-store'}}));
 if(params.get('resource')==='glance'){
   const glance=await timing.measure('load',()=>getCurrentSalonBookingGlance(Object.fromEntries(params),context));
   return workspaceResourceResponse(request,{salonId:context.currentSalon.id,glance},timing);
 }
 const detailOnly=params.get('resource')==='calendar';
 const ids=params.get('ids')?.split(',').filter(id=>/^[a-f0-9-]{36}$/i.test(id)).slice(0,100);
 const workspace=await timing.measure('load',()=>getCurrentSalonBookingWorkspace(Object.fromEntries(params),context,{detailOnly,ids}));
 // Do not serialize account/session context. Calendar patches preserve the
 // already-loaded configuration; configuration events request the full DTO.
 const {context: _context,...dto}=workspace;
 void _context;
 const result=detailOnly?{bookings:workspace.bookings,requests:workspace.requests,timeBlocks:workspace.options.timeBlocks}:dto;
 return workspaceResourceResponse(request,{salonId:context.currentSalon.id,workspace:result},timing);
}
