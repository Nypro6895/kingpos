import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../lib/pos-user-messages.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } });
const { posUserMessage } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));

test('a rejected customer bind tells the cashier to retain and reselect the customer before retrying', () => {
  const message = posUserMessage('Receipt and shared customer do not match');
  assert.match(message, /Nothing was submitted/);
  assert.match(message, /Keep the ticket open/);
  assert.match(message, /Change to select the customer again/);
});

test('customer guidance does not hide revision conflicts or connection recovery', () => {
  assert.equal(posUserMessage('Ticket changed on another register.'), 'Ticket changed on another register.');
  assert.match(posUserMessage('Failed to fetch'), /online/);
});
