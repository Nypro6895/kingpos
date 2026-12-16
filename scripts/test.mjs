import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const browserCandidates = [
  process.env.TEST_BROWSER_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const browserPath = browserCandidates.find(file => existsSync(file));
const requested = process.argv.slice(2);
const files = requested.length ? requested : readdirSync('tests').filter(file => file.endsWith('.test.mjs')).map(file => path.join('tests', file));
const key = file => process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file);
const strictTest = key('tests/my-place-staff-accept-result.test.mjs');
const normalFiles = files.filter(file => key(file) !== strictTest);
const strictFiles = files.filter(file => key(file) === strictTest);
const env = {
  ...process.env,
  ESBUILD_MODULE_PATH: process.env.ESBUILD_MODULE_PATH || require.resolve('esbuild'),
  PGLITE_MODULE_PATH: process.env.PGLITE_MODULE_PATH || require.resolve('@electric-sql/pglite'),
  ...(browserPath ? { TEST_BROWSER_PATH: browserPath } : {}),
};
function run(args, childEnv = env) {
  const result = spawnSync(process.execPath, args, { stdio: 'inherit', env: childEnv });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = result.status ?? 1;
}
if (normalFiles.length) run(['--test', '--test-concurrency=2', ...normalFiles]);
if (strictFiles.length) {
  // This action-only fixture asserts that child/write/worker/addon authority is
  // absent. In-process test isolation needs none of those capabilities; only
  // the checkout and the actual TypeScript package may be read.
  const typescriptRoot = path.dirname(realpathSync(require.resolve('typescript/package.json')));
  run(['--permission', '--allow-fs-read=' + process.cwd(), '--allow-fs-read=' + typescriptRoot,
    '--experimental-test-isolation=none', '--test', ...strictFiles], { ...env, NODE_OPTIONS: '', TYPESCRIPT_MODULE_PATH: realpathSync(require.resolve('typescript')) });
}
process.exitCode ??= 0;
