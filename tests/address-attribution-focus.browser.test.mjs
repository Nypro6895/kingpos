import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {existsSync} from 'node:fs';

const executablePath=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
test('address credits remain reachable by keyboard and pointer without dropping suggestions or changing form data',{
 skip:!executablePath,timeout:30000,
},async()=>{
 const source=await build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import{AddressAutocomplete}from'./components/address-autocomplete';createRoot(document.getElementById('root')).render(<form><AddressAutocomplete defaultValue='' label='Street address'/><label>City<input name='city' defaultValue='Original city'/></label><label>State<input name='state'/></label><label>ZIP<input name='postal_code'/></label><label>Country<input name='country' defaultValue='US'/></label><button type='reset'>Reset</button></form>);`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'iife',jsx:'automatic',plugins:[{
  name:'language-only',setup(build){build.onResolve({filter:/^@\/components\/workspace-language$/},()=>({path:'language',namespace:'fixture'}));build.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const WorkspaceText=({text})=>text;',loader:'tsx'}));},
 }]});
 const server=createServer((req,res)=>{res.setHeader('content-type','text/html');res.end('<div id="root"></div><script>'+source.outputFiles[0].text+'</script>');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({executablePath,headless:true});
 try{
  const context=await browser.newContext(),page=await context.newPage();
  const address='http://127.0.0.1:'+server.address().port,external=[];
  await context.route('**/*',route=>{
   const url=route.request().url();
   if(url===address+'/api/location/suggestions')return route.fulfill({json:{available:true,suggestions:[{id:'synthetic-address',label:'420 6th St, Racine, WI',addressLine1:'420 6th St',city:'Racine',state:'WI',postalCode:'53403',country:'US'}]}});
   if(url.startsWith(address+'/'))return route.continue();
   external.push(url);return route.abort();
  });
  await page.goto(address);
  const input=page.getByRole('combobox',{name:'Street address'}),option=page.getByRole('option');
  await input.fill('420');await option.waitFor();
  const maptiler=page.getByRole('link',{name:'© MapTiler',exact:true}),osm=page.getByRole('link',{name:'© OpenStreetMap contributors',exact:true});
  assert.equal(await maptiler.getAttribute('href'),'https://www.maptiler.com/copyright/');
  assert.equal(await osm.getAttribute('href'),'https://www.openstreetmap.org/copyright');
  assert.equal(await maptiler.getAttribute('target'),'_blank');assert.equal(await maptiler.getAttribute('rel'),'noopener noreferrer');
  assert.equal(await page.getByRole('listbox').getByRole('link').count(),0,'Links are outside the selectable listbox');
  await input.press('Tab');assert.equal(await maptiler.evaluate(node=>node===document.activeElement),true);
  assert.equal(await option.isVisible(),true);await maptiler.press('Tab');
  assert.equal(await osm.evaluate(node=>node===document.activeElement),true);assert.equal(await option.isVisible(),true);
  await input.focus();
  const popupPromise=context.waitForEvent('page');await maptiler.click();const popup=await popupPromise;
  await popup.waitForLoadState().catch(()=>{});await popup.close();
  assert.equal(await input.evaluate(node=>node===document.activeElement),true,'Pointer activation retains the input focus');
  assert.equal(await option.isVisible(),true);assert.ok(external.every(url=>url==='https://www.maptiler.com/copyright/'));
  await input.press('ArrowDown');await input.press('Enter');
  assert.deepEqual(await page.locator('form').evaluate(node=>Object.fromEntries(new FormData(node))),{
   address_line1:'420 6th St',city:'Racine',state:'WI',postal_code:'53403',country:'US',
  });
  await page.getByRole('button',{name:'Reset'}).click();assert.equal(await input.inputValue(),'');
  await input.fill('420');await option.waitFor();await page.getByLabel('City',{exact:true}).focus();
  assert.equal(await option.isVisible(),false,'Leaving the complete address control closes suggestions');
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
