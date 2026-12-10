import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import test from "node:test";
import { build } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const bundled = await build({
  entryPoints: ["components/booking-ui/booking-note.tsx"],
  bundle: true,
  platform: "node",
  format: "cjs",
  write: false,
  jsx: "automatic",
  loader: { ".css": "empty", ".module.css": "empty" },
  external: ["react", "react/*"],
  plugins: [{
    name: "render-boundaries",
    setup(builder) {
      builder.onResolve({ filter: /^(next\/link|@\/components\/workspace-language)$/ }, args => ({ path: args.path, namespace: "render-boundary" }));
      builder.onLoad({ filter: /.*/, namespace: "render-boundary" }, () => ({
        loader: "tsx",
        contents: `import React from "react";
          export function WorkspaceText({text}) { return text; }
          export default function Link({prefetch, children, ...props}) { return <a {...props}>{children}</a>; }`,
      }));
    },
  }],
});
const loaded = { exports: {} };
new Function("require", "module", "exports", bundled.outputFiles[0].text)(createRequire(resolve("package.json")), loaded, loaded.exports);
const { BookingNote } = loaded.exports;
const render = text => renderToStaticMarkup(createElement(BookingNote, { text }));
const uuid = "00000000-0000-4000-8000-000000000042";
const look = `https://reylumi.com/explore/posts/looks/${uuid}`;

test("persisted note preserves multiline user text and exposes original post as a labeled link", () => {
  const html = render(`Please keep the shape square.\n\nBooked from post: ${look}\nThank you!`);
  assert.match(html, /Please keep the shape square\.\n\nBooked from post: /);
  assert.match(html, /\nThank you!/);
  assert.ok(html.includes(`href="${look}"`));
  assert.match(html, />View original post<\/a>/);
  assert.equal((html.match(/<a\b/g) ?? []).length, 1);
  assert.doesNotMatch(html, /target=/);
});

test("supported salon looks, updates and Beauty posts remain distinct destinations", () => {
  const urls = [look, `https://reylumi.com/explore/posts/updates/${uuid}`, `https://reylumi.com/explore/beauty/${uuid}/posts/${uuid}`];
  const html = render(urls.join("\n"));
  assert.equal((html.match(/<a\b/g) ?? []).length, urls.length);
  for (const url of urls) assert.ok(html.includes(`href="${url}"`));
});

test("unsafe schemes, credentials, external sites and unsupported Reylumi links remain escaped text", () => {
  const notes = [
    `javascript:alert(1)`,
    `data:text/html,<script>alert(1)</script>`,
    `http://reylumi.com/explore/posts/looks/${uuid}`,
    `https://evil.test/explore/posts/looks/${uuid}`,
    `https://reylumi.com.evil.test/explore/posts/looks/${uuid}`,
    `https://person@reylumi.com/explore/posts/looks/${uuid}`,
    `https://reylumi.com/book/${uuid}`,
    `${look}?redirect=javascript:alert(1)`,
    `${look}#unsafe`,
    `<img src=x onerror=alert(1)>`,
  ];
  const html = render(notes.join("\n"));
  assert.doesNotMatch(html, /<a\b|<script\b|<img\b/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /javascript:alert\(1\)/);
});

test("ordinary notes and empty strings do not add link controls or interpret markup", () => {
  assert.doesNotMatch(render(""), /<a\b/);
  const html = render(`Use <b>soft pink</b> & keep it short.\n\tNo extra glitter.`);
  assert.match(html, /Use &lt;b&gt;soft pink&lt;\/b&gt; &amp; keep it short\.\n\tNo extra glitter\./);
  assert.doesNotMatch(html, /<b>|<a\b/);
});
