import test from 'node:test';
import assert from 'node:assert/strict';
import {groupServiceCatalog,serializeServiceOrder,serviceOrderSnapshot,moveInList} from '../lib/service-order.ts';

test('legacy categories stay deterministic; explicit positions win over names and include inactive/uncategorized rows',()=>{
 const services=[{id:'a',name:'Z manicure',category:'NAILS',booking_category_order:1,booking_service_order:0},{id:'b',name:'A full set',category:'NAILS',booking_category_order:1,booking_service_order:1},{id:'c',name:'Pedicure',category:'PEDICURE',booking_category_order:0,booking_service_order:0},{id:'d',name:'Wax',category:null,is_active:false}];
 const grouped=groupServiceCatalog([...services].reverse());
 assert.deepEqual(grouped.map(g=>g.label),['PEDICURE','NAILS','Uncategorized']);
 assert.deepEqual(grouped[1].services.map(s=>s.id),['a','b']);
 assert.equal(serializeServiceOrder(grouped).length,4);
 assert.equal(serviceOrderSnapshot(services).at(-1).categoryOrder,null);
 const legacy=services.map(({booking_category_order,booking_service_order,...s})=>s);
 assert.deepEqual(groupServiceCatalog(legacy).map(g=>g.key),['NAILS','PEDICURE','']);
 assert.deepEqual(groupServiceCatalog(legacy)[0].services.map(s=>s.id),['b','a']);
 assert.deepEqual(moveInList(['a','b','c'],0,2),['b','c','a']);
 assert.deepEqual(moveInList(['a','b'],-1,0),['a','b']);
});

test('category keys distinguish real All/Uncategorized names from default group and preserve exact service identities',()=>{
 const services=[{id:'1',name:'Same',category:null},{id:'2',name:'Same',category:'Uncategorized'},{id:'3',name:'Same',category:'All'}];
 const groups=groupServiceCatalog(services,['3','1','2'],['All','','Uncategorized']);
 assert.deepEqual(groups.map(g=>g.key),['All','','Uncategorized']);
 assert.deepEqual(serializeServiceOrder(groups).map(s=>s.serviceId),['3','1','2']);
 assert.equal(services[0].category,null,'grouping does not mutate catalog');
});
