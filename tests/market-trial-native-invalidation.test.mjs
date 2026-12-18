import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { build } from "esbuild";
import ts from "typescript";

// Exercise the real installed-client adapter in memory. Importing the build
// script as a module would regenerate the checkout's command tables and assets.
const root = process.cwd();
const direct = "app/market/trial-actions.ts";
const scoped = "app/market/scoped-market-actions.ts";
const commandId = key => "action." + createHash("sha256").update(key).digest("hex").slice(0, 24);

async function generatedMarketActions() {
  const file = "scripts/build-app-local-bundle.mjs";
  const ast = ts.createSourceFile(file, await fs.readFile(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const plugin = ast.statements.filter(ts.isVariableStatement)
    .flatMap(statement => [...statement.declarationList.declarations])
    .find(declaration => declaration.name.getText(ast) === "nextPlugin")?.initializer;
  assert.ok(plugin, "installed-client esbuild plugin");
  const policy = JSON.parse(await fs.readFile("lib/app-local-command-policy.json", "utf8"));
  const pins = new Map();
  for (const module of [direct, scoped]) {
    for (const name of policy.modules[module]) {
      const key = module + "#" + name;
      pins.set(key, commandId(key));
    }
  }
  const adapter = new Function("fs", "path", "root", "ts", "commandNames", "unsupported", "wrappers",
    "return (" + plugin.getText(ast) + ")")(fs, path, root, ts, pins, new Map(), "test-wrappers");
  const result = await build({
    bundle: true, write: false, format: "cjs", platform: "browser", target: "safari16",
    stdin: {
      resolveDir: root,
      contents: [
        'export {marketTrialAction as directTrial} from "./app/market/trial-actions.ts";',
        'export {marketTrialAction as scopedTrial, startCardCheckout, saveBookingPolicy} from "./app/market/scoped-market-actions.ts";',
      ].join("\n"),
    },
    plugins: [{
      name: "observe-command-without-transport",
      setup(api) {
        api.onLoad({ filter: /app-local-command-client\.ts$/ }, () => ({
          contents: "export function invokeAppLocalCommand(id, values, invalidate, source) { return {id, values, invalidate, source}; }",
        }));
      },
    }, adapter],
  });
  const output = { exports: {} };
  new Function("module", result.outputFiles[0].text)(output);
  return output.exports;
}

test("installed Market invalidates only for an explicit trial start, preserving salon and purchase arguments", async () => {
  const actions = await generatedMarketActions();
  const salon = "10000000-0000-4000-8000-000000000001";
  for (const [source, action, prefix] of [
    [direct, actions.directTrial, []],
    [scoped, actions.scopedTrial, [salon]],
  ]) {
    for (const start of [false, true, undefined, "true", 1]) {
      const values = [...prefix, "booking-policy", start, salon];
      assert.deepEqual(action(...values), { id: commandId(source + "#marketTrialAction"), values, invalidate: start === true, source });
    }
    assert.equal(action(...prefix, "booking-policy").invalidate, false);
  }
  for (const name of ["startCardCheckout", "saveBookingPolicy"]) {
    const values = [salon, "booking-policy", false];
    assert.deepEqual(actions[name](...values), { id: commandId(scoped + "#" + name), values, invalidate: true, source: scoped });
  }
});
