import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

// Sign the actual streamed body and run the handler + production verifier.
// Only the settings lookup and downstream provider operations are replaced.
function load(file, dependencies = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, {
    exports, Response, Buffer, TextDecoder, Uint8Array, setTimeout, clearTimeout,
    require(name) {
      assert.ok(Object.hasOwn(dependencies, name), `Unmocked dependency ${name}`);
      return dependencies[name];
    },
  });
  return exports;
}

const { paymentSignature } = load("lib/platform-payment.ts", {
  "server-only": {}, "node:crypto": crypto, "./market-payments": {},
});
const reader = load("lib/request-body.ts");
const key = crypto.randomBytes(32).toString("hex");
const payload = '{ "id": "evt_fixture", "message": "Thử thanh toán 🌼" }\n';
function signature(raw, ageSeconds = 0) {
  const stamp = Math.floor(Date.now() / 1000) - ageSeconds;
  const digest = crypto.createHmac("sha256", key).update(`${stamp}.${raw}`).digest("hex");
  return `t=${stamp},v1=${digest}`;
}
function handler() {
  const processed = [];
  let offline = false;
  const { POST } = load("app/api/payments/webhook/route.ts", {
    "next/server": { NextResponse: Response },
    "@/lib/request-body": reader,
    "@/lib/platform-payment": { paymentSignature, paymentConfig: async () => ({ webhookSecret: key }) },
    "@/lib/market-card": {
      async processCardEvent(id) {
        if (offline) throw Error("internal detail");
        processed.push(id);
      },
    },
  });
  return {
    processed,
    setOffline(value) { offline = value; },
    send(header, body = payload) {
      return POST(new Request("https://fixture.invalid/api/payments/webhook", {
        method: "POST",
        headers: { "stripe-signature": header },
        body,
      }));
    },
  };
}

test("a second v1 signature can verify the original UTF-8 bytes during key rotation", async () => {
  const hook = handler();
  const rotated = signature(payload).replace(",v1=", ",v1=00,v1=");
  assert.equal((await hook.send(rotated)).status, 200);
  assert.deepEqual(hook.processed, ["evt_fixture"]);
});

test("missing, wrong-version, expired, future and modified payments cannot reach fulfillment", async () => {
  const hook = handler();
  for (const header of [
    "", signature(payload).replace("v1=", "v0="), signature(payload, 310),
    signature(payload, -310), signature(payload.trim()), signature(payload.replace("evt_fixture", "evt_other")),
  ]) {
    assert.equal((await hook.send(header)).status, 400);
  }
  assert.deepEqual(hook.processed, []);
});

test("a signed delivery stays retryable after an outage without exposing the provider error", async () => {
  const hook = handler();
  hook.setOffline(true);
  const failure = await hook.send(signature(payload));
  assert.equal(failure.status, 500);
  assert.doesNotMatch(await failure.text(), /internal detail/);
  assert.deepEqual(hook.processed, []);
  hook.setOffline(false);
  assert.equal((await hook.send(signature(payload))).status, 200);
  assert.deepEqual(hook.processed, ["evt_fixture"]);
});
