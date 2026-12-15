// End-to-end test of a page's `sample` capability, in Chrome: a real daemon (in this process, from source, in a
// temporary home), a fake model server that speaks the OpenAI, Anthropic and Gemini streaming protocols, and a page
// artifact made the way an agent makes one (Artifact publish declaring `sample`, then e2e/fixtures/page-sample/).
//
// The whole path runs: the page's `openArtifacts.use("sample")`, the inner shell's `/api/frame/sample` stream,
// frame-host, the daemon's Type API, the model gateway, the fake. The person answers the consent dialog in the Shell
// with the real mouse and keyboard, and adds the model source from the dialog's own form.
//
// OA_E2E_SHOTS=<folder> saves screenshots of the steps a person sees (01-page-before.png … 11-inner-shell-ask-link.png).
//
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { findChrome, launch, screenshots } from './lib/browser.mjs';
import { byText, centerOf, clickOn } from './lib/host-page.mjs';
import { browserOff, removeTmp, repoRoot, tmpDir } from './lib/target.mjs';

const T = { timeout: 120000 };
const FIXTURE = path.join(repoRoot, 'e2e', 'fixtures', 'page-sample', 'index.html');
/** In the page's own frame. */
const IN_PAGE = "location.hostname.endsWith('.frame.localhost') && !!window.runs";
/** The key of the source the person adds: it must never come back out. */
const KEY = 'sk-e2e-0f9d1c3b7a5e4242';
const OTHER_KEYS = { anthropic: 'sk-ant-e2e-77aa31c9d0', gemini: 'AIza-e2e-5b8c2d4e6f' };
/** The daemon's consent cooldown in this suite (30 s on a person's computer). */
const COOLDOWN_MS = 2500;
const TEXT = 'Open Artifacts keeps every artifact as a plain folder on this computer. A page can ask a model to write for it, once the person allows it.';
const SUMMARY = 'Open Artifacts keeps each artifact as a folder, and a page may ask a model once you allow it.';
const shots = screenshots();

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  return fs.existsSync(path.join(repoRoot, 'dist', 'daemon', 'shell', 'index.html')) ? false : 'the Shell is not built (npm run build)';
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 15000, what = 'a condition') {
  const end = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

/** Splits a text into chunks of a few words, as a model streams it. */
const chunksOf = (text, words = 3) => {
  const parts = text.split(/(?<= )/);
  const out = [];
  for (let i = 0; i < parts.length; i += words) out.push(parts.slice(i, i + words).join(''));
  return out;
};

describe('a page asks a model (sample)', { skip: skip() }, () => {
  const ctx = { grantAsks: [], events: [], logs: [], tabs: new Set() };
  const call = async (tool, args) => {
    const out = await ctx.daemon.tools.call(tool, args, ctx.caller);
    assert.equal(out.error, undefined, JSON.stringify(out.error));
    return out;
  };
  /** The page's own frame answers `expression` (awaited), or undefined. */
  const inPage = async (page, expression) => (await page.evaluateAll(`(${IN_PAGE}) ? (${expression}) : undefined`).catch(() => [])).find(v => v !== undefined);
  /** The last run the page recorded. */
  const lastRun = page => inPage(page, 'JSON.parse(JSON.stringify(window.runs.at(-1) ?? null))');
  const runCount = async page => (await inPage(page, 'window.runs.length')) ?? 0;
  /** Waits for run number `n` (1-based) to end, and returns it. */
  const ended = (page, n, ms = 20000) => until(async () => {
    const run = await inPage(page, `JSON.parse(JSON.stringify(window.runs[${n - 1}] ?? null))`);
    return run?.ended ? run : null;
  }, ms, `run ${n} to end`);
  const dialogShown = page => page.evaluate("!!document.querySelector('[data-grant-ask]') && !!document.querySelector('[role=dialog]')").catch(() => false);
  /**
   * No animation runs in the Shell's dialogs and menus (a click lands where the element stays). A dialog or menu just
   * put in is marked as starting (its opening transition has not begun, nor has it taken the focus) and one going as
   * ending: neither counts as still.
   */
  const STILL = "!document.querySelector('[data-starting-style], [data-ending-style]') && document.getAnimations().every(a => a.playState !== 'running')";
  /** Clicks an element of the Shell with the real mouse, once nothing moves. */
  async function tap(page, selector, what) {
    await page.waitFor(`window === window.top && ${STILL}`, 5000);
    await clickOn(page, selector, what);
  }
  const waitDialog = async page => {
    await page.cdp('Page.bringToFront', {});
    assert.ok(await page.waitFor(`window === window.top && document.querySelector('[data-grant-ask]') && ${STILL}`, 15000), 'the consent dialog opens');
  };
  const waitNoDialog = async page => assert.ok(await page.cdp('Page.bringToFront', {}).then(() => true) && await page.waitFor("window === window.top && !document.querySelector('[role=dialog]')", 10000), 'the consent dialog closes');

  /** A page artifact made from the fixture, the way an agent makes one. */
  async function makeArtifact(title) {
    const made = await call('Artifact', { action: 'publish', type_url: 'open-artifacts://type/page', title, capabilities: { sample: true }, open: 'never' });
    await call('Artifact', { action: 'publish', url: made.url, files: { 'index.html': fs.readFileSync(FIXTURE, 'utf8') } });
    const id = ctx.daemon.store.require(made.url).id;
    return { ...made, id, view: `${ctx.daemon.origin}/a/${id}` };
  }
  /** The light theme in a 1280×800 viewport (the window's own is shorter by Chrome's frame), as the screenshots are read. */
  async function lightAt1280(page) {
    await page.colorScheme('light');
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  }
  /** The artifact's Shell in a tab of its own, once its page is up. */
  async function openShell(artifact) {
    const page = await ctx.browser.load(artifact.view, { ready: `(${IN_PAGE}) && document.getElementById('status')?.dataset.ready === '1'`, ignore: [/favicon\.ico/] });
    await lightAt1280(page);
    ctx.tabs.add(page);
    return page;
  }
  /**
   * Where an element of the page is on the tab: its centre in the page's frame, moved by each frame that holds it (the
   * Shell's frame, then the inner shell's). For real mouse input.
   */
  async function pointOf(page, selector, frames = 2) {
    const rects = await page.evaluateAll(`(() => {
      if (${IN_PAGE}) { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r && { page: [r.x + r.width / 2, r.y + r.height / 2] }; }
      const f = document.querySelector('iframe'); if (!f) return undefined;
      const r = f.getBoundingClientRect(); return { frame: [r.x + f.clientLeft, r.y + f.clientTop] };
    })()`);
    const inner = rects.find(r => r?.page)?.page;
    assert.ok(inner, `no ${selector} in the page`);
    const outer = rects.filter(r => r?.frame);
    assert.equal(outer.length, frames, `the page sits in ${frames} frames: ${JSON.stringify(rects)}`);
    return outer.reduce(([x, y], f) => [x + f.frame[0], y + f.frame[1]], inner);
  }
  const clickPage = async (page, selector, frames) => page.click(...(await pointOf(page, selector, frames)));
  /** Clicks a button of the page and waits for the run it starts to end. */
  async function run(page, button) {
    await page.cdp('Page.bringToFront', {});
    const n = (await runCount(page)) + 1;
    // Each run asks about a text of its own: the gateway answers a repeated question from its cache.
    ctx.asked = (ctx.asked ?? 0) + 1;
    await inPage(page, `(document.getElementById('text').value = ${JSON.stringify(`${TEXT} (${ctx.asked})`)}, true)`);
    await clickPage(page, button);
    await until(async () => (await runCount(page)) >= n, 5000, 'the page to start a run');
    return n;
  }
  const asksNow = () => ctx.grantAsks.length;
  /** Reloads the tab (the Shell, and so a new view of the page), once the page is up again. */
  async function reload(page) {
    await page.cdp('Page.reload', {});
    assert.ok(await page.waitFor(`(${IN_PAGE}) && document.getElementById('status')?.dataset.ready === '1' && window.runs.length === 0`, 20000), 'the page loads again');
  }

  // ---- the Shell's dialog, driven like a person ----------------------------------------------------------------------

  /** A field of the add-a-source form, by its label. */
  const fieldOf = label =>
    `(() => { const l = [...document.querySelectorAll('[data-model-source-form] label')].find(l => l.textContent.trim() === ${JSON.stringify(label)}); return l && document.getElementById(l.htmlFor); })()`;
  async function fill(page, label, text) {
    await tap(page, fieldOf(label), label);
    await page.press('a', { meta: process.platform === 'darwin', ctrl: process.platform !== 'darwin', commands: ['selectAll'] });
    await page.press('Delete');
    await page.type(text);
    assert.equal(await page.evaluate(`${fieldOf(label)}.value`), text, `${label} holds what was typed`);
  }
  /** A radio row of the dialog's source list, by the start of its text. */
  const rowOf = text => `[...document.querySelectorAll('[data-grant-ask] label')].find(l => l.textContent.trim().startsWith(${JSON.stringify(text)}))`;
  const statusText = page => page.evaluate("[...document.querySelectorAll('[data-model-source-form] [role=status], [data-model-source-form] [role=alert]')].map(e => e.textContent.trim()).join(' | ')");
  async function pickOption(page, selectLabel, value) {
    await tap(page, `document.querySelector('[data-model-source-form] [aria-label^=${JSON.stringify(selectLabel)}]')`, selectLabel);
    await tap(page, `[...document.querySelectorAll('[role=option]')].find(o => o.textContent.trim() === ${JSON.stringify(value)} && o.getClientRects().length)`, value);
    const picked = `document.querySelector('[data-model-source-form] [aria-label^=${JSON.stringify(selectLabel)}]')?.textContent.includes(${JSON.stringify(value)})`;
    assert.ok(await page.waitFor(picked, 5000), `${selectLabel}: ${value} (shows ${await page.evaluate(`document.querySelector('[data-model-source-form] [aria-label^=${JSON.stringify(selectLabel)}]')?.textContent`)})`);
  }
  /** A Library route of the daemon, from the Shell's own page (as the person's Shell calls it). */
  const shellApi = (page, name, body) =>
    page.evaluate(`fetch('/api/open-artifacts.${name}', ${body === undefined ? '{}' : `{ method: 'POST', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }`}).then(async r => ({ status: r.status, body: await r.json().catch(() => null) }))`);

  before(async () => {
    const tmp = tmpDir('page-sample');
    const workspace = path.join(tmp, 'workspace');
    fs.mkdirSync(workspace, { recursive: true });
    for (const name of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION']) delete process.env[name];
    Object.assign(process.env, {
      OPEN_ARTIFACTS_HOME: path.join(tmp, 'home'),
      OPEN_ARTIFACTS_USER_TYPES: path.join(tmp, 'types'),
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmp, 'servers'),
    });
    ctx.home = process.env.OPEN_ARTIFACTS_HOME;
    const { startFakeModel } = await import('../packages/model-gateway/testing/fake-model.ts');
    ctx.fake = await startFakeModel();
    const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
    // No agent app's command line on this machine is a source here: the suite starts from a dialog with none.
    ctx.daemon = await startDaemon({ port: await freePort(), idleMs: 0, quiet: true, browse: null, sampleConsentCooldownMs: COOLDOWN_MS, harnessCli: async () => [] });
    // What the Shells are sent, and every log line, for the secrecy checks; the asks, to tell when a dialog opened.
    const libraryEvent = ctx.daemon.libraryEvent.bind(ctx.daemon);
    ctx.daemon.libraryEvent = event => {
      ctx.events.push(JSON.stringify(event));
      if (event.type === 'grant/ask') ctx.grantAsks.push(event);
      return libraryEvent(event);
    };
    const log = ctx.daemon.log.bind(ctx.daemon);
    ctx.daemon.log = line => {
      ctx.logs.push(String(line));
      return log(line);
    };
    ctx.caller = { harness: 'dsh', session: 'e2e-page-sample', workspace };
    ctx.browser = await launch({ width: 1280, height: 800 });
    ctx.a = await makeArtifact('Summarize');
  });

  after(async () => {
    await ctx.browser?.close();
    await ctx.daemon?.close();
    await ctx.fake?.close();
    removeTmp();
  });

  it('first click: the dialog has no source; one added from it streams the answer', T, async () => {
    const page = (ctx.pageA = await openShell(ctx.a));
    await shots(page, '01-page-before.png');
    const n = await run(page, '#summarize');
    await waitDialog(page);
    assert.equal(asksNow(), 1);
    const ask = ctx.grantAsks[0];
    assert.equal(ask.artifactId, ctx.a.id);
    assert.deepEqual(ask.choices, [], 'no source yet');
    assert.match(await page.evaluate("document.querySelector('[role=dialog]').textContent"), /Summarize wants to use an AI model/);
    assert.equal(await page.evaluate(`${byText('Allow this page')}.disabled`), true, 'nothing to allow with yet');
    await shots(page, '02-consent-empty.png');

    await tap(page, rowOf('Add a model source'), 'Add a model source…');
    assert.ok(await page.waitFor("document.querySelector('[data-model-source-form]')", 5000), 'the form opens in the dialog');
    await fill(page, 'Name', 'Fake OpenAI');
    await fill(page, 'Endpoint', ctx.fake.baseUrls.openai);
    await fill(page, 'API key', KEY);
    await shots(page, '03-add-source-form.png');
    await tap(page, byText('Fetch models'), 'Fetch models');
    assert.ok(await page.waitFor("[...document.querySelectorAll('[data-model-source-form] [role=status]')].some(e => /3 models/.test(e.textContent))", 10000), `the fake's models are listed: ${await statusText(page)}`);
    await pickOption(page, 'Default model', 'fake-default');
    await pickOption(page, 'Quick model (optional)', 'fake-quick');
    await shots(page, '04-models-fetched.png');
    await tap(page, byText('Test connection'), 'Test connection');
    assert.ok(await page.waitFor("[...document.querySelectorAll('[data-model-source-form] [role=status]')].some(e => !/models:/.test(e.textContent))", 10000), `the connection test answers: ${await statusText(page)}`);
    assert.doesNotMatch(await statusText(page), /could not|error|HTTP/i);
    await tap(page, `document.querySelector('[data-model-source-form] button[type=submit]')`, 'Save');
    assert.ok(await page.waitFor("!document.querySelector('[data-model-source-form]')", 10000), 'saved: the form closes');
    assert.ok(await page.waitFor(`${rowOf('Fake OpenAI')}?.querySelector('input:checked')`, 5000), 'the new source is selected');
    assert.match(await page.evaluate(`${rowOf('Fake OpenAI')}.textContent`), /4242/, 'shown by the last four characters of its key');
    await shots(page, '05-consent-source-selected.png');

    // (Test connection took a reply of its own: the answer is queued now.)
    ctx.fake.script({ text: chunksOf(SUMMARY), chunkDelayMs: 250 });
    await tap(page, byText('Allow this page'), 'Allow this page');
    await waitNoDialog(page);
    await until(async () => (await lastRun(page))?.updates.length >= 2, 10000, 'the text to stream in');
    const partial = await lastRun(page);
    assert.equal(partial.ended, false, 'still streaming');
    assert.ok(SUMMARY.startsWith(await inPage(page, "document.getElementById('out').textContent")), 'part of the answer shows');
    await shots(page, '06-streaming.png');
    const done = await ended(page, n);
    assert.equal(done.error, undefined, JSON.stringify(done.error));
    assert.equal(done.result.text, SUMMARY);
    assert.equal(done.result.truncated, false);
    assert.ok(done.updates.length >= 3, `several onText calls: ${done.updates.length}`);
    for (let i = 1; i < done.updates.length; i++) assert.equal(done.updates[i].text, done.updates[i - 1].text + done.updates[i].delta, 'each update adds its delta');
    assert.equal(done.updates.at(-1).text, SUMMARY);
    assert.equal(done.late, 0);
    assert.equal(await inPage(page, "document.getElementById('out').textContent"), SUMMARY);
    await shots(page, '07-done.png');
    const request = ctx.fake.requests.findLast(r => r.protocol === 'openai');
    assert.equal(request.model, 'fake-default');
    assert.equal(request.headers.authorization, `Bearer ${KEY}`);
    assert.match(JSON.stringify(request.body.messages), /Summarize in one sentence/);
  });

  it('reload: the page is allowed, so another click opens no dialog', T, async () => {
    const page = ctx.pageA;
    await reload(page);
    ctx.fake.script({ text: 'Allowed already.' });
    const before = asksNow();
    const n = await run(page, '#summarize');
    const done = await ended(page, n);
    assert.equal(done.result?.text, 'Allowed already.', JSON.stringify(done.error));
    assert.equal(asksNow(), before, 'no question');
    assert.equal(await dialogShown(page), false);
  });

  it('a second artifact: the saved source is preselected; "Don’t allow" holds for the artifact, a reload too, until the person takes it back', T, async () => {
    ctx.b = await makeArtifact('Second summary');
    const page = (ctx.pageB = await openShell(ctx.b));
    const n = await run(page, '#summarize');
    await waitDialog(page);
    const ask = ctx.grantAsks.at(-1);
    assert.equal(ask.artifactId, ctx.b.id);
    assert.equal(ask.choices.length, 1);
    assert.equal(ask.preselect, ask.choices[0].provider, 'the saved source is preselected');
    assert.ok(await page.waitFor(`${rowOf('Fake OpenAI')}?.querySelector('input:checked')`, 5000), 'and checked');
    assert.equal(JSON.stringify(ask).includes(KEY), false, 'the ask carries no key');
    // The page's frame keeps the focus from the press that started the run until the Shell takes it back for the
    // dialog, a moment after it shows (longer on a busy machine); an Enter there goes to the page, which cannot allow itself.
    assert.ok(await page.waitFor("window === window.top && document.activeElement?.hasAttribute('data-grant-deny')", 5000),
      `Don't allow has the focus, not the checked source (a stray Enter allows nothing); the focus is on ${await page.evaluate("document.activeElement?.outerHTML.slice(0, 120)")}`);
    await tap(page, byText('Don’t allow'), 'Don’t allow');
    await waitNoDialog(page);
    const refused = await ended(page, n);
    assert.equal(refused.error?.code, 'not_granted');
    await shots(page, '08-denied.png');
    assert.match(await inPage(page, "document.getElementById('status').textContent"), /not_granted/);

    const before = asksNow();
    const again = await run(page, '#summarize');
    assert.equal((await ended(page, again)).error?.code, 'not_granted', 'the same view is refused');
    assert.equal(asksNow(), before, 'without asking');
    assert.equal(await dialogShown(page), false);

    // A reload is no way around it: a page cannot pester by reloading itself.
    await reload(page);
    const reloaded = await run(page, '#summarize');
    assert.equal((await ended(page, reloaded)).error?.code, 'not_granted', 'a new view of the artifact is refused too');
    assert.equal(asksNow(), before, 'without asking');
    assert.equal(await dialogShown(page), false);

    // The person takes the refusal back (as the AI models panel's "Stop allowing" does): the next call asks again.
    const revoked = await shellApi(page, 'grants.revoke', { scope: 'artifact', artifactId: ctx.b.id });
    assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
    ctx.bAskRun = await run(page, '#summarize');
    await waitDialog(page);
    assert.equal(asksNow(), before + 1, 'asked again once taken back');
  });

  it('Escape closes the dialog: refused now, asked again after the cooldown', T, async () => {
    const page = ctx.pageB;
    assert.equal(await dialogShown(page), true);
    assert.ok(await page.waitFor("window === window.top && document.querySelector('[role=dialog]')?.contains(document.activeElement)", 10000), `the dialog has the focus (it is on ${await page.evaluate("JSON.stringify({ active: document.activeElement?.outerHTML.slice(0, 60), hasFocus: document.hasFocus(), checked: !!document.querySelector('[data-grant-ask] input:checked'), open: document.querySelector('[role=dialog]')?.outerHTML.slice(0, 300) })")})`);
    await page.press('Escape');
    await waitNoDialog(page);
    const dismissedAt = Date.now();
    assert.equal((await ended(page, ctx.bAskRun)).error?.code, 'not_granted');
    const before = asksNow();
    const soon = await run(page, '#summarize');
    assert.equal((await ended(page, soon)).error?.code, 'not_granted', 'in the cooldown');
    assert.ok(Date.now() - dismissedAt < COOLDOWN_MS, 'that call was within the cooldown');
    assert.equal(asksNow(), before, 'no dialog in the cooldown');
    await until(() => Date.now() - dismissedAt > COOLDOWN_MS + 100, COOLDOWN_MS + 1000, 'the cooldown to pass');
    ctx.fake.script({ text: 'Asked again.' });
    const later = await run(page, '#summarize');
    await waitDialog(page);
    assert.equal(asksNow(), before + 1, 'after the cooldown it asks again');
    await tap(page, byText('Allow this page'), 'Allow this page');
    assert.equal((await ended(page, later)).result?.text, 'Asked again.');
    await page.close();
  });

  it('Cancel mid-stream: the request to the model is aborted, the call rejects cancelled, no onText after', T, async () => {
    const page = ctx.pageA;
    const long = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty';
    ctx.fake.script({ text: chunksOf(long, 1), chunkDelayMs: 300 });
    const n = await run(page, '#summarize');
    await until(async () => (await lastRun(page))?.updates.length >= 2, 10000, 'some text');
    const request = ctx.fake.requests.at(-1);
    await clickPage(page, '#cancel');
    const done = await ended(page, n);
    assert.equal(done.error?.code, 'cancelled');
    await until(() => request.aborted, 10000, 'the fake to see the request aborted');
    const count = done.updates.length;
    // Nothing more may come: the stream had words left for another 5 s.
    await sleep(1200);
    const after = await lastRun(page);
    assert.equal(after.updates.length, count, 'no onText after the call ended');
    assert.equal(after.late, 0);
  });

  it('sample.json: a reply of JSON resolves parsed; one without JSON rejects invalid_json with the raw text', T, async () => {
    const page = ctx.pageA;
    ctx.fake.script({ text: ['{"title": "Folders", ', '"words": 24}'] });
    const ok = await ended(page, await run(page, '#json'));
    assert.deepEqual(ok.result, { title: 'Folders', words: 24 }, JSON.stringify(ok.error));
    ctx.fake.script({ text: 'Sorry, here is prose and no JSON.' });
    const bad = await ended(page, await run(page, '#json'));
    assert.equal(bad.error?.code, 'invalid_json');
    assert.equal(bad.error.text, 'Sorry, here is prose and no JSON.');
  });

  it('a page tool: the model asks for word_count, the page runs it, the second round answers', T, async () => {
    const page = ctx.pageA;
    const text = await inPage(page, "document.getElementById('text').value");
    const words = text.trim().split(/\s+/).length;
    ctx.fake.script({ toolCalls: [{ id: 'call_wc', name: 'word_count', input: { text } }] }, { text: `The text has ${words} words.` });
    const from = ctx.fake.requests.length;
    const done = await ended(page, await run(page, '#tool'));
    assert.equal(done.error, undefined, JSON.stringify(done.error));
    assert.deepEqual(done.tools, [{ name: 'word_count', input: text, count: words }], 'the page ran its tool once');
    assert.match(done.result.text, new RegExp(`The text has ${words} words\\.$`));
    const rounds = ctx.fake.requests.slice(from).filter(r => r.protocol === 'openai');
    assert.equal(rounds.length, 2, 'two rounds');
    assert.equal(rounds[0].body.tools?.[0]?.function?.name, 'word_count', 'the tool was offered');
    const result = rounds[1].body.messages.find(m => m.role === 'tool');
    assert.equal(result?.tool_call_id, 'call_wc');
    assert.equal(String(result.content), String(words), 'the second round has the result');
    assert.match(await inPage(page, "document.getElementById('tools').textContent"), new RegExp(`word_count ran: ${words} words`));
    await shots(page, '09-tool-round.png');
  });

  it('provider errors: a 401 rejects session_expired, a 429 rate_limited', T, async () => {
    const page = ctx.pageA;
    ctx.fake.script({ status: 401 });
    const expired = await ended(page, await run(page, '#summarize'));
    assert.equal(expired.error?.code, 'session_expired', JSON.stringify(expired.error));
    assert.equal(expired.error.message.includes(KEY), false);
    ctx.fake.script({ status: 429 });
    const limited = await ended(page, await run(page, '#summarize'));
    assert.equal(limited.error?.code, 'rate_limited', JSON.stringify(limited.error));
    // The source still answers afterwards.
    ctx.fake.script({ text: 'Back again.' });
    assert.equal((await ended(page, await run(page, '#summarize'))).result?.text, 'Back again.');
  });

  it('Anthropic- and Gemini-compatible sources answer through their own protocols', T, async () => {
    const page = ctx.pageA;
    for (const kind of ['anthropic', 'gemini']) {
      const name = `fake-${kind}`;
      const set = await shellApi(page, 'models.set', { name, provider: { kind, label: `Fake ${kind}`, baseUrl: ctx.fake.baseUrls[kind], apiKey: OTHER_KEYS[kind], models: { default: 'fake-default' } } });
      assert.equal(set.status, 200, JSON.stringify(set.body));
      // The page now uses that source (the AI models panel records the tier with another source this way).
      const switched = await shellApi(page, 'grants.revoke', { scope: 'artifact', artifactId: ctx.a.id, provider: name });
      assert.equal(switched.status, 200, JSON.stringify(switched.body));
      const answer = `Answered over ${kind}.`;
      ctx.fake.script({ text: chunksOf(answer, 1) });
      const from = ctx.fake.requests.length;
      const done = await ended(page, await run(page, '#summarize'));
      assert.equal(done.result?.text, answer, JSON.stringify(done.error));
      const request = ctx.fake.requests.slice(from).find(r => r.protocol === kind);
      assert.ok(request, `a ${kind} request reached the fake`);
      assert.equal(request.model, 'fake-default');
      if (kind === 'anthropic') assert.equal(request.headers['x-api-key'], OTHER_KEYS.anthropic);
      else assert.equal(request.headers['x-goog-api-key'], OTHER_KEYS.gemini);
    }
    const back = await shellApi(page, 'grants.revoke', { scope: 'artifact', artifactId: ctx.a.id, provider: ctx.grantAsks[0].preselect ?? 'fake-openai' });
    assert.equal(back.status, 200, JSON.stringify(back.body));
  });

  it('"Allow all Page artifacts" and "Always allow": a new artifact’s first call opens no dialog', T, async () => {
    for (const [scope, label] of [['type', 'Allow all '], ['all', 'Always allow']]) {
      const asker = await makeArtifact(`Asks for ${scope}`);
      const page = await openShell(asker);
      ctx.fake.script({ text: `Allowed for ${scope}.` });
      const n = await run(page, '#summarize');
      await waitDialog(page);
      // Seen once in many runs: the first press on the arrow left the menu shut. Pressed again only then.
      const arrow = `document.querySelector('[aria-label="More ways to allow"]')`;
      for (let i = 0; i < 2 && !(await page.evaluate(`${arrow}?.getAttribute('aria-expanded') === 'true'`)); i++) {
        await tap(page, arrow, 'More ways to allow');
        await page.waitFor(`${arrow}?.getAttribute('aria-expanded') === 'true'`, 2000);
      }
      assert.ok(await page.waitFor(`${byText(label)}`, 5000), `the menu offers ${label}: ${await page.evaluate("[...document.querySelectorAll('[role=menu], [role=menuitem]')].map(e => e.outerHTML.slice(0, 200)).join(' | ') || document.querySelector('[aria-label=\"More ways to allow\"]')?.outerHTML")}`);
      if (scope === 'type') {
        await page.waitFor(`window === window.top && ${STILL}`, 5000);
        await shots(page, '10-allow-menu.png');
      }
      await tap(page, byText(label), label);
      assert.equal((await ended(page, n)).result?.text, `Allowed for ${scope}.`);
      await page.close();

      const fresh = await makeArtifact(`Covered by ${scope}`);
      const other = await openShell(fresh);
      const before = asksNow();
      ctx.fake.script({ text: 'No question.' });
      const m = await run(other, '#summarize');
      assert.equal((await ended(other, m)).result?.text, 'No question.');
      assert.equal(asksNow(), before, 'no dialog');
      const revoked = await shellApi(other, 'grants.revoke', { scope, ...(scope === 'type' ? { typeId: 'page' } : {}) });
      assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
      await other.close();
    }
  });

  it('revoke: the next call asks again, in every Shell of the artifact, a late one too; one answer closes both', T, async () => {
    const page = ctx.pageA;
    const revoked = await shellApi(page, 'grants.revoke', { scope: 'artifact', artifactId: ctx.a.id });
    assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
    ctx.fake.script({ text: 'Allowed once more.' });
    const n = await run(page, '#summarize');
    await waitDialog(page);
    // A second Shell of the artifact, opened while the question waits: it shows the dialog too.
    const late = await openShell(ctx.a);
    await waitDialog(late);
    await tap(late, byText('Allow this page'), 'Allow this page');
    await waitNoDialog(late);
    await waitNoDialog(page);
    assert.equal((await ended(page, n)).result?.text, 'Allowed once more.');
    await late.close();
  });

  it('the inner shell alone (no Shell open): the call waits on an "Allow in Open Artifacts" link to the Shell', T, async () => {
    const lone = await makeArtifact('No Shell here');
    // The address the Shell frames: the inner shell of the artifact's page.
    const shell = await openShell(lone);
    const inner = await shell.evaluate("document.querySelector('iframe')?.src");
    assert.match(inner ?? '', /^http:\/\/page\.type\.localhost:\d+\/f\//, "the inner shell, on frame-host by its name on the daemon's port");
    // Every Shell tab goes, so none listens to the daemon's events.
    for (const tab of ctx.tabs) await tab.close();
    ctx.tabs.clear();
    ctx.pageA = null;
    await until(() => ctx.daemon.eventClients.size === 0, 10000, 'no Shell to listen');
    const page = await ctx.browser.load(inner, { ready: `(${IN_PAGE}) && document.getElementById('status')?.dataset.ready === '1'`, ignore: [/favicon\.ico/] });
    await lightAt1280(page);
    const before = asksNow();
    await clickPage(page, '#summarize', 1);
    assert.ok(await page.waitFor("window === window.top && document.querySelector('#sampleAsk')?.getClientRects().length", 15000), 'the link shows');
    assert.equal(await page.evaluate("document.querySelector('#sampleAsk').textContent.trim()"), 'Allow in Open Artifacts');
    assert.equal(await page.evaluate("document.querySelector('#sampleAsk').href"), `${ctx.daemon.origin}/a/${lone.id}`);
    assert.equal(asksNow(), before + 1, 'the question is out for a Shell that opens');
    await shots(page, '11-inner-shell-ask-link.png');
    // Answered in the Shell the link opens: the call goes on, and the link goes.
    ctx.fake.script({ text: 'Answered from the link.' });
    const shown = await openShell(lone);
    await waitDialog(shown);
    await tap(shown, byText('Allow this page'), 'Allow this page');
    const done = await until(async () => (await inPage(page, 'window.runs[0]?.ended')) && inPage(page, 'JSON.parse(JSON.stringify(window.runs[0]))'), 15000, 'the call to end');
    assert.equal(done.result?.text, 'Answered from the link.', JSON.stringify(done.error));
    assert.ok(await page.waitFor("window === window.top && !document.querySelector('#sampleAsk')?.getClientRects().length", 5000), 'the link goes');
    ctx.pageA = shown;
    await page.close();
  });

  it('the API key never comes back out: not to the page, the inner shell, the Shells or the log; only in the auth header', T, async () => {
    const page = ctx.pageA;
    const routes = ['models.list', `grants.list?id=${ctx.a.id}`, 'usage.summary', `usage.summary?id=${ctx.a.id}`];
    // What the page's origin and the inner shell's origin can read: their own routes, and the daemon's Library reads.
    const readable = await page.evaluateAll(`(async () => {
      if (window === window.top) return undefined;
      const urls = [location.origin + '/api/frame/sample/limits?client=x', ...${JSON.stringify(routes)}.map(r => ${JSON.stringify(ctx.daemon.origin)} + '/api/open-artifacts.' + r)];
      const out = [];
      for (const url of urls) {
        try { const r = await fetch(url, { credentials: 'include' }); out.push(url + ' ' + r.status + ' ' + (await r.text())); } catch (e) { out.push(url + ' refused'); }
      }
      return { origin: location.origin, out };
    })()`);
    assert.equal(readable.filter(Boolean).length, 2, 'asked from the inner shell and from the page');
    for (const { origin, out } of readable.filter(Boolean)) for (const line of out) assert.equal(line.includes(KEY), false, `${origin}: ${line.slice(0, 200)}`);
    // The Shell's own reads show the key by its last four characters at most.
    for (const route of routes) {
      const r = await shellApi(page, route);
      assert.equal(JSON.stringify(r.body).includes(KEY), false, route);
    }
    const list = await shellApi(page, 'models.list');
    for (const secret of [KEY, ...Object.values(OTHER_KEYS)]) {
      assert.equal(JSON.stringify(list.body).includes(secret), false, 'models.list');
      assert.equal(ctx.events.some(e => e.includes(secret)), false, 'no event sent to the Shells carries a key');
      assert.equal(ctx.logs.some(l => l.includes(secret)), false, 'no log line carries a key');
    }
    const logFile = ctx.daemon.logFile;
    if (fs.existsSync(logFile)) for (const secret of [KEY, ...Object.values(OTHER_KEYS)]) assert.equal(fs.readFileSync(logFile, 'utf8').includes(secret), false, 'daemon.log');
    assert.ok(ctx.logs.some(l => l.startsWith('audit: ')), 'the writes were logged (without the key)');
    // The fake saw each key only in its protocol's auth header.
    // (To an Anthropic-compatible endpoint that is not Anthropic's own, the key goes as a bearer token and as x-api-key.)
    const authHeaders = { openai: ['authorization'], anthropic: ['x-api-key', 'authorization'], gemini: ['x-goog-api-key'], models: ['authorization', 'x-api-key', 'x-goog-api-key'] };
    for (const request of ctx.fake.requests) {
      const where = [];
      if (request.path.includes(KEY) || Object.values(OTHER_KEYS).some(k => request.path.includes(k))) where.push('path');
      if ([KEY, ...Object.values(OTHER_KEYS)].some(k => JSON.stringify(request.body ?? '').includes(k))) where.push('body');
      for (const [name, value] of Object.entries(request.headers)) if ([KEY, ...Object.values(OTHER_KEYS)].some(k => String(value).includes(k)) && !authHeaders[request.protocol].includes(name)) where.push(`header ${name}`);
      assert.deepEqual(where, [], `${request.protocol} ${request.path}`);
    }
  });

  it('a request carrying X-Open-Artifacts-Agent to a person-only route is refused', T, async () => {
    const origin = ctx.daemon.origin;
    const person = { Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'content-type': 'application/json' };
    const attempts = [
      ['models.set', { name: 'agent-made', provider: { kind: 'openai', baseUrl: ctx.fake.baseUrls.openai, apiKey: 'sk-agent', models: { default: 'fake-default' } } }],
      ['models.test', { provider: { kind: 'openai', baseUrl: ctx.fake.baseUrls.openai, apiKey: 'sk-agent', models: { default: 'fake-default' } } }],
      ['grants.revoke', { scope: 'all' }],
      ['grants.answer', { ask: 'ask_none', allow: true, provider: 'fake-openai' }],
    ];
    const before = ctx.fake.requests.length;
    for (const [name, body] of attempts) {
      const r = await fetch(`${origin}/api/open-artifacts.${name}`, { method: 'POST', headers: { ...person, 'X-Open-Artifacts-Agent': 'claude-code' }, body: JSON.stringify(body) });
      assert.equal(r.status, 403, `${name}: ${await r.text()}`);
    }
    assert.equal(ctx.fake.requests.length, before, 'models.test spent no request');
    const list = await (await fetch(`${origin}/api/open-artifacts.models.list`)).json();
    assert.equal(list.providers.some(p => p.name === 'agent-made'), false);
  });
});
