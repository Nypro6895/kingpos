import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url),{validateKey}=require('../desktop/policy.cjs');
const exports={};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/portable-recovery-key.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:()=>({nativePortableDevice:()=>null,portableDevice:()=>undefined}),encodeURIComponent});
const scope='00000000-0000-4000-8000-000000000001:00000000-0000-4000-8000-000000000002',g1='00000000-0000-4000-8000-000000000101',g2='00000000-0000-4000-8000-000000000102';
const options={scope:'private-live-alias',operationScope:scope,tabId:'tab',desktop:true,native:false,paired:true,storage:{getItem:()=>null,setItem(){throw Error('Key selection must not modify a source slot');}}};

test('desktop session keys and discovery pointer pass the actual Windows vault policy without changing business identity',()=>{
 const one=exports.portableRecoveryStorageKey({...options,registrationGeneration:g1}),two=exports.portableRecoveryStorageKey({...options,registrationGeneration:g2});
 assert.notEqual(one,two);assert.equal(exports.portableRecoveryStorageKey({...options,registrationGeneration:g1,tabId:'new-window'}),one);
 assert.equal(exports.portableRecoveryStorageKey(options),'kingpos:portable-draft:v1:'+scope+':desktop');
 for(const key of [one,two,exports.portableRecoveryGenerationPointer(scope,true)])assert.equal(validateKey(key),key);
 assert.throws(()=>validateKey(exports.portableRecoveryGenerationPointer(scope,false)),/Invalid storage key/,'the regression would fail if desktop accidentally reused the iOS-only pointer namespace');
});

test('iOS slots isolate authority generations while keeping the pre-generation stable source discoverable',()=>{
 const base='kingpos:portable-draft:v1:'+scope+':native-device',one=exports.portableRecoveryStorageKey({...options,desktop:false,native:true,durableNative:true,registrationGeneration:g1});
 const two=exports.portableRecoveryStorageKey({...options,desktop:false,native:true,durableNative:true,registrationGeneration:g2});assert.equal(one,base+':'+g1);assert.equal(two,base+':'+g2);
 const reads=[],foreign=base.replace(scope,scope+'-foreign')+':'+g1,storage={getItem:key=>{reads.push(key);return key===exports.portableRecoveryGenerationPointer(scope,false)?one:key===one?JSON.stringify({recoveryKeys:[base,two,foreign]}):null;}};
 assert.deepEqual([...exports.portableRecoveryGenerationSources({operationScope:scope,desktop:false,storage})],[base,one,two]);assert.equal(reads.includes(foreign),false);
});

test('corrupt or oversized discovery pointers and source keys are ignored before Windows vault validation',()=>{
 const base='kingpos:portable-draft:v1:'+scope+':desktop',one=base+':'+g1,pointer=exports.portableRecoveryGenerationPointer(scope,true),overlong=base+':'+('x'.repeat(1024));
 let rawPointer=overlong;const reads=[],storage={getItem:key=>{validateKey(key);reads.push(key);return key===pointer?rawPointer:key===one?JSON.stringify({recoveryKeys:[overlong,base+':bad\nkey',null,{}]}):null;}};
 assert.deepEqual([...exports.portableRecoveryGenerationSources({operationScope:scope,desktop:true,storage})],[base]);
 rawPointer=one;assert.deepEqual([...exports.portableRecoveryGenerationSources({operationScope:scope,desktop:true,storage})],[base,one]);assert.equal(reads.includes(overlong),false);assert.equal(reads.includes(base+':bad\nkey'),false);
});
