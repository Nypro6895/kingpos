import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import test from 'node:test';
import ts from 'typescript';

test('installed command boundary retains all405 native109 commands and adds only the three reviewed exports',()=>{
 const baseline=JSON.parse(readFileSync('tests/fixtures/native109-command-contract.json','utf8'));
 const policy=JSON.parse(readFileSync('lib/app-local-command-policy.json','utf8'));
 const current=Object.entries(policy.modules).flatMap(([module,names])=>names.map(name=>module+'#'+name)).sort();
 assert.equal(baseline.commands.length,405);assert.equal(current.length,408);assert.equal(new Set(current).size,408);
 for(const command of baseline.commands)assert(current.includes(command),command);
 assert.deepEqual(current.filter(c=>!baseline.commands.includes(c)),[
  'app/pos/portable/actions.ts#portableCancelPosHeldTicket',
  'app/salon-profile/operating-hours-actions.ts#saveProfileStatusOverride',
  'app/service-relay/actions.ts#cancelPosHeldTicket',
 ]);
 const text=readFileSync('lib/app-local-commands-server.generated.ts','utf8');
 const ast=ts.createSourceFile('registry.ts',text,ts.ScriptTarget.Latest,true);
 const ids=ast.statements.flatMap(n=>ts.isVariableStatement(n)?n.declarationList.declarations.flatMap(d=>d.name.getText(ast)==='commands'&&d.initializer&&ts.isObjectLiteralExpression(d.initializer)?d.initializer.properties.map(p=>p.name?.text):[]):[]);
 const expected=current.map(c=>'action.'+createHash('sha256').update(c).digest('hex').slice(0,24)).sort();
 assert.deepEqual(ids.sort(),expected,'registry uses exactly the reviewed stable command identifiers');
 assert.match(text,/if\(!action\)throw Object\.assign\(new Error\("Unsupported form"\)/,'unregistered commands remain rejected');
});
