import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const source=await build({entryPoints:['lib/notification-experience.ts'],format:'esm',bundle:true,write:false});
const {appendNotificationWindow,reconcileNotificationWindow,notificationOrder}=await import('data:text/javascript;base64,'+Buffer.from(source.outputFiles[0].text).toString('base64'));
const items=Array.from({length:240},(_,i)=>({id:'app:'+String(i).padStart(4,'0'),createdAt:new Date(1800000000000-i*10).toISOString()}));
const page=(start,end)=>({items:items.slice(start,end),cursor:end===items.length?null:{at:items[end-1].createdAt,id:items[end-1].id.slice(4)}});

test('a burst above the background cap preserves the anchor and a usable cursor through refresh, append and overlap',()=>{
  const previous=page(230,240);
  let view=reconcileNotificationWindow(previous,page(0,110));
  assert.equal(view.cursor.id,'0109');
  assert.deepEqual(view.items.slice(-10),previous.items);
  for(let from=110;from<240;from+=10){
    view=reconcileNotificationWindow(view,page(0,50));
    assert.equal(view.cursor.id,items[from-1].id.slice(4));
    view=appendNotificationWindow(view,page(from,from+10));
  }
  assert.equal(view.cursor,null);assert.deepEqual(view.items,items);
  assert.deepEqual(reconcileNotificationWindow(view,page(0,50)),view);
});

test('notification ordering matches sub-millisecond creation time before UUID and handles different UTC offsets',()=>{
  const a={id:'app:0001',createdAt:'2026-01-01T18:00:00.123002+00:00'};
  const b={id:'app:0002',createdAt:'2026-01-01T12:00:00.123001-06:00'};
  assert.ok(notificationOrder(a,b)<0);
  assert.ok(notificationOrder(a,{...b,createdAt:a.createdAt})>0);
});
