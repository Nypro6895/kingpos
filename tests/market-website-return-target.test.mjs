import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import Module from 'node:module';
import { build } from 'esbuild';

const root = path.resolve(process.env.S04_SOURCE_ROOT || '.');
const salon = '00000000-0000-4000-8000-000000000204';
const result = await build({
  stdin: { resolveDir: root, loader: 'tsx', contents: `
    import React from 'react';
    import { renderToStaticMarkup } from 'react-dom/server';
    import { TaxPaymentReturnLinks } from './app/market/tax-payment-return-links';
    import ReturnPage from './app/(legal)/market/payment-return/page';
    export function render(query) {
      globalThis.returnQuery = query;
      return renderToStaticMarkup(<TaxPaymentReturnLinks />);
    }
    export async function renderFallback(query) {
      globalThis.returnSuspend = true;
      try {
        const page = await ReturnPage({searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(query)))});
        return renderToStaticMarkup(page);
      } finally { globalThis.returnSuspend = false; }
    }
  ` },
  bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic',
  alias: { '@': root },
  plugins: [{ name: 'navigation-render-boundary', setup(api) {
    api.onResolve({ filter: /^next\/(navigation|link)$|^@\/components\/experience-page$/ }, args => ({ path: args.path, namespace: 'render' }));
    api.onLoad({ filter: /.*/, namespace: 'render' }, args => ({ loader: 'tsx', resolveDir: root, contents:
      args.path === 'next/navigation'
        ? `export function useSearchParams() { if (globalThis.returnSuspend) throw new Promise(() => {}); return new URLSearchParams(globalThis.returnQuery); }`
        : args.path === 'next/link'
          ? `import React from 'react'; export default function Link(props) { return <a {...props} />; }`
          : `export function withExperiencePage(page) { return page; }`
    }));
  } }],
});
const compiled = new Module(path.join(root, 'tests', 'return-render.cjs'));
compiled.filename = path.join(root, 'tests', 'return-render.cjs');
compiled.paths = Module._nodeModulePaths(root);
compiled._compile(result.outputFiles[0].text, compiled.filename);
const { render, renderFallback } = compiled.exports;
function links(html) {
  return [...html.matchAll(/href="([^"]+)"/g)].map(match => match[1].replaceAll('&amp;', '&'));
}
function website(query) { return links(render(query))[1]; }
function app(query) { return links(render(query))[0]; }

test('website continuation preserves the target salon and distinguishes received from cancelled', () => {
  assert.equal(website(`salon=${salon}`), `/market?payment=received&salon=${salon}`);
  assert.equal(website(`salon=${salon}&cancelled=1`), `/market?payment=cancelled&salon=${salon}`);
  assert.equal(website(`salon=${salon}&cancelled=0`), `/market?payment=received&salon=${salon}`);
});

test('malformed or absent salon cannot become a continuation target', () => {
  for (const query of ['', 'salon=other', 'salon=%2Fadmin', 'salon=javascript%3Aalert(1)']) {
    assert.equal(website(query), '/market?payment=received');
    assert.equal(app(query), 'reylumi://market');
  }
});

test('Tax owner return keeps its allowlisted page and only cancelled=1 bypasses payment checking', () => {
  const query = `salon=${salon}&return=${encodeURIComponent('/payroll/tax-company/workspace?ignored=1')}`;
  assert.equal(website(query), `/payroll/tax-company/workspace?salon=${salon}&activation=payment`);
  assert.equal(website(query + '&cancelled=1'), `/payroll/tax-company/workspace?salon=${salon}`);
  assert.equal(website(query + '&cancelled=0'), `/payroll/tax-company/workspace?salon=${salon}&activation=payment`);
});

test('foreign return targets stay in Market and retain only the validated salon', () => {
  for (const target of ['https://evil.invalid/market', '/admin', '//evil.invalid/']) {
    assert.equal(website(`salon=${salon}&return=${encodeURIComponent(target)}`), `/market?payment=received&salon=${salon}`);
  }
});

test('Tax product setup retains its existing payment-verification destination', () => {
  assert.equal(website(`plugin=tax-company&salon=${salon}`), `/payroll/tax-company/settings?salon=${salon}&setup=1&activation=payment`);
});

test('app anchor carries only validated salon and exact cancellation, not arbitrary payment claims', () => {
  const extras = '&plugin=tax-company&return=%2Fadmin&account=other&paid=true&session_id=forged';
  assert.equal(app(`salon=${salon}&cancelled=1${extras}`), `reylumi://market?salon=${salon}&cancelled=1`);
  assert.equal(app(`salon=${salon}&cancelled=0${extras}`), `reylumi://market?salon=${salon}`);
  assert.equal(app(`salon=invalid&cancelled=1${extras}`), 'reylumi://market?cancelled=1');
});

test('server fallback and client links agree for ordinary Market received and cancelled returns', async () => {
  for (const query of [`salon=${salon}`, `salon=${salon}&cancelled=1`, `salon=${salon}&cancelled=0`, 'salon=invalid&cancelled=1', 'cancelled=1']) {
    assert.deepEqual(links(await renderFallback(query)), links(render(query)), query);
  }
});

test('app return retains salon and cancellation when URLSearchParams.size is unavailable', () => {
  const descriptor = Object.getOwnPropertyDescriptor(URLSearchParams.prototype, 'size');
  assert.ok(descriptor?.configurable, 'the legacy-browser fixture must be restorable');
  try {
    delete URLSearchParams.prototype.size;
    assert.equal(new URLSearchParams('present=1').size, undefined);
    assert.equal(app(`salon=${salon}`), `reylumi://market?salon=${salon}`);
    assert.equal(app(`salon=${salon}&cancelled=1`), `reylumi://market?salon=${salon}&cancelled=1`);
    assert.equal(app('cancelled=1'), 'reylumi://market?cancelled=1');
    assert.equal(app('salon=invalid'), 'reylumi://market');
  } finally {
    Object.defineProperty(URLSearchParams.prototype, 'size', descriptor);
  }
});
