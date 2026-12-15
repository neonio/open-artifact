/**
 * A dashboard page's scripts run with `dash` and `openartifacts` in scope, and with `openartifact`, the name before the
 * rename, which scripts written then use.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PageCapabilities } from '../src/page/capabilities.ts';
import { planSharedNames, runPageScript, runPageScripts, type DashApi } from '../src/page/runtime.ts';

describe('page script globals', () => {
  it('gives a script openartifacts, and openartifact as the same object', () => {
    const capabilities = { marker: 'caps' } as unknown as PageCapabilities;
    const dash = {} as DashApi;
    const seen: unknown[] = [];
    const failures: unknown[] = [];
    (globalThis as { __seen?: unknown[] }).__seen = seen;
    try {
      runPageScript({ file: 'page.html', text: 'globalThis.__seen.push(openartifacts, openartifact, dash);' }, dash, capabilities, (_file, error) => failures.push(error));
    } finally {
      delete (globalThis as { __seen?: unknown[] }).__seen;
    }
    assert.deepEqual(failures, []);
    assert.equal(seen[0], capabilities);
    assert.equal(seen[1], capabilities);
    assert.equal(seen[2], dash);
  });

  it('lets a later script use what an earlier one declared at its top level', () => {
    const capabilities = { marker: 'caps' } as unknown as PageCapabilities;
    const dash = {} as DashApi;
    const failures: unknown[] = [];
    const seen: unknown[] = [];
    (globalThis as { __seen?: unknown[] }).__seen = seen;
    const scripts = [
      { file: 'js/data.js', text: 'const palette = ["#111", "#222"];\nlet count = 1;\nfunction label(n) { return "#" + n; }\nclass Box { size() { return 4; } }' },
      { file: 'js/chart.js', text: 'count = count + 1;\nglobalThis.__seen.push(palette[1], label(count), new Box().size());' },
      { file: 'js/late.js', text: 'globalThis.__seen.push(count);' },
    ];
    try {
      runPageScripts(scripts, dash, capabilities, (_file, error) => failures.push(error));
    } finally {
      delete (globalThis as { __seen?: unknown[] }).__seen;
    }
    assert.deepEqual(failures, []);
    assert.deepEqual(seen, ['#222', '#2', 4, 2]);
  });

  it('shares only names a later script mentions and doesn’t declare itself', () => {
    const plan = planSharedNames([
      { file: 'a.js', text: 'const a = 1, b = 2; var dash = 3;' },
      { file: 'b.js', text: 'const b = 5; use(a, b, dash);' },
    ]);
    assert.deepEqual(plan, [
      { borrow: [], keep: ['a', 'b'] },
      { borrow: ['a'], keep: [] },
    ]);
  });

  it('reports a script that fails, and the scripts after it still run', () => {
    const failures: string[] = [];
    const seen: unknown[] = [];
    (globalThis as { __seen?: unknown[] }).__seen = seen;
    try {
      runPageScripts(
        [
          { file: 'broken.js', text: 'const x = ;' },
          { file: 'ok.js', text: 'globalThis.__seen.push(typeof x);' },
        ],
        {} as DashApi,
        {} as PageCapabilities,
        (file) => failures.push(file),
      );
    } finally {
      delete (globalThis as { __seen?: unknown[] }).__seen;
    }
    assert.deepEqual(failures, ['broken.js']);
    assert.deepEqual(seen, ['undefined']);
  });
});
