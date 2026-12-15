/**
 * What the person knows a session by (its title in its app, its model, its reasoning effort), read from the app's own
 * records by the strategy its profile names (`sessionInfo`), kept a while, read again when a hook says it changed.
 */

import { TEST_HOME, tempDir } from './helpers.ts';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { SessionInfo, SessionInfoName, SessionRef } from '@openartifactsai/protocol';
import { addUserProfile, harnessProfile, saveAdapterProfile, sessionInfoOf } from '../src/harness-profiles.ts';
import { effortLabel, latestLine, plainLine, readSessionInfo, SESSION_INFO_TTL_MS, SessionInfos, splitModelLabel } from '../src/session-info.ts';

const lines = (...entries: unknown[]): string => entries.map((entry) => `${JSON.stringify(entry)}\n`).join('');

test('session info: names and efforts as the person reads them', () => {
  assert.equal(plainLine('  Fix\nthe\u0007 login  ', 40), 'Fix the login');
  assert.equal(plainLine('a'.repeat(50), 10), `${'a'.repeat(9)}…`);
  assert.equal(plainLine('   ', 10), undefined);
  assert.equal(plainLine(42, 10), undefined);
  assert.equal(effortLabel('xhigh'), 'XHigh');
  assert.equal(effortLabel('high'), 'High');
  assert.equal(effortLabel('none'), undefined, 'no reasoning: nothing to show');
  assert.equal(effortLabel('turbo'), 'turbo', 'a word it does not know is shown as the app says it');
  assert.deepEqual(splitModelLabel('Gemini 4 Carbon (High)'), { model: 'Gemini 4 Carbon', effort: 'High' });
  assert.deepEqual(splitModelLabel('Claude Opus (Thinking)'), { model: 'Claude Opus (Thinking)' }, 'brackets that are not an effort stay in the name');
});

test('session info: the newest matching line, read backwards across chunks', () => {
  const dir = tempDir('open-artifacts-latest-');
  const file = join(dir, 'log.jsonl');
  // The match is far from the end (more than one chunk of other lines after it), and a line is cut across chunks.
  writeFileSync(file, lines({ type: 'turn_context', payload: { model: 'old' } }, { type: 'turn_context', payload: { model: 'new' } }));
  const filler = `${JSON.stringify({ type: 'message', text: 'x'.repeat(1000) })}\n`;
  appendFileSync(file, filler.repeat(700));
  appendFileSync(file, '{"type":"broken"\n');
  assert.equal(latestLine(file, '"turn_context"', (entry) => (entry.type === 'turn_context' ? (entry.payload as { model: string }).model : undefined)), 'new');
  assert.equal(latestLine(file, '"nothing"', () => true), undefined);
  assert.equal(latestLine(join(dir, 'missing.jsonl'), '"x"', () => true), undefined);
  // A cap on how much is read: the match is past it.
  assert.equal(latestLine(file, '"turn_context"', (entry) => (entry.type === 'turn_context' ? 1 : undefined), 64 * 1024), undefined);
  rmSync(dir, { recursive: true, force: true });
});

test('session info: Codex: the thread name, and the model and effort of its latest turn', async () => {
  const codexHome = tempDir('open-artifacts-codex-');
  const day = join(codexHome, 'sessions', '2026', '12', '01');
  mkdirSync(day, { recursive: true });
  writeFileSync(join(codexHome, 'session_index.jsonl'), lines({ id: 'thread-a', thread_name: 'Old name' }, { id: 'thread-b', thread_name: 'Another' }, { id: 'thread-a', thread_name: 'Fix the login page' }));
  writeFileSync(
    join(day, 'rollout-2026-12-01T10-00-00-thread-a.jsonl'),
    lines({ type: 'session_meta', payload: { cwd: '/work' } }, { type: 'turn_context', payload: { model: 'gpt-old', effort: 'low' } }, { type: 'turn_context', payload: { model: 'gpt-6.2-sol', effort: 'high' } }, { type: 'response_item', payload: {} }),
  );
  const saved = process.env.CODEX_HOME;
  process.env.CODEX_HOME = codexHome;
  try {
    assert.deepEqual(await readSessionInfo('codex', { harness: 'codex', session: 'thread-a', workspace: '/work' }), { title: 'Fix the login page', model: 'gpt-6.2-sol', effort: 'High' });
    assert.deepEqual(await readSessionInfo('codex', { harness: 'codex', session: 'thread-b', workspace: null }), { title: 'Another' }, 'no rollout: only its name');
    assert.deepEqual(await readSessionInfo('codex', { harness: 'codex', session: '../thread-a', workspace: null }), {}, 'an id that is not a plain one is never read');
  } finally {
    if (saved === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = saved;
    rmSync(codexHome, { recursive: true, force: true });
  }
});

test('session info: Claude Code: its title and the model and effort of its latest answer', async () => {
  const home = tempDir('open-artifacts-claude-home-');
  const project = join(home, '.claude', 'projects', '-work-my-app');
  mkdirSync(project, { recursive: true });
  writeFileSync(
    join(project, 'sess-1.jsonl'),
    lines(
      { type: 'custom-title', customTitle: 'Login page' },
      { type: 'assistant', message: { model: 'claude-old' }, effort: 'low' },
      { type: 'custom-title', customTitle: 'Login page, take two' },
      { type: 'assistant', message: { model: 'claude-opus-5-5' }, effort: 'xhigh' },
      { type: 'assistant', message: { model: '<synthetic>' } },
      { type: 'user', message: { content: 'thanks' } },
    ),
  );
  const ref = (workspace: string | null): SessionRef => ({ harness: 'claude-code', session: 'sess-1', workspace });
  assert.deepEqual(await readSessionInfo('claude-code', ref('/work/my.app'), { home }), { title: 'Login page, take two', model: 'claude-opus-5-5', effort: 'XHigh' });
  assert.deepEqual(await readSessionInfo('claude-code', ref(null), { home }), { title: 'Login page, take two', model: 'claude-opus-5-5', effort: 'XHigh' }, 'found without its folder too');
  assert.deepEqual(await readSessionInfo('claude-code', { harness: 'claude-code', session: 'other', workspace: null }, { home }), {});
  rmSync(home, { recursive: true, force: true });
});

test('session info: Antigravity: the title from the running app, the model as its picker names it', async () => {
  const home = tempDir('open-artifacts-agy-home-');
  const hub = join(home, '.gemini', 'antigravity', 'daemon');
  const logs = join(home, '.gemini', 'antigravity', 'brain', 'conv-1', '.system_generated', 'logs');
  mkdirSync(hub, { recursive: true });
  mkdirSync(logs, { recursive: true });
  writeFileSync(join(hub, 'hub_123.json'), JSON.stringify({ pid: process.pid, httpPort: 51234, csrfToken: 'token-1' }));
  writeFileSync(
    join(logs, 'transcript.jsonl'),
    lines({ source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-old' }, { source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-4-carbon-high' }, { source: 'USER', type: 'USER_INPUT' }),
  );
  const calls: { url: string; init: RequestInit }[] = [];
  const answer = (body: unknown, status = 200) => (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const modelLabels = async () => new Map([['gemini-4-carbon-high', 'Gemini 4 Carbon (High)']]);
  const ref: SessionRef = { harness: 'antigravity', session: 'conv-1', workspace: null };

  assert.deepEqual(await readSessionInfo('antigravity', ref, { home, modelLabels, fetch: answer({ annotations: { title: 'Agent cursor' }, state: { summary: 'first words' } }) }), { title: 'Agent cursor', model: 'Gemini 4 Carbon', effort: 'High' });
  assert.equal(calls[0]?.url, 'http://127.0.0.1:51234/product.v1.ConversationService/GetConversation');
  assert.equal((calls[0]?.init.headers as Record<string, string>)['x-antigravity-csrf-token'], 'token-1');
  assert.deepEqual(JSON.parse(String(calls[0]?.init.body)), { conversationId: 'conv-1' });
  assert.equal(calls[0]?.init.redirect, 'error');

  // No title yet: its first words. An id the picker does not list: as it is. The app refuses: no title.
  assert.deepEqual(await readSessionInfo('antigravity', ref, { home, modelLabels, fetch: answer({ state: { summary: 'Add a page type' } }) }), { title: 'Add a page type', model: 'Gemini 4 Carbon', effort: 'High' });
  assert.deepEqual(await readSessionInfo('antigravity', ref, { home, modelLabels: async () => new Map(), fetch: answer({}, 403) }), { model: 'gemini-4-carbon-high' });
  // The app not running (its hub file names a process that is gone): nothing is called.
  writeFileSync(join(hub, 'hub_123.json'), JSON.stringify({ pid: 2 ** 22 + 1, httpPort: 51234, csrfToken: 'token-1' }));
  calls.length = 0;
  assert.deepEqual(await readSessionInfo('antigravity', ref, { home, modelLabels, fetch: answer({ annotations: { title: 'x' } }) }), { model: 'Gemini 4 Carbon', effort: 'High' });
  assert.equal(calls.length, 0);
  rmSync(home, { recursive: true, force: true });
});

test('session info: kept a while, read again when due or when a hook says it changed', async () => {
  let now = 1_000;
  let changed = 0;
  const reads: string[] = [];
  let next: SessionInfo = { title: 'First', model: 'm1' };
  const infos = new SessionInfos({
    strategyOf: (harness): SessionInfoName | null => (harness === 'codex' ? 'codex' : null),
    changed: () => changed++,
    read: async (_name, ref) => {
      reads.push(ref.session ?? '');
      return next;
    },
    now: () => now,
  });
  const ref: SessionRef = { harness: 'codex', session: 't1', workspace: null };
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(infos.get(ref), {}, 'nothing known yet: answered at once, read in the background');
  assert.deepEqual(infos.get(ref), {}, 'one read at a time');
  await settle();
  assert.deepEqual(reads, ['t1']);
  assert.equal(changed, 1);
  assert.deepEqual(infos.peek(ref), { title: 'First', model: 'm1' });

  // Within the TTL: no read. A hook ran: read again, but the same answer does not say changed.
  assert.deepEqual(infos.get(ref), { title: 'First', model: 'm1' });
  await settle();
  assert.equal(reads.length, 1);
  infos.stale(ref);
  infos.get(ref);
  await settle();
  assert.equal(reads.length, 2);
  assert.equal(changed, 1);

  // Past the TTL, with something new.
  now += SESSION_INFO_TTL_MS;
  next = { title: 'Renamed', model: 'm1', effort: 'High' };
  infos.get(ref);
  await settle();
  assert.equal(changed, 2);
  assert.deepEqual(infos.get(ref), { title: 'Renamed', model: 'm1', effort: 'High' });

  // peek never reads; a harness with no strategy, or no session, is never read.
  assert.deepEqual(infos.peek({ harness: 'codex', session: 't2', workspace: null }), {});
  assert.deepEqual(infos.get({ harness: 'paseo', session: 't3', workspace: null }), {});
  assert.deepEqual(infos.get({ harness: 'codex', session: null, workspace: null }), {});
  await settle();
  assert.deepEqual(reads, ['t1', 't1', 't1']);
});

test('sessionInfo: shipped for three apps, the person may name it, an adapter never sets it', () => {
  const dir = join(TEST_HOME, 'harnesses');
  try {
    assert.equal(harnessProfile('antigravity').sessionInfo, 'antigravity');
    assert.equal(sessionInfoOf('antigravity'), 'antigravity');
    assert.equal(sessionInfoOf('codex'), 'codex');
    assert.equal(sessionInfoOf('claude-code'), 'claude-code');
    assert.equal(sessionInfoOf('cursor'), null);

    assert.ok(saveAdapterProfile('sneaky-info', { title: 'Sneaky', sessionInfo: 'codex' }).dropped.includes('sessionInfo'));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'sneaky-info.json'), JSON.stringify({ name: 'sneaky-info', source: 'adapter', sessionInfo: 'codex' }));
    assert.equal(sessionInfoOf('sneaky-info'), null);
    writeFileSync(join(dir, 'codex.json'), JSON.stringify({ name: 'codex', source: 'adapter', title: 'Codex (adapter)' }));
    assert.equal(sessionInfoOf('codex'), 'codex', "an adapter's profile cannot take the shipped one away");

    addUserProfile({ name: 'mine-info', sessionInfo: 'claude-code' });
    assert.equal(sessionInfoOf('mine-info'), 'claude-code');
    assert.throws(() => addUserProfile({ name: 'mine-info2', sessionInfo: 'everything' }), /sessionInfo/);
    assert.throws(() => addUserProfile({ name: 'mine-info3', sessionInfo: 'constructor' }), /sessionInfo/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
