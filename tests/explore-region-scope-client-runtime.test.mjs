import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import test from 'node:test';
import vm from 'node:vm';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import ts from 'typescript';

const row = (patch = {}) => ({
  id: 'king-wi', kind: 'salon', label: 'King Nails Spa LLC', detail: 'Milwaukee, WI',
  query: 'King Nails Spa LLC', target: 'salons', ...patch,
});

test('input validates optional regional suggestion metadata while retaining legacy and non-salon choices', () => {
  const source = ts.createSourceFile('input.tsx', readFileSync('app/explore/explore-search-input.tsx', 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const parser = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'suggestions');
  assert.ok(parser, 'exercise the actual network-response validator');
  const code = ts.transpileModule(parser.getText(source) + '\nglobalThis.validate = suggestions;', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const context = {};
  vm.runInNewContext(code, context);
  const accepted = context.validate([
    row(), row({ id: 'same-zip', scope: 'A', scopeLabel: '53218' }),
    row({ id: 'wider-wi', scope: 'B', scopeLabel: 'Other salons in WI' }),
    row({ id: 'service', kind: 'service', label: 'Gel nails', query: 'gel nails' }),
    row({ id: 'idea', kind: 'idea', label: 'French nail designs', query: 'French nail design' }),
  ]);
  assert.equal(accepted.length, 5);
  for (const patch of [{ scope: 'C' }, { scope: 3 }, { scopeLabel: {} }, { scopeLabel: 'x'.repeat(161) }]) {
    assert.equal(context.validate([row(patch)]).length, 0, `reject malformed regional metadata: ${JSON.stringify(patch)}`);
  }
  assert.equal(context.validate(Array.from({ length: 20 }, (_, index) => row({ id: String(index) }))).length, 8);
});

test('changed ZIP cancels stale suggestions; broader-area labels stay visible and selection keeps normal search behavior', { timeout: 30000 }, async () => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React,{useState} from 'react';import{createRoot}from'react-dom/client';
      import{ExploreSearchInput}from'./app/explore/explore-search-input';
      window.requests=[];window.searches=[];window.selected=[];window.finished=[];
      window.fetch=(url,options)=>new Promise(resolve=>window.requests.push({url,signal:options.signal,resolve}));
      window.finish=(index,rows)=>{window.requests[index].resolve({ok:true,json:async()=>({suggestions:rows})});window.finished.push(index)};
      function App(){
        const[query,setQuery]=useState(''),[location,setLocation]=useState('53218'),[category,setCategory]=useState('Nails');
        window.setRegion=setLocation;window.setCategory=setCategory;
        return <form onSubmit={event=>event.preventDefault()}><ExploreSearchInput id="query" defaultValue={query}
          className="" placeholder="Search" category={category} location={location} scopePolicy="fixed"
          onLiveSearch={value=>{window.searches.push(value);setQuery(value)}}
          onSuggestionSelect={option=>{window.selected.push(option);setQuery(option.query)}}/></form>;
      }
      createRoot(document.getElementById('root')).render(<App/>);
    ` }, bundle: true, write: false, format: 'iife', jsx: 'automatic', alias: { '@': process.cwd() },
    plugins: [{ name: 'regional-suggestion-fixture', setup(builder) {
      builder.onResolve({ filter: /^@\/components\/workspace-language$/ }, args => ({ path: args.path, namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ loader: 'tsx', contents: 'export const WorkspaceText=({text})=>text;' }));
    } }],
  });
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', req.url === '/bundle.js' ? 'application/javascript' : 'text/html');
    res.end(req.url === '/bundle.js' ? bundle.outputFiles[0].text : '<!doctype html><html><body><div id="root"></div><script src="/bundle.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, channel: 'chrome' });
    const page = await browser.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`, { waitUntil: 'load' });
    const input = page.locator('#query');
    await input.fill('king na');
    await page.waitForFunction(() => window.requests.length === 1);
    assert.equal(new URL(await page.evaluate(() => window.requests[0].url), 'https://example.test').searchParams.get('location'), '53218');
    await page.evaluate(() => window.setRegion('53222'));
    await page.waitForFunction(() => window.requests.length === 2);
    assert.equal(await page.evaluate(() => window.requests[0].signal.aborted), true);
    assert.equal(new URL(await page.evaluate(() => window.requests[1].url), 'https://example.test').searchParams.get('location'), '53222');
    await page.evaluate(current => window.finish(1, [current]), row({ scope: 'B', scopeLabel: 'Other salons in WI' }));
    await page.waitForFunction(() => document.querySelector('[role="option"]')?.textContent.includes('King Nails Spa LLC'));
    const option = page.getByRole('option');
    assert.equal(await option.count(), 1);
    assert.match(await option.innerText(), /Other salons in WI/, 'a broader-region suggestion cannot look like a same-ZIP match');
    await page.evaluate(stale => window.finish(0, [stale]), row({ id: 'stale', label: 'Stale King from previous ZIP' }));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.getByText('Stale King from previous ZIP').count(), 0);
    await input.press('ArrowDown');
    await input.press('Enter');
    assert.equal(await page.getByRole('option').count(), 0);
    assert.equal(await input.inputValue(), 'King Nails Spa LLC');
    assert.equal(await page.evaluate(() => window.selected.at(-1).query), 'King Nails Spa LLC');
    assert.equal(await page.evaluate(() => window.selected.at(-1).scope), 'B');
    assert.equal(await page.evaluate(() => document.activeElement?.id === 'query'), false, 'selection still dismisses the input keyboard');

    await input.fill('Fre');
    await page.waitForFunction(() => window.requests.length === 3);
    await page.evaluate(() => window.setCategory('All'));
    await page.waitForFunction(() => window.requests.length === 4);
    assert.equal(await page.evaluate(() => window.requests[2].signal.aborted), true);
    assert.equal(new URL(await page.evaluate(() => window.requests[3].url), 'https://example.test').searchParams.get('category'), 'All');
    await page.evaluate(() => window.finish(3, [{id:'idea:french',kind:'idea',label:'French nail designs',detail:'Styles',query:'French nail design',category:'Nails',target:'salons'}]));
    await page.evaluate(stale => window.finish(2, [stale]), row({ id: 'stale-category', label: 'Stale previous category' }));
    await page.getByRole('option').click();
    assert.equal(await page.evaluate(() => window.selected.at(-1).kind), 'idea');
    assert.equal(await input.inputValue(), 'French nail design');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
