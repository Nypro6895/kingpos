import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

/** Real React workspaces. Only navigation, network and server-action boundaries
 * are isolated; there are no production credentials or outbound side effects. */
export async function glassBrowserServer({ entryPoint = 'tests/helpers/portable-glass-ui-entry.tsx', buildPlugins = [], apiResponse, listenHost = '127.0.0.1' } = {}) {
  const navigation=`import {useSyncExternalStore} from 'react';const sub=f=>{addEventListener('popstate',f);return()=>removeEventListener('popstate',f)};export const usePathname=()=>useSyncExternalStore(sub,()=>location.pathname,()=>'/pos/portable');export const useSearchParams=()=>new URLSearchParams(location.search);export const go=p=>{history.pushState(null,'',p);dispatchEvent(new PopStateEvent('popstate'))};const router={push:go,replace:go,refresh(){},prefetch(){},back(){history.back()}};export const useRouter=()=>router;`;
  const result=await build({entryPoints:[entryPoint],bundle:true,write:false,outdir:'fixture-ui',jsx:'automatic',format:'iife',platform:'browser',loader:{'.svg':'dataurl'},define:{'process.env.NODE_ENV':'"production"','process.env':'{}','process.env.NEXT_PUBLIC_SUPABASE_URL':'"https://fixture.invalid"'},plugins:[...buildPlugins,{name:'isolated-ui-boundaries',setup(b){
    b.onResolve({filter:/^next\/(navigation|image|link)$/},a=>({path:a.path,namespace:'qa'}));
    b.onResolve({filter:/^@\/lib\/supabase\/browser$/},a=>({path:a.path,namespace:'qa'}));
    b.onLoad({filter:/.*/,namespace:'qa'},a=>({resolveDir:process.cwd(),loader:'tsx',contents:a.path==='next/navigation'?navigation:a.path==='next/image'?'export default function Image({priority,unoptimized,fill,...props}){return <img {...props}/>}':a.path==='next/link'?`import {go} from 'next/navigation';export const useLinkStatus=()=>({pending:false});export default function Link({children,prefetch,onClick,...props}){return <a {...props} onClick={e=>{onClick?.(e);if(!e.defaultPrevented&&props.href?.startsWith('/')){e.preventDefault();go(props.href)}}}>{children}</a>}`:'export const createSupabaseBrowserClient=()=>null;'}));
    b.onLoad({filter:/\.tsx?$/},({path:filename})=>{const source=fs.readFileSync(filename,'utf8');if(!/^\s*['"]use server['"]/.test(source))return;const names=[...source.matchAll(/export\s+(?:async\s+)?function\s+(\w+)/g)].map(m=>m[1]);return{loader:'js',contents:names.map(n=>`export async function ${n}(...args){return window.__glassAction(${JSON.stringify(n)},args)}`).join('\n')}});
  }}]});
  const js=result.outputFiles.find(x=>x.path.endsWith('.js')).text;
  const globals=(await postcss([tailwind()]).process(fs.readFileSync('app/globals.css','utf8'),{from:path.resolve('app/globals.css')})).css;
  const css=globals+'\n'+result.outputFiles.filter(x=>x.path.endsWith('.css')).map(x=>x.text).join('\n');
  const server=createServer((req,res)=>{const u=new URL(req.url,'http://127.0.0.1');if(u.pathname==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(js);return}if(u.pathname==='/fixture.css'){res.setHeader('Content-Type','text/css');res.end(css);return}if(u.pathname.startsWith('/api/')){const response=apiResponse?.(u,req);res.statusCode=response?.status??200;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(response?.body??{ok:false,error:'Local UI fixture: no backend',workstations:[],current:null,role:'staff'}));return}const asset=path.resolve('public','.'+u.pathname);if(asset.startsWith(path.resolve('public')+path.sep)&&fs.existsSync(asset)&&fs.statSync(asset).isFile()){res.setHeader('Content-Type',asset.endsWith('.svg')?'image/svg+xml':asset.endsWith('.png')?'image/png':asset.endsWith('.webp')?'image/webp':'image/jpeg');res.end(fs.readFileSync(asset));return}res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>html,body,#root{height:100%;margin:0}</style></head><body><div id="root"></div><script>window.__glassAction=async(name,args)=>({ok:false,error:"Local UI fixture: no backend"});</script><script src="/fixture.js"></script></body></html>')});
  await new Promise(r=>server.listen(0,listenHost,r));return{origin:'http://'+(listenHost==='0.0.0.0'?'127.0.0.1':listenHost)+':'+server.address().port,listenHost,port:server.address().port,close:()=>new Promise(r=>server.close(r))};
}
