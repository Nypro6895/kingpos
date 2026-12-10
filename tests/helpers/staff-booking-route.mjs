import { build } from 'esbuild';
import { resolve } from 'node:path';
export async function loadStaffRoute(name, db) {
 globalThis.__staffResponseRpc=async(name,args)=>{try{const params=Object.values(args);const sql=`select ${name}(${params.map((_,i)=>'$'+(i+1)).join(',')}) value`;const {rows}=await db.query(sql,params);return{data:rows[0].value,error:null};}catch(error){return{data:null,error:{message:error.message}};}};
 globalThis.__staffRevalidated=[];
 const bundle=await build({entryPoints:[`app/api/staff/${name}/route.ts`],bundle:true,platform:'node',format:'esm',write:false,plugins:[{name:'route-boundaries',setup(b){
  b.onResolve({filter:/^(next\/cache|@\/lib\/supabase\/server)$/},args=>({path:args.path,namespace:'boundary'}));
  b.onLoad({filter:/.*/,namespace:'boundary'},args=>({contents:args.path==='next/cache'?`export function revalidatePath(path){globalThis.__staffRevalidated.push(path)}`:`export async function createAuthenticatedSupabaseServerClient(){return {rpc:(name,args)=>globalThis.__staffResponseRpc(name,args)}}`}));
  b.onResolve({filter:/^@\//},args=>({path:resolve(args.path.replace('@/', ''))+'.ts'}));
 }}]});
 return import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}#${Date.now()}-${Math.random()}`);
}
