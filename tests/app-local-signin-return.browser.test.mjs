import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import test from 'node:test';

// Exercise the real dialog, effects and portal. Only the native presenter,
// translations and tracing are replaced. Admission remains a parent prop.
const entry = `
  import { createRoot } from 'react-dom/client';
  import { AppLocalSessionExpiryPrompt, useAppLocalSignInPresentation } from './components/app-local-session-expiry-prompt';
  const root = createRoot(document.getElementById('root'));
  window.attempts = [];
  window.presenter = { openOnline(path) {
    return new Promise((resolve, reject) => window.attempts.push({ path, resolve, reject }));
  } };
  function Shell({ auth, next }) {
    const presentation = useAppLocalSignInPresentation(auth, next);
    return <AppLocalSessionExpiryPrompt key={auth === null ? 'public' : 'fixture'} presentation={presentation}
      authenticated={auth} scope={auth === null ? undefined : 'fixture'}
      signInReturnPath={next} onContinueAsGuest={() => { window.choseGuest = true; window.renderPrompt(false, null); }} />
  }
  window.renderPrompt = (auth, next = '/staff/today?day=today') => root.render(<Shell auth={auth} next={next} />);
  window.returnVisible = token => {
    window.__reylumiHostedReturn = token;
    window.dispatchEvent(new Event('reylumi:app-local-return-visible'));
  };
  window.renderPrompt(null);
`;
const stubs = {
  '@/lib/app-local-host': 'export const getAppLocalHost = () => window.presenter;',
  '@/lib/experience-trace': 'export const nextExperienceTraceOperation = () => 0, recordExperienceTrace = () => {};',
  './workspace-language': 'export const WorkspaceText = ({ text }) => text;',
};
test('an expired private route can open sign-in again after verified guest return', async t => {
  const script = await build({
    stdin: { contents: entry, loader: 'tsx', resolveDir: process.cwd() },
    bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'host-fixture', setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => Object.hasOwn(stubs, args.path) ? { path: args.path, namespace: 'fixture' } : null);
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: stubs[args.path] }));
    } }],
  });
  const browser = await chromium.launch({ executablePath: process.env.TEST_BROWSER_PATH || undefined });
  t.after(() => browser.close());
  async function fixture(child) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    const errors = [];
    child.after(async () => { await page.close(); assert.deepEqual(errors, []); });
    page.on('pageerror', error => errors.push(error.name));
    await page.route('**/*', route => { errors.push('network'); return route.abort(); });
    await page.setContent('<div id="root"></div>');
    await page.addScriptTag({ content: script.outputFiles[0].text });
    await page.waitForFunction(() => window.attempts.length === 1);
    const dialog = page.getByRole('dialog');
    const signIn = dialog.getByRole('button', { name: 'Sign in', exact: true });
    const opening = dialog.getByRole('button', { name: 'Opening sign-in…' });
    const guest = dialog.getByRole('button', { name: 'Continue as guest' });
    await opening.waitFor();
    const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    return { page, dialog, signIn, opening, guest, settle };
  }
  await t.test('host acknowledgement and unrelated foreground events cannot unlock the current presentation', async child => {
    const { page, guest, opening, signIn, settle } = await fixture(child);
    await page.evaluate(() => { window.attempts[0].resolve(); window.renderPrompt(false); });
    await settle();
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('reylumi:app-local-return-visible'));
    });
    await settle();
    assert.ok(await opening.isDisabled() && await guest.isEnabled());
    await page.evaluate(() => window.returnVisible('first'));
    await signIn.waitFor();
    await signIn.evaluate(button => { button.click(); button.click(); });
    await opening.waitFor();
    await page.evaluate(() => { window.returnVisible('first'); document.dispatchEvent(new Event('visibilitychange')); });
    await settle();
    assert.ok(await opening.isDisabled());
    assert.deepEqual(await page.evaluate(() => window.attempts.map(a => a.path)), Array(2).fill('/login?next=%2Fstaff%2Ftoday%3Fday%3Dtoday'));
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      window.returnVisible('second');
    });
    await settle();
    assert.ok(await opening.isDisabled());
    await page.evaluate(() => {
      delete document.visibilityState;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await signIn.waitFor();
    assert.equal(await page.evaluate(() => window.attempts.length), 2);
  });
  await t.test('visibility before guest admission, stale error after retry and guest exit', async child => {
    const { page, guest, dialog, opening, signIn, settle } = await fixture(child);
    await page.evaluate(() => window.returnVisible('guest-confirmation'));
    await settle();
    assert.ok(await opening.isDisabled());
    await page.evaluate(() => window.renderPrompt(false));
    await signIn.click();
    await opening.waitFor();
    await page.evaluate(() => window.attempts[0].reject(new Error('old attempt')));
    await settle();
    assert.ok(await opening.isDisabled());
    assert.equal(await dialog.getByRole('alert').count(), 0);
    await guest.click();
    await dialog.waitFor({ state: 'hidden' });
    await page.evaluate(() => window.attempts[1].reject(new Error('after guest exit')));
    await settle();
    assert.ok(await page.evaluate(() => window.choseGuest && window.attempts.length === 2));
    assert.equal(await dialog.count(), 0);
  });
  await t.test('a current launch failure is actionable and successful authentication dismisses the prompt', async child => {
    const { page, dialog, opening, signIn, settle } = await fixture(child);
    await page.evaluate(() => window.attempts[0].reject(new Error('offline')));
    await dialog.getByRole('alert').waitFor();
    await signIn.click();
    await opening.waitFor();
    assert.equal(await dialog.getByRole('alert').count(), 0);
    await page.evaluate(() => window.renderPrompt(true, null));
    await dialog.waitFor({ state: 'hidden' });
    await page.evaluate(() => window.attempts[1].reject(new Error('late')));
    await settle();
    assert.equal(await dialog.count(), 0);
    assert.equal(await page.evaluate(() => window.attempts.length), 2);
  });
});
