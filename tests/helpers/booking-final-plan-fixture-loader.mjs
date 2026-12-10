import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
const require=createRequire(import.meta.url);

/** Reuse the actual scheduler/add-on fixture without registering its test suite.
 * Record mode exports the same SQL for an isolated multi-session PostgreSQL QA. */
export async function loadFinalPlanFixture({recordOnly=false}={}) {
 const source=readFileSync('tests/booking-final-plan.integration.test.mjs','utf8');
 const boundary=source.indexOf('const scalar =');
 if(boundary<0||!source.slice(0,boundary).includes('async function fixture()'))throw Error('Final-plan fixture boundary changed');
 const result=await build({stdin:{contents:source.slice(0,boundary)+'\nexport {fixture};',resolveDir:process.cwd(),loader:'js'},bundle:true,write:false,platform:'node',format:'cjs',packages:'external',plugins:recordOnly?[{name:'sql-recorder',setup(api){
  api.onResolve({filter:/^@electric-sql\/pglite(?:\/contrib\/btree_gist)?$/},args=>({path:args.path,namespace:'recorder'}));
  api.onLoad({filter:/.*/,namespace:'recorder'},args=>({contents:args.path.endsWith('btree_gist')?'export const btree_gist={};':'export class PGlite { statements=[]; async exec(sql){this.statements.push(sql);return [];} async close(){} }',loader:'js'}));
 }}]:[]});
 const module={exports:{}};new Function('module','exports','require',result.outputFiles[0].text)(module,module.exports,require);
 return module.exports.fixture();
}
