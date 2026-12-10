import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import path from 'node:path';

const require=createRequire(import.meta.url),ts=require('typescript');
const driver=new URL('../scripts/test.mjs',import.meta.url),strictFile='tests/my-place-staff-accept-result.test.mjs';
// Bind ESM metadata/local require identically inside the CJS capture harness.
const source=readFileSync(driver,'utf8').replaceAll('import.meta.url',JSON.stringify(driver.href)).replace('const require =','const driverRequire =').replaceAll('require.resolve','driverRequire.resolve');
const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true},reportDiagnostics:true});
assert.equal(compiled.diagnostics.length,0);
function plan(selected=[],statuses=[0,0]){
 const calls=[],fakeProcess={argv:[process.execPath,fileURLToPath(driver),...selected],execPath:process.execPath,platform:process.platform,cwd:()=>process.cwd(),env:{...process.env,NODE_OPTIONS:'--max-old-space-size=4096'},exitCode:undefined};
 const modules={'node:child_process':{spawnSync:(executable,args,options)=>{calls.push({executable,args,options});return{status:statuses[calls.length-1]??0};}},'node:fs':require('node:fs'),'node:module':require('node:module'),'node:path':require('node:path')};
 vm.runInNewContext(compiled.outputText,{exports:{},process:fakeProcess,require:name=>{assert.ok(Object.hasOwn(modules,name));return modules[name];}},{timeout:1000,filename:'actual-test-driver.fixture.cjs'});
 return{calls,exitCode:fakeProcess.exitCode};
}
function strictBoundary(call){
 assert.equal(call.executable,process.execPath);assert.ok(call.args.includes('--permission'));assert.ok(call.args.includes('--experimental-test-isolation=none'));assert.ok(call.args.includes('--test'));assert.ok(call.args.some(arg=>arg==='--allow-fs-read='+process.cwd()));
 for(const prefix of ['--allow-child-process','--allow-fs-write','--allow-worker','--allow-addons'])assert.ok(call.args.every(arg=>!arg.startsWith(prefix)),prefix+' remains denied');
 assert.equal(call.options.env.NODE_OPTIONS,'','ambient flags cannot broaden the strict child');assert.equal(call.options.stdio,'inherit');
}
test('actual default driver discovers every test and executes Staff acceptance exactly once under strict permissions',()=>{
 const actual=plan(),files=readdirSync('tests').filter(file=>file.endsWith('.test.mjs')).map(file=>path.join('tests',file));assert.equal(actual.calls.length,2);
 const normal=actual.calls[0],strict=actual.calls[1];assert.deepEqual(Array.from(normal.args.slice(0,2)),['--test','--test-concurrency=2']);assert.deepEqual(Array.from(normal.args.slice(2)),files.filter(file=>path.resolve(file)!==path.resolve(strictFile)));
 assert.deepEqual(Array.from(strict.args.filter(arg=>arg.endsWith('.test.mjs')),file=>path.resolve(file)),[path.resolve(strictFile)]);assert.ok(normal.args.every(file=>path.resolve(file)!==path.resolve(strictFile)));strictBoundary(strict);assert.equal(actual.exitCode,0);
});
test('explicit normal test arguments retain order, concurrency and dependency environment while either failure stays nonzero',()=>{
 const selected=['tests/owner-appointment-draft.test.mjs',strictFile,'tests/walkin-customer-display.test.mjs'];
 for(const statuses of [[7,0],[0,9]]){const actual=plan(selected,statuses);assert.equal(actual.calls.length,2);assert.deepEqual(Array.from(actual.calls[0].args),['--test','--test-concurrency=2',selected[0],selected[2]]);assert.ok(actual.calls[0].options.env.ESBUILD_MODULE_PATH);assert.ok(actual.calls[0].options.env.PGLITE_MODULE_PATH);assert.equal(actual.calls[0].options.env.NODE_OPTIONS,'--max-old-space-size=4096');strictBoundary(actual.calls[1]);assert.equal(actual.exitCode,statuses.find(status=>status!==0));}
 const strictOnly=plan([strictFile]);assert.equal(strictOnly.calls.length,1,'strict-only selection never causes accidental default discovery in another runner');strictBoundary(strictOnly.calls[0]);
});
test('actual common driver runs unchanged normal business tests plus all15 strict Staff acknowledgment cases',()=>{
 const result=spawnSync(process.execPath,[fileURLToPath(driver),'tests/owner-appointment-draft.test.mjs',strictFile],{cwd:process.cwd(),encoding:'utf8',timeout:30000,maxBuffer:8*1024*1024,env:{...process.env,NODE_OPTIONS:'--max-old-space-size=4096'}});
 assert.equal(result.status,0,result.stdout+'\n'+result.stderr);assert.match(result.stdout,/confirmed accepted invite preserves one helper call/);assert.match(result.stdout,/unchanged decline dispatch/);assert.match(result.stdout,/(?:pass 15|# pass 15)/);assert.ok(!/after hook failed|ERR_ACCESS_DENIED/.test(result.stderr),result.stderr);
});
