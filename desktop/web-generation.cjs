'use strict';
const {createHash}=require('node:crypto');
  function originalAsset(body, expected, path, deploymentId) {
    if (body.byteLength === expected.bytes) return body;
    if (!/^\/_next\/static\/chunks\/webpack-[a-f0-9]+\.js$/.test(path) || !/^dpl_[A-Za-z0-9]+$/.test(deploymentId || '')) throw new Error('Unexpected build asset bytes');
    const suffix = new TextEncoder().encode('\n;(function(){try{if(typeof document==="undefined"||!/(?:^|;\\s)__vercel_toolbar=1(?:;|$)/.test(document.cookie))return;}catch(e){return;}var s=document.createElement(\'script\');s.src=\'https://vercel.live/_next-live/feedback/feedback.js\';s.setAttribute("data-explicit-opt-in","true");s.setAttribute("data-cookie-opt-in","true");s.setAttribute("data-deployment-id",' + JSON.stringify(deploymentId) + ');((document.head||document.documentElement).appendChild(s))})();');
    if (body.byteLength !== expected.bytes + suffix.byteLength || !suffix.every((value, index) => new Uint8Array(body)[expected.bytes + index] === value)) throw new Error('Unexpected build asset suffix');
    return body.slice(0, expected.bytes);
  }

const MAX=48*1024*1024,ROOT='/pos/portable';
async function limited(response,max){if(!response.ok||!response.body)throw Error('POS update unavailable.');const reader=response.body.getReader(),parts=[];let size=0;try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max)throw Error('POS update exceeds its size limit.');parts.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});}return Buffer.concat(parts);}
async function stageWebGeneration({origin,deploymentId,fetcher,cached=()=>null}){
 if(!/^dpl_[A-Za-z0-9]{8,28}$/.test(deploymentId||''))throw Error('Invalid POS build.');
 const read=path=>fetcher(new Request(new URL(path,origin),{cache:'no-store',credentials:'include',signal:AbortSignal.timeout(30000)}));
 const manifest=JSON.parse((await limited(await read('/experience-build-assets.json'),1024*1024)).toString());
 if(manifest.deploymentId!==deploymentId||!Array.isArray(manifest.files)||!manifest.files.length||manifest.files.length>600||!Number.isFinite(manifest.totalBytes)||manifest.totalBytes>MAX)throw Error('POS build changed.');
 const page=await read(ROOT),html=await limited(page,8*1024*1024);
 if(!html.includes('data-portable-pos-shell')||!html.includes(deploymentId))throw Error('POS page is not part of this build.');
 const pack=(body,headers)=>({body:Buffer.from(body).toString('base64'),headers:{'content-type':headers.get('content-type')||'application/octet-stream',...(headers.get('content-security-policy')?{'content-security-policy':headers.get('content-security-policy')}:{})}});
 const rows=[[ROOT,pack(html,page.headers)]],paths=new Set();let total=0;
 for(const f of manifest.files){if(typeof f.path!=='string'||!/^\/_next\/static\/[A-Za-z0-9_./()%@+\[\]-]+$/.test(f.path)||f.path.split('/').some(part=>part==='.'||part==='..')||/%2e|%2f|%5c/i.test(f.path)||!Number.isInteger(f.bytes)||f.bytes<=0||!/^([a-f0-9]{64})$/.test(f.sha256)||paths.has(f.path))throw Error('Invalid POS file manifest.');paths.add(f.path);total+=f.bytes;}
 if(total>MAX||total!==manifest.totalBytes)throw Error('Invalid POS build size.');
 for(const value of html.toString().match(/\/_next\/static\/[^"\s<>\\?]+/g)||[])if(!paths.has(value.replaceAll('&amp;','&')))throw Error('POS page and files differ.');
 const queue=[...manifest.files];let cursor=0;
 await Promise.all(Array.from({length:4},async()=>{while(cursor<queue.length){const f=queue[cursor++],url=f.path+'?dpl='+deploymentId,existing=cached(url)||cached(f.path);let body=existing?Buffer.from(existing.body,'base64'):null,headers=new Headers(existing?.headers);if(!body||body.length!==f.bytes||createHash('sha256').update(body).digest('hex')!==f.sha256){const response=await read(url);headers=response.headers;const received=await limited(response,f.bytes+4096);body=Buffer.from(originalAsset(received,f,f.path,deploymentId));if(createHash('sha256').update(body).digest('hex')!==f.sha256)throw Error('POS file checksum mismatch.');}const value=pack(body,headers);rows.push([url,value],[f.path,value]);}}));
 const latest=JSON.parse((await limited(await read('/experience-build-assets.json'),1024*1024)).toString());if(latest.deploymentId!==deploymentId||latest.version!==manifest.version)throw Error('POS build changed during download.');
 return {rows,deploymentId};
}
module.exports={stageWebGeneration};
