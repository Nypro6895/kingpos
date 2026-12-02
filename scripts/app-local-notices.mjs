import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';

export const APP_LOCAL_NOTICE_FILES=Object.freeze(['third-party-font-notices.html','third-party-software-notices.html']);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

export async function appLocalNoticeSources(root){
  const entries=await Promise.all(APP_LOCAL_NOTICE_FILES.map(async name=>{
    const bytes=await fs.readFile(path.join(root,'public',name));
    if(!bytes.length)throw Error('Required app notice is empty: '+name);
    return [name,{bytes:bytes.length,sha256:hash(bytes)}];
  }));
  return Object.fromEntries(entries);
}

export async function copyAppLocalNotices(root,output){
  const expected=await appLocalNoticeSources(root);
  await fs.mkdir(output,{recursive:true});
  for(const name of APP_LOCAL_NOTICE_FILES){
    const target=path.join(output,name);
    await fs.copyFile(path.join(root,'public',name),target);
    const copied=await fs.readFile(target);
    if(copied.length!==expected[name].bytes||hash(copied)!==expected[name].sha256)throw Error('App notice changed while packaging: '+name);
  }
  return expected;
}

export function assertAppLocalNoticeManifest(files,expected){
  for(const name of APP_LOCAL_NOTICE_FILES){
    const matches=files.filter(file=>file.path===name);
    if(matches.length!==1||matches[0].mime!=='text/html'||matches[0].bytes!==expected[name].bytes||matches[0].sha256!==expected[name].sha256)throw Error('Required app notice is missing or does not match source: '+name);
  }
}

export async function verifyAppLocalNotices(root,output,manifest){
  const expected=await appLocalNoticeSources(root);
  assertAppLocalNoticeManifest(manifest.files??[],expected);
  for(const name of APP_LOCAL_NOTICE_FILES){
    const bytes=await fs.readFile(path.join(output,name));
    if(bytes.length!==expected[name].bytes||hash(bytes)!==expected[name].sha256)throw Error('Packaged app notice bytes do not match source: '+name);
  }
  return expected;
}
