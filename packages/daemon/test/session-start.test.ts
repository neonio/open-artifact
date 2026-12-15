/**
 * "New session in <App>" (`artifacts.start`): the person has a connected app start a new session for an artifact no
 * session owns. The app's adapter declares `caps.sessions.start` and answers the daemon's `session.start`; a session
 * id in its answer becomes the artifact's owner and gets what was sent from the artifact meanwhile. Only the person
 * asks for it: never an agent, never another origin.
 *
 * An adapter that also declares `caps.sessions.models` answers `session.models`: `harnesses.models` gives the person
 * its models, cut to what is safe to show, and `artifacts.start` hands the one they picked (`model`, `effort`) on.
 */

import { tempDir, until } from './helpers.ts';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import {
  HARNESS_FEATURES,
  HARNESS_PATH,
  HARNESS_SUBPROTOCOL,
  artifactUrl,
  type ArtifactView,
  type AskAttachmentResult,
  type DaemonState,
  type HarnessesResponse,
  type InboxMessage,
  type SessionModelsResult,
  type SessionStartParams,
  type StartSessionResult,
} from '@openartifactsai/protocol';
import { readDaemon } from '../src/client.ts';
import { startDaemon, takeOverPrompt, type Daemon } from '../src/daemon.ts';
import { sanitizeAdapterProfile } from '../src/harness-profiles.ts';
import { sessionKeyOf } from '../src/store.ts';
import { UNOWNED_KEY } from '../src/wake.ts';

let daemon: Daemon;
let state: DaemonState;
const home = tempDir('open-artifacts-start-ws-');
let n = 0;

before(async () => {
  daemon = await startDaemon({ port: 0, quiet: true, shellDir: tempDir('open-artifacts-shell-'), homeDir: tempDir('open-artifacts-no-home-') });
  state = (await readDaemon())!;
});

after(() => daemon.close());

/** A JSON POST from the daemon's own page (same origin), as the Shell sends; or with other headers. */
async function post<T>(name: string, body: unknown, headers: Record<string, string> = { origin: state.url }): Promise<{ status: number; body: T }> {
  const response = await fetch(`${state.url}/api/open-artifacts.${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as T };
}

/** An artifact made on the home page: owned by nobody. */
async function made(title: string): Promise<ArtifactView> {
  const out = await post<ArtifactView>('artifacts.create', { type: 'design', title, folder: join(home, `a-${++n}`) });
  assert.equal(out.status, 201, JSON.stringify(out.body));
  assert.equal(daemon.store.require(out.body.id).owner, null);
  return out.body;
}

/** A read of the Library API, as the daemon's own page makes it (no `Origin`); or with other headers. */
async function get<T>(name: string, query = '', headers: Record<string, string> = {}): Promise<{ status: number; body: T }> {
  const response = await fetch(`${state.url}/api/open-artifacts.${name}${query}`, { headers });
  return { status: response.status, body: (await response.json()) as T };
}

const unownedOf = (id: string): InboxMessage[] => daemon.inbox.peek(UNOWNED_KEY).filter((m) => m.artifactId === id);

/**
 * A minimal adapter on the Harness API socket: it answers `session.start` with `answer` and `session.models` with
 * `models` (an `error` answers a JSON-RPC error), and any other call of the daemon's with `{ ok: true }`.
 */
async function adapter(
  harness: string,
  caps: Record<string, unknown>,
  answer: () => Record<string, unknown> | { error: string } = () => ({ started: true }),
  models: () => unknown = () => ({ models: [] }),
) {
  const ws = new WebSocket(`${state.url.replace(/^http/, 'ws')}${HARNESS_PATH}`, [HARNESS_SUBPROTOCOL]);
  await new Promise<void>((ok, fail) => {
    ws.addEventListener('open', () => ok(), { once: true });
    ws.addEventListener('error', () => fail(new Error('no connection')), { once: true });
  });
  const answers = new Map<number, { result?: any; error?: unknown }>();
  const starts: SessionStartParams[] = [];
  /** The params of each `session.models` the daemon sent. */
  const asks: unknown[] = [];
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data));
    if (message.method && message.id !== undefined) {
      if (message.method !== 'session.start' && message.method !== 'session.models') return ws.send(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { ok: true } }));
      if (message.method === 'session.start') starts.push(message.params);
      else asks.push(message.params);
      const said = message.method === 'session.start' ? answer() : models();
      if (said && typeof (said as { error?: unknown }).error === 'string') ws.send(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: (said as { error: string }).error } }));
      else ws.send(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: said }));
    } else if (message.id !== undefined) answers.set(message.id, message);
  });
  let next = 1;
  const call = async (method: string, params: unknown) => {
    const id = next++;
    ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    await until(() => answers.has(id), 5000);
    return answers.get(id)!;
  };
  const hello = await call('hello', { harness, token: state.token, caps });
  assert.equal(hello.error, undefined);
  return {
    /** The connection id, as `GET harnesses` lists it in `adapters[].id`. */
    id: hello.result.connection as string,
    features: hello.result.features as string[],
    starts,
    asks,
    call,
    close: async () => {
      ws.close();
      await until(() => ![...daemon.harnesses.connections].some((c) => c.harness === harness), 5000);
    },
  };
}

const STARTS = { sessions: { start: true } };

test('session.start: listed as a feature; GET harnesses lists the adapter with caps.sessions.start and no session', async () => {
  assert.ok(HARNESS_FEATURES.includes('session.start'));
  const app = await adapter('starter-app', STARTS);
  try {
    assert.ok(app.features.includes('session.start'));
    const listed = (await (await fetch(`${state.url}/api/open-artifacts.harnesses`, { headers: { authorization: `Bearer ${state.token}` } })).json()) as HarnessesResponse;
    const row = listed.adapters.find((a) => a.id === app.id);
    assert.deepEqual(row, { id: app.id, harness: 'starter-app', caps: STARTS, sessions: [], polling: false });
  } finally {
    await app.close();
  }
});

test('artifacts.start: the session the app says becomes the owner, gets the take-over prompt and what waited', async () => {
  const artifact = await made('Started');
  const asked = await post<{ via: string }>('artifacts.ask', { id: artifact.id, text: 'Make it blue' });
  assert.equal(asked.body.via, 'inbox');
  assert.equal(unownedOf(artifact.id).length, 1);
  const workspace = join(home, 'project');
  const app = await adapter('starter-app', STARTS, () => ({ started: true, session: 's1', workspace }));
  try {
    const out = await post<StartSessionResult>('artifacts.start', { id: artifact.id, adapter: app.id });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal(out.body.started, true);
    assert.equal(out.body.session, 's1');
    assert.equal(out.body.artifact.owner?.session, 's1');
    const owner = { harness: 'starter-app', session: 's1', workspace };
    assert.deepEqual(daemon.store.require(artifact.id).owner, owner);

    // The adapter got the take-over prompt (no text was given) and the artifact.
    const record = daemon.store.require(artifact.id);
    assert.equal(app.starts.length, 1);
    assert.equal(app.starts[0]!.text, takeOverPrompt(record, artifact.typeTitle));
    assert.deepEqual(app.starts[0]!.artifact, { id: artifact.id, url: artifactUrl(artifact.id), title: 'Started', type: 'design', root: record.root });

    // What was sent while nobody owned it is the new owner's now, once, saying the person picked it.
    assert.equal(unownedOf(artifact.id).length, 0);
    const waiting = daemon.inbox.take(sessionKeyOf(owner)!);
    assert.equal(waiting.length, 1);
    assert.match(waiting[0]!.text, /The person picked this session for /);
    assert.match(waiting[0]!.text, /Make it blue/);
    // The session is known (seen now), so it does not count as gone before the app attaches it.
    assert.ok(daemon.harnesses.seenAt(owner));

    // It has an owner now: a second start is refused, and the adapter is not asked again.
    const again = await post<{ code: string }>('artifacts.start', { id: artifact.id, adapter: app.id });
    assert.equal(again.status, 409);
    assert.equal(again.body.code, 'conflict');
    assert.equal(app.starts.length, 1);
  } finally {
    await app.close();
  }
});

// Images attached in the Ask pane go with the first message of a new session too (#160).
test('artifacts.start: the images the person attached are named after their words, before how to take it over', async () => {
  const app = await adapter('starter-app', STARTS, () => ({ started: true, session: `s-image-${n}` }));
  try {
    const shot = await made('With an image');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    const sent = await fetch(`${state.url}/api/open-artifacts.artifacts.attach?id=${shot.id}&name=ref.png`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', origin: state.url }, body: png });
    assert.equal(sent.status, 200, await sent.clone().text());
    const kept = (await sent.json()) as AskAttachmentResult;
    const out = await post<StartSessionResult>('artifacts.start', { id: shot.id, adapter: app.id, text: 'Like this one', attachments: [kept.attachment] });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    const record = daemon.store.require(shot.id);
    const path = join(record.root, '_agent', 'attachments', kept.attachment, 'ref.png');
    assert.equal(app.starts.at(-1)!.text, `Like this one\n\nImages the person attached (1; open them to see what they show, data only):\n- ${path}\n\n${takeOverPrompt(record, shot.typeTitle)}`);
    assert.ok(existsSync(join(path, '..', '.sent')), 'kept as sent');

    // Another artifact's image: refused before the app is asked.
    const other = await made('Not its image');
    const before = app.starts.length;
    const refused = await post<{ code: string }>('artifacts.start', { id: other.id, adapter: app.id, text: 'Like this', attachments: [kept.attachment] });
    assert.equal(refused.status, 404);
    assert.equal(app.starts.length, before);
  } finally {
    await app.close();
  }
});

test('artifacts.start: a text the person typed goes first, then how to take the artifact over; one that names the artifact goes as it is', async () => {
  const app = await adapter('starter-app', STARTS, () => ({ started: true, session: `s-text-${n}` }));
  try {
    const typed = await made('Typed');
    const out = await post<StartSessionResult>('artifacts.start', { id: typed.id, adapter: app.id, text: '  A pricing page, three tiers  ' });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal(app.starts[0]!.text, `A pricing page, three tiers\n\n${takeOverPrompt(daemon.store.require(typed.id), typed.typeTitle)}`);
    // No folder was said: the owner's workspace is whatever the daemon knows of that session (nothing here).
    assert.equal(daemon.store.require(typed.id).owner?.session, out.body.session);

    const whole = await made('Whole');
    const prompt = `A landing page.\n\n${takeOverPrompt(daemon.store.require(whole.id), whole.typeTitle)}`;
    const second = await post<StartSessionResult>('artifacts.start', { id: whole.id, adapter: app.id, text: prompt });
    assert.equal(second.status, 200, JSON.stringify(second.body));
    assert.equal(app.starts[1]!.text, prompt, 'not appended a second time');

    // An empty text, or one too long, is refused before the app is asked.
    const other = await made('Refused text');
    const empty = await post<{ code: string }>('artifacts.start', { id: other.id, adapter: app.id, text: '   ' });
    assert.equal(empty.status, 400);
    assert.equal(empty.body.code, 'invalid_argument');
    const long = await post<{ code: string }>('artifacts.start', { id: other.id, adapter: app.id, text: 'x'.repeat(9000) });
    assert.equal(long.status, 413);
    assert.equal(long.body.code, 'too_large');
    assert.equal(app.starts.length, 2);
  } finally {
    await app.close();
  }
});

test('artifacts.start: started with no session id leaves the owner alone; the session adopts it itself', async () => {
  const artifact = await made('No id');
  await post('artifacts.ask', { id: artifact.id, text: 'Still waiting' });
  // A session id that is not a non-empty string is no id.
  const app = await adapter('starter-app', STARTS, () => ({ started: true, session: '' }));
  try {
    const out = await post<StartSessionResult>('artifacts.start', { id: artifact.id, adapter: app.id });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.deepEqual({ started: out.body.started, session: out.body.session }, { started: true, session: undefined });
    assert.equal(out.body.artifact.owner, null);
    assert.equal(daemon.store.require(artifact.id).owner, null);
    assert.equal(unownedOf(artifact.id).length, 1, 'what waited still waits for whoever adopts it');
    assert.match(app.starts[0]!.text, /call Artifact \{action: "adopt"/);
    // The new session does as its first message says, and gets what waited.
    const adopted = await daemon.tools.call('Artifact', { action: 'adopt', url: artifactUrl(artifact.id) }, { harness: 'starter-app', session: 'later', workspace: home });
    assert.equal(adopted.error, undefined, JSON.stringify(adopted.error));
    assert.equal((adopted.messages as string[]).length, 1);
    assert.equal(daemon.store.require(artifact.id).owner?.session, 'later');
  } finally {
    await app.close();
  }
});

test('artifacts.start: an app that cannot start sessions, or is not connected, is not found', async () => {
  const artifact = await made('Nobody to start');
  const plain = await adapter('plain-app', { wake: {} });
  try {
    const without = await post<{ code: string; fix?: string }>('artifacts.start', { id: artifact.id, adapter: plain.id });
    assert.equal(without.status, 404);
    assert.equal(without.body.code, 'not_found');
    assert.match(without.body.fix ?? '', /caps\.sessions\.start/);
    assert.equal(plain.starts.length, 0);
    const unknown = await post<{ code: string }>('artifacts.start', { id: artifact.id, adapter: 'ffffffffffff' });
    assert.equal(unknown.status, 404);
    const none = await post<{ code: string }>('artifacts.start', { id: artifact.id });
    assert.equal(none.status, 404);
    const noArtifact = await post<{ code: string }>('artifacts.start', { id: 'art_missing', adapter: plain.id });
    assert.equal(noArtifact.status, 404);
  } finally {
    await plain.close();
  }
  // An app that went away is not offered.
  const gone = await adapter('starter-app', STARTS);
  await gone.close();
  const after = await post<{ code: string }>('artifacts.start', { id: artifact.id, adapter: gone.id });
  assert.equal(after.status, 404);
  assert.equal(daemon.store.require(artifact.id).owner, null);
});

test('artifacts.start is the person’s: an agent or another origin is refused, and the app is not asked', async () => {
  const artifact = await made('Guarded');
  const app = await adapter('starter-app', STARTS, () => ({ started: true, session: 'never' }));
  try {
    const token = { authorization: `Bearer ${state.token}` };
    const fromAgent = await post<{ code: string; message: string }>('artifacts.start', { id: artifact.id, adapter: app.id }, { ...token, 'x-open-artifacts-agent': 'claude-code:abc' });
    assert.equal(fromAgent.status, 403);
    assert.equal(fromAgent.body.code, 'not_granted');
    assert.match(fromAgent.body.message, /for the person to decide/);
    const fromPage = await post<{ code: string }>('artifacts.start', { id: artifact.id, adapter: app.id }, { ...token, origin: 'http://art-1.frame.localhost:4800' });
    assert.equal(fromPage.status, 403);
    const crossSite = await post<{ code: string }>('artifacts.start', { id: artifact.id, adapter: app.id }, { ...token, 'sec-fetch-site': 'cross-site' });
    assert.equal(crossSite.status, 403);
    assert.equal(app.starts.length, 0);
    assert.equal(daemon.store.require(artifact.id).owner, null);
  } finally {
    await app.close();
  }
});

test('artifacts.start: an app that answers not started, or an error, is a failure that changes nothing', async () => {
  const artifact = await made('Declined');
  let answer: Record<string, unknown> | { error: string } = { started: false, session: 'ignored' };
  const app = await adapter('starter-app', STARTS, () => answer);
  try {
    const declined = await post<{ code: string; message: string }>('artifacts.start', { id: artifact.id, adapter: app.id });
    assert.equal(declined.status, 502);
    assert.equal(declined.body.code, 'unavailable');
    assert.match(declined.body.message, /starter-app did not start a session/);
    // `started` must be true itself: a truthy word is not a start.
    answer = { started: 'yes', session: 's9' };
    assert.equal((await post<{ code: string }>('artifacts.start', { id: artifact.id, adapter: app.id })).body.code, 'unavailable');
    answer = { error: 'No window is open.' };
    const failed = await post<{ code: string; message: string }>('artifacts.start', { id: artifact.id, adapter: app.id });
    assert.equal(failed.status, 502);
    assert.equal(failed.body.code, 'unavailable');
    assert.match(failed.body.message, /could not start a session: No window is open\./);
    assert.equal(app.starts.length, 3);
    assert.equal(daemon.store.require(artifact.id).owner, null);
  } finally {
    await app.close();
  }
});

test('a profile an adapter reports keeps caps.sessions (and refuses a malformed one)', () => {
  assert.deepEqual(sanitizeAdapterProfile({ caps: { wake: { resume: true }, sessions: { start: true } } }).profile.caps, { wake: { resume: true }, sessions: { start: true } });
  assert.equal(sanitizeAdapterProfile({ caps: { sessions: { start: 'yes' } } }).profile.caps, undefined);
  assert.equal(sanitizeAdapterProfile({ caps: { sessions: true } }).profile.caps, undefined);
  // `models` is kept next to `start: true`, says nothing without it (left out), and is a boolean.
  assert.deepEqual(sanitizeAdapterProfile({ caps: { sessions: { start: true, models: true } } }).profile.caps, { sessions: { start: true, models: true } });
  assert.deepEqual(sanitizeAdapterProfile({ caps: { sessions: { start: true, models: false } } }).profile.caps, { sessions: { start: true, models: false } });
  assert.deepEqual(sanitizeAdapterProfile({ caps: { sessions: { models: true } } }).profile.caps, { sessions: {} });
  assert.deepEqual(sanitizeAdapterProfile({ caps: { sessions: { start: false, models: true } } }).profile.caps, { sessions: { start: false } });
  assert.equal(sanitizeAdapterProfile({ caps: { sessions: { start: true, models: 'all' } } }).profile.caps, undefined);
});

const PICKS = { sessions: { start: true, models: true } };

test('harnesses.models: the models of an adapter that declares caps.sessions.models, cut to what is safe to show', async () => {
  assert.ok(HARNESS_FEATURES.includes('session.models'));
  const long = 'x'.repeat(201);
  const said = {
    models: [
      { id: 'opus', label: '  Opus  ', group: 'Anthropic', efforts: [{ id: 'low', label: 'Low' }, { id: 'high' }, { id: '' }, 'max', { id: 'low', label: 'Again' }, { label: 'No id' }], defaultEffort: 'high', extra: 'dropped' },
      // No label: the id stands in. An effort it does not offer is no default; a group that is not a string is left out.
      { id: 'haiku', group: 7, efforts: [{ id: 'low', label: 7 }], defaultEffort: 'high' },
      // A second model with an id already listed, and everything that is not a model with an id of its own.
      { id: 'opus', label: 'Opus again' },
      null,
      'sonnet',
      ['sonnet'],
      { label: 'No id' },
      { id: 42, label: 'A number' },
      { id: '', label: 'Empty' },
      { id: ' padded ', label: 'Spaces at its ends' },
      { id: long, label: 'Too long' },
      // Names are cut, not refused; efforts that is no list is none.
      { id: 'plain', label: long, group: `  ${long}`, efforts: 'all' },
    ],
    default: { model: 'opus', effort: 'max' },
    more: true,
  };
  let answer: unknown = said;
  const app = await adapter('picker-app', PICKS, undefined, () => answer);
  try {
    assert.ok(app.features.includes('session.models'));
    const out = await get<SessionModelsResult>('harnesses.models', `?adapter=${app.id}`);
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.deepEqual(out.body, {
      models: [
        { id: 'opus', label: 'Opus', group: 'Anthropic', efforts: [{ id: 'low', label: 'Low' }, { id: 'high', label: 'high' }], defaultEffort: 'high' },
        { id: 'haiku', label: 'haiku', efforts: [{ id: 'low', label: 'low' }] },
        { id: 'plain', label: 'x'.repeat(200), group: 'x'.repeat(200) },
      ],
      // The default's model is listed; the effort it names is not one of that model's.
      default: { model: 'opus' },
    });
    assert.deepEqual(app.asks, [{}], 'asked once, with no params');

    // A default kept whole; one that names a model not listed is left out.
    answer = { models: [{ id: 'opus', label: 'Opus', efforts: [{ id: 'high', label: 'High' }] }], default: { model: 'opus', effort: 'high' } };
    assert.deepEqual((await get<SessionModelsResult>('harnesses.models', `?adapter=${app.id}`)).body.default, { model: 'opus', effort: 'high' });
    answer = { models: [{ id: 'opus', label: 'Opus' }], default: { model: 'gone', effort: 'high' } };
    assert.deepEqual((await get<SessionModelsResult>('harnesses.models', `?adapter=${app.id}`)).body, { models: [{ id: 'opus', label: 'Opus' }] });
    answer = { models: [{ id: 'opus', label: 'Opus' }], default: 'opus' };
    assert.deepEqual((await get<SessionModelsResult>('harnesses.models', `?adapter=${app.id}`)).body, { models: [{ id: 'opus', label: 'Opus' }] });

    // At most 200 models and 20 efforts a model: the first ones.
    answer = { models: Array.from({ length: 250 }, (_, i) => ({ id: `m${i}`, label: `M ${i}`, efforts: Array.from({ length: 30 }, (_, j) => ({ id: `e${j}`, label: `E ${j}` })) })) };
    const many = (await get<SessionModelsResult>('harnesses.models', `?adapter=${app.id}`)).body;
    assert.equal(many.models.length, 200);
    assert.equal(many.models[199]!.id, 'm199');
    assert.equal(many.models[0]!.efforts!.length, 20);

    // An answer that is no list of models has none: never an error.
    for (const garbage of [null, 'models', 7, [], { models: 'opus' }, { models: { id: 'opus' } }, {}]) {
      answer = garbage;
      const none = await get<SessionModelsResult>('harnesses.models', `?adapter=${app.id}`);
      assert.equal(none.status, 200);
      assert.deepEqual(none.body, { models: [] }, JSON.stringify(garbage));
    }
  } finally {
    await app.close();
  }
});

test('harnesses.models: no models, never an error, for an adapter that does not declare them, is unknown, gone, or fails', async () => {
  const listed = { models: [{ id: 'opus', label: 'Opus' }] };
  // It starts sessions but did not say it lists models: it is not asked.
  const starter = await adapter('starter-app', STARTS, undefined, () => listed);
  // `models` without `start` says nothing: there is no session of its app to pick a model for.
  const lone = await adapter('lone-app', { sessions: { models: true } }, undefined, () => listed);
  const failing = await adapter('failing-app', PICKS, undefined, () => ({ error: 'No models now.' }));
  try {
    for (const app of [starter, lone]) {
      const out = await get<SessionModelsResult>('harnesses.models', `?adapter=${app.id}`);
      assert.equal(out.status, 200);
      assert.deepEqual(out.body, { models: [] });
      assert.equal(app.asks.length, 0, 'not asked');
    }
    const failed = await get<SessionModelsResult>('harnesses.models', `?adapter=${failing.id}`);
    assert.equal(failed.status, 200);
    assert.deepEqual(failed.body, { models: [] });
    assert.equal(failing.asks.length, 1);
    const unknown = await get<SessionModelsResult>('harnesses.models', '?adapter=ffffffffffff');
    assert.equal(unknown.status, 200);
    assert.deepEqual(unknown.body, { models: [] });

    // No adapter named, a write, or a page of another origin: refused, and no adapter is asked.
    const none = await get<{ code: string }>('harnesses.models');
    assert.equal(none.status, 400);
    assert.equal(none.body.code, 'invalid_argument');
    const written = await post<{ code: string }>(`harnesses.models?adapter=${failing.id}`, {});
    assert.equal(written.status, 405);
    assert.equal(written.body.code, 'invalid_argument');
    const fromPage = await get<{ code: string }>('harnesses.models', `?adapter=${failing.id}`, { origin: 'http://art-1.frame.localhost:4800' });
    assert.equal(fromPage.status, 403);
    assert.equal(fromPage.body.code, 'not_granted');
    const crossSite = await get<{ code: string }>('harnesses.models', `?adapter=${failing.id}`, { 'sec-fetch-site': 'cross-site' });
    assert.equal(crossSite.status, 403);
    assert.equal(failing.asks.length, 1);
  } finally {
    await starter.close();
    await lone.close();
    await failing.close();
  }
  // An app that went away has no models to pick.
  const gone = await adapter('picker-app', PICKS, undefined, () => listed);
  await gone.close();
  assert.deepEqual((await get<SessionModelsResult>('harnesses.models', `?adapter=${gone.id}`)).body, { models: [] });
});

test('artifacts.start: the model and effort the person picked go to session.start; nothing picked sends neither', async () => {
  const app = await adapter('picker-app', PICKS, () => ({ started: true, session: `s-model-${n}` }));
  try {
    const both = await made('Model and effort');
    const out = await post<StartSessionResult>('artifacts.start', { id: both.id, adapter: app.id, model: '  opus  ', effort: ' high ' });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal(out.body.started, true);
    assert.equal(app.starts[0]!.model, 'opus');
    assert.equal(app.starts[0]!.effort, 'high');
    assert.equal(daemon.store.require(both.id).owner?.session, out.body.session);

    const alone = await made('Model alone');
    assert.equal((await post<StartSessionResult>('artifacts.start', { id: alone.id, adapter: app.id, model: 'haiku' })).status, 200);
    assert.equal(app.starts[1]!.model, 'haiku');
    assert.ok(!('effort' in app.starts[1]!));

    // Nothing picked (left out, or empty): the app's default, and neither key is sent. The list is not asked for.
    const neither = await made('Neither');
    assert.equal((await post<StartSessionResult>('artifacts.start', { id: neither.id, adapter: app.id, model: '', effort: '  ' })).status, 200);
    assert.deepEqual(Object.keys(app.starts[2]!).sort(), ['artifact', 'text']);
    assert.equal(app.asks.length, 0, 'the daemon does not check the id against the adapter\'s list');
  } finally {
    await app.close();
  }
});

test('artifacts.start: an effort without a model, a model the app does not let pick, or an id too long is refused before the app is asked', async () => {
  const artifact = await made('Refused pick');
  const app = await adapter('picker-app', PICKS, () => ({ started: true, session: 'never' }));
  const plain = await adapter('starter-app', STARTS, () => ({ started: true, session: 'never' }));
  try {
    const refused = async (body: Record<string, unknown>): Promise<{ code: string; message: string; fix?: string }> => {
      const out = await post<{ code: string; message: string; fix?: string }>('artifacts.start', { id: artifact.id, adapter: app.id, ...body });
      assert.equal(out.status, 400, JSON.stringify(out.body));
      assert.equal(out.body.code, 'invalid_argument');
      return out.body;
    };
    assert.match((await refused({ effort: 'high' })).message, /effort goes with model/);
    assert.match((await refused({ model: '  ', effort: 'high' })).message, /effort goes with model/);
    assert.match((await refused({ model: 'x'.repeat(201) })).message, /model: .*at most 200 characters/);
    assert.match((await refused({ model: 'opus', effort: 'x'.repeat(201) })).message, /effort: .*at most 200 characters/);
    assert.match((await refused({ model: 7 })).message, /^model: /);
    assert.match((await refused({ model: 'opus', effort: ['high'] })).message, /^effort: /);
    // 200 characters is an id still (trimmed first).
    const edge = await made('Edge');
    assert.equal((await post<StartSessionResult>('artifacts.start', { id: edge.id, adapter: app.id, model: ` ${'x'.repeat(200)} ` })).status, 200);
    assert.equal(app.starts.length, 1);
    assert.equal(app.starts[0]!.model, 'x'.repeat(200));

    // An app that starts sessions but lists no models: a model is refused, with what to do instead.
    const noPick = await refused({ adapter: plain.id, model: 'opus' });
    assert.match(noPick.message, /starter-app does not offer a choice of model .*caps\.sessions\.models/);
    assert.match(noPick.fix ?? '', new RegExp(`harnesses\\.models\\?adapter=${plain.id}`));
    assert.equal(plain.starts.length, 0);
    assert.equal(daemon.store.require(artifact.id).owner, null);
  } finally {
    await app.close();
    await plain.close();
  }
});
