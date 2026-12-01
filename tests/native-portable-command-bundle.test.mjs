import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
import {nativeCommandBuildBoundary,nativeManifestCommandRules} from './helpers/native-command-build-boundary.mjs';

test('full installed bundle preserves active command rules and contains Portable cancellation in both app.js and generated manifest commands',async()=>{
  const protectedFiles=['ios/Reylumi/LocalAppBundle/manifest.json','ios/Reylumi/LocalAppBundle/app.js','ios/Reylumi/LocalAppBundle/app.css'];
  const preimages=protectedFiles.map(file=>({file,bytes:fs.readFileSync(file)}));
  const root=process.cwd(),boundary=await nativeCommandBuildBoundary(root);
  const publicKeys=['NEXT_PUBLIC_SUPABASE_URL','NEXT_PUBLIC_SUPABASE_ANON_KEY','NEXT_PUBLIC_MAPTILER_KEY','NEXT_PUBLIC_BOOKING_STRIPE_PUBLISHABLE_KEY'];
  const result=await build({absWorkingDir:root,entryPoints:['app/local-app/entry.tsx'],outfile:'fixture/app.js',write:false,bundle:true,format:'iife',platform:'browser',target:['safari16'],minify:true,metafile:true,jsx:'automatic',tsconfig:path.join(root,'tsconfig.json'),plugins:[boundary.nextPlugin],loader:{'.png':'file','.svg':'file','.woff2':'file'},define:{__REYLUMI_SERVICES_CATALOG_QA__:'false','process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_APP_URL':'"https://reylumi.com"',...Object.fromEntries(publicKeys.map(key=>['process.env.'+key,'""']))}});
  const js=result.outputFiles.find(file=>file.path.endsWith('app.js')).text;
  const activeUnsupported=[...boundary.unsupported.keys()].filter(name=>js.includes('__unsupported_action:'+name));
  assert.deepEqual(activeUnsupported,[]);
  const commands=await nativeManifestCommandRules(boundary.commandNames,js,root);
  const manifest={commands},portable='action.793d4e54fd1eae5c30244c72';
  assert.ok(js.includes(portable),'Actual installed renderer must retain Portable cancellation in app.js');
  assert.deepEqual(manifest.commands.find(rule=>rule.name===portable),{name:portable,path:'/api/app-local/command',argumentKeys:['values']});
  const baseline=JSON.parse(fs.readFileSync('tests/fixtures/native20e-active-command-rules.json','utf8'));
  for(const old of baseline.commands)assert.deepEqual(commands.find(rule=>rule.name===old.name),old,'Preserve active rule '+old.name);
  assert.deepEqual(commands.filter(rule=>!baseline.commands.some(old=>old.name===rule.name)),[{name:portable,path:'/api/app-local/command',argumentKeys:['values']}]);
  const portableAllowed=JSON.parse(fs.readFileSync('lib/app-local-portable-actions.generated.json','utf8')).ids;
  const newCommandMatrix=[['portableCancelPosHeldTicket',portable,true],['cancelPosHeldTicket','action.47345c772073c6794e77ffce',false],['saveProfileStatusOverride','action.c752e911a516150304cdf5b3',false]].map(([name,id,portableAllowedExpected])=>{
    assert.ok(js.includes(id),name+' in app.js');assert.ok(commands.some(rule=>rule.name===id),name+' in manifest.commands');assert.equal(portableAllowed.includes(id),portableAllowedExpected,name+' retains Portable authority boundary');
    return{name,id,inAppJs:true,inManifestCommands:true,portableAllowed:portableAllowedExpected};
  });
  for(const row of preimages)assert.ok(fs.readFileSync(row.file).equals(row.bytes),'Read-only compilation must preserve '+row.file);
  const proof={generatorSha256:boundary.generatorSha256,appJsSha256:createHash('sha256').update(js).digest('hex'),target:'safari16',sourceModules:Object.keys(result.metafile.inputs).length,policyCommands:boundary.commandNames.size,priorRules:baseline.commands.length,currentRules:commands.length,priorActiveActionRules:baseline.commands.filter(rule=>rule.name.startsWith('action.')).length,currentActiveActionRules:commands.filter(rule=>rule.name.startsWith('action.')).length,oldRulesRetained:true,portableInAppJs:true,portableInManifestCommands:true,newCommandMatrix,unsupported:activeUnsupported,assetsWritten:false,registryWritten:false,protectedAssetPreimagesPreserved:preimages.map(row=>({file:row.file,sha256:createHash('sha256').update(row.bytes).digest('hex')})),manifest};
  fs.mkdirSync('artifacts/portable-native-cancel-r3-20261201',{recursive:true});fs.writeFileSync('artifacts/portable-native-cancel-r3-20261201/bundle-command-proof.json',JSON.stringify(proof,null,2)+'\n');
});
