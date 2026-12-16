import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

// Reuse the isolated transport boundary, while rendering the actual desk,
// draft controls, adaptive wrapper, phone bridge and their production CSS.
// This is a CSS regression test, not authenticated full-app acceptance.
const original=await readFile('tests/portable-waiting-current-ticket.browser.test.mjs','utf8');
const ast=ts.createSourceFile('fixture.mjs',original,ts.ScriptTarget.Latest,true);
function initializer(name) {
 for(const statement of ast.statements) if(ts.isVariableStatement(statement)) {
  const declaration=statement.declarationList.declarations.find(node=>node.name.getText(ast)===name);
  if(declaration)return declaration.initializer;
 }
 throw Error('Existing fixture not found: '+name);
}
const stubs=Function('return ('+initializer('stubs').getText(ast)+')')();
delete stubs['./adaptive-pos-workspace'];
stubs['@/components/service-photo']='export const ServicePhoto=()=>null;';
const buildOptions=initializer('bundle').expression.arguments[0];
const stdin=buildOptions.properties.find(node=>node.name?.getText(ast)==='stdin').initializer;
let contents=stdin.properties.find(node=>node.name?.getText(ast)==='contents').initializer.text;
contents=`import {PosRapidMobileBridge} from './app/pos/pos-rapid-mobile-bridge';import styles from './app/pos/pos-rapid-mobile.module.css';import {PortableDraftControls} from './app/pos/portable/portable-draft-controls';\n`+contents;
contents=contents.replace('window.fixtureRoot.render(<PosDeskClient',`window.fixtureRoot.render(<main className="portable-kiosk-surface" style={{height:'100%'}}><div className={styles.rapidHost} data-pos-rapid-host><PosRapidMobileBridge staffCheckInEnabled={false} staff={[staff]} services={[]}/><div className={styles.engine} data-pos-rapid-engine><PosDeskClient`);
contents=contents.replace('/>);};','/></div></div></main>);};');
contents+=`window.mountLegacy=()=>{window.fixtureRoot?.unmount();window.fixtureRoot=createRoot(document.getElementById('root'));window.fixtureRoot.render(<main className="portable-kiosk-surface"><PortableDraftControls scope="legacy-style-only" active={false} activity="" value={{}} label="Legacy ticket" reset={async()=>{}} restore={()=>true} sharedSummary={{open:1}}/><button data-fixture-filled className="bg-teal-700 text-white">Filled action</button></main>)};`;
const built=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents},bundle:true,write:false,outfile:resolve('artifacts/portable-lookup-review/contrast/fixture.js'),format:'iife',jsx:'automatic',plugins:[{name:'isolated-menu-style',setup(builder){
 builder.onResolve({filter:/.*/},args=>args.path in stubs?{path:args.path,namespace:'fixture'}:undefined);
 builder.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:stubs[args.path],loader:'jsx',resolveDir:process.cwd()}));
 builder.onLoad({filter:/\.module\.css$/},async args=>({contents:await readFile(args.path,'utf8'),loader:'local-css',resolveDir:dirname(args.path)}));
}}]});
const globalCSS=await postcss([tailwind()]).process(await readFile('app/globals.css','utf8'),{from:resolve('app/globals.css')});
const glassCSS=process.env.PORTABLE_MENU_CONTRAST_BASELINE==='1'
 ? execFileSync('git',['show','962b26d:components/portable-glass.css'],{encoding:'utf8',windowsHide:true})
 : await readFile('components/portable-glass.css','utf8');
const script=built.outputFiles.find(file=>file.path.endsWith('.js')).text;
const css=globalCSS.css+'\n'+built.outputFiles.filter(file=>file.path.endsWith('.css')).map(file=>file.text).join('\n')+'\n'+glassCSS;
const output=resolve('artifacts/portable-lookup-review/contrast',process.env.PORTABLE_MENU_CONTRAST_BASELINE==='1'?'baseline':'current');await mkdir(output,{recursive:true});

async function colors(locator) {
 return locator.evaluate(node=>{
  // Canvas converts computed RGB and Tailwind 4 OKLCH colors to sRGB alike.
  const canvas=document.createElement('canvas');canvas.width=canvas.height=1;const context=canvas.getContext('2d',{willReadFrequently:true});
  const parse=value=>{context.clearRect(0,0,1,1);context.fillStyle=value;context.fillRect(0,0,1,1);const rgba=[...context.getImageData(0,0,1,1).data];return [...rgba.slice(0,3),rgba[3]/255]};
  const blend=(front,back)=>{const a=front[3]??1;return front.slice(0,3).map((v,i)=>v*a+back[i]*(1-a))};
  const ancestors=[];for(let p=node;p;p=p.parentElement)ancestors.push(p);
  let background=[255,255,255];for(const p of ancestors.reverse())background=blend(parse(getComputedStyle(p).backgroundColor),background);
  const style=getComputedStyle(node),foreground=blend(parse(style.color),background);
  const luminance=rgb=>rgb.map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0);
  const a=luminance(foreground),b=luminance(background);
  return {color:style.color,backgroundColor:style.backgroundColor,contrast:(Math.max(a,b)+.05)/(Math.min(a,b)+.05),opacity:style.opacity,outlineStyle:style.outlineStyle,outlineWidth:style.outlineWidth,focusVisible:node.matches(':focus-visible')};
 });
}
async function readable(locator,label,records) {
 const value=await colors(locator);records.push({label,...value});
 assert.ok(value.contrast>=4.5,`${label} contrast ${value.contrast.toFixed(2)}:1 (${value.color} on ${value.backgroundColor})`);
 return value;
}
const trigger=(page,width,kind)=>page.locator(width<768?`[data-pos-rapid-queue="${kind}"]`:`[data-pos-${kind}-launcher]`);
async function checkMenu(page,width,kind,state,records) {
 const button=trigger(page,width,kind);
 assert.match(await button.innerText(),kind==='saved'?/Saved(?: tickets)?/:/Waiting/,`${kind} ${state} keeps its visible label`);
 if(kind==='saved'&&width>=768)assert.equal(await button.locator('[data-pos-saved-copy]>span').first().isVisible(),true,'the only Saved title is not the legacy extra summary');
 await readable(button,`${kind} ${state} label`,records);
 const descendants=button.locator('span,svg');
 for(let i=0;i<await descendants.count();i++)if(await descendants.nth(i).isVisible())await readable(descendants.nth(i),`${kind} ${state} descendant ${i}`,records);
}

for(const width of [1365,820,390])test(`actual ticket menus retain readable computed colors at ${width}px`,{timeout:60000},async()=>{
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 const records=[];
 try{
  const page=await browser.newPage({viewport:{width,height:900},timezoneId:'America/Chicago'});page.setDefaultTimeout(7000);const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());if(url.origin!=='http://127.0.0.1')return route.abort('blockedbyclient');
   if(url.pathname==='/api/pos/portable/waiting')return route.fulfill({json:{ok:true,data:await page.evaluate(()=>window.fixtureVisits??[])}});
   return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});
  });
  await page.goto('http://127.0.0.1/pos/portable');await page.addStyleTag({content:css+'\nhtml,body,#root{height:100%;margin:0}body{font-family:Segoe UI,sans-serif}'});
  // The production eligibility policy enables glass only for desktop/tablet;
  // phone uses the real bridge with its original non-glass colors.
  if(width>=768)await page.locator('html').evaluate(node=>node.dataset.portableGlass='workspace');
  await page.addScriptTag({content:script});await page.evaluate(()=>window.mountDesk(false));
  await trigger(page,width,'waiting').waitFor();await page.waitForFunction(()=>document.querySelector('[data-pos-waiting-count]')?.textContent==='2');
  for(const kind of ['waiting','saved']){
   const button=trigger(page,width,kind);await checkMenu(page,width,kind,'closed',records);
   await button.hover();await page.waitForTimeout(200);await checkMenu(page,width,kind,'hover',records);
   await button.focus();await page.keyboard.press('ArrowRight');const focused=await readable(button,`${kind} keyboard focus`,records);assert.equal(focused.focusVisible,true);assert.notEqual(focused.outlineStyle,'none');assert.ok(parseFloat(focused.outlineWidth)>=(width>=768?2:1));
   await button.click();await page.locator(`[data-pos-${kind}-drawer]`).waitFor();await checkMenu(page,width,kind,'open',records);
   if(kind==='waiting')await readable(page.getByRole('button',{name:'Start ticket for Jamie',exact:true}),'filled Start ticket action',records);
   await page.locator(`[data-pos-${kind}-drawer]`).getByRole('button',{name:'Close',exact:true}).click();
   await button.evaluate(node=>node.disabled=true);await checkMenu(page,width,kind,'disabled base colors',records);await button.evaluate(node=>node.disabled=false);
  }
  await page.screenshot({path:resolve(output,`menu-${width}.png`)});
  if(width>=768){
   const before=await colors(page.getByRole('button',{name:'Submit',exact:true}));assert.equal(before.color,'rgb(255, 255, 255)');assert.ok(before.contrast>=4.5);
   await page.evaluate(()=>window.mountLegacy());const legacy=page.locator('[data-pos-saved-launcher]');await legacy.waitFor();
   const legacyStyle=await colors(legacy);assert.equal(legacyStyle.color,'rgb(255, 255, 255)');assert.equal(legacyStyle.backgroundColor,'rgb(8, 126, 119)');assert.ok(legacyStyle.contrast>=4.5,'old filled Saved tile retains white on teal');
   const filled=await colors(page.locator('[data-fixture-filled]'));assert.equal(filled.color,'rgb(255, 255, 255)');assert.equal(filled.backgroundColor,'rgb(8, 126, 119)');assert.ok(filled.contrast>=4.5);
   records.push({label:'legacy Saved tile',...legacyStyle},{label:'unrelated filled action',...filled});
  }
  assert.deepEqual(errors,[]);
 }finally{
  await writeFile(resolve(output,`computed-${width}.json`),JSON.stringify({width,actualControls:true,actualGlobalGlassAndModuleCSS:true,glass:width>=768,records},null,2));await browser.close();
 }
});
