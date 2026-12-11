import {build} from 'esbuild';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

// Fixture-only adapters. Product components and their styles are bundled intact.
export function marketingBoundaryPlugin(root, extraMocks = {}) {
  const mocks = {
    'next/navigation': `import React from 'react';
      const go=url=>{const next=new URL(url,location.href);if(next.origin!==location.origin)throw Error('External navigation blocked');
        if(window.__marketingNavigate)return window.__marketingNavigate(next.pathname+next.search+next.hash);
        location.assign(next.pathname+next.search+next.hash);};
      export const usePathname=()=>location.pathname;
      export const useSearchParams=()=>React.useMemo(()=>new URLSearchParams(location.search),[]);
      export const useRouter=()=>({push:go,replace:go,refresh(){}});
      export const redirect=go;export const notFound=()=>{throw Error('Unspecified fixture route')};`,
    'next/link': `import React from 'react';export const useLinkStatus=()=>({pending:false});
      export default React.forwardRef(function Link({href,children,prefetch,scroll,replace,onNavigate,...props},ref){return <a {...props} ref={ref} href={typeof href==='string'?href:'#'}>{children}</a>});`,
    'next/image': `import React from 'react';export default React.forwardRef(function Image({fill,unoptimized,priority,preload,quality,loader,placeholder,blurDataURL,style,...props},ref){return <img {...props} ref={ref} style={fill?{position:'absolute',inset:0,width:'100%',height:'100%',...style}:style}/>});`,
    'next/dynamic': `import React from 'react';export default function dynamic(load,options={}){const C=React.lazy(load);return function Dynamic(props){return <React.Suspense fallback={options.loading?React.createElement(options.loading):null}><C {...props}/></React.Suspense>}}`,
    '@/lib/supabase/browser': 'export const createSupabaseBrowserClient=()=>null;',
    '@/lib/app-local-host': 'export const getAppLocalHost=()=>null;',
    '@/components/experience-scope': 'export const useExperienceScope=()=>null;',
    '@/lib/notification-client': `export const NOTIFICATIONS_SEED='fixture:seed',NOTIFICATIONS_REFRESH='fixture:refresh',NOTIFICATIONS_VIEWED='fixture:viewed';export const useNotificationSummary=initial=>initial;export const readFeedItems=items=>items;export const queueViewedNotification=()=>{throw Error('Notification write blocked')};export const markAllCenterViewed=queueViewedNotification;`,
    ...extraMocks,
  };
  return {name:'marketing-read-only-boundaries',setup(b){
    b.onResolve({filter:/.*/},args=>{
      const key=Object.keys(mocks).find(key=>args.path===key || key.startsWith('@/') && args.path===path.resolve(root,key.slice(2)).replaceAll('\\','/'));
      if(key)return {path:key,namespace:'marketing-boundary'};
      if(args.path.startsWith('.')){
        const abs=path.resolve(path.dirname(args.importer),args.path).replaceAll('\\','/');
        const key=Object.keys(mocks).find(k=>k.startsWith('@/') && abs===path.resolve(root,k.slice(2)).replaceAll('\\','/'));
        if(key)return {path:key,namespace:'marketing-boundary'};
      }
    });
    b.onLoad({filter:/.*/,namespace:'marketing-boundary'},({path:file})=>({contents:mocks[file],loader:'tsx',resolveDir:root}));
    // An accidentally reached server action fails closed, never invokes a provider.
    b.onLoad({filter:/\.tsx?$/},({path:file})=>{
      const text=readFileSync(file,'utf8');
      if(!/^\s*['"]use server['"]/.test(text))return;
      const names=[...text.matchAll(/export\s+(?:async\s+)?function\s+(\w+)|export\s+const\s+(\w+)/g)].map(m=>m[1]??m[2]);
      return {contents:names.map(name=>`export const ${name}=async()=>{throw Error('Fixture blocks server operation: ${name}')};`).join('\n'),loader:'js'};
    });
  }};
}

export const marketingShellImports = `import {NavigationShell} from '@/app/navigation-shell';import {ExploreAccountActionsProvider} from '@/components/explore-account-actions';import {WorkspaceLanguageProvider} from '@/components/workspace-language';import {installMobileViewport} from '@/lib/mobile-viewport';`;

export function marketingShellSource({owner=true,salonId='10000000-0000-4000-8000-000000000001',salonName='Demo Salon'}={}){
  const workspace={id:owner?'salon:demo:manage':'personal:demo',type:owner?'salon':'personal',salonMode:owner?'manage':null,businessMode:owner?'manage':null,salonId:owner?salonId:null,businessId:owner?salonId:null,salonName:owner?salonName:null,businessName:owner?salonName:null,accountId:'10000000-0000-4000-8000-000000000090',accountName:'Demo Owner',avatarUrl:null,defaultHref:owner?'/staff/today':'/explore',description:owner?'Manage your salon':'Personal account',label:owner?salonName:'Demo Guest',menuActions:[],primaryAction:null,quickActions:[],secondaryAction:null,roleCode:owner?'OWNER':null,roleLabel:owner?'Owner':'Personal',salonCount:owner?1:null};
  const summary={items:[],beautyPublicationRequests:0,bookingNotifications:0,managerApplications:0,previewItems:[],reviewHref:'/notifications',staffApplications:0,staffInvites:0,total:0};
  const props={accountAvatarUrl:null,accountEmail:'demo@example.test',accountLabel:owner?'Demo Owner':'Demo Guest',currentAccountName:'Demo Account',currentUserId:'10000000-0000-4000-8000-000000000091',currentWorkspace:workspace,currentManageSalonId:owner?salonId:null,currentManageSalonName:owner?salonName:null,currentStaffSalonId:null,currentStaffSalonName:null,canManageStaff:owner,canSwitchManageSalon:false,manageSalons:owner?[{id:salonId,name:salonName}]:[],staffSalons:[],workspaceOptions:[workspace],workspaceSections:[],workspaceType:workspace.type,salonMode:workspace.salonMode,notificationSummary:summary,passive:true};
  return `function MarketingShell({children}){return <WorkspaceLanguageProvider enabled={false} portableEnabled={false} expiresAt={null}><ExploreAccountActionsProvider authenticated><NavigationShell {...${JSON.stringify(props)}}>{children}</NavigationShell></ExploreAccountActionsProvider></WorkspaceLanguageProvider>}`;
}

export function marketingReadFenceSource(reads={}){
  return `window.__marketingReadLog=[];window.__marketingDenied=[];window.__marketingReads=${JSON.stringify(reads)};
    const originalFetch=window.fetch.bind(window);window.fetch=async(input,init={})=>{
      const url=new URL(typeof input==='string'?input:input.url,location.href),method=String(init.method??(typeof input==='object'?input.method:'GET')??'GET').toUpperCase();
      const body=typeof init.body==='string'?JSON.parse(init.body):null;const readViaPost=method==='POST'&&((url.pathname==='/api/campaigns/delivery'&&body?.kind==='select')||(url.pathname==='/api/membership/salon-badges'&&Array.isArray(body?.ids))||(url.pathname==='/api/rewards'&&body?.scope==='pos'&&body?.op==='owner-cart'));if(url.origin!==location.origin || (method!=='GET'&&!readViaPost)){window.__marketingDenied.push({path:url.pathname,method});throw Error('Fixture blocks external request or mutation');}
      if(Object.hasOwn(window.__marketingReads,url.pathname)){window.__marketingReadLog.push(url.pathname);return new Response(JSON.stringify(window.__marketingReads[url.pathname]),{status:200,headers:{'Content-Type':'application/json'}});}
      if(url.pathname.startsWith('/api/')){window.__marketingDenied.push({path:url.pathname,method});throw Error('Unspecified fixture read: '+url.pathname);}
      return originalFetch(input,init);
    };`;
}

export async function buildMarketingFixture({root,entry,reads={},extraMocks={}}){
  const built=await build({absWorkingDir:root,stdin:{contents:marketingReadFenceSource(reads)+'\n'+entry,loader:'tsx',resolveDir:root},bundle:true,metafile:true,write:false,outdir:path.join(root,'artifacts/store-marketing-r1/bundle'),format:'iife',jsx:'automatic',alias:{'@':root},define:{'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_MAPTILER_KEY':'""'},plugins:[marketingBoundaryPlugin(root,extraMocks)]});
  const global=readFileSync(path.join(root,'app/globals.css'),'utf8').replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "'+root.replaceAll('\\','/')+'/app";\n@source "'+root.replaceAll('\\','/')+'/components";');
  const css=(await postcss([tailwind({base:root})]).process(global,{from:path.join(root,'app/globals.css')})).css+'\n'+built.outputFiles.filter(f=>f.path.endsWith('.css')).map(f=>f.text).join('\n')+'\n'+readFileSync(path.join(root,'components/iphone-glass-nav.css'),'utf8');
  return {metafile:built.metafile,js:built.outputFiles.find(f=>f.path.endsWith('.js')).text,css,reads};
}
