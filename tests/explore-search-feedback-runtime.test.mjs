import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { createElement } from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';

function load(file, deps = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText, { exports, URLSearchParams, require: name => deps[name] ?? {} });
  return exports;
}
const discovery = load('lib/explore-feed-discovery.ts');
const feedback = load('lib/explore-search-recommendations.ts', { '@/lib/explore-feed-discovery': discovery });
const heading = patch => feedback.exploreSearchResultHeading({ query: 'king na', location: '53222', hasPrimaryResults: false,
  hasAnyResults: true, page: 1, hasMore: false, nextCursor: null, pending: false, ...patch });
const row = patch => ({ id: 'king', name: 'King Nails Spa LLC', searchScope: 'B', state: 'WI',
  scopeLabel: 'WI', recommendationAreaLabel: 'WI', isPrimaryMatch: false, resultGroup: 'reference', ...patch });

test('reference-only headings distinguish exhausted scope from loaded rows without claiming premature emptiness', () => {
  assert.equal(heading(), 'No matching salons in ZIP 53222');
  for (const patch of [{ hasMore: true }, { nextCursor: { session: 'continue' } }, { hasMore: undefined }, { page: 2 }]) {
    assert.equal(heading(patch), 'Suggestions for "king na"');
  }
  assert.equal(heading({ pending: true }), 'Loading results…');
  assert.equal(heading({ hasAnyResults: false, hasMore: true }), 'Loading results…');
  assert.equal(heading({ hasAnyResults: false }), 'No results found', 'genuine-empty wording remains compatible');
  assert.equal(heading({ location: '' }), 'No matching salons found');
  assert.equal(heading({ query: '', hasMore: true }), 'Suggestions to explore');
});

test('primary matches keep their existing heading even while a newer draft is pending', () => {
  assert.equal(heading({ hasPrimaryResults: true }), 'Results for "king na" in 53222');
  assert.equal(heading({ hasPrimaryResults: true, pending: true }), 'Results for "king na" in 53222');
  assert.equal(heading({ hasPrimaryResults: true, query: '' }), 'Salons in 53222');
  assert.equal(heading({ hasPrimaryResults: true, query: '', location: '' }), 'Recommended salons on Reylumi');
});

test('reference cues require agreeing server area evidence and keep A distinct from broader suggestions', () => {
  const describe = feedback.exploreSearchReferenceDescription;
  assert.equal(describe([row()], '53222'), 'Other salons in WI, outside ZIP 53222.');
  assert.equal(describe([row({ searchScope: 'A', postalCode: '53222' })], '53222'), 'Other salons in ZIP 53222.');
  assert.equal(describe([row({ searchScope: 'A' }), row({ id: 'other' })], '53222'), 'Other salons in ZIP 53222 and elsewhere in WI.');
  assert.equal(describe([row()], 'Milwaukee, WI'), 'Other salons in WI, outside Milwaukee, WI.');
  for (const rows of [[row({ scopeLabel: null, recommendationAreaLabel: null })], [row({ state: 'IL' })], [row(), row({ id: 'foreign', state: 'CA' })]]) {
    assert.equal(describe(rows, '53222'), 'Other salons outside your selected area.');
  }
  assert.equal(describe([row()], 'Chicago, IL'), 'Other salons outside your selected area.', 'a conflicting chosen state is never relabeled');
  assert.equal(describe([row()], ''), undefined, 'Anywhere never invents a selected area');
  assert.equal(describe([row()], 'Current location'), 'Other salons outside your selected area.', 'raw GPS does not acquire a guessed state');
  assert.equal(describe([row({ searchScope: 'A' })], 'Current location'), 'Other salons in your selected area.');
  assert.doesNotMatch(describe([row()], 'Current location'), /WI|mile|nearby|Milwaukee/);
});

test('display helpers leave the single suggestion group, row identities, order and evidence untouched', () => {
  const rows = [row({ id: 'first' }), row({ id: 'second', imageProvenance: 'suggested', distanceMiles: 4.3 })];
  const before = JSON.stringify(rows), grouped = feedback.groupExploreSearchRecommendations(rows, '53222');
  feedback.exploreSearchReferenceDescription(rows, '53222');
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].title, 'Suggestions');
  assert.equal(grouped[0].results, rows);
  assert.equal(grouped[0].results[0], rows[0]);
  assert.equal(JSON.stringify(rows), before);
});

test('actual reference wrapper displays one contextual cue before unchanged salon children', () => {
  const wrapper = load('app/explore/explore-search-recommendations.tsx', { 'react/jsx-runtime': jsxRuntime });
  const description = feedback.exploreSearchReferenceDescription([row()], '53222');
  const html = renderToStaticMarkup(createElement(wrapper.ExploreSearchRecommendations, { title: 'Suggestions', description },
    createElement('article', null, 'King Nails Spa LLC')));
  assert.match(html, /Other salons in WI, outside ZIP 53222\./);
  assert.equal((html.match(/<h2/g) ?? []).length, 1);
  assert.ok(html.indexOf('Other salons in WI') < html.indexOf('King Nails Spa LLC'));
  assert.doesNotMatch(html, /mile|nearby/);
});
