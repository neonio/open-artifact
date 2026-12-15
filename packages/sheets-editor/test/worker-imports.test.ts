/**
 * The workbook worker loads the engine and the workbook model, not the page's views: a value import from a model
 * module into a view pulls the whole toolbar into the worker, and the import cycles it makes can leave a module
 * reading a constant before it is set when the page loads.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const SRC = path.join(import.meta.dirname, '../src');
const VALUE_IMPORT = /^(?:import|export)\s+(?!type\b)([^;]*?)from\s+'(\.[^']+)'/gms;

function valueImportsOf(file: string): string[] {
  const text = fs.readFileSync(path.join(SRC, file), 'utf8');
  return [...text.matchAll(VALUE_IMPORT)]
    .filter(([, names]) => !/^\{[^}]*\}$/s.test(names.trim()) || names.replace(/[{}]/g, '').split(',').some((n) => n.trim() !== '' && !n.trim().startsWith('type ')))
    .map(([, , spec]) => path.normalize(path.join(path.dirname(file), spec)));
}

function loadedFrom(entry: string): Map<string, string | null> {
  const from = new Map<string, string | null>([[entry, null]]);
  const queue = [entry];
  for (let file = queue.shift(); file !== undefined; file = queue.shift())
    for (const next of valueImportsOf(file))
      if (!from.has(next) && fs.existsSync(path.join(SRC, next))) {
        from.set(next, file);
        queue.push(next);
      }
  return from;
}

function chainTo(from: Map<string, string | null>, file: string): string {
  const chain = [file];
  for (let at = from.get(file); at != null; at = from.get(at)) chain.unshift(at);
  return chain.join(' -> ');
}

test('the workbook worker does not load the page, its toolbar or its cards', () => {
  const from = loadedFrom('workbook-worker.ts');
  for (const view of ['app/sheet-page.tsx', 'ui/toolbar/fold.tsx', 'ui/toolbar-tooltip.tsx', 'format/conditional/rule-editor.tsx', 'links/walkthrough-card.tsx'])
    assert.ok(!from.has(view), `the worker loads ${view}: ${from.has(view) ? chainTo(from, view) : ''}`);
});
