import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import ts from 'typescript';

const executablePath = process.env.TEST_BROWSER_PATH ?? ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync);
const options = { skip: !executablePath, timeout: 30_000 };
const root = resolve('.'), beautyPath = resolve('app/beauty/beauty-profile-client.tsx').replaceAll('\\', '/');
const language = 'export const WorkspaceText=({text})=>text;export const WorkspaceElement=({children})=>children;export const useWorkspaceTranslation=()=>text=>text;';
const next = path => path.endsWith('image') ? 'export default function Image(p){return <img {...p}/>;}' : 'export default function Link({children,prefetch,...p}){return <a {...p}>{children}</a>;}';
let browser, server, base;

function definition(name) {
  const file = 'lib/app-local-page-registry.tsx';
  const ast = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const node = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name || ts.isVariableStatement(node) && node.declarationList.declarations.some(d => d.name.getText(ast) === name));
  assert.ok(node, 'production definition exists: ' + name); return node.getText(ast);
}

async function beautyBundle() {
  const ast = ts.createSourceFile(beautyPath, readFileSync(beautyPath, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const mocks = new Map();
  for (const node of ast.statements) {
    if (!ts.isImportDeclaration(node) || !node.importClause || node.importClause.isTypeOnly) continue;
    const name = node.moduleSpecifier.text;
    if (['react', 'react-dom', './beauty-library', '@/components/post-safety', '@/components/post-change-state'].includes(name)) continue;
    const bindings = node.importClause.namedBindings;
    const names = bindings && ts.isNamedImports(bindings) ? bindings.elements.filter(n => !n.isTypeOnly).map(n => n.propertyName?.text ?? n.name.text) : [];
    let code = node.importClause.name ? 'export default function Stub(){return null;}\n' : '';
    for (const name of names) {
      if (name === 'getAccountSavedPostStatesAction') code += `export async function ${name}(targets){h.savedReads.push(targets);return{savedKeys:[],saveCountsByKey:{}};}\n`;
      else if (name === 'loadBeautyTimelineAction') code += `export async function ${name}(){h.timelineReads++;return{items:[{...h.post,id:'post2',media:[{...h.post.media[0],id:'media2'}]}],hasMore:false,nextCursor:null,error:null};}\n`;
      else if (/ALLOWED_IMAGE_TYPES$/.test(name)) code += `export const ${name}=['image/png'];\n`;
      else if (/IMAGE_LIMIT$/.test(name)) code += `export const ${name}=1000000;\n`;
      else if (name === 'SavePostButton') code += `export const ${name}=()=> <button>Love</button>;\n`;
      else code += `export function ${name}(){return null;}\n`;
    }
    mocks.set(name, code);
  }
  return build({ bundle: true, write: false, outdir: 'fixture', jsx: 'automatic', stdin: { loader: 'tsx', resolveDir: root, contents: `
    import React from 'react';import{createRoot}from'react-dom/client';import{BeautyProfileClient}from'./app/beauty/beauty-profile-client';
    const h=window.h={savedReads:[],hiddenReads:0,timelineReads:0,writes:[],post:{id:'post1',profileId:'profile1',type:'regular',visibility:'public',caption:'Synthetic photo',commentCount:0,createdAt:'2026-11-01T12:00:00Z',updatedAt:'2026-11-01T12:00:00Z',editedAt:null,author:{profileId:'profile1',displayName:'Synthetic QA',avatarUrl:null},attribution:null,bookingAction:null,reward:null,salonPublication:null,verification:null,media:[{id:'media1',role:'image',url:'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',width:1,height:1,mimeType:'image/gif',objectPath:'fixture'}]}};
    const app=createRoot(document.getElementById('root'));let revision=0;
    window.show=(props={})=>app.render(<BeautyProfileClient key={++revision} libraryPage initialSection='library' {...props} profile={{id:'profile1',isSelf:true,displayName:'Synthetic QA',initials:'Q',visibility:'public',avatarUrl:null,coverImageUrl:null}} initialTimeline={{items:[h.post],nextCursor:{id:'post1',createdAt:h.post.createdAt},hasMore:true,error:null}} commentViewer={{isAuthenticated:true,userId:'viewer1'}} visitCandidates={[]}/>);
    window.show(new URLSearchParams(location.search).has('profile')?{libraryPage:false,initialSection:'overview'}:{});window.ready=true;
  ` }, plugins: [{ name: 'library-read-boundaries', setup(b) {
    b.onResolve({ filter: /^next\/(link|image)$/ }, a => ({ path: a.path, namespace: 'next' }));
    b.onLoad({ filter: /.*/, namespace: 'next' }, a => ({ contents: next(a.path), loader: 'tsx', resolveDir: root }));
    b.onResolve({ filter: /workspace-language$/ }, () => ({ path: 'language', namespace: 'special' }));
    b.onResolve({ filter: /post-moderation\/actions$/ }, () => ({ path: 'moderation', namespace: 'special' }));
    b.onLoad({ filter: /.*/, namespace: 'special' }, a => ({ loader: 'tsx', contents: a.path === 'language' ? language : 'export async function loadHiddenPostIdentitiesAction(){h.hiddenReads++;return[];}export async function postModerationAction(){h.writes.push("moderation");throw Error("No real writes");}' }));
    b.onResolve({ filter: /.*/ }, a => a.importer.replaceAll('\\', '/') === beautyPath && mocks.has(a.path) ? { path: a.path, namespace: 'beauty-stub' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'beauty-stub' }, a => ({ contents: mocks.get(a.path), loader: 'tsx', resolveDir: root }));
  } }] });
}

async function servicesBundle() {
  // The removed ServicesDefaultPage no longer owns this path: current ServicesPage delegates explicit/ordinary edits to HTTPS Settings.
  return build({bundle:true,write:false,outdir:'fixture',jsx:'automatic',stdin:{loader:'tsx',resolveDir:root,contents:`
    import React,{useEffect}from'react';import{createRoot}from'react-dom/client';import{servicesSettingsEntry}from'./lib/settings-entry';import{SettingsLoading}from'./app/settings/settings-loading';
    const WorkspaceText=({text})=>text;const servicesCatalogNativePilotEnabled=()=>false;const ServicesCatalogNativePage=()=>{throw Error('Disabled pilot must not render')};const getAppLocalHost=()=>window.host;
    const h=window.h={reads:[],contexts:0,commands:[],navigation:[]};window.host={isNative:true,read:async()=>{h.reads.push('unexpected');throw Error('HTTPS Settings must not load a private native read')}};
    ${['urlFor','ServicesSettingsShortcut','ServicesPage'].map(definition).join('\n')}
    const app=createRoot(document.getElementById('root'));let revision=0;window.showServices=(owner=true,path=location.pathname+location.search)=>{h.navigation=[];app.render(<ServicesPage key={++revision} context={{context:{scope:'synthetic-scope',salonId:'salon1',authenticated:true},access:{ownerWorkspace:owner}}} path={path} navigate={(path,replace)=>h.navigation.push({path,replace})}/>)};window.showServices();window.ready=true;
  `},plugins:[{name:'settings-language-boundary',setup(b){b.onResolve({filter:/workspace-language$/},()=>({path:'language',namespace:'settings-language'}));b.onLoad({filter:/.*/,namespace:'settings-language'},()=>({contents:language}));}}]});
}

before(async () => {
  if (!executablePath) return;
  const bundles = { beauty: await beautyBundle(), services: await servicesBundle() };
  server = createServer((req, res) => {
    const kind = req.url.startsWith('/services') ? 'services' : 'beauty', files = bundles[kind].outputFiles;
    const js = files.find(f => f.path.endsWith('.js')).text, css = files.find(f => f.path.endsWith('.css'))?.text ?? '';
    res.setHeader('Content-Type', 'text/html');res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font:15px Arial}.sr-only{position:absolute;clip:rect(0,0,0,0)}' + css + '</style><div id="root"></div><script>' + js.replaceAll('</script', '<\\/script') + '</script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({ executablePath, headless: true });
});
after(async () => { await browser?.close();if (server) await new Promise(resolve => server.close(resolve)); });
async function pageFor(t, kind) {
  const page = await browser.newPage();const errors = [];page.on('pageerror', e => errors.push(e.message));
  t.after(async () => { try { assert.deepEqual(errors, []); } finally { await page.close(); } });
  if (kind.startsWith('beauty')) await page.addInitScript(() => { window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} }; });
  await page.goto(base + '/' + kind);await page.waitForFunction(() => window.ready);return page;
}

test('dedicated Library uses accepted photos and loads more without hidden Love/moderation reads', options, async t => {
  const page = await pageFor(t, 'beauty');await page.getByRole('heading', { name: 'Your photo library' }).waitFor();await page.waitForTimeout(100);
  assert.equal(await page.locator('.beauty-library a').count(), 1);
  assert.deepEqual(await page.evaluate(() => ({ saved: h.savedReads.length, hidden: h.hiddenReads, timeline: h.timelineReads })), { saved: 0, hidden: 0, timeline: 0 });
  assert.equal(await page.locator('section[aria-label="Beauty timeline"]').count(), 0, 'dedicated Library must not mount invisible post cards');
  await page.getByRole('button', { name: 'Load more photos', exact: true }).click();await page.waitForFunction(() => document.querySelectorAll('.beauty-library a').length === 2);
  assert.deepEqual(await page.evaluate(() => ({ saved: h.savedReads.length, hidden: h.hiddenReads, timeline: h.timelineReads, writes: h.writes.length })), { saved: 0, hidden: 0, timeline: 1, writes: 0 });
});

test('ordinary profile Overview and Posts retain their required Love and moderation reads', options, async t => {
  const page = await pageFor(t, 'beauty?profile=1');
  await page.getByRole('heading', { name: 'Latest post', exact: true }).waitFor();await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => h.savedReads.length), 1); // Ordinary profile semantics stay intact.
  assert.equal(await page.evaluate(() => h.hiddenReads), 1);
  await page.getByRole('button', { name: 'My posts', exact: true }).click();await page.getByRole('heading', { name: 'Moments & Transformations' }).waitFor();
  assert.equal(await page.locator('.beauty-post').count(), 1);
  assert.equal(await page.evaluate(() => h.savedReads.length), 1);
  assert.equal(await page.evaluate(() => h.writes.length), 0);
});

test('Services explicit edit delegates the exact service to authenticated HTTPS Settings without native rereads',options,async t=>{
 const page=await pageFor(t,'services?service=service1');await page.waitForFunction(()=>h.navigation.length===1);const [call]=await page.evaluate(()=>h.navigation);const url=new URL(call.path,'https://reylumi.com');assert.equal(url.pathname,'/settings');assert.equal(url.searchParams.get('section'),'salon-salon1-services');assert.equal(url.searchParams.get('service'),'service1');assert.equal(call.replace,true);assert.deepEqual(await page.evaluate(()=>({reads:h.reads,contexts:h.contexts,commands:h.commands})),{reads:[],contexts:0,commands:[]});
});
test('Services ordinary fallback stays in current salon and unmanaged workspace cannot redirect to private Settings',options,async t=>{
 const page=await pageFor(t,'services');await page.waitForFunction(()=>h.navigation.length===1);const [call]=await page.evaluate(()=>h.navigation);const url=new URL(call.path,'https://reylumi.com');assert.equal(url.searchParams.get('section'),'salon-salon1-services');assert.equal(url.searchParams.has('service'),false);await page.evaluate(()=>window.showServices(false));await page.getByRole('alert').filter({hasText:'Choose a salon you manage'}).waitFor();assert.deepEqual(await page.evaluate(()=>({navigation:h.navigation,reads:h.reads,contexts:h.contexts,commands:h.commands})),{navigation:[],reads:[],contexts:0,commands:[]});
});
