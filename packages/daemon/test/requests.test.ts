/**
 * The request ledger (`requests.ts`): where each request and comment thread a page sent stands, by its id.
 *
 * 2026-12-03 (#120): a page worked that out from how many messages still waited for its artifact, and got it wrong
 * whenever the count moved for another reason. The ledger is told each move by the id of what moved.
 */

import { TEST_HOME, tempDir, until } from './helpers.ts';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { type DaemonState, type LibraryEvent, type SessionRef, type TypeApiPresence } from '@openartifactsai/protocol';
import { readDaemon } from '../src/client.ts';
import { startDaemon, takeOverPrompt, type Daemon } from '../src/daemon.ts';
import { RequestLedger, type LedgerEntry } from '../src/requests.ts';
import { sessionKeyOf } from '../src/store.ts';

const A = 'art_0aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'art_0bbbbbbbbbbbbbbbbbbbbbbbb';
const request = (artifactId: string, ...ids: string[]) => ({ artifactId, source: { requests: ids.map((id) => ({ id })) }, at: '2026-12-03T10:00:00.000Z' });
const states = (ledger: RequestLedger, artifactId: string): string[] => ledger.of(artifactId).map((e) => `${e.kind} ${e.id} ${e.state}`);

test('a request waits, is taken, and is done when the turn of the session that took it ends', () => {
  const seen: string[] = [];
  const ledger = new RequestLedger({ changed: (artifactId, entry) => seen.push(`${artifactId === A ? 'A' : 'B'} ${entry.id} ${entry.state}`) });
  ledger.waiting([request(A, 'r1', 'r2'), { artifactId: B, source: { threads: [{ id: 't1' }] } }]);
  assert.deepEqual(states(ledger, A), ['request r1 waiting', 'request r2 waiting']);
  assert.deepEqual(states(ledger, B), ['thread t1 waiting']);
  assert.equal(ledger.waitingCount(A), 2);

  ledger.taken([request(A, 'r1')], 'app:one');
  ledger.taken([{ artifactId: B, source: { threads: [{ id: 't1' }] } }], 'app:two');
  assert.deepEqual(states(ledger, A), ['request r1 taken', 'request r2 waiting']);
  assert.equal(ledger.waitingCount(A), 1);

  // Another session's turn ends: not this one's.
  ledger.turnEnded(['app:two']);
  assert.deepEqual(states(ledger, A), ['request r1 taken', 'request r2 waiting']);
  assert.deepEqual(states(ledger, B), ['thread t1 done']);
  ledger.turnEnded(['app:one', null]);
  assert.deepEqual(states(ledger, A), ['request r1 done', 'request r2 waiting'], 'what still waits is not done by a turn that never had it');
  assert.deepEqual(seen, ['A r1 waiting', 'A r2 waiting', 'B t1 waiting', 'A r1 taken', 'B t1 taken', 'B t1 done', 'A r1 done']);

  // Told the same again: nothing changes, nobody is told.
  ledger.waiting([request(A, 'r2')]);
  assert.equal(seen.length, 7);
  ledger.forget(A);
  ledger.forget(B);
});

test('put back, it waits again; drafted and failed are said as they are; what carries no id is not followed', () => {
  const ledger = new RequestLedger();
  ledger.taken([request(A, 'r1')], 'app:one');
  ledger.waiting([request(A, 'r1')]);
  assert.deepEqual(states(ledger, A), ['request r1 waiting']);
  // The turn of the session that had it ends: it is not that session's any more.
  ledger.turnEnded(['app:one']);
  assert.deepEqual(states(ledger, A), ['request r1 waiting']);
  ledger.drafted([request(A, 'r1')]);
  ledger.failed([request(A, 'r2')]);
  assert.deepEqual(states(ledger, A), ['request r1 drafted', 'request r2 failed']);
  ledger.waiting([{ artifactId: A }, { artifactId: A, source: null }, { source: { requests: [{ id: 'r9' }] } }, { artifactId: 'not an id', source: { requests: [{ id: 'r9' }] } }]);
  assert.equal(ledger.of(A).length, 2);
  ledger.forget(A);
});

test('it is kept on disk: after a restart what a session took is still taken, and what waits in no inbox failed', () => {
  const first = new RequestLedger();
  first.waiting([request(A, 'here', 'lost')]);
  first.taken([request(A, 'held')], 'app:one');
  const file = join(TEST_HOME, 'requests', `${A}.json`);
  assert.equal((JSON.parse(readFileSync(file, 'utf8')) as { entries: LedgerEntry[] }).entries.length, 3);

  const second = new RequestLedger();
  assert.deepEqual(states(second, A), ['request here waiting', 'request lost waiting', 'request held taken']);
  // The inboxes as found: `lost` is in none of them.
  second.reconcile([request(A, 'here')]);
  assert.deepEqual(states(second, A), ['request here waiting', 'request lost failed', 'request held taken']);
  second.turnEnded(['app:one']);
  assert.equal(second.of(A).find((e) => e.id === 'held')?.state, 'done', 'who took it is kept too');
  second.forget(A);
  assert.equal(existsSync(file), false);
  assert.deepEqual(new RequestLedger().of(A), []);
});

test('a session not heard of stops what it took; settled entries go after a while', () => {
  let now = Date.parse('2026-12-03T10:00:00.000Z');
  const ledger = new RequestLedger({ now: () => now, keepMs: 60_000, goneMs: () => 3_600_000 });
  ledger.taken([request(A, 'r1')], 'app:one');
  ledger.waiting([request(A, 'r2')]);
  ledger.drafted([request(A, 'r3')]);
  now += 3_500_000;
  assert.deepEqual(states(ledger, A), ['request r1 taken', 'request r2 waiting', 'request r3 drafted']);
  now += 200_000;
  assert.deepEqual(states(ledger, A), ['request r1 stopped', 'request r2 waiting'], 'what waits is never aged: it is in an inbox');
  now += 30_000;
  assert.equal(ledger.of(A).length, 2, 'said for a while');
  now += 60_000;
  assert.deepEqual(states(ledger, A), ['request r2 waiting']);
  ledger.forget(A);
});

test('quiet settles what a session took only when the daemon hears no turns of that session', () => {
  const ledger = new RequestLedger();
  ledger.taken([request(A, 'by-tools')], 'app:tools');
  ledger.taken([request(A, 'by-adapter')], 'app:attached');
  ledger.waiting([request(A, 'waits')]);
  ledger.quiet(A, (key) => key === 'app:attached');
  assert.deepEqual(states(ledger, A), ['request by-tools done', 'request by-adapter taken', 'request waits waiting']);
  ledger.forget(A);
});

// ---- through the daemon ----

let daemon: Daemon;
let state: DaemonState;
const workspace = tempDir('open-artifacts-requests-ws-');
const events: LibraryEvent[] = [];
const stop = new AbortController();
let n = 0;

before(async () => {
  daemon = await startDaemon({ port: 0, quiet: true, shellDir: tempDir('open-artifacts-shell-'), homeDir: tempDir('open-artifacts-no-home-') });
  state = (await readDaemon())!;
  const response = await fetch(`${state.url}/api/open-artifacts.events`, { headers: { authorization: `Bearer ${state.token}` }, signal: stop.signal });
  void (async () => {
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        let end: number;
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const data = buffer.slice(0, end).split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
          buffer = buffer.slice(end + 2);
          if (data) events.push(JSON.parse(data) as LibraryEvent);
        }
      }
    } catch {
      /* aborted */
    }
  })();
});

after(async () => {
  stop.abort();
  await daemon.close();
});

const session = (name: string, harness = 'ledger-app'): SessionRef => ({ harness, session: name, workspace });

async function ask(id: string, text: string, userText?: string): Promise<{ via: string; id: string }> {
  const response = await fetch(`${state.url}/api/open-artifacts.artifacts.ask`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: state.url },
    body: JSON.stringify({ id, text, userText }),
  });
  assert.equal(response.status, 200);
  return (await response.json()) as { via: string; id: string };
}

async function presence(id: string): Promise<TypeApiPresence> {
  const response = await fetch(`${state.url}/api/open-artifacts.type.presence?id=${id}`, { headers: { Authorization: `Bearer ${daemon.typeToken('design')}` } });
  return (await response.json()) as TypeApiPresence;
}

const said = (artifactId: string, id: string): string[] => events.flatMap((e) => (e.type === 'request/state' && e.artifactId === artifactId && e.id === id ? [e.state] : []));

test('a hand-over keeps only the brief in Ask history, and the full prompt still reaches the agent', async () => {
  const owner = session('hand-over');
  const record = daemon.store.create({ root: join(workspace, `r-${++n}`), type: 'design', owner, title: 'Poster' });
  const prompt = takeOverPrompt(record, daemon.artifactView(record).typeTitle);
  const brief = 'Spring sale\nKeep the date';
  const text = `${brief}\n\n${prompt}`;
  const logged = async (body: string, userText?: string) => {
    const sent = await ask(record.id, body, userText);
    return daemon.requests.of(record.id).find((entry) => entry.id === sent.id)?.text;
  };
  assert.equal(await logged(text, brief), brief);
  const request = daemon.inbox.peek(sessionKeyOf(owner)!)[0]?.source?.requests[0];
  assert.equal(request?.userText, brief);
  assert.equal(request?.text, text);
  assert.equal(await logged(text), text, 'a manually pasted prompt stays as typed');
  assert.equal(await logged(text, 'Spring'), text, 'a shorter prefix cannot hide any of the brief');
  assert.equal(await logged(prompt, ''), undefined, 'the prompt alone is not the person’s words');
});

test('a request is answered with its id, and its page and the event stream follow it by that id to done', async () => {
  const owner = session('follows');
  const record = daemon.store.create({ root: join(workspace, `r-${++n}`), type: 'design', owner, title: 'Followed' });
  const first = await ask(record.id, 'Make the title bigger');
  const second = await ask(record.id, 'And the legend smaller');
  assert.match(first.id, /^ask_[0-9a-f]{12}$/);
  assert.notEqual(first.id, second.id);
  assert.deepEqual((await presence(record.id)).requests?.map((r) => [r.id, r.kind, r.state]), [
    [first.id, 'request', 'waiting'],
    [second.id, 'request', 'waiting'],
  ]);

  // Its adapter attaches (the session runs a turn): it has both now.
  const params = { harness: owner.harness, session: owner.session!, workspace };
  assert.equal(daemon.harnesses.pollAttach({ ...params, status: 'running' }).inbox.length, 2);
  assert.deepEqual((await presence(record.id)).requests?.map((r) => r.state), ['taken', 'taken']);
  assert.equal((await presence(record.id)).waiting, 0);

  // One sent while the turn runs, with no poll open: it waits in the daemon for the adapter's next poll, and the end
  // of this turn does not settle it.
  const third = await ask(record.id, 'One more thing');
  assert.equal(third.via, 'live');
  assert.equal((await presence(record.id)).requests?.find((r) => r.id === third.id)?.state, 'waiting');
  daemon.harnesses.pollStatus({ ...params, status: 'idle' });
  const after = await presence(record.id);
  assert.deepEqual(after.requests?.map((r) => [r.id, r.state]), [
    [first.id, 'done'],
    [second.id, 'done'],
    [third.id, 'waiting'],
  ]);
  assert.equal(after.waiting, 1);

  // The next poll takes it; the turn it starts ends: done.
  const { messages } = await daemon.harnesses.pollWait({ ...params, timeoutMs: 1000 });
  assert.equal(messages.length, 1);
  assert.equal((await presence(record.id)).requests?.find((r) => r.id === third.id)?.state, 'taken');
  daemon.harnesses.pollStatus({ ...params, status: 'running' });
  daemon.harnesses.pollStatus({ ...params, status: 'idle' });
  assert.equal((await presence(record.id)).requests?.find((r) => r.id === third.id)?.state, 'done');
  daemon.harnesses.pollDetach(params);

  await until(() => said(record.id, third.id).length >= 3);
  assert.deepEqual(said(record.id, first.id), ['waiting', 'taken', 'done']);
  assert.deepEqual(said(record.id, third.id), ['waiting', 'taken', 'done']);
});

test('a session known by its hooks: the hook that runs when the agent stops, with nothing to hand over, ends its turn', async () => {
  const owner = session('hooked', 'ledger-hooks');
  const record = daemon.store.create({ root: join(workspace, `r-${++n}`), type: 'design', owner, title: 'Hooked' });
  const hook = async (event: string): Promise<string[]> => {
    const response = await fetch(`${state.url}/api/open-artifacts.hook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${state.token}` },
      body: JSON.stringify({ event, harness: owner.harness, session: owner.session, workspace, pids: [] }),
    });
    return ((await response.json()) as { messages: string[] }).messages;
  };
  const first = await ask(record.id, 'From the page');
  assert.equal((await hook('UserPromptSubmit')).length, 1);
  assert.equal(daemon.requests.of(record.id).find((e) => e.id === first.id)?.state, 'taken');
  // One more comes while the agent works; the stop hook hands it over, and the turn goes on with it.
  const second = await ask(record.id, 'While you work');
  assert.equal((await hook('Stop')).length, 1);
  assert.deepEqual(daemon.requests.of(record.id).map((e) => e.state), ['taken', 'taken'], 'the turn did not end: it has more to do');
  assert.deepEqual(await hook('Stop'), []);
  assert.deepEqual(daemon.requests.of(record.id).map((e) => [e.id, e.state]), [
    [first.id, 'done'],
    [second.id, 'done'],
  ]);
});

test('removing an artifact forgets what was sent from it', async () => {
  const owner = session('removed');
  const record = daemon.store.create({ root: join(workspace, `r-${++n}`), type: 'design', owner, title: 'Removed' });
  const kept = await ask(record.id, 'Kept a while');
  assert.equal(daemon.requests.of(record.id).find((e) => e.id === kept.id)?.state, 'waiting');
  assert.equal(daemon.inbox.count(sessionKeyOf(owner)!), 1);
  daemon.store.remove(record.id);
  assert.deepEqual(daemon.requests.of(record.id), []);
});
