import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import ts from 'typescript';

// Execute the owning generator's exact policy validation and action proxy
// plugin. Capture its registry write in memory; never replace signed assets.
export async function nativeCommandBuildBoundary(root=process.cwd()) {
  const file=path.join(root,'scripts/build-app-local-bundle.mjs');
  const source=await fs.readFile(file,'utf8');
  const end=source.indexOf('// Only these already-public configuration values');
  if(end<0)throw Error('Owned native generator boundary changed');
  const prefix=source.slice(0,end).replace(/^import .+;\r?\n/gm,'').replaceAll('import.meta.url','sourceURL');
  let registry;
  const safeFs={readFile:fs.readFile,async mkdir(){throw Error('Native fixture may not create bundle directories')},async rm(){throw Error('Native fixture may not remove bundle assets')},async writeFile(target,contents){
    if(path.resolve(target)!==path.join(root,'lib/app-local-commands-server.generated.ts'))throw Error('Unexpected generator write');
    registry=contents;
  }};
  const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
  const run=new AsyncFunction('fs','path','createHash','fileURLToPath','createRequire','build','ts','process','sourceURL',prefix+'\nreturn {nextPlugin,commandNames,unsupported};');
  const boundary=await run(safeFs,path,createHash,fileURLToPath,createRequire,build,ts,{argv:['node','fixture','--verify-only'],env:{}},pathToFileURL(file).href);
  const current=await fs.readFile(path.join(root,'lib/app-local-commands-server.generated.ts'),'utf8');
  if(registry.replace(/\r\n/g,'\n')!==current.replace(/\r\n/g,'\n'))throw Error('Generated registry does not match the owning policy');
  return {...boundary,generatorSha256:createHash('sha256').update(source).digest('hex')};
}

export async function nativeManifestCommandRules(commandNames,js,root=process.cwd()) {
  const source=await fs.readFile(path.join(root,'scripts/build-app-local-bundle.mjs'),'utf8');
  const metadataStart=source.indexOf('const metadata = await build('),metadataEnd=source.indexOf('const reads = ',metadataStart);
  const commandsStart=source.indexOf('const commands=[...commandNames.values()]'),commandsEnd=source.indexOf('await fs.writeFile(',commandsStart);
  if([metadataStart,metadataEnd,commandsStart,commandsEnd].some(index=>index<0))throw Error('Owned command inventory boundaries changed');
  const code=source.slice(metadataStart,metadataEnd)+source.slice(commandsStart,commandsEnd)+'\nreturn commands;';
  if(/\bfs\./.test(code))throw Error('Command inventory fixture may not access the filesystem');
  const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
  return await new AsyncFunction('build','root','commandNames','js',code)(build,root,commandNames,js);
}
