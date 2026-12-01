'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {allowedCustomerDisplay}=require('../policy.cjs');
test('Windows customer navigation requires enrollment and cannot open an employee page or a legacy bearer',()=>{
 const origin='https://fixture.example';
 assert.equal(allowedCustomerDisplay(origin+'/pos/portable/display',origin),true);
 assert.equal(allowedCustomerDisplay(origin+'/pos/customer-display/setup',origin),true);
 for(const route of ['/pos/portable','/pos/portable/report','/pos/customer-display?token=old-bearer','/pos/portable/display?token=old-bearer','/pos/portable/display#fragment'])assert.equal(allowedCustomerDisplay(origin+route,origin),false,route);
 assert.equal(allowedCustomerDisplay('https://attacker.example/pos/portable/display',origin),false);
 assert.equal(allowedCustomerDisplay('https://u:p@fixture.example/pos/portable/display',origin),false);
});
