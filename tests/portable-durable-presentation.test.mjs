import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function module(file, dependencies = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require: name => {
    assert.ok(name in dependencies, `Unexpected import ${name}`);
    return dependencies[name];
  } });
  return exports;
}
const ios = module('lib/ios-client.ts');
const { portableNativePlatform, portableDurablePresentation } = module('lib/portable-native-platform.ts', { './ios-client': ios });

test('packaged presentation preserves Windows and native offline shell without treating browser iPad as durable', () => {
  const safari = 'Mozilla/5.0 (iPad; CPU OS 17_7_11 like Mac OS X) AppleWebKit/605.1.15 Version/17.7 Mobile/15E148 Safari/604.1';
  const ipadDesktop = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/17.7 Safari/605.1.15';
  for (const ua of [safari, ipadDesktop, undefined, '', 'ElectronFake/1.0', 'xReylumiIOS/1.0', 'ReylumiAndroid/1.0']) {
    assert.equal(portableDurablePresentation(ua), false, String(ua));
    assert.equal(portableNativePlatform(ua), null);
  }
  const windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/142.0.0.0 Electron/39.2.5 Safari/537.36';
  assert.equal(portableDurablePresentation(windows), true);
  assert.equal(portableNativePlatform(windows), null, 'Windows presentation does not become native authorization/platform');
  assert.equal(portableDurablePresentation(safari + ' ReylumiIOS/1.0.1'), true);
  assert.equal(portableNativePlatform(safari + ' ReylumiIOS/1.0.1'), 'ios');
  assert.equal(portableDurablePresentation('Android ReylumiAndroid/1.0 ReylumiAndroidPOS/1.0'), true);
  assert.equal(portableNativePlatform('Android ReylumiAndroid/1.0 ReylumiAndroidPOS/1.0'), 'android');
});
