/**
 * A room's page sockets on the WebSocket Hibernation API (`sockets.ts`, `room.ts`, `frames.ts`), and the room's own
 * access check (`revalidate` in `room-host.ts`).
 *
 * The object state is a fake of the platform's: `acceptWebSocket` keeps the socket, `getWebSockets` lists those still
 * open, and a socket keeps its attachment (structured-cloned, as the platform serializes it). An eviction is a new
 * {@link ArtifactRoom} (and a new product room host: nothing in memory survives) on the same storage and the same
 * fake state, so the new instance knows its sockets only from the platform's list and their attachments.
 *
 * - type server pages (slides): after a wake a write reaches every page, a page's presence is accepted under its own
 *   identity and everyone's presence is back, a write made before the eviction is there, a token that expired while
 *   its socket was open does not cut it, and a page whose access went or whose role moved while the object slept is
 *   closed as a refresh closes it (also by a refresh that is the first thing the new instance hears);
 * - page artifacts (frame core): the same for `hello`, presence and the broker generation, and 4001 on a lost access;
 * - a page that closed while the object slept is set aside, the others hear it left;
 * - the backstop: a connection whose access was removed with no refresh reaching the room is dropped on the room's
 *   next request after `REVALIDATE_MS`, before that request's change reaches anyone; its own requests are refused
 *   within the access cache's 2 s.
 *
 * `node:fs` is aliased to this package's file system as in `page-room.test.ts`.
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join, relative } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { testStorage, type TestStorage } from './sqlite.ts';
import { fakeD1 } from './d1-fake.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const repo = join(here, '../../..');
const fsDir = join(repo, 'packages/host-cloudflare/src/fs/');
const repoUrl = pathToFileURL(repo).href;
const fsDirUrl = pathToFileURL(fsDir).href;
const editors = join(repo, 'dist/server');
const pageType = join(repo, 'artifact-types/page');
const SLIDES = join(repo, 'test-artifacts/slides/browser-smoke');

const POSIX_ROOM = process.platform === 'win32' ? "the room's file system is POSIX, as in workerd, while the host code it runs joins paths with node:path, which is win32 on Windows" : false;

registerHooks({
  resolve(specifier, context, next) {
    const parent = context.parentURL ?? '';
    const aliased = parent.startsWith(repoUrl) && !parent.startsWith(fsDirUrl) && !parent.includes('/node_modules/') && !parent.includes('/packages/wasm-sheets/') && !parent.includes('/host-cloudflare/test/');
    if (aliased && (specifier === 'node:fs' || specifier === 'fs')) return { url: pathToFileURL(join(fsDir, 'index.ts')).href, shortCircuit: true };
    if (aliased && (specifier === 'node:fs/promises' || specifier === 'fs/promises')) return { url: pathToFileURL(join(fsDir, 'promises.ts')).href, shortCircuit: true };
    return next(specifier, context);
  },
});

type Host = typeof import('@openartifactsai/host');
type Rooms = typeof import('../src/room.ts');
type RoomHosts = typeof import('../src/room-host.ts');
type Frames = typeof import('../src/frames.ts');
type Calls = typeof import('../src/room-calls.ts');
let core: Host;
let rooms: Rooms;
let roomHosts: RoomHosts;
let frames: Frames;
let calls: Calls;

const KEYS = ['h'.repeat(40)];
const CLIENT = ['runtime.js', 'imports.js', 'shell.js', 'comments.js', 'shell.css', 'comments.css', 'shell.html'];

function frameBuild(): import('../src/frames.ts').FrameBuild {
  const files: Record<string, string> = {};
  const walk = (at: string): void => {
    for (const name of readdirSync(at)) {
      const path = join(at, name);
      if (statSync(path).isDirectory()) walk(path);
      else files[relative(pageType, path)] = readFileSync(path).toString('base64');
    }
  };
  walk(join(pageType, 'artifact-type'));
  return {
    types: [{ id: 'page', label: 'artifact-types/page', fingerprint: 'hib00000hib00000', manifest: JSON.parse(readFileSync(join(pageType, 'artifact-type.json'), 'utf8')), skill: 'Write index.html.', indexHtml: null, files, page: true }],
    client: { base: '/_open-artifacts/frame/hib00000hib00000/', files: CLIENT },
  };
}

const assets = {
  async fetch(request: Request): Promise<Response> {
    const path = decodeURIComponent(new URL(request.url).pathname);
    const client = /^\/_open-artifacts\/frame\/hib00000hib00000\/(.+)$/.exec(path);
    if (client) return CLIENT.includes(client[1]!) ? new Response(`/* ${client[1]} */`) : new Response(null, { status: 404 });
    const file = join(editors, path.replace(/^\/_open-artifacts\//, ''));
    if (!file.startsWith(editors) || !existsSync(file) || statSync(file).isDirectory()) return new Response(null, { status: 404 });
    return new Response(readFileSync(file));
  },
};

/** An artifact folder as path → bytes, without the machine-local state opening it leaves (as `room-node.test.ts`). */
function folderFiles(dir: string): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {};
  const walk = (at: string): void => {
    for (const name of readdirSync(at)) {
      if (at === dir && (name === '_agent' || name === 'history')) continue;
      if (name === '.gitignore' || name.startsWith('.artifact') || name === '.sharing.json' || name === '.DS_Store' || /\.(log|tmp)$/.test(name)) continue;
      const path = join(at, name);
      if (statSync(path).isDirectory()) walk(path);
      else out[relative(dir, path)] = readFileSync(path);
    }
  };
  walk(dir);
  return out;
}

/** The server end of a pair, as the platform's hibernatable WebSocket. */
class FakeSocket {
  sent: string[] = [];
  closed: { code: number; reason: string } | null = null;
  attachment: unknown = undefined;
  serializeAttachment(value: unknown): void {
    const text = JSON.stringify(value);
    if (Buffer.byteLength(text) > 16_384) throw new Error('attachment over 16 KiB');
    this.attachment = structuredClone(value);
  }
  deserializeAttachment(): unknown {
    return this.attachment === undefined ? null : structuredClone(this.attachment);
  }
  send(message: string): void {
    if (this.closed) throw new Error('closed');
    this.sent.push(String(message));
  }
  close(code = 1000, reason = ''): void {
    this.closed ??= { code, reason };
  }
  accept(): void {
    throw new Error('a hibernatable socket is never accept()ed');
  }
  addEventListener(): void {
    throw new Error('a hibernatable socket gets its events through the object');
  }
  /** Messages of an event name (type server) or a `t` (frame core) since `from`. */
  events(name: string, from = 0): Array<Record<string, any>> {
    return this.sent
      .slice(from)
      .map((text) => JSON.parse(text) as Record<string, any>)
      .filter((m) => m.event === name || m.t === name);
  }
}

/** The platform's object state: its storage and its hibernatable sockets. */
function fakeState(name: string, storage: TestStorage = testStorage()) {
  const sockets: FakeSocket[] = [];
  return {
    storage,
    id: { toString: () => name, name },
    sockets,
    acceptWebSocket(ws: unknown, tags?: string[]) {
      assert.ok(Array.isArray(tags) && tags.every((t) => t.length <= 256) && tags.length <= 10);
      sockets.push(ws as FakeSocket);
    },
    getWebSockets() {
      return sockets.filter((ws) => !ws.closed);
    },
  };
}

async function until(check: () => boolean | Promise<boolean>, ms = 4000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((done) => setTimeout(done, 20));
  }
}

describe('page sockets on the hibernation API', { skip: POSIX_ROOM }, () => {
  let config: import('@openartifactsai/host').HostConfig;
  let catalog: import('@openartifactsai/host').Catalog;
  type UserRecord = import('@openartifactsai/host').UserRecord;
  type ArtifactRow = import('@openartifactsai/host').ArtifactRow;
  let ada: UserRecord, eve: UserRecord, bob: UserRecord;
  /** The catalog's D1 (its `delayMs` makes every query wait, so a wake's awaits can be interleaved with). */
  let db: ReturnType<typeof fakeD1>;
  let pagesOn: { types: import('../src/frames.ts').RoomFrameTypes; network: 'self' };
  /** The rooms' clock: the room host and its access cache read it. */
  let offsetMs = 0;
  const now = (): Date => new Date(Date.now() + offsetMs);
  const made: Array<InstanceType<Rooms['ArtifactRoom']>> = [];
  const idled: string[] = [];
  const live: string[] = [];

  /** One instance of an artifact's object on `state` (a new one after an "eviction"). */
  const instance = (state: ReturnType<typeof fakeState>, pages = false) => {
    let room: InstanceType<Rooms['ArtifactRoom']> | null = null;
    const hub = {
      async emit() {},
      async online() {
        return false;
      },
      async forget(id: string) {
        idled.push(id);
      },
      async live(id: string) {
        live.push(id);
      },
    };
    const host = roomHosts.createProductRoomHost({ config, catalog, hub, now, rootOf: (id) => room!.rootOf(id), ...(pages ? { pages: pagesOn } : {}) });
    room = new rooms.ArtifactRoom(state, { ASSETS: assets }, {
      host: host.host,
      pair: () => [{ client: true }, new FakeSocket()] as never,
      upgraded: (_client, headers) => new Response(null, { status: 204, headers: { 'x-upgraded': '1', ...(headers ?? {}) } }),
      log: () => undefined,
      idleCloseMs: 0,
      sseHeartbeatMs: 0,
    });
    made.push(room);
    return { room, host };
  };

  const tokenOf = async (artifact: ArtifactRow, user: UserRecord, role: import('@openartifactsai/host').ArtifactRole): Promise<string> => {
    const principal = { kind: 'user' as const, id: user.id, name: user.name, siteRole: user.siteRole };
    return core.signPageToken(core.pageTokenClaims({ artifact: artifact.id, principal, role, grantsVersion: artifact.grantsVersion, epoch: await catalog.siteEpoch(), now: now() }), KEYS);
  };
  const contentUrl = (id: string, path: string): string => `${core.contentOriginOf(config, id)}${path}`;
  const request = (id: string, path: string, init: RequestInit & { headers?: Record<string, string> } = {}): Request =>
    new Request(contentUrl(id, path), { ...init, headers: { [rooms.ARTIFACT_HEADER]: id, ...(init.headers ?? {}) } });
  const upgrade = { upgrade: 'websocket', connection: 'Upgrade', 'sec-websocket-version': '13' };

  /** Opens a slides page's event socket; the server end the room accepted. */
  const openTypeSocket = async (room: InstanceType<Rooms['ArtifactRoom']>, state: ReturnType<typeof fakeState>, artifact: ArtifactRow, token: string, client: string): Promise<FakeSocket> => {
    const before = state.sockets.length;
    const answer = await room.fetch(request(artifact.id, `/slides/${encodeURIComponent(token)}/_api/events?client=${client}`, { headers: upgrade }));
    assert.equal(answer.headers.get('x-upgraded'), '1', `HTTP ${answer.status}`);
    assert.equal(state.sockets.length, before + 1);
    return state.sockets[before]!;
  };
  const presence = (room: InstanceType<Rooms['ArtifactRoom']>, artifact: ArtifactRow, token: string, client: string, patch: Record<string, unknown>) =>
    room.fetch(request(artifact.id, `/slides/${encodeURIComponent(token)}/_api/presence`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client, patch }) }));

  before(async () => {
    core = await import('@openartifactsai/host');
    rooms = await import('../src/room.ts');
    roomHosts = await import('../src/room-host.ts');
    frames = await import('../src/frames.ts');
    calls = await import('../src/room-calls.ts');
    const d1 = await import('../src/d1.ts');
    config = {
      appOrigin: 'http://localhost:8787',
      contentOrigin: 'http://{id}.content.localhost:8787',
      signingKeys: KEYS,
      auth: [{ kind: 'owner-key' }],
      owners: [],
      signup: 'invite',
      linkMaxRole: 'editor',
      publicAccess: true,
    };
    pagesOn = { types: frames.bundledFrameTypes(frameBuild(), (r) => assets.fetch(r)), network: 'self' };
    db = fakeD1();
    const driver = d1.d1Driver(db);
    await d1.ensureMigrated(driver, {});
    catalog = new core.Catalog(driver, { signingKeys: KEYS });
    ada = await catalog.createUser({ name: 'Ada', email: 'ada@example.com', emailVerified: true });
    eve = await catalog.createUser({ name: 'Eve' });
    bob = await catalog.createUser({ name: 'Bob' });
  });

  after(async () => {
    for (const room of made) await room.destroy().catch(() => undefined);
  });

  /** A slides artifact Ada owns, Eve edits and Bob views, with its object seeded. */
  const slidesRoom = async (name: string) => {
    let artifact = await catalog.createArtifact({ type: 'slides', title: name, ownerUser: ada.id });
    await catalog.upsertGrant({ artifactId: artifact.id, subjectKind: 'user', subject: eve.id, role: 'editor', createdBy: ada.id });
    await catalog.upsertGrant({ artifactId: artifact.id, subjectKind: 'user', subject: bob.id, role: 'viewer', createdBy: ada.id });
    artifact = (await catalog.getArtifact(artifact.id))!;
    const state = fakeState(artifact.id);
    const first = instance(state);
    await first.room.seed(artifact.id, folderFiles(SLIDES));
    return { artifact, state, first };
  };

  it('type server pages: after a wake a write reaches every page, a page speaks as itself, presence is back', async () => {
    offsetMs = 0;
    const { artifact, state, first } = await slidesRoom('Wake deck');
    const adaToken = await tokenOf(artifact, ada, 'owner');
    const eveToken = await tokenOf(artifact, eve, 'editor');
    const adaWs = await openTypeSocket(first.room, state, artifact, adaToken, 'adaclient01');
    const eveWs = await openTypeSocket(first.room, state, artifact, eveToken, 'eveclient01');
    assert.ok(live.includes(artifact.id), 'the hub heard the room is live');
    assert.equal((await presence(first.room, artifact, eveToken, 'eveclient01', { cursor: { slide: 3 } })).status, 200);
    await until(() => adaWs.events('peers').some((m) => m.data.some((p: any) => p.id === 'eveclient01' && p.state.cursor?.slide === 3)));
    // The attachment keeps who, the role, and the presence the engine broadcast.
    const kept = eveWs.deserializeAttachment() as Record<string, any>;
    assert.equal(kept.engine, 'type');
    assert.deepEqual(kept.ref, { kind: 'user', id: eve.id });
    assert.equal(kept.role, 'editor');
    assert.deepEqual(kept.presence, { cursor: { slide: 3 } });
    assert.equal(kept.url.includes(encodeURIComponent(eveToken)), true);

    // A write made just before the eviction is stored (the stores write through to the object's SQLite).
    await first.room.writeFiles([{ path: 'project/before.txt', content: Buffer.from('saved').toString('base64') }], 'test');

    // Evicted: a new instance on the same storage and sockets. Nothing has run yet.
    const second = instance(state);
    const adaFrom = adaWs.sent.length;
    const eveFrom = eveWs.sent.length;
    // The first thing it hears is the Link's write: the sockets are resumed before it is made.
    const writes = await calls.handleRoomCall(second.room, { refresh: (room, id) => second.host.refresh(room, id) }, new Request(`https://room.internal/files?id=${artifact.id}`, { method: 'POST', headers: { [calls.ROOM_CALL_HEADER]: '1', 'content-type': 'application/json' }, body: JSON.stringify({ writes: [{ path: 'project/after.txt', content: Buffer.from('later').toString('base64') }], author: 'agent' }) }));
    assert.equal(writes.status, 200, await writes.clone().text());
    assert.equal((await second.room.stats()).connections, 2, 'both pages are connected to the new instance');
    await until(() => adaWs.events('files', adaFrom).length > 0 && eveWs.events('files', eveFrom).length > 0);
    assert.equal(adaWs.closed, null);
    assert.equal(eveWs.closed, null);
    // Eve's presence is back: Ada hears it without Eve saying anything again.
    await until(() => adaWs.events('peers', adaFrom).some((m) => m.data.some((p: any) => p.id === 'eveclient01' && p.state.cursor?.slide === 3)));
    // A page speaks for its own connection under its own identity after the wake; another's client id is refused.
    assert.equal((await presence(second.room, artifact, eveToken, 'eveclient01', { cursor: { slide: 4 } })).status, 200);
    assert.equal((await presence(second.room, artifact, eveToken, 'adaclient01', { cursor: { slide: 1 } })).status, 403);
    await until(() => adaWs.events('peers', adaFrom).some((m) => m.data.some((p: any) => p.id === 'eveclient01' && p.name === 'Eve' && p.state.cursor?.slide === 4)));
    // The write made before the eviction is there.
    assert.equal(Buffer.from((await second.room.readFile('project/before.txt'))!.bytes).toString('utf8'), 'saved');
    assert.deepEqual(new Set(second.room.connected().map((r) => r.id)), new Set([ada.id, eve.id]));
  });

  it('type server pages: a token that expired while its socket was open does not cut it on a wake', async () => {
    offsetMs = 0;
    const { artifact, state, first } = await slidesRoom('Long deck');
    const ws = await openTypeSocket(first.room, state, artifact, await tokenOf(artifact, eve, 'editor'), 'eveclient02');
    // Thirteen hours later (the token lasts twelve), the object wakes.
    offsetMs = 13 * 3600_000;
    const second = instance(state);
    await second.room.enter();
    assert.equal(ws.closed, null);
    assert.equal((await second.room.stats()).connections, 1);
    offsetMs = 0;
  });

  it('type server pages: access removed or a role moved while the object slept closes the page on the wake, as a refresh does', async () => {
    offsetMs = 0;
    const { artifact, state, first } = await slidesRoom('Revoked deck');
    const adaWs = await openTypeSocket(first.room, state, artifact, await tokenOf(artifact, ada, 'owner'), 'adaclient03');
    const eveWs = await openTypeSocket(first.room, state, artifact, await tokenOf(artifact, eve, 'editor'), 'eveclient03');
    const bobWs = await openTypeSocket(first.room, state, artifact, await tokenOf(artifact, bob, 'viewer'), 'bobclient03');
    // While the object sleeps: Eve loses access, Bob becomes a commenter. No refresh reaches the room in time; the hub's
    // refresh is the first thing the new instance hears.
    await catalog.removeGrant(artifact.id, 'user', eve.id);
    await catalog.upsertGrant({ artifactId: artifact.id, subjectKind: 'user', subject: bob.id, role: 'commenter', createdBy: ada.id });
    const second = instance(state);
    const answer = await calls.handleRoomCall(second.room, { refresh: (room, id) => second.host.refresh(room, id) }, new Request(`https://room.internal/refresh?id=${artifact.id}`, { method: 'POST', headers: { [calls.ROOM_CALL_HEADER]: '1' } }));
    const body = (await answer.json()) as { dropped: number; connections: number };
    assert.equal(body.connections, 1, 'Ada is left');
    assert.deepEqual(eveWs.closed, { code: 1000, reason: '' });
    assert.deepEqual(bobWs.closed, { code: 1000, reason: '' });
    assert.equal(adaWs.closed, null);
    assert.deepEqual(second.room.connected().map((r) => r.id), [ada.id]);
  });

  it('type server pages: a socket resumed after a wake is closed by a later refresh when its access goes', async () => {
    offsetMs = 0;
    const { artifact, state, first } = await slidesRoom('Later deck');
    const adaWs = await openTypeSocket(first.room, state, artifact, await tokenOf(artifact, ada, 'owner'), 'adaclient06');
    const eveWs = await openTypeSocket(first.room, state, artifact, await tokenOf(artifact, eve, 'editor'), 'eveclient06');
    const second = instance(state);
    const refreshCall = () => calls.handleRoomCall(second.room, { refresh: (room, id) => second.host.refresh(room, id) }, new Request(`https://room.internal/refresh?id=${artifact.id}`, { method: 'POST', headers: { [calls.ROOM_CALL_HEADER]: '1' } }));
    // Woken by something else first (a stats call): both are taken over.
    assert.equal((await calls.handleRoomCall(second.room, { refresh: (room, id) => second.host.refresh(room, id) }, new Request(`https://room.internal/stats?id=${artifact.id}`, { headers: { [calls.ROOM_CALL_HEADER]: '1' } }))).status, 200);
    assert.equal((await second.room.stats()).connections, 2);
    // Then Eve is removed, and the hub's refresh comes.
    await catalog.removeGrant(artifact.id, 'user', eve.id);
    const body = (await (await refreshCall()).json()) as { dropped: number; connections: number };
    assert.deepEqual(eveWs.closed, { code: 1000, reason: '' });
    assert.equal(adaWs.closed, null);
    assert.equal(body.connections, 1);
  });

  it('a refresh that leaves no page open lets the room say it is live again when the next page connects', async () => {
    offsetMs = 0;
    const { artifact, state, first } = await slidesRoom('Relist deck');
    const eveWs = await openTypeSocket(first.room, state, artifact, await tokenOf(artifact, eve, 'editor'), 'eveclient07');
    const told = () => live.filter((id) => id === artifact.id).length;
    assert.equal(told(), 1);
    await catalog.removeGrant(artifact.id, 'user', eve.id);
    const answer = await calls.handleRoomCall(first.room, { refresh: (room, id) => first.host.refresh(room, id) }, new Request(`https://room.internal/refresh?id=${artifact.id}`, { method: 'POST', headers: { [calls.ROOM_CALL_HEADER]: '1' } }));
    // The hub forgets a room that answers no connection.
    assert.equal(((await answer.json()) as { connections: number }).connections, 0);
    assert.deepEqual(eveWs.closed, { code: 1000, reason: '' });
    // A page connects again to the same instance (before its idle close): the hub hears of it again.
    await openTypeSocket(first.room, state, artifact, await tokenOf(artifact, ada, 'owner'), 'adaclient07');
    assert.equal(told(), 2);
  });

  it('a wake gives every presence back with one peers list to each page, not one per restore', async () => {
    offsetMs = 0;
    const { artifact, state, first } = await slidesRoom('Crowd deck');
    const people = [[ada, 'owner'], [eve, 'editor'], [bob, 'viewer'], [ada, 'owner']] as const;
    const sockets: FakeSocket[] = [];
    for (const [i, [who, role]] of people.entries()) {
      const token = await tokenOf(artifact, who, role);
      sockets.push(await openTypeSocket(first.room, state, artifact, token, `crowd0${i}`));
      assert.equal((await presence(first.room, artifact, token, `crowd0${i}`, { cursor: { slide: i } })).status, 200);
    }
    await until(() => sockets.every((ws) => (ws.deserializeAttachment() as { presence?: unknown }).presence !== undefined));
    const from = sockets.map((ws) => ws.sent.length);
    const second = instance(state);
    await second.room.enter();
    for (const [i, ws] of sockets.entries()) {
      const lists = ws.events('peers', from[i]);
      // The list a page gets as it connects, and the one after every presence is back.
      assert.ok(lists.length <= 2, `page ${i} got ${lists.length} peers lists`);
      const last = lists.at(-1)!.data as Array<{ id: string; state: { cursor?: { slide: number } } }>;
      assert.deepEqual(last.map((p) => [p.id, p.state.cursor?.slide]).sort(), people.map((_, j) => [`crowd0${j}`, j]).sort());
    }
  });

  it('a wake is one step: a request, a held client id, a close, a message and a refresh during the resume wait for all of it', async () => {
    offsetMs = 0;
    const { artifact, state, first } = await slidesRoom('Race deck');
    const adaToken = await tokenOf(artifact, ada, 'owner');
    const eveToken = await tokenOf(artifact, eve, 'editor');
    const adaWs = await openTypeSocket(first.room, state, artifact, adaToken, 'adaclient05');
    const eveWs = await openTypeSocket(first.room, state, artifact, eveToken, 'eveclient05');
    const bobWs = await openTypeSocket(first.room, state, artifact, await tokenOf(artifact, bob, 'viewer'), 'bobclient05');
    const second = instance(state);
    const adaFrom = adaWs.sent.length;
    const room = second.room;
    const roomCall = (call: string, init: RequestInit = {}) => calls.handleRoomCall(room, { refresh: (r, id) => second.host.refresh(r, id) }, new Request(`https://room.internal/${call}?id=${artifact.id}`, { method: 'POST', ...init, headers: { [calls.ROOM_CALL_HEADER]: '1', ...((init.headers as Record<string, string>) ?? {}) } }));
    // Every catalog read of the wake takes a while: what follows arrives while the sockets are being checked again.
    db.delayMs = 5;
    try {
      const entering = room.enter();
      const write = roomCall('files', { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ writes: [{ path: 'project/race.txt', content: Buffer.from('race').toString('base64') }], author: 'agent' }) });
      // Eve tries to take Ada's client id while Ada's socket is not placed yet.
      const hijack = room.fetch(request(artifact.id, `/slides/${encodeURIComponent(eveToken)}/_api/events?client=adaclient05`, { headers: upgrade }));
      const refresh = roomCall('refresh');
      const message = room.webSocketMessage(adaWs, '{"ping":1}');
      bobWs.close(1001, 'gone');
      const close = room.webSocketClose(bobWs);
      const [, written, taken, refreshed] = await Promise.all([entering, write, hijack, refresh, message, close]);
      assert.equal(written.status, 200);
      // (A) The held client id is Ada's: Eve is refused, Ada's socket is hers.
      assert.notEqual(taken.headers.get('x-upgraded'), '1', 'Eve took Ada\'s client id during the wake');
      assert.equal(taken.status, 403);
      assert.equal(adaWs.closed, null);
      // (B) The refresh answered after the resume: it counts the pages still there (never 0, which would unlist the room).
      const body = (await refreshed.json()) as { connections: number };
      assert.ok(body.connections >= 2, `the refresh counted ${body.connections} connections`);
      // (C) The write was made once every socket was connected again: Ada hears it.
      await until(() => adaWs.events('files', adaFrom).some((m) => JSON.stringify(m.data).includes('race.txt')));
      // (D) Bob, who left meanwhile, is not counted; Eve and Ada are.
      assert.deepEqual(new Set(room.connected().map((r) => r.id)), new Set([ada.id, eve.id]));
      assert.equal((await room.stats()).connections, 2);
      await until(() => adaWs.events('peers', adaFrom).some((m) => !m.data.some((p: any) => p.id === 'bobclient05')));
      assert.equal(eveWs.closed, null);
    } finally {
      db.delayMs = 0;
    }
  });

  it('a page that closed while the object slept is set aside; the others hear it left; the last one tells the hub', async () => {
    offsetMs = 0;
    const { artifact, state, first } = await slidesRoom('Leaving deck');
    const eveToken = await tokenOf(artifact, eve, 'editor');
    const adaWs = await openTypeSocket(first.room, state, artifact, await tokenOf(artifact, ada, 'owner'), 'adaclient04');
    const eveWs = await openTypeSocket(first.room, state, artifact, eveToken, 'eveclient04');
    assert.equal((await presence(first.room, artifact, eveToken, 'eveclient04', { here: true })).status, 200);
    const second = instance(state);
    // Eve's page goes away while the object sleeps.
    eveWs.closed = { code: 1001, reason: 'going away' };
    const from = adaWs.sent.length;
    await second.room.webSocketClose(eveWs);
    assert.equal((await second.room.stats()).connections, 1);
    await until(() => adaWs.events('peers', from).length > 0);
    assert.ok(adaWs.events('peers', from).every((m) => !m.data.some((p: any) => p.id === 'eveclient04')), 'Eve is not among the peers');
    // The last page leaves while the next instance sleeps: nothing is booted, the hub is told the room is idle.
    const third = instance(state);
    adaWs.closed = { code: 1000, reason: '' };
    const told = idled.length;
    await third.room.webSocketClose(adaWs);
    assert.equal(idled.length, told + 1);
    assert.equal((await third.room.stats()).open, 0);
  });

  it('page artifacts: hello again on a wake, presence back, the broker generation kept; a lost access is 4001', async () => {
    offsetMs = 0;
    let artifact = await catalog.createArtifact({ type: 'page', title: 'Poll', ownerUser: ada.id });
    await catalog.upsertGrant({ artifactId: artifact.id, subjectKind: 'user', subject: eve.id, role: 'editor', createdBy: ada.id });
    await catalog.upsertGrant({ artifactId: artifact.id, subjectKind: 'user', subject: bob.id, role: 'viewer', createdBy: ada.id });
    artifact = (await catalog.getArtifact(artifact.id))!;
    const state = fakeState(artifact.id);
    const first = instance(state, true);
    await first.room.seed(artifact.id, {
      '.artifact.json': JSON.stringify({ type: 'page', id: artifact.id, capabilities: { db: true, room: true } }),
      'index.html': '<!doctype html><title>Poll</title>',
    });
    const shell = async (user: UserRecord, role: import('@openartifactsai/host').ArtifactRole) => `/page/${encodeURIComponent(await tokenOf(artifact, user, role))}/`;
    const open = async (room: InstanceType<Rooms['ArtifactRoom']>, path: string, client: string): Promise<FakeSocket> => {
      const before = state.sockets.length;
      const answer = await room.fetch(request(artifact.id, `${path}api/frame/events?c=${client}`, { headers: { ...upgrade, origin: core.contentOriginOf(config, artifact.id) } }));
      assert.equal(answer.headers.get('x-upgraded'), '1', `HTTP ${answer.status}`);
      return state.sockets[before]!;
    };
    const cap = (room: InstanceType<Rooms['ArtifactRoom']>, path: string, body: Record<string, unknown>) =>
      room.fetch(request(artifact.id, `${path}api/frame/cap`, { method: 'POST', headers: { 'content-type': 'application/json', origin: core.contentOriginOf(config, artifact.id) }, body: JSON.stringify(body) }));
    const adaPath = await shell(ada, 'owner');
    const evePath = await shell(eve, 'editor');
    const adaWs = await open(first.room, adaPath, 'adaframe0001');
    const eveWs = await open(first.room, evePath, 'eveframe0001');
    const bobWs = await open(first.room, await shell(bob, 'viewer'), 'bobframe0001');
    assert.equal(adaWs.events('hello').length, 1);
    const said = await cap(first.room, evePath, { cap: 'room', method: 'presence', args: [{ patch: { cursor: 7 } }], client: 'eveframe0001', brokerGen: 1 });
    assert.equal(said.status, 200, await said.clone().text());
    await until(() => adaWs.events('peers').some((m) => m.peers.some((p: any) => p.peer === 'eveframe0001' && p.presence.cursor === 7)));
    // The capabilities change: the core rewires (a new broker generation).
    assert.equal(await first.room.setCapabilities({ db: true, room: true, comments: true }), true);
    await until(() => adaWs.events('rewired').length > 0);
    const generation = adaWs.events('rewired').at(-1)!.brokerGen as number;
    assert.ok(generation > 1);
    const mayAsk = async (room: InstanceType<Rooms['ArtifactRoom']>) => {
      const session = await room.fetch(request(artifact.id, evePath + 'api/frame/session'));
      assert.equal(session.status, 200);
      return ((await session.json()) as { agent: { available: boolean } }).agent.available;
    };
    assert.equal(await mayAsk(first.room), false);
    // Bob loses access and Eve gets permission to send while the object sleeps.
    await catalog.setArtifactSettings(artifact.id, { editorsCanAskAgent: true });
    await catalog.removeGrant(artifact.id, 'user', bob.id);

    const second = instance(state, true);
    // Permission updates can arrive before another viewer joins. Each socket has its own cursor.
    const from = adaWs.sent.length;
    const eveFrom = eveWs.sent.length;
    await second.room.enter();
    // Ada and Eve hear `hello` again, with the generation they have (no rewire, no reload); Bob is closed as a refresh closes him.
    const hello = adaWs.events('hello', from);
    assert.equal(hello.length, 1);
    assert.equal(hello[0]!.brokerGen, generation);
    assert.equal(eveWs.events('hello', eveFrom).length, 1);
    assert.equal(await mayAsk(second.room), true);
    assert.deepEqual(bobWs.closed, { code: 4001, reason: 'access changed' });
    await until(() => adaWs.events('peers', from).some((m) => m.peers.some((p: any) => p.peer === 'eveframe0001' && p.presence.cursor === 7)));
    // Eve's calls with the generation she has still run.
    const again = await cap(second.room, evePath, { cap: 'room', method: 'presence', args: [{ patch: { cursor: 8 } }], client: 'eveframe0001', brokerGen: generation });
    assert.equal(again.status, 200);
    assert.equal(((await again.json()) as { error?: unknown }).error, undefined);
    assert.equal((await second.room.stats()).connections, 2);
  });

  it('the backstop: a connection whose access went with no refresh is dropped on the next request after REVALIDATE_MS, before it hears the change', async () => {
    offsetMs = 0;
    const { artifact, state, first } = await slidesRoom('Backstop deck');
    const eveToken = await tokenOf(artifact, eve, 'editor');
    const adaWs = await openTypeSocket(first.room, state, artifact, await tokenOf(artifact, ada, 'owner'), 'adaclient06');
    const eveWs = await openTypeSocket(first.room, state, artifact, eveToken, 'eveclient06');
    // A request now: the room learns where access stands.
    await first.room.enter();
    // Eve's access goes; the refresh never reaches this room (the hub's fan-out failed).
    await catalog.removeGrant(artifact.id, 'user', eve.id);
    // Within the access cache's 2 s, Eve's own requests are refused: she cannot write.
    offsetMs = roomHosts.ACCESS_MAX_AGE_MS + 100;
    assert.equal((await first.room.fetch(request(artifact.id, `/slides/${encodeURIComponent(eveToken)}/_api/session`))).status, 403);
    assert.equal((await presence(first.room, artifact, eveToken, 'eveclient06', { cursor: 1 })).status, 403);
    // Her socket is still open until the room checks again; the next request after the bound drops it first.
    assert.equal(eveWs.closed, null);
    offsetMs = roomHosts.REVALIDATE_MS + 1000;
    const eveFrom = eveWs.sent.length;
    await calls.handleRoomCall(first.room, { refresh: (room, id) => first.host.refresh(room, id) }, new Request(`https://room.internal/files?id=${artifact.id}`, { method: 'POST', headers: { [calls.ROOM_CALL_HEADER]: '1', 'content-type': 'application/json' }, body: JSON.stringify({ writes: [{ path: 'project/secret.txt', content: Buffer.from('secret').toString('base64') }], author: 'agent' }) }));
    assert.deepEqual(eveWs.closed, { code: 1000, reason: '' });
    await until(() => adaWs.events('files').length > 0);
    assert.equal(eveWs.events('files', eveFrom).length, 0, 'the closed page heard nothing of the write');
    assert.deepEqual(first.room.connected().map((r) => r.id), [ada.id]);
    offsetMs = 0;
  });

  it('the backstop reads the catalog at most once per REVALIDATE_MS, and only with connections open', async () => {
    offsetMs = 0;
    const { artifact, state, first } = await slidesRoom('Quiet deck');
    let reads = 0;
    const getArtifact = catalog.getArtifact.bind(catalog);
    catalog.getArtifact = async (id: string) => {
      if (id === artifact.id) reads++;
      return getArtifact(id);
    };
    try {
      await first.room.enter();
      assert.equal(reads, 0, 'no connection: nothing read');
      await openTypeSocket(first.room, state, artifact, await tokenOf(artifact, ada, 'owner'), 'adaclient07');
      // The first check of an instance knows nothing yet: it reads, and works the roles out once.
      await first.room.enter();
      reads = 0;
      for (let i = 0; i < 20; i++) await first.room.enter();
      assert.equal(reads, 0, 'nothing read within the bound');
      const after = reads;
      offsetMs = roomHosts.REVALIDATE_MS + 1;
      await first.room.enter();
      assert.equal(reads - after, 1, 'one read after the bound (nothing moved: no refresh)');
    } finally {
      catalog.getArtifact = getArtifact;
      offsetMs = 0;
    }
  });
});
