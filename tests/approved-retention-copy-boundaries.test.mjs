import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import Module from 'node:module';import {build} from 'esbuild';import {createElement} from 'react';import {renderToStaticMarkup} from 'react-dom/server';
const approved=JSON.parse(fs.readFileSync('tests/fixtures/approved-retention-copy-boundaries-20261128.json'));
const config=fs.readFileSync('lib/reylumi-config.ts','utf8'),names=['LEGAL_EFFECTIVE_DATE','LEGAL_LAST_UPDATED','REYLUMI_APP_NAME'];
const values=Object.fromEntries(names.map(name=>[name,config.match(new RegExp('export const '+name+' = "([^"]+)"'))?.[1]]));assert.ok(Object.values(values).every(value=>typeof value==='string'));
const bundle=await build({stdin:{contents:"export * from './lib/legal-policies';export {LegalDocumentPage} from './app/legal/legal-components';",resolveDir:process.cwd(),sourcefile:'approved-retention-copy-fixture.ts'},bundle:true,write:false,platform:'node',format:'cjs',packages:'external',plugins:[{name:'public-config-only',setup(b){b.onResolve({filter:/^@\/lib\/reylumi-config$/},()=>({path:'config',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:Object.entries(values).map(([key,value])=>'export const '+key+'='+JSON.stringify(value)+';').join('\n')}));}}]});
const loaded=new Module(path.join(process.cwd(),'approved-retention-copy-fixture.cjs'));loaded.filename=path.join(process.cwd(),'approved-retention-copy-fixture.cjs');loaded.paths=Module._nodeModulePaths(process.cwd());loaded._compile(bundle.outputFiles[0].text,loaded.filename);const {legalDocuments,LegalDocumentPage}=loaded.exports;
test('rendered retention language restores exact approved purpose-limited copy without operational deletion promises',()=>{
 const privacy=legalDocuments.privacy,paragraphs=privacy.sections.flatMap(section=>section.blocks.filter(block=>block.type==='paragraph').map(block=>block.content.map(part=>typeof part==='string'?part:part.text).join('')));
 for(const paragraph of approved.paragraphs)assert.ok(paragraphs.includes(paragraph),'exact approved paragraph remains in actual privacy document');
 const html=Object.values(legalDocuments).map(document=>renderToStaticMarkup(createElement(LegalDocumentPage,{document}))).join('\n');
 for(const unsupported of ['The ordinary copy is scheduled for deletion 30 days','Eligible new exports enter scheduled file cleanup','normally completes within 24 hours'])assert.equal(html.includes(unsupported),false);
 assert.ok(html.includes('Reylumi LLC'));assert.ok(html.includes('OpenAI'));assert.ok(html.includes('explicit permission for the post'));assert.ok(html.includes('does not send private payroll, tax, bank, or support uploads'));
});
test('the deletion email uses the approved qualified retention language while optional cleanup stays separate',()=>{
 const worker=fs.readFileSync('lib/account-erasure-worker.ts','utf8');assert.ok(worker.includes(approved.email));assert.ok(worker.includes('const portableTransientCleanup=await cleanupPortableWorkstationTransients(client);'));assert.ok(worker.includes('await rpc(client,\'finish_account_erasure\''));
 assert.equal(worker.includes('Some business, payroll, tax, audit and security records may remain under applicable retention rules'),false);
});
