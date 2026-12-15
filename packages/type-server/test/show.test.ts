import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SHOW_HOLD_MS, ShowArgsError, ShownPlace, dashboardPlaceOf, showArgsOf, showPlaceOf } from '../src/show.ts';

describe('show: what the agent asks the pages to bring into view', () => {
  it('reads artboards, a page, an area and pieces of text', () => {
    assert.deepEqual(showPlaceOf({ boards: 'Main.dc.html' }), { boards: ['Main.dc.html'] });
    assert.deepEqual(showPlaceOf({ boards: ['Main.dc.html'], text: ['  Spring\n menu ', 'Order now'] }), {
      boards: ['Main.dc.html'],
      text: ['Spring menu', 'Order now'],
    });
    assert.deepEqual(showPlaceOf({ page: 'Flows' }), { page: 'Flows' });
    assert.deepEqual(showPlaceOf({ area: { x: -10, y: 0, w: 400, h: 300 } }), { area: { x: -10, y: 0, w: 400, h: 300 } });
    assert.deepEqual(showPlaceOf({ boards: ['A.dc.html'], present: true }), { boards: ['A.dc.html'], present: true });
  });

  it('refuses what it cannot show, saying what to change', () => {
    const refused = (args: Record<string, unknown>, message: RegExp) => assert.throws(() => showPlaceOf(args), (error: unknown) => error instanceof ShowArgsError && message.test(error.message));
    refused({}, /Name what to show/);
    refused({ text: ['Hello'] }, /exactly one artboard/);
    refused({ boards: ['A.dc.html', 'B.dc.html'], text: ['Hello'] }, /exactly one artboard/);
    refused({ boards: ['A.dc.html'], text: ['a', 'b', 'c', 'd'] }, /at most 3/);
    refused({ boards: ['A.dc.html'], text: ['x'.repeat(201)] }, /longer than 200/);
    refused({ boards: ['A.dc.html'], text: ['Hi'], present: true }, /not both/);
    refused({ area: { x: 0, y: 0, w: 0, h: 10 } }, /w and h at least 1/);
    refused({ boards: [3] }, /strings only/);
  });

  it('numbers each request so it differs from the last, and lets it go after a minute', () => {
    const shown = new ShownPlace();
    shown.set({ boards: ['A.dc.html'] }, 1000);
    const first = shown.current(1000);
    assert.equal(first?.n, 1000);
    shown.set({ boards: ['A.dc.html'] }, 1000);
    assert.equal(shown.current(1000)?.n, 1001, 'the same request again is a new one');
    assert.equal(shown.endsAt(), 1000 + SHOW_HOLD_MS);
    assert.equal(shown.current(1000 + SHOW_HOLD_MS), undefined);
    assert.equal(shown.endsAt(), null);
    shown.set({ page: 'p1' }, 5000);
    shown.set(null);
    assert.equal(shown.current(5000), undefined);
  });

  it('reads the command line', () => {
    assert.deepEqual(showArgsOf(['site', 'Main.dc.html', '--text', 'Spring menu', '--text', '$12']), {
      dir: 'site',
      args: { boards: ['Main.dc.html'], text: ['Spring menu', '$12'] },
    });
    assert.deepEqual(showArgsOf(['site', '--page', 'Flows', '--area', '0,10,400,300']), { dir: 'site', args: { page: 'Flows', area: { x: 0, y: 10, w: 400, h: 300 } } });
    assert.deepEqual(showArgsOf(['site', '--done']), { dir: 'site', args: { done: true } });
    assert.throws(() => showArgsOf([]), ShowArgsError);
    assert.throws(() => showArgsOf(['site', '--text']), ShowArgsError);
    assert.throws(() => showArgsOf(['site', '--zoom', '2']), ShowArgsError);
  });
});

describe('show on a dashboard', () => {
  it('takes card ids, a containing tab and a filter object from the command line', () => {
    const call = showArgsOf(['report', '--at', 'traffic', '--in', 'breakdown', '--at', 'counts', '--filters', '{"cutoff":12}', '--json']);
    assert.deepEqual(call, { dir: 'report', args: { at: ['traffic', 'counts'], in: 'breakdown', filters: { cutoff: 12 } } });
    assert.throws(() => showArgsOf(['report', '--filters', '{']), ShowArgsError);
    assert.throws(() => showArgsOf(['report', '--text', 'words', '--at', 'card']), ShowArgsError);
    assert.throws(() => showArgsOf(['report', '--in', 'events', 'canvas.dc.html']), ShowArgsError);
  });

  it('accepts ids and typed filters, rejects malformed or mixed requests', () => {
    const filters = { month: 'April', paid: true, year: 2025, item: null, tags: ['outdoors', 'water'] };
    assert.deepEqual(dashboardPlaceOf({ at: ['same', 'same', '\u7ed8\u56fe'], in: 'main', filters }), { at: ['same', '\u7ed8\u56fe'], in: 'main', filters });
    assert.deepEqual(dashboardPlaceOf({ filters: {} }), { filters: {} });
    assert.deepEqual(dashboardPlaceOf({ at: 'chart' }), { at: ['chart'] });
    for (const args of [
      {}, { at: [''] }, { at: ['two words'] }, { at: [null] }, { at: Array(65).fill('a') },
      { in: ['panel'] }, { in: 'p'.repeat(257) }, { at: 'traffic', boards: ['other'] },
      { filters: ['a'] }, { filters: null }, { filters: { valid: 'ok', nested: {} } }, { filters: { constructor: 5 } },
    ]) assert.throws(() => dashboardPlaceOf(args), ShowArgsError, JSON.stringify(args));
    assert.throws(() => showPlaceOf({ page: 'test', at: ['panel'] }), ShowArgsError);
  });
  it('describes the right show operation for each editor', async () => {
    const { actionsOfType } = await import('../src/server.ts');
    const action = actionsOfType('data').find(entry => entry.name === 'show');
    assert.equal(action?.effect, 'read');
    assert.deepEqual(Object.keys(action?.schema.properties ?? {}), ['at', 'in', 'filters', 'done']);
    assert.notEqual(action, actionsOfType('design').find(entry => entry.name === 'show'));
  });
});
