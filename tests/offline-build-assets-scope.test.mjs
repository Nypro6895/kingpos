import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {buildOfflineAssets,isOfflineBuildAsset} from '../scripts/build-offline-assets.mjs';

test('private Admin and traffic handler entries are network-only; shared/lazy/styles and allowed route assets remain',()=>{
 assert.equal(isOfflineBuildAsset('chunks/app/(app)/admin/reports/page-123.js'),false);
 for(const parent of ['api','api/admin','api/app-local']){
  assert.equal(isOfflineBuildAsset(`chunks/app/${parent}/traffic/route-7031e301cf93d86a.js`),false);
  for (const file of ['page-abc.js','route-123.css','shared-123.js','nested/route-123.js']) {
   assert.equal(isOfflineBuildAsset(`chunks/app/${parent}/traffic/${file}`),true,file);
  }
 }
 assert.equal(isOfflineBuildAsset('chunks/app/api/admin/traffic/online/route-123.js'),false);
 assert.equal(isOfflineBuildAsset('chunks/app/api/traffic/online/route-123.js'),true);
 for (const scope of ['payments','reports']) {
  assert.equal(isOfflineBuildAsset('chunks/app/api/'+scope+'/reconcile/route-abc123.js'),false);
  assert.equal(isOfflineBuildAsset('chunks/app/api/'+scope+'/reconcile/page-abc123.js'),true);
 }
 assert.equal(isOfflineBuildAsset('chunks/traffic-client-abc.js'),true);
 for(const file of ['chunks/admin-shared-123.js','chunks/app/(app)/pos/portable/layout-123.js','chunks/app/(app)/notifications/page-123.js','chunks/app/(app)/payroll/page-123.js','chunks/app/(app)/admin/reports/page-123.css','chunks/app/api/admin/rights-evidence/route-123.js','media/logo.svg'])assert.equal(isOfflineBuildAsset(file),true,file);
});

test('complete permitted build fits unchanged installed-host cap while redundant Admin entries are excluded',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'reylumi-offline-asset-scope-'));
 try {
  const files=[...Array.from({length:580},(_,i)=>`chunks/shared-${i}.js`),...Array.from({length:54},(_,i)=>`chunks/app/(app)/admin/view-${i}/page.js`)];
  for(const file of files){const target=path.join(root,'.next/static',file);await mkdir(path.dirname(target),{recursive:true});await writeFile(target,file);}
  const result=await buildOfflineAssets(root,'.next','release_scope123');assert.equal(result.assets,580);
  const manifest=JSON.parse(await readFile(path.join(root,'public/experience-build-assets.json'),'utf8'));
  assert.equal(manifest.files.length,580);assert.equal(manifest.deploymentId,'release_scope123');
  assert.deepEqual(new Set(manifest.assets),new Set(files.filter(isOfflineBuildAsset).map(x=>'/_next/static/'+x)));
  for(const row of manifest.files)assert.equal(row.bytes,Buffer.byteLength(row.path.replace('/_next/static/','')));
  for(let i=580;i<601;i++)await writeFile(path.join(root,'.next/static/chunks',`shared-${i}.js`),'required');
  await assert.rejects(buildOfflineAssets(root,'.next','release_scope123'),/safe budget/,'601required files must still fail before publication');
 } finally {await rm(root,{recursive:true,force:true});}
});
