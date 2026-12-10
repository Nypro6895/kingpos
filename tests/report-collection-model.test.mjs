import test from 'node:test';import assert from 'node:assert/strict';import{build}from'esbuild';
async function moduleFor(file){const b=await build({entryPoints:[file],bundle:true,platform:'node',format:'esm',write:false});return import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'));}
const clock=await moduleFor('lib/portable-business-day.ts'),cart=await moduleFor('lib/owner-cart-startup.ts'),input=await moduleFor('lib/daily-closing-input.ts'),shop=await moduleFor('lib/shop-money.ts');
test('salon midnight follows winter, summer, DST and year boundaries',()=>{
 for(const[at,date]of[['2026-12-10T05:59:59Z','2026-12-09'],['2026-12-10T06:00:00Z','2026-12-10'],['2026-07-10T04:59:59Z','2026-07-09'],['2026-07-10T05:00:00Z','2026-07-10'],['2026-03-08T07:59:59Z','2026-03-08'],['2026-03-08T08:00:00Z','2026-03-08'],['2026-11-01T06:59:59Z','2026-11-01'],['2026-11-01T07:00:00Z','2026-11-01'],['2027-01-01T05:59:59Z','2026-12-31'],['2027-01-01T06:00:00Z','2027-01-01']])assert.equal(clock.portableBusinessDate('America/Chicago',at),date,at);
 assert.equal(clock.portableBusinessDate('Pacific/Honolulu','2026-12-10T09:59:59Z'),'2026-12-09');assert.equal(clock.portableBusinessDate('Asia/Ho_Chi_Minh','2026-12-09T17:00:00Z'),'2026-12-10');
});
test('new dated owner cart preserves only today unsubmitted legacy cart and respects durable checkpoint',async()=>{
 for(const[stamp,checkpoint,expected]of[['2026-12-09T18:00:00Z',0,'saved'],['2026-12-09T05:59:59Z',0,'empty'],['2026-12-09T18:00:00Z',Date.parse('2026-12-09T19:00:00Z'),'empty']]){
 const memory=new Map([['legacy',JSON.stringify({savedAt:Date.parse(stamp),cart:{id:'saved'}})]]);
 const next=await cart.openOwnerCart({key:'today',legacyKey:'legacy',scope:'salon:owner',businessDate:'2026-12-09',timezone:'America/Chicago',storage:{getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)},checkpoint:async()=>checkpoint,create:()=>({id:'empty'}),isCart:v=>!!v?.id});assert.equal(next.id,expected);assert.ok(memory.has('legacy'),'migration never deletes an earlier cart');
 }
});
test('legacy separate tip cannot block or double-count current input; missing differs from explicit zero',()=>{
 const values={cashAmount:'500',creditCardAmount:'500',otherAmount:'50',tipInput:'invalid legacy draft',note:''};assert.deepEqual(input.closingPayload(values),{cashAmount:500,creditCardAmount:500,otherAmount:50,tipInput:null,serviceEntered:true,note:null});
 assert.equal(input.closingPayload({...values,cashAmount:'',creditCardAmount:'',otherAmount:''}).serviceEntered,false);assert.equal(input.closingPayload({...values,cashAmount:'0',creditCardAmount:'',otherAmount:''}).serviceEntered,true);
});
test('monthly collected money uses latest report values and includes tip once',()=>{
 const data={collections:[],legacy:[{business_date:'2026-12-09',cash:500,card:500,other:50,tip:10,includesTips:true,entered:true,updated_at:'2026-12-10T08:00:00Z'}]};assert.equal(shop.collectionForDay(data,'2026-12-09').total,1050);
 data.legacy[0].cash=540;assert.equal(shop.collectionForDay(data,'2026-12-09').total,1090);
 data.collections.push({business_date:'2026-12-09',cash:460,card:500,other:50,updated_at:'2026-12-09T19:00:00Z',revision:1});assert.equal(shop.collectionForDay(data,'2026-12-09').total,1090,'old collection entry must not hide corrected report');
});

test('monthly old separate-tip entries include recorded tips exactly once in card collections',()=>{
 const data={collections:[],legacy:[{business_date:'2026-12-09',cash:500,card:500,other:40,tip:10,includesTips:false,entered:true,updated_at:'2026-12-09T20:00:00Z'}]};
 const collection=shop.collectionForDay(data,'2026-12-09');assert.equal(collection.card,510);assert.equal(collection.total,1050);assert.equal(collection.unallocatedTip,0);
});

test('unsaved old report drafts upgrade the visible card total once and retain exact new zero/missing distinctions',()=>{
 const values={cashAmount:'500',creditCardAmount:'500',otherAmount:'40',tipInput:'10',note:'kept'};
 const next=input.legacyClosingValues(values);assert.equal(next.creditCardAmount,'510.00');assert.equal(next.tipInput,'');assert.equal(next.note,'kept');assert.equal(input.legacyClosingValues(next).creditCardAmount,'510.00');
 assert.equal(input.legacyClosingRow({creditCardAmount:500,tipInput:10,entered:true}).creditCardAmount,510);assert.equal(input.legacyClosingRow({creditCardAmount:0,tipInput:10,entered:false}).creditCardAmount,0);
});
