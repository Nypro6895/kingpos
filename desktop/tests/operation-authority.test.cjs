'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {mkdirSync}=require('node:fs'),{join,resolve}=require('node:path'),{randomUUID}=require('node:crypto');
const {Vault}=require('../vault.cjs');
test('Windows vault preserves original registration and receipt values while storing a separate recovery approval',()=>{
 const directory=resolve('artifacts/portable-connections-hardening','vault-'+randomUUID());
 assert.ok(directory.startsWith(resolve('artifacts/portable-connections-hardening')+require('node:path').sep));mkdirSync(directory,{recursive:true});
 const vault=new Vault(directory,{encryptString:value=>Buffer.from(value),decryptString:value=>Buffer.from(value).toString('utf8')});
 const scope=randomUUID()+':'+randomUUID(),item={id:randomUUID(),scope,kind:'receipt',occurredAt:'2026-11-30T20:00:00Z',state:'pending',payload:{lines:[{total:25}],total:25},enrollmentGeneration:randomUUID(),originDeviceId:randomUUID()};
 try{
  vault.save(item);const review={...item,recoveryApproval:{generation:randomUUID(),proof:'1800000000000.'+'a'.repeat(64)}};vault.save(review);
  const saved=vault.list(scope)[0];assert.equal(saved.id,item.id);assert.equal(saved.enrollmentGeneration,item.enrollmentGeneration);assert.equal(saved.originDeviceId,item.originDeviceId);assert.deepEqual(saved.payload,item.payload);
  assert.throws(()=>vault.save({...review,enrollmentGeneration:randomUUID()}),/original device registration/);
  assert.throws(()=>vault.save({...review,originDeviceId:randomUUID()}),/original device registration/);
  assert.throws(()=>vault.save({...review,recoveryApproval:{generation:randomUUID(),proof:'bad'}}),/Invalid recovery approval/);
  assert.throws(()=>vault.save({...review,payload:{total:999}}),/saved ticket cannot be replaced/);
 }finally{vault.close();}
});
