import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
/** Use the real adapter's capability-absent branch for HTTP/iOS fixtures. */
export function noDesktopReceipt(window = {}) {
 const exports = {};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/portable-desktop-receipt.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{
  exports,window,require:name=>name.endsWith('portable-device-storage')?{desktopDevice:()=>undefined}:{appLocalRequestId:()=>crypto.randomUUID(),validWorkstationPreview:()=>true},
 });
 return exports;
}
