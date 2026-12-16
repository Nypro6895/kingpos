import { NextResponse } from "next/server";
import { getPortableWorkspaceCatalog, getPortableWorkspaceStaff, getPortableWorkspaceSettings, getPortableReportData, getPortableWorkspaceReadIdentity } from "@/app/pos/portable/actions";
import { normalizeWorkspacePreferences } from "@/lib/pos-workspace-preferences";
import { portableWorkspaceResponse } from "@/lib/portable-workspace-response";
export async function GET(request:Request) {
  try {
    const url=new URL(request.url),resource=url.searchParams.get('resource') ?? 'staff';
    const expected=request.headers.get('X-Reylumi-Portable-Identity');
    // Retained tabs can share cookies with a newly signed-in ID. Do not let an
    // old document read that ID's data before its session guard has retired it.
    if(expected && (expected.length>512 || expected!==await getPortableWorkspaceReadIdentity())) return NextResponse.json({error:'This POS session changed. Sign in again.'},{status:409,headers:{'Cache-Control':'private, no-store'}});
    if(!['catalog','settings','report','staff'].includes(resource)) return NextResponse.json({error:'Choose a current workspace resource.'},{status:400,headers:{'Cache-Control':'private, no-store'}});
    if(resource==='catalog') return portableWorkspaceResponse(request,{services:await getPortableWorkspaceCatalog()},true);
    if(resource==='settings') {const settings=await getPortableWorkspaceSettings();return portableWorkspaceResponse(request,{settings,preferences:normalizeWorkspacePreferences(settings?.workspace_preferences)},true);}
    if(resource==='report') return portableWorkspaceResponse(request,await getPortableReportData(url.searchParams.get('date')??undefined));
    const rawIds=url.searchParams.get('ids');
    const ids=rawIds?.split(',');
    // A malformed targeted read must never silently become a full-roster pull.
    if(ids && (!ids.length || ids.length>100 || ids.some(id=>!/^[a-f0-9-]{36}$/i.test(id)))) return NextResponse.json({error:'Choose valid staff identifiers.'},{status:400,headers:{'Cache-Control':'private, no-store'}});
    return portableWorkspaceResponse(request,await getPortableWorkspaceStaff(ids));
  }catch{return NextResponse.json({error:'Unable to refresh this view'},{status:503,headers:{'Cache-Control':'private, no-store'}});}
}
