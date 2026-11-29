import test from'node:test';import assert from'node:assert/strict';import{build}from'esbuild';
test('shared POS extras retain occurrence/staff and do not attach to an unrelated main line',async()=>{
const out=await build({entryPoints:['lib/pos-service-catalog.ts'],bundle:true,write:false,format:'esm'});const{findPosAddOnTarget}=await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'));
const services=[{id:'p',name:'Pedicure',add_on_service_ids:['gel','wax']},{id:'gel',name:'Gel',category:'Add-ons'},{id:'wax',name:'Wax',category:'Waxing'},{id:'other',name:'Other'}];
const line=(id,service_id,staff_id='anna')=>({id,service_id,staff_id});const lines=[line('p1','p'),line('g1','gel'),line('w1','wax'),line('p2','p'),line('other1','other')];
assert.equal(findPosAddOnTarget(services,lines,'g1','wax').existing.id,'w1');assert.equal(findPosAddOnTarget(services,lines,'w1','gel').parentLine.id,'p1');assert.equal(findPosAddOnTarget(services,lines,'p2','gel').parentLine.id,'p2');assert.equal(findPosAddOnTarget(services,lines,'p2','gel').existing,null);assert.equal(findPosAddOnTarget(services,lines,'other1','gel'),null);assert.equal(findPosAddOnTarget(services,[line('none','p',null)],'none','gel'),null);
});
