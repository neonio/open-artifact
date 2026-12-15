/**
 * The Shell's side of embedding: which `host_hello` is taken (declared origin, another one, none declared), what an
 * undeclared host is sent, destinations capped, the accent's variables, and the home page's host and library filter.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_HOST_DESTINATIONS, MAX_HOST_TEXT, accentVars, shellToHostOf, type ArtifactView } from '@openartifactsai/protocol';
import { browserAddress, destinationRequest, hostOf, hostVerdict, offersBrowser, offersSwitch, savedMessage, toHostMessage } from '../src/shell/model.ts';
import { forHost, homeHostOf } from '../src/home/model.ts';
import { hostsForHellos } from '../src/lib/host-origins.ts';

const hello = (extra: Record<string, unknown> = {}) => ({ openArtifacts: 'host_hello', caps: { sessions: true, toolbar: true }, agentName: 'Helper', ...extra });

describe('host handshake', () => {
  it('takes a declared origin, refuses another while any is declared, and takes any parent while none is', () => {
    assert.equal(hostVerdict('app://host', ['app://host', 'https://app.example.com']), 'declared');
    assert.equal(hostVerdict('https://evil.example', ['app://host']), 'refused');
    assert.equal(hostVerdict('null', ['app://host']), 'refused');
    assert.equal(hostVerdict('https://evil.example', []), 'undeclared');
    assert.equal(hostVerdict('https://evil.example', null), 'undeclared', 'a list that could not be read declares nothing');
  });

  it('reduces host_hello to its fields; destinations only for a declared host, at most MAX_HOST_DESTINATIONS', () => {
    const destinations = Array.from({ length: MAX_HOST_DESTINATIONS + 3 }, (_, i) => ({ id: `d${i}`, label: `Place ${i}`, run: 'x' }));
    const declared = hostOf(hello({ destinations, theme: { scheme: 'dark', accent: '#ff8800' }, extra: 'dropped' }), 'app://host', true)!;
    assert.equal(declared.declared, true);
    assert.equal(declared.via, 'frame');
    assert.equal(declared.destinations.length, MAX_HOST_DESTINATIONS);
    assert.deepEqual(declared.destinations[0], { id: 'd0', label: 'Place 0' });
    assert.deepEqual(declared.theme, { scheme: 'dark', accent: '#ff8800' });
    assert.deepEqual(declared.caps, { sessions: true, toolbar: true });
    const undeclared = hostOf(hello({ destinations }), 'https://evil.example', false)!;
    assert.deepEqual(undeclared.destinations, [], 'an undeclared host offers no destinations');
    assert.equal(hostOf({ openArtifacts: 'goto', hash: '#x' }, 'app://host', true), null);
    assert.equal(hostOf('host_hello', 'app://host', true), null);
  });

  it('takes the host\'s sidebar, shown or hidden, and passes the page\'s ask to show or hide it', () => {
    assert.equal(hostOf(hello({ sidebar: false }), 'app://host', true)!.sidebar, false);
    assert.equal(hostOf(hello({ sidebar: true }), 'app://host', false)!.sidebar, true);
    assert.equal(hostOf(hello({ sidebar: 'yes' }), 'app://host', true)!.sidebar, null, 'not a boolean: no sidebar said');
    assert.equal(hostOf(hello(), 'app://host', true)!.sidebar, null);
    assert.deepEqual(shellToHostOf({ openArtifacts: 'sidebar', show: false, extra: 1 }), { openArtifacts: 'sidebar', show: false });
    assert.equal(shellToHostOf({ openArtifacts: 'sidebar', show: 'no' }), null);
    const undeclared = hostOf(hello({ sidebar: true }), 'https://evil.example', false)!;
    assert.deepEqual(toHostMessage(undeclared, { openArtifacts: 'sidebar', show: false }), { openArtifacts: 'sidebar', show: false });
  });

  it('sends an undeclared host no prompt or comment text, links or saved files', () => {
    const undeclared = hostOf(hello(), 'https://evil.example', false)!;
    const declared = hostOf(hello(), 'app://host', true)!;
    const prompt = { openArtifacts: 'new_session' as const, prompt: 'Fix slide 3', artifact: 'open-artifacts://artifact/a' };
    assert.deepEqual(toHostMessage(undeclared, prompt), { ...prompt, prompt: '' });
    assert.deepEqual(toHostMessage(declared, prompt), prompt);
    assert.deepEqual(toHostMessage(undeclared, { openArtifacts: 'comment_summon', text: 'secret' }), { openArtifacts: 'comment_summon', text: '' });
    assert.equal(toHostMessage(undeclared, { openArtifacts: 'open_external', url: 'https://example.com' }), null);
    assert.equal(toHostMessage(undeclared, { openArtifacts: 'saved_file', path: '/Users/me/Downloads/a.pdf' }), null);
    assert.deepEqual(toHostMessage(declared, { openArtifacts: 'saved_file', path: '/Users/me/Downloads/a.pdf' }), { openArtifacts: 'saved_file', path: '/Users/me/Downloads/a.pdf' });
    assert.deepEqual(toHostMessage(undeclared, { openArtifacts: 'place', artifact: 'x', hash: '#2' }), { openArtifacts: 'place', artifact: 'x', hash: '#2' });
  });

  it('saved: the page\'s save state and leaveLosesWork, to every host, declared or not', () => {
    assert.deepEqual(savedMessage({}), { openArtifacts: 'saved', state: null, leaveLosesWork: false }, 'nothing reported yet');
    assert.deepEqual(savedMessage({ saved: 'saving', leaveLosesWork: true }), { openArtifacts: 'saved', state: 'saving', leaveLosesWork: true });
    assert.deepEqual(savedMessage({ saved: 'waiting', leaveLosesWork: true }), { openArtifacts: 'saved', state: 'reconnecting', leaveLosesWork: true }, 'hosts hear waiting edits as reconnecting');
    const undeclared = hostOf(hello(), 'https://evil.example', false)!;
    const message = savedMessage({ saved: 'unsaved', leaveLosesWork: true });
    assert.deepEqual(toHostMessage(undeclared, message), message);
  });

  it('switcher: a host with its own way between artifacts hides Switch artifact; others keep it', () => {
    const switching = hostOf(hello({ caps: { toolbar: true, switcher: true } }), 'app://host', true)!;
    assert.deepEqual(switching.caps, { toolbar: true, switcher: true });
    assert.equal(offersSwitch(switching), false);
    assert.equal(offersSwitch(hostOf(hello(), 'app://host', true)), true, 'a host that does not say it: as before');
    assert.equal(offersSwitch(hostOf(hello({ caps: { switcher: 'yes' } }), 'app://host', true)), true, 'only true');
    assert.equal(offersSwitch(null), true, 'no host: as before');
  });

  it('home and browser: a host with a home and a way to the browser; only true counts', () => {
    const view = hostOf(hello({ caps: { home: true, browser: true } }), 'https://view.example', false)!;
    assert.deepEqual(view.caps, { home: true, browser: true });
    assert.equal(offersBrowser(view), true);
    assert.deepEqual(hostOf(hello({ caps: { home: 'yes', browser: 1 } }), 'https://view.example', false)!.caps, {}, 'only true');
    assert.equal(offersBrowser(hostOf(hello(), 'app://host', true)), false, 'a host that does not say it: Open in new tab');
    assert.equal(offersBrowser(null), false);
  });

  it('open_browser goes to any host, declared or not: it carries only the address the host framed', () => {
    const undeclared = hostOf(hello({ caps: { browser: true } }), 'https://view.example', false)!;
    const message = { openArtifacts: 'open_browser' as const, url: 'http://127.0.0.1:4800/a/art_1#page=Sheet2' };
    assert.deepEqual(toHostMessage(undeclared, message), message);
  });

  it('Open in browser opens the Shell address at the page place, without a view ticket', () => {
    assert.equal(browserAddress('http://127.0.0.1:4800/a/art_1', null), 'http://127.0.0.1:4800/a/art_1');
    assert.equal(browserAddress('http://127.0.0.1:4800/a/art_1#page=Old', '#page=Sheet2'), 'http://127.0.0.1:4800/a/art_1#page=Sheet2', 'the place the page reported wins');
    assert.equal(browserAddress('http://127.0.0.1:4800/a/art_1#page=Sheet2', null), 'http://127.0.0.1:4800/a/art_1#page=Sheet2', 'else the address keeps its own');
    assert.equal(browserAddress('http://127.0.0.1:4800/a/art_1?oa_view=t1&x=1', '#slide=3'), 'http://127.0.0.1:4800/a/art_1?x=1#slide=3', 'the one-time ticket stays out');
  });

  it('a top-level view host is the adapter itself: declared', () => {
    const view = hostOf(hello({ destinations: [{ id: 'drive', label: 'Drive' }] }), 'view', true, 'view')!;
    assert.equal(view.via, 'view');
    assert.equal(view.destinations.length, 1);
  });

  it('names the destination in the page request as quoted data', () => {
    const text = destinationRequest({ id: 'drive', label: 'Google Drive' }, 'Q3 deck');
    assert.match(text, /"Google Drive" \(destination id: drive\)/);
    assert.match(text, /"Q3 deck"/);
  });

  it("sets the accent's variables for #rrggbb only", () => {
    assert.deepEqual(accentVars(null), {});
    assert.deepEqual(accentVars('red'), {});
    assert.deepEqual(accentVars('#FFEE00'), { '--open-artifacts-accent': '#ffee00', '--open-artifacts-accent-fg': '#0b1220', '--open-artifacts-accent-soft': '#ffee001f' });
    assert.equal(accentVars('#1d4ed8')['--open-artifacts-accent-fg'], '#ffffff');
  });

  it('cuts long texts in messages it reads', () => {
    const host = hostOf(hello({ agentName: 'x'.repeat(MAX_HOST_TEXT) }), 'app://host', true)!;
    assert.ok(host.agentName!.length <= 80);
  });
});

describe('the declared-host list for each host_hello', () => {
  /** A reader whose reads answer when the test says, with a list or a failure (`null`). */
  function reads() {
    const pending: ((hosts: string[] | null) => void)[] = [];
    const next = hostsForHellos(() => new Promise((resolve) => pending.push(resolve)));
    return { next, answer: (i: number, hosts: string[] | null) => pending[i]!(hosts) };
  }

  it('judges a failed read by the last list read, so a declared host stays declared', async () => {
    const r = reads();
    const first = r.next();
    r.answer(0, ['app://host']);
    assert.deepEqual(await first, { hosts: ['app://host'], latest: true });
    const refresh = r.next();
    r.answer(1, null);
    const { hosts, latest } = await refresh;
    assert.equal(latest, true);
    assert.equal(hostVerdict('app://host', hosts), 'declared', 'not undeclared after a failed refresh');
    assert.equal(hostVerdict('https://evil.example', hosts), 'refused', 'and a failure widens nothing');
  });

  it('a failure before any list was read is still undeclared', async () => {
    const r = reads();
    const first = r.next();
    r.answer(0, null);
    assert.deepEqual(await first, { hosts: null, latest: true });
  });

  it('marks an earlier hello whose answer comes last as not the latest', async () => {
    const r = reads();
    const older = r.next();
    const newer = r.next();
    r.answer(1, ['app://host']);
    assert.equal((await newer).latest, true);
    r.answer(0, ['app://host']);
    assert.equal((await older).latest, false, 'its theme must not replace the newer one');
  });

  it('keeps the newer list when an older read succeeds after it', async () => {
    const r = reads();
    const older = r.next();
    const newer = r.next();
    r.answer(1, ['app://new']);
    await newer;
    r.answer(0, ['app://old']);
    await older;
    const refresh = r.next();
    r.answer(2, null);
    assert.deepEqual((await refresh).hosts, ['app://new']);
  });
});

describe('home page host', () => {
  const art = (id: string, harness: string | null, workspace: string | null, root = `/tmp/${id}`): ArtifactView =>
    ({ id, url: `open-artifacts://artifact/${id}`, title: id, type: 'slides', root, owner: harness ? { harness, session: 's', workspace, live: true, status: 'idle' } : null }) as unknown as ArtifactView;

  it('reads host_hello with its library filter and artifacts cap', () => {
    const host = homeHostOf({ openArtifacts: 'host_hello', caps: { artifacts: true, sessions: true }, harness: 'myagent', library: { harness: 'myagent', workspace: '/w/proj', bad: 1 } }, 'app://host', true)!;
    assert.deepEqual(host, { origin: 'app://host', caps: { sessions: true, artifacts: true }, harness: 'myagent', agentName: null, declared: true, library: { harness: 'myagent', workspace: '/w/proj' } });
  });

  it('lists only the harness and workspace the host asked for', () => {
    const list = [art('a', 'myagent', '/w/proj'), art('b', 'myagent', '/w/other'), art('c', 'codex', '/w/proj'), art('d', 'myagent', null, '/w/proj/deck'), art('e', null, null)];
    assert.deepEqual(forHost(list, null).map((a) => a.id), ['a', 'b', 'c', 'd', 'e']);
    assert.deepEqual(forHost(list, { harness: 'myagent' }).map((a) => a.id), ['a', 'b', 'd']);
    assert.deepEqual(forHost(list, { workspace: '/w/proj/' }).map((a) => a.id), ['a', 'c', 'd']);
    assert.deepEqual(forHost(list, { harness: 'myagent', workspace: '/w/proj' }).map((a) => a.id), ['a', 'd']);
    assert.deepEqual(forHost([art('f', 'myagent', '/w/project')], { workspace: '/w/proj' }), [], 'a sibling folder with the same prefix is not under it');
  });

  it('lists the artifacts made for the workspace\'s project, wherever their folders are', () => {
    // Kept in the Open Artifacts folder, with the session that made them gone.
    const made = (id: string, project: string | null): ArtifactView => ({ ...art(id, null, null, `/home/me/OpenArtifacts/x/${id}`), project }) as ArtifactView;
    const list = [made('a', '/w/proj'), made('b', '/w/proj/packages/app'), made('c', '/w'), made('d', '/w/project'), made('e', null)];
    assert.deepEqual(forHost(list, { workspace: '/w/proj' }).map((a) => a.id), ['a', 'b', 'c'], 'its own project, a project under it, the project it is a folder of');
    assert.deepEqual(forHost(list, { workspace: '/w/proj/packages/app/' }).map((a) => a.id), ['a', 'b', 'c']);
    assert.deepEqual(forHost(list, { harness: 'myagent', workspace: '/w/proj' }), [], 'the harness is still asked of the owner');
  });
});
