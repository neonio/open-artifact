// End-to-end tests of the data type's command line: the fixture dashboard (fixtures/data) is written through write-db
// and passes check, also with the token names of claude.ai's dashboards; a broken copy of each kind fails it with the
// finding the page would show; write-db refuses what the page would drop and writes nothing; history leaves out
// dash/settings; upload, read-db --text and delete-asset; open, wait and stop. In a browser: what a guest's page may
// save (a commenter only their own folder), the read-only embedded view of a dashboard another page frames through the
// Shell, the empty dashboard's format picker and file import, and claude.ai's token names drawing as the dashboard's
// own tokens in light, dark and under a look.
// The sources: their count on the Sources button, a linked source's Open in its host, the CSV download's byte order
// mark and the failure notice's link to what didn’t load. Restoring an earlier version from History. The card of a
// page link that leads away, the Corners field read out at its bound, and the pencil only with a page to edit. Edit
// file locked from the press of Save while a slow loader reads the text. Sharing a connector's access from Sources, so
// a viewer's page loads the query.
// The shared draft: Publish, Discard draft and its Restore in History, a viewer's See draft, and hand edits kept in
// the draft as they are made, with Undo and Redo on their own.
// Comment marks: drawing on the dashboard with the shared annotation tools, what is stored and sent to the agent.
//
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { inflateSync } from 'node:zlib';
import { findChrome, launch, screenshots } from './lib/browser.mjs';
import { cli, run } from './lib/cli.mjs';
import { buttonNamed, clickOn, middleOf } from './lib/editor.mjs';
import { until } from './lib/http.mjs';
import { browserOff, fixtures, install, removeTmp, tmpDir, typePath } from './lib/target.mjs';
import { writeTestConnectors } from '../test-artifacts/test-connectors.mjs';
import { assertMarkInHeader, clearDrag, drawnAt, pressLandsOn } from './lib/annotate-drawing.mjs';
import { walkAnnotateKeys } from './lib/annotate-keys.mjs';

const T = { timeout: 90000 };
const TYPE = 'data';
const shots = screenshots();
const announced = text => `[...document.querySelectorAll('[role="status"][aria-live="polite"]')].some(region => region.textContent === ${JSON.stringify(text)})`;

function skip() {
  const dir = typePath(TYPE);
  if (!fs.existsSync(path.join(dir, 'SKILL.md'))) return `${TYPE} is not in ${dir}`;
  const missing = ['scripts/cli.mjs', 'scripts/editors/data/index.html'].filter(f => !fs.existsSync(path.join(dir, f)));
  return missing.length ? `${TYPE} is not built (npm run build): no ${missing.join(', ')}` : false;
}

const docPath = (root, doc) => path.join(root, 'db', `${doc}.json`);
const readDoc = (root, doc) => JSON.parse(fs.readFileSync(docPath(root, doc), 'utf8'));
const writeDoc = (root, doc, value) => {
  fs.mkdirSync(path.dirname(docPath(root, doc)), { recursive: true });
  fs.writeFileSync(docPath(root, doc), typeof value === 'string' ? value : JSON.stringify(value));
};
const findingsOf = out => out.json.findings.map(f => `${f.level} ${f.file.replace(/^db\//, '').replace(/\.json$/, '')} ${f.message}`);

describe(TYPE, { skip: skip() }, () => {
  const ctx = {};

  /** A copy of the loaded fixture dashboard. */
  const copy = label => {
    const root = path.join(tmpDir(`data-${label}`), 'dashboard');
    fs.cpSync(ctx.root, root, { recursive: true });
    return root;
  };

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    const home = tmpDir('data-home');
    ctx.connectors = path.join(home, 'connectors.json');
    fs.writeFileSync(ctx.connectors, JSON.stringify({ mcpServers: { sales: { command: 'true' } } }));
    ctx.cli = cli(dir, {
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('data-state'), 'state'),
      HOME: home,
      OPEN_ARTIFACTS_USER: 'E2E',
      OPEN_ARTIFACTS_CONNECTORS: ctx.connectors,
    });
    ctx.root = path.join(tmpDir('data-root'), 'dashboard');
    const load = await run(path.join(fixtures, 'data', 'load.mjs'), [ctx.cli.script, ctx.root], { env: ctx.cli.env() });
    assert.equal(load.code, 0, `the fixture did not load: ${load.stderr}`);
  });

  after(async () => {
    await ctx.cli?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('check passes the fixture, warning only of the dataset nothing names', T, async () => {
    const out = await ctx.cli.run(['check', ctx.root, '--json']);
    assert.equal(out.code, 0, out.stdout);
    assert.equal(out.json.type, TYPE);
    assert.deepEqual(findingsOf(out), ['warning datasets/unused nothing on the page names it; Sources labels it "Unused".']);
  });

  it('check passes a page written with the token names of the dashboards on claude.ai', T, async () => {
    const root = copy('claude-tokens');
    const css = readDoc(root, 'files/app.css');
    css.text += '\n.claude { padding: var(--cds-pad-lg); gap: var(--cds-gap-md); border-radius: var(--cds-radius); font-family: var(--font-anthropic-serif); color: var(--cds-chart-status-critical); }';
    writeDoc(root, 'files/app.css', css);
    const out = await ctx.cli.run(['check', root, '--json']);
    assert.equal(out.code, 0, out.stdout);
    assert.deepEqual(findingsOf(out), ['warning datasets/unused nothing on the page names it; Sources labels it "Unused".']);
  });

  it('check says when a live query names a connector the owner has not set up', T, async () => {
    const out = await ctx.cli.run(['check', ctx.root, '--json'], { env: { OPEN_ARTIFACTS_CONNECTORS: path.join(path.dirname(ctx.connectors), 'none.json') } });
    assert.equal(out.code, 0, out.stdout);
    const warnings = findingsOf(out).filter(line => line.includes('there is no connectors.json'));
    assert.deepEqual(warnings.map(line => line.split(' ')[1]), ['datasets/broken', 'datasets/orders', 'datasets/tickets']);
  });

  const broken = {
    'a file without updated': [root => { const d = readDoc(root, 'datasets/signups'); delete d.updated; writeDoc(root, 'datasets/signups', d); }, 'error datasets/signups needs updated'],
    'an old rows dataset': [root => writeDoc(root, 'datasets/old', { title: 'Old', source: { kind: 'rows', rows: [] } }), 'error datasets/old is an old rows dataset'],
    'a url that is no upload': [root => { const d = readDoc(root, 'datasets/signups'); d.source.url = 'https://example.com/a.csv'; writeDoc(root, 'datasets/signups', d); }, 'error datasets/signups source.url "https://example.com/a.csv" isn’t an attached file'],
    'a filter with no rule': [root => { const d = readDoc(root, 'datasets/orders'); delete d.source.rules; writeDoc(root, 'datasets/orders', d); }, 'error datasets/orders {{region}} is written into the query’s text with no rule'],
    'a rule with a word it does not know': [root => { const d = readDoc(root, 'datasets/orders'); d.source.rules.region.bogus = 1; writeDoc(root, 'datasets/orders', d); }, 'error datasets/orders source.rules are refused'],
    'a look with no set': [root => writeDoc(root, 'dash/look', { corners: '8px' }), 'error dash/look has no set the dashboard can use'],
    'a file named without its format': [root => { const d = readDoc(root, 'datasets/signups'); d.source.name = 'signups'; delete d.source.format; writeDoc(root, 'datasets/signups', d); }, 'warning datasets/signups source.format is left out'],
    'a mark of no dataset': [root => { const d = readDoc(root, 'files/index.html'); d.text += '\n<b data-source="nosuch" data-field="x">1</b>'; writeDoc(root, 'files/index.html', d); }, 'error files/index.html <b>: data-source="nosuch" names no dataset or dash.calc'],
    'a dataset read but not marked': [root => { const d = readDoc(root, 'files/app.js'); d.text += '\ndash.data("unused");'; writeDoc(root, 'files/app.js', d); }, 'error datasets/unused files/app.js reads it, but no element is marked'],
    'a token that does not exist': [root => { const d = readDoc(root, 'files/app.css'); d.text += '\n.x { color: var(--dash-nope); }'; writeDoc(root, 'files/app.css', d); }, 'error files/index.html var(--dash-nope) is no token of the dashboard'],
    'a claude.ai token with nothing behind it here': [root => { const d = readDoc(root, 'files/app.css'); d.text += '\n.x { color: var(--cds-text-accent); }'; writeDoc(root, 'files/app.css', d); }, 'error files/index.html var(--cds-text-accent) is no token of the dashboard: of the claude.ai names'],
    'no dash/meta': [root => fs.rmSync(docPath(root, 'dash/meta')), 'error dash/meta is missing'],
    'saved rows kept outside data/': [root => writeDoc(root, 'datasets/notes', { title: 'Notes', source: { kind: 'store', path: 'notes/all' } }), 'error datasets/notes source.path "notes/all" isn’t under data/'],
    'saved rows in a person’s own reports': [root => writeDoc(root, 'datasets/notes', { title: 'Notes', source: { kind: 'store', path: 'data/users/me/check' } }), 'error datasets/notes source.path "data/users/me/check" is one of the page’s own reports'],
    'a page that failed in the owner’s browser': [
      root => writeDoc(root, 'data/users/owner/check', { v: 1, status: 'failed', at: Date.now(), page: [{ kind: 'error', name: 'TypeError', message: 'x', file: 'app.js', count: 1 }] }),
      'error data/users/owner/check the page\'s code threw: TypeError in app.js',
    ],
  };
  for (const [name, [edit, expected]] of Object.entries(broken))
    it(`check names ${name}`, T, async () => {
      const root = copy(name.replace(/[^a-z]+/gi, '-'));
      edit(root);
      const out = await ctx.cli.run(['check', root, '--json']);
      assert.ok(out.json, out.stdout + out.stderr);
      assert.equal(out.code, expected.startsWith('error') ? 1 : 0, out.stdout);
      assert.ok(findingsOf(out).some(line => line.startsWith(expected)), `${expected}\nnot in:\n${findingsOf(out).join('\n')}`);
    });

  it('check passes saved rows read and marked by the page before any row exists, and a form that saves them', T, async () => {
    const root = copy('saved-rows');
    writeDoc(root, 'datasets/notes', { title: 'Notes', source: { kind: 'store', path: 'data/users/me/notes/items' } });
    const page = readDoc(root, 'files/index.html');
    page.text += '\n<form id="note-form"><input name="text"><button>Save</button></form>\n<ul id="notes" data-source="notes"></ul>';
    writeDoc(root, 'files/index.html', page);
    const app = readDoc(root, 'files/app.js');
    app.text += '\ndash.onData(() => { const notes = dash.data("notes"); document.getElementById("notes").textContent = String(notes.rows.length); });';
    writeDoc(root, 'files/app.js', app);
    const out = await ctx.cli.run(['check', root, '--json']);
    assert.equal(out.code, 0, out.stdout);
    const about = findingsOf(out).filter(line => line.includes('notes') || line.includes('form'));
    assert.deepEqual(about, [], about.join('\n'));
  });

  it('write-db keeps shared saved rows and read-db lists them', T, async () => {
    const root = copy('saved-rows-write');
    await ctx.cli.json(['write-db', root, JSON.stringify([{ op: 'set', path: 'data/team/notes/n1', data: { text: 'hi' } }])]);
    assert.deepEqual(readDoc(root, 'data/team/notes/n1'), { text: 'hi' });
    const listed = await ctx.cli.json(['read-db', root, 'data/team/notes']);
    assert.ok(JSON.stringify(listed).includes('"hi"'), JSON.stringify(listed));
  });

  const refused = {
    'a person’s own document': [[{ op: 'set', path: 'data/users/owner/check', data: {} }], 'READ_ONLY_PATH'],
    'a dataset id the page ignores': [[{ op: 'set', path: 'dash/params', data: { region: 'North' } }, { op: 'set', path: 'datasets/a.b', data: { title: 'x' } }], 'REFUSED'],
    'a page file without its text': [[{ op: 'set', path: 'files/extra.js', data: { body: '' } }], 'REFUSED'],
    'a page file over 256 KB': [[{ op: 'set', path: 'files/extra.js', data: { text: 'x'.repeat(300 * 1024) } }], 'TOO_LARGE'],
  };
  for (const [name, [writes, code]] of Object.entries(refused))
    it(`write-db refuses ${name} and writes nothing`, T, async () => {
      const root = copy('refused');
      const before = fs.readFileSync(docPath(root, 'dash/params'), 'utf8');
      const out = await ctx.cli.run(['write-db', root, JSON.stringify(writes)]);
      assert.equal(out.code, 1, out.stdout);
      assert.equal(out.json?.error, code, out.stdout);
      assert.match(out.json.message, /Nothing was written\.$/);
      assert.equal(fs.readFileSync(docPath(root, 'dash/params'), 'utf8'), before);
      assert.ok(!fs.existsSync(docPath(root, 'files/extra.js')) && !fs.existsSync(docPath(root, 'data/users/owner/check')));
    });

  it('write-db starts a dashboard in an empty folder from its dash/meta, and update removes a key with __delete__', T, async () => {
    const root = path.join(tmpDir('data-new'), 'dashboard');
    const first = await ctx.cli.json(['write-db', root, JSON.stringify([{ op: 'set', path: 'dash/meta', data: { title: 'New' } }])]);
    assert.equal(first.writes[0].created, true);
    const refusedRoot = path.join(tmpDir('data-none'), 'dashboard');
    const none = await ctx.cli.run(['write-db', refusedRoot, JSON.stringify([{ op: 'set', path: 'notes/a', data: {} }])]);
    assert.equal(none.code, 1);
    assert.match(none.stderr, /not a db-backed artifact/);
    await ctx.cli.json(['write-db', root, JSON.stringify([{ op: 'update', path: 'dash/meta', data: { title: { __delete__: true }, lang: 'en' } }])]);
    assert.deepEqual(readDoc(root, 'dash/meta'), { lang: 'en' });
  });

  it('history keeps no version for a change to dash/settings alone, and one for dash/meta', T, async () => {
    const root = copy('history');
    const paths = out => out.versions.flatMap(version => version.files.map(file => file.path));
    const before = await ctx.cli.json(['history', root, '--json']);
    assert.ok(fs.existsSync(docPath(root, 'dash/settings')), 'the fixture writes dash/settings');
    assert.ok(!paths(before).some(p => p.includes('dash/settings')), paths(before).join(', '));
    await ctx.cli.json(['write-db', root, JSON.stringify([{ op: 'set', path: 'dash/settings', data: { updates: 'day' } }])]);
    const settings = await ctx.cli.json(['history', root, '--json']);
    assert.deepEqual(settings.versions.map(version => version.n), before.versions.map(version => version.n));
    await ctx.cli.json(['write-db', root, JSON.stringify([{ op: 'update', path: 'dash/meta', data: { title: 'Renamed' } }])]);
    const meta = await ctx.cli.json(['history', root, '--json']);
    assert.equal(meta.versions.length, before.versions.length + 1);
    assert.deepEqual(meta.versions[0].files.map(file => file.path), ['db/dash/meta']);
  });

  it('upload stores a file under a name, read-db --text prints a page file, delete-asset refuses an upload in use', T, async () => {
    const root = copy('uploads');
    const src = path.join(tmpDir('data-src'), 'rows');
    fs.writeFileSync(src, 'a,b\n1,2\n');
    const up = await ctx.cli.run(['upload', root, src, '--name', 'rows.csv']);
    assert.equal(up.code, 0, up.stderr);
    const [url, type, size, name] = up.stdout.trim().split('\t');
    assert.match(url, /^\/_blob\/[0-9a-f]{32}$/);
    assert.deepEqual([type, size, name], ['text/csv', '8', 'rows.csv']);
    const missing = await ctx.cli.run(['upload', root, `${src}.gone`]);
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, /No such file/);

    const text = await ctx.cli.run(['read-db', root, 'files/index.html', '--text']);
    assert.equal(text.code, 0, text.stderr);
    assert.equal(text.stdout, readDoc(root, 'files/index.html').text);
    const notText = await ctx.cli.run(['read-db', root, 'dash/meta', '--text']);
    assert.equal(notText.code, 1);

    const signups = readDoc(root, 'datasets/signups').source.url;
    const inUse = await ctx.cli.run(['delete-asset', root, signups]);
    assert.equal(inUse.code, 1);
    assert.equal(inUse.json?.error, 'IN_USE', inUse.stdout);
    const gone = await ctx.cli.json(['delete-asset', root, url]);
    assert.equal(gone.deleted, url);
  });

  it('open serves the dashboard, wait (and comments --wait) ends quietly with nothing sent, stop ends the server', T, async () => {
    const root = copy('open');
    const opened = await ctx.cli.json(['open', root, '--json']);
    assert.equal(opened.type, TYPE);
    const page = await fetch(opened.url);
    assert.equal(page.status, 200);
    const wait = await ctx.cli.run(['wait', root, '--timeout', '1']);
    assert.equal(wait.code, 2, wait.stdout);
    const commentsWait = await ctx.cli.run(['comments', root, '--wait', '--timeout', '1']);
    assert.equal(commentsWait.code, 2, commentsWait.stdout);
    const comments = await ctx.cli.run(['comments', root]);
    assert.equal(comments.code, 0);
    const stop = await ctx.cli.run(['stop']);
    assert.equal(stop.code, 0, stop.stderr);
  });
});

/**
 * A dashboard whose script, once the page is up, tries a save to the reader's own folder and one to the shared rows,
 * sets its own link (`#revenue`), and keeps what each save answered in `window.__writes`.
 */
function writeTryingDashboard(root) {
  writeDoc(root, 'dash/meta', { title: 'Saves' });
  writeDoc(root, 'files/index.html', { text: '<main><h1 id="saves">Saves</h1></main>\n<script src="app.js"></script>\n' });
  writeDoc(root, 'files/app.js', {
    text: `openartifacts.use('db').then(async (db) => {
  const out = {};
  for (const [name, path] of [['own', 'data/users/me/notes'], ['team', 'data/team/notes/n1']]) {
    try { await db.write([{ op: 'set', path, data: { text: name } }]); out[name] = 'ok'; } catch (error) { out[name] = error.message; }
  }
  dash.setLink('revenue');
  window.__writes = out;
});
`,
  });
}

/** A page on an origin of its own that frames `src` (as a chat or a doc embeds a dashboard). */
async function framing(src) {
  const server = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><iframe id="framed" src="${src}" style="width:900px;height:600px;border:0"></iframe>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }),
  };
}

const browserSkip = browserOff || !findChrome() ? 'no browser (E2E_BROWSER=0 or no Chrome)' : false;
const writes = `(window.__writes ? JSON.stringify(window.__writes) : null)`;
const answered = async page => (await page.evaluateAll(writes)).find(Boolean);
/** The address fragment of the frame the dashboard runs in. */
const pageHash = async page => (await page.evaluateAll(`window.__writes ? location.hash : null`)).find(hash => hash !== null);

describe(`${TYPE} in a browser`, { skip: skip() || browserSkip }, () => {
  let browser;
  before(async () => { browser = await launch(); });
  after(async () => {
    await browser?.close();
    removeTmp();
  });

  async function crossings(fragment, check, prepare) {
    const { dir } = install(typePath(TYPE), 'data-survey');
    const folder = tmpDir('bike-counts');
    const downloads = path.join(folder, 'Downloads');
    fs.mkdirSync(downloads);
    const serving = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(folder, 'state'), OPEN_ARTIFACTS_USER: 'Rider', HOME: folder });
    const root = path.join(folder, 'counts');
    fs.cpSync(path.resolve(fixtures, '../../test-artifacts/data/crossings'), root, { recursive: true });
    prepare?.(root);
    let page;
    try {
      const { url } = await serving.json(['open', root, '--json']);
      const ready = fragment === '#breakdown'
        ? "document.querySelector('#counts tbody')?.textContent.includes('468')"
        : "document.querySelector('#total strong')?.textContent === '1200'";
      page = await browser.load(url + fragment, { ready });
      const see = async expression => assert.ok(await page.waitFor(expression, 6500), expression);
      const platform = await page.evaluate('navigator.platform');
      const mod = /Mac|iPhone|iPad/.test(platform) ? { meta: true } : { ctrl: true };
      const expected = await check({ page, see, mod, url, root, serving, downloads, readThreads: async () => (await serving.json(['comments', root, '--json'])).threads });
      assert.deepEqual(page.problems, expected ?? []);
    } finally {
      await page?.close();
      await serving.run(['stop']).catch(() => {});
    }
  }

  it('shows a hidden chart with temporary filters, respects keyboard focus and leaves drafts alone', T, async () => {
    await crossings('', async ({ page, root, serving, see, url }) => {
      const changes = readDoc(root, 'files/index.html');
      const show = (...args) => serving.json(['show', root, ...args, '--json']);
      const original = await page.evaluate('dash.params()');
      const tab = `document.getElementById('story')`;
      const focus = `document.getElementById('figures')`;
      await page.evaluate(`${focus}.focus()`);
      await page.press('ArrowDown');
      const first = await show('--at', 'traffic', '--in', 'breakdown', '--filters', '{"season":"winter"}');
      assert.deepEqual(first.shows.at, ['traffic']);
      assert.ok(first.pages > 0);
      await see(`!document.querySelector('#breakdown').hidden && dash.params().season === 'winter'`);
      await see(`document.activeElement === ${focus}`);
      assert.equal(fs.existsSync(docPath(root, 'dash/params')), false);
      // Both views stay visible. A hidden tab can suspend drawing and defer its draft events.
      const observer = await launch();
      try {
        const other = await observer.load(url, { ready: "document.querySelector('#total strong')?.textContent === '1200'" });
        assert.deepEqual(await other.evaluate('dash.params()'), original);
        assert.ok(await other.evaluate("document.getElementById('breakdown').hidden"));
        await page.evaluate(`dash.setParams({season: 'spring'})`);
        const second = await show('--at', 'headline');
        assert.ok(second.shows.n > first.shows.n);
        await see(`${tab}.ariaSelected === 'true' && dash.params().season === 'spring'`);
        await show('--filters', '{}');
        await see(`dash.params().season === undefined`);
        await show('--at', 'morning', '--filters', '{"season":"summer"}');
        const summer = "dash.params().season === 'summer' && document.getElementById('breakdown').hidden";
        assert.ok(await other.waitFor(summer, 6500));
        await see(summer);
        await clickOn(page, buttonNamed('Edit the page'));
        const word = `document.querySelector('#morning i')`;
        await clickOn(page, word);
        await see(`${word}.isContentEditable`);
        // Ending a typing step puts it in the joint draft. Leave the next step under the caret.
        await page.type('BikeDraft');
        await page.press('Escape');
        const entry = 'drafts/shared/files/index.html';
        assert.ok(await until(() => fs.existsSync(docPath(root, entry)) && readDoc(root, entry).text.includes('BikeDraft'), 10000));
        const draft = `${word}?.textContent.includes('BikeDraft') && document.body.innerText.includes('Showing the draft.')`;
        assert.ok(await other.waitFor(draft, 6500));
        await clickOn(page, word);
        await see(`${word}.isContentEditable`);
        await page.type('TypingNow');
        const whileEditing = await page.evaluate('dash.params()');
        await show('--at', 'counts', '--filters', '{"season":"fall"}');
        assert.ok(await other.waitFor(`${draft} && dash.params().season === undefined`, 6500));
        assert.ok(await other.evaluate("document.getElementById('breakdown').hidden"));
        await see(`${tab}.ariaSelected === 'true' && ${word}.isContentEditable && ${word}.textContent.includes('TypingNow')`);
        assert.deepEqual(await page.evaluate('dash.params()'), whileEditing);
        assert.equal((await show('--done')).shows, null);
        assert.deepEqual(readDoc(root, 'files/index.html'), changes);
        assert.deepEqual(other.problems, []);
      } finally {
        await observer.close();
      }
    });
  });

  it('redraws an open chart and table from a new upload and updates the total on returning to the report', T, async () => {
    await crossings('#breakdown', async ({ page, root, serving, see }) => {
      const bar = `document.querySelector('#traffic g:nth-of-type(3) rect')?.getAttribute('width')`;
      const cell = `document.querySelector('#counts tbody tr:nth-of-type(3) td:last-child')?.innerText`;
      await see(`${cell} === '345' && ${bar} === '172.5'`);
      const survey = readDoc(root, 'datasets/bikes');
      const next = path.join(tmpDir('survey-update'), 'counts.csv');
      fs.writeFileSync(next, 'bridge,bikes\nHawthorn,260\nUnion,468\nKing,445\nMarket,127\n');
      const upload = await serving.run(['upload', root, next]);
      assert.equal(upload.code, 0, upload.stderr);
      const [url] = upload.stdout.split('\t');
      assert.notEqual(url, survey.source.url);
      const source = { ...survey.source, url };
      await serving.json(['write-db', root, JSON.stringify([{ op: 'update', path: 'datasets/bikes', data: { source } }])]);
      await see(`${cell} === '445' && ${bar} === '222.5' && dash.data('sum').data === 1300`);
      await clickOn(page, "document.getElementById('story')");
      await see("!document.getElementById('report').hidden && document.querySelector('#total strong').textContent === '1300'");
      assert.equal(readDoc(root, 'datasets/bikes').source.url, url);
    });
  });

  it('uncovers filled placeholders, leaves pending and unknown marks alone and never edits the file', T, async () => {
    const probes = `<div id="probes">
      <p id="ready" class="dash-skeleton card" data-source="bikes sum">1,200</p>
      <p id="icon" class="dash-skeleton" data-source="bikes"><span></span></p>
      <p id="empty" class="dash-skeleton" data-source="bikes"> </p>
      <p id="missing" class="dash-skeleton" data-source="bikes">\u2014</p>
      <p id="unknown" class="dash-skeleton" data-source="bikes other">2</p>
      <p id="free" class="dash-skeleton">3</p>
    </div>`;
    await crossings('', async ({ page, root, see }) => {
      const remaining = () => page.evaluate(`[...document.querySelectorAll('#probes .dash-skeleton')].map(el => el.id)`);
      await see(`document.querySelector('#total strong:not(.dash-skeleton)') && document.querySelector('#ready.card:not(.dash-skeleton)')`);
      assert.deepEqual(await remaining(), ['empty', 'missing', 'unknown', 'free']);
      assert.equal(await page.evaluate(`document.querySelector('#missing').dataset.dashSourceState`), 'empty');
      await page.evaluate(`document.getElementById('empty').textContent = '0'`);
      await see(`!document.querySelector('#empty.dash-skeleton')`);
      await page.evaluate(`document.getElementById('missing').firstChild.data = 'n/a'`);
      await page.evaluate(`document.getElementById('unknown').dataset.source = 'bikes'`);
      await see(`!document.querySelector('#unknown.dash-skeleton')`);
      assert.deepEqual(await remaining(), ['missing', 'free']);
      assert.ok(readDoc(root, 'files/index.html').text.includes(probes));
    }, root => {
      const doc = readDoc(root, 'files/index.html');
      doc.text = doc.text.replace('data-source="sum"', 'class="dash-skeleton" data-source="sum"').replace('</h1>', '</h1>' + probes);
      writeDoc(root, 'files/index.html', doc);
    });
  });

  it('dims nested marks once during refresh and reveals the last good reading after a failure', T, async () => {
    await crossings('', async ({ page, see }) => {
      await page.evaluate(`(() => {
        const original = window.fetch;
        window.fetch = (url, ...args) => String(url).includes('/_blob/')
          ? new Promise(resolve => { window.failLoad = () => { window.fetch = original; resolve(new Response('', { status: 403 })); }; })
          : original(url, ...args);
        dash.refresh('bikes');
      })()`);
      await see(`window.failLoad && document.querySelector('#outside[data-dash-source-state="refreshing"]')`);
      const paint = () => page.evaluate(`['outside', 'inside'].map(id => {
        const el = document.getElementById(id);
        return [el.getAttribute('aria-busy'), getComputedStyle(el).opacity, el.classList.contains('dash-skeleton')];
      })`);
      await page.evaluate(`document.getElementById('inside').classList.add('dash-skeleton')`);
      assert.deepEqual(await paint(), [['true', '0.5', false], ['true', '1', true]]);
      await page.evaluate(`window.failLoad()`);
      await see(`document.querySelector('#outside[data-dash-source-state="stale"]')`);
      assert.deepEqual(await paint(), [[null, '0.8', false], [null, '1', false]]);
      await page.evaluate(`dash.refresh('bikes')`);
      await see(`!document.querySelector('#outside[data-dash-source-state]')`);
      assert.deepEqual(await paint(), [[null, '1', false], [null, '1', false]]);
    }, root => {
      const doc = readDoc(root, 'files/index.html');
      const pair = '<p id="outside" data-source="bikes"><span id="inside" data-source="bikes">468</span></p>';
      doc.text = doc.text.replace('</h1>', '</h1>' + pair);
      writeDoc(root, 'files/index.html', doc);
    });
  });

  it('reports a faulty first view between turns, checks a repair and clears a clean first view', T, async () => {
    const entry = 'files/index.html';
    const report = 'data/users/owner/check';
    const marker = '<p id="subtotal">NaN</p>';
    await crossings('', async ({ root, serving, url, see }) => {
      const state = () => fs.existsSync(docPath(root, report)) ? readDoc(root, report).status : null;
      const inspect = () => serving.json(['check', root, '--json']);
      await see(`document.querySelector('#subtotal')?.textContent === 'NaN'`);
      assert.ok(await until(() => state() === 'failed', 12500), 'no first-view diagnosis');
      assert.ok(readDoc(root, report).page.some(finding => finding.what === 'not_a_number'));
      const start = await inspect();
      assert.equal(start.pageCheck.status, 'failed');
      assert.ok(start.findings.some(item => item.file.includes(report) && item.level === 'warning'));
      const text = readDoc(root, entry).text.replace(marker, '');
      await serving.json(['write-db', root, JSON.stringify([{ op: 'update', path: entry, data: { text } }])]);
      await see(`!document.getElementById('subtotal')`);
      assert.ok(await until(() => state() === 'passed', 12500), 'no report after repair');
      assert.equal((await inspect()).pageCheck.status, 'passed');

      const next = await browser.load(url, { ready: "document.querySelector('#total strong')?.textContent === '1200'" });
      try {
        assert.ok(await until(() => state() === null, 12500), 'a clean first view left a report');
        const { pageCheck } = await inspect();
        assert.equal(pageCheck.status, null);
        assert.match(pageCheck.note, /only failures/);
        assert.match(pageCheck.note, /10 seconds/);
        const plain = await serving.run(['check', root]);
        assert.match(plain.stdout, /data\/users\/owner\/runs/);
        assert.deepEqual(next.problems, []);
      } finally {
        await next.close();
      }
    }, root => {
      const doc = readDoc(root, entry);
      doc.text = doc.text.replace('</h1>', '</h1>' + marker);
      writeDoc(root, entry, doc);
    });
  });

  it('reserves the last measured height during a reload only in the same view, then releases it', T, async () => {
    await crossings('#breakdown', async ({ page, see, url }) => {
      const saved = `JSON.parse(localStorage.getItem('data.pageSize:' + location.pathname))`;
      await page.evaluate(`localStorage.removeItem('data.pageSize:' + location.pathname)`);
      const source = `(() => {
        window.hints = [];
        const animate = Element.prototype.animate;
        Element.prototype.animate = function(frames, options) {
          const animation = animate.call(this, frames, options);
          if (frames?.[0]?.minHeight) window.hints.push({ animation, height: parseFloat(frames[0].minHeight) });
          return animation;
        };
        const fetchData = window.fetch;
        const pending = new Promise(resolve => { window.releaseTable = resolve; });
        window.fetch = async (...args) => {
          const result = await fetchData(...args);
          if (result.url.includes('_blob') || result.url.includes('_api/assets')) {
            window.tableRequested = true;
            await pending;
          }
          return result;
        };
      })()`;
      await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source });
      const loaded = `document.querySelector('#counts tbody')?.textContent.includes('468')`;
      await page.cdp('Page.reload');
      await see(`window.tableRequested && document.querySelector('#counts tbody')`);
      await page.evaluate('window.releaseTable()');
      await see(`${loaded} && ${saved}?.boxes.length > 0`);
      const first = await page.evaluate(saved);
      assert.deepEqual(Object.keys(first).sort(), ['boxes', 'key', 'total']);
      await page.cdp('Page.reload');
      await see(`window.tableRequested && window.hints?.length && !(${loaded})`);
      assert.ok(first.boxes.some(pair => pair[1] > 0));
      const reserved = await page.evaluate('window.hints.map(item => item.height)');
      assert.ok(reserved.every(height => first.boxes.some(pair => pair[1] === height)));
      await page.evaluate('window.releaseTable()');
      await see(`${loaded} && window.hints.every(item => item.animation.playState === 'idle')`);
      await page.evaluate('delete window.tableRequested');
      await page.cdp('Page.navigate', { url: url + '?report=1#report' });
      await see('window.tableRequested && document.querySelector("#story")');
      assert.equal(await page.evaluate('window.hints.length'), 0);
      await page.evaluate('window.releaseTable()');
      await see(`document.querySelector('#total strong')?.textContent === '1200'`);
    });
  });

  it('tracks a changed paragraph only while following the agent and lets the reader take over', T, async () => {
    await crossings('', async ({ page, see, root, serving }) => {
      const waiter = await serving.start(['wait', root, '--timeout', '60'], { firstLine: false });
      const button = `document.querySelector('[data-follow-work] button')`;
      const scroll = `document.querySelector('.dash-main').scrollTop`;
      const note = `document.querySelector('#access p')`;
      const update = async text => {
        const doc = readDoc(root, 'files/index.html');
        const next = doc.text.replace(/<p>Walk your bike[^<]*<\/p>/, `<p>Walk your bike ${text}</p>`);
        await serving.json(['write-db', root, JSON.stringify([{ op: 'set', path: 'files/index.html', data: { text: next } }])]);
        await see(`${note}?.textContent.includes(${JSON.stringify(text)})`);
      };
      try {
        assert.ok(await until(() => fs.existsSync(path.join(root, '_agent', 'waiting')), 10000));
        assert.equal(await page.evaluate(`!!${button}`), false);
        await update('when leaving the ramp.');
        await see(button);
        assert.equal(await page.evaluate(scroll), 0);
        await clickOn(page, button);
        await see(`${button}.getAttribute('aria-pressed') === 'true'`);
        await update('past the new school.');
        await see(`${scroll} > 500 && ${note}.getBoundingClientRect().bottom <= innerHeight`);
        await page.press('Escape');
        await see(`${button}?.getAttribute('aria-pressed') === 'false'`);
        await page.evaluate(`${scroll} = 0`);
        await update('under the old bridge.');
        await clickOn(page, button);
        await see(`${button}.getAttribute('aria-pressed') === 'true'`);
        await page.evaluate(`window.dispatchEvent(new WheelEvent('wheel', { deltaY: -1 }))`);
        await see(`${button}?.getAttribute('aria-pressed') === 'false'`);
        await update('to the train station.');
        await clickOn(page, button);
        assert.ok(await page.waitFor(`!${button}`, 20000), 'the follow control outlived the turn');
        assert.equal(await page.evaluate(scroll), 0);
      } finally {
        waiter.child.kill();
      }
    }, root => {
      const doc = readDoc(root, 'files/index.html');
      writeDoc(root, 'files/index.html', { text: doc.text.replace('<style>', '<style>#access { margin-block-start: 2400px !important }') });
    });
  });

  it('tells the agent which saved themes the dashboard can use as its look changes', T, async () => {
    await crossings('', async ({ serving, root }) => {
      const expectTheme = async (expected) => {
        let reported;
        const ready = await until(async () => {
          reported = (await serving.json(['context', root, '--json'])).context?.designSystem;
          return reported === expected;
        }, 10000);
        assert.ok(ready, 'expected design system ' + expected + ', received ' + reported);
      };
      await expectTheme('none');
      const light = { ground: '#ffffff' };
      const dark = { ground: '#141619' };
      for (const [expected, data] of [
        ['light', { light }],
        ['applied', { light, dark }],
        ['dark', { light: dark, dark }],
        ['none', { corners: '8px' }],
      ]) {
        await serving.json(['write-db', root, JSON.stringify([{ op: 'set', path: 'dash/look', data }])]);
        await expectTheme(expected);
      }
    });
  });

  it('sends a design system request from Properties without targeting a format draft', T, async () => {
    await crossings('', async ({ page, see, root, serving }) => {
      const waiter = await serving.start(['wait', root, '--timeout', '20'], { firstLine: false });
      try {
        assert.ok(await until(() => fs.existsSync(path.join(root, '_agent', 'waiting')), 10000));
        await see(buttonNamed('Properties'));
        await clickOn(page, buttonNamed('Properties'));
        const choose = buttonNamed('Change design system: Default look');
        await see(`(${choose})?.disabled === false`);
        await clickOn(page, choose);
        assert.ok(await until(() => waiter.stdout().includes('Change the design system'), 10000), waiter.stdout());
        const { code } = await waiter.exited;
        const said = waiter.stdout();
        assert.equal(code, 0, said);
        const context = JSON.parse(/^Context .*?: (.+)$/m.exec(said)[1]);
        assert.equal(context.request, 'Change the design system of this dashboard.');
        assert.deepEqual(context.selection.chip, { about: 'system' });
        assert.equal(context.selection.text, '');
        assert.equal(context.selection.writeTo, null);
        const drafts = path.dirname(docPath(root, 'drafts/shared'));
        assert.deepEqual(fs.existsSync(drafts) ? fs.readdirSync(drafts).filter(name => /^[a-f0-9]{12}\.json$/.test(name)) : [], []);
      } finally {
        waiter.child.kill();
      }
    });
  });

  it('names the remix destination once in the request and keeps the published file intact', T, async () => {
    await crossings('', async ({ page, see, root, serving }) => {
      const original = readDoc(root, 'files/index.html');
      const waiter = await serving.start(['wait', root, '--timeout', '25'], { firstLine: false });
      try {
        assert.ok(await until(() => fs.existsSync(path.join(root, '_agent', 'waiting')), 10000));
        await clickOn(page, buttonNamed('Properties'));
        const card = `document.querySelector('[data-remix="visual-analysis"]')`;
        await see(`${card}?.disabled === false`);
        await page.evaluate(`${card}.scrollIntoView({ block: 'center' })`);
        await clickOn(page, card);
        assert.ok(await until(() => waiter.stdout().includes('writeTo'), 10000), waiter.stdout());
        const { code } = await waiter.exited;
        const said = waiter.stdout();
        assert.equal(code, 0, said);
        assert.match(said, /Visual analysis draft/);
        const draft = /writeTo: (drafts\/[a-f0-9]{12})/.exec(said)?.[1];
        assert.ok(draft, said);
        const context = JSON.parse(/^Context .*?: (.+)$/m.exec(said)[1]);
        assert.equal(context.request.split(draft).length, 2);
        assert.ok(said.trim().endsWith(context.request));
        assert.deepEqual(context.selection, {
          label: 'Remix as a Visual analysis',
          chip: { about: 'remix', form: 'visual-analysis' },
          text: '',
        });
        assert.equal(readDoc(root, draft).form, 'visual-analysis');
        assert.deepEqual(readDoc(root, 'files/index.html'), original);
      } finally {
        waiter.child.kill();
      }
    });
  });

  it('keeps a backward selection in shortcut help and can undo the next edit from there', T, async () => {
    await crossings('', async ({ page, see, mod }) => {
      const words = "document.querySelector('#morning')";
      const sheet = "document.querySelector('[data-shortcuts-sheet]')";
      await clickOn(page, buttonNamed('Edit the page'));
      await clickOn(page, `${words}.querySelector('i')`);
      await see(`${words}.isContentEditable`);
      await page.evaluate(`getSelection().setBaseAndExtent(${words}.firstChild, 8, ${words}.firstChild, 4)`);
      await page.press('/', mod);
      await see(`${sheet}?.textContent.includes('Card actions')`);
      await page.press('Escape');
      const resumed = `!${sheet} && document.activeElement === ${words} && getSelection().focusOffset === 4 && getSelection().anchorOffset === 8`;
      await see(resumed);
      // Escape can arrive between rendering the dialog and moving focus to its first button.
      await page.evaluate(`(() => {
        const focus = HTMLElement.prototype.focus;
        HTMLElement.prototype.focus = function (...args) {
          if (!this.closest('[role="dialog"]')) return focus.apply(this, args);
        };
        window.allowDialogFocus = () => { HTMLElement.prototype.focus = focus; };
      })()`);
      try {
        await page.press('/', mod);
        await see(`${sheet} && document.activeElement === ${words}`);
        await page.press('Escape');
        await see(resumed);
      } finally {
        await page.evaluate('window.allowDialogFocus()');
      }
      await page.type('shop');
      await see(`${words}.textContent.startsWith('The shop')`);
      await page.press('/', mod);
      await see(sheet);
      await page.press('z', mod);
      await see(`!${sheet} && ${words}.textContent.startsWith('The caf\u00e9') && ${words}.isContentEditable`);
      await page.press('z', { ...mod, shift: true });
      await see(`${words}.textContent.startsWith('The shop')`);
      await page.press('m', { ...mod, alt: true });
      await see(`document.activeElement?.shadowRoot?.activeElement?.matches('textarea')`);
    });
  });

  it('commits the active style value, resets a single property, then returns to the original look', T, async () => {
    await crossings('', async ({ page, see, mod, root }) => {
      const field = `document.querySelector('input[aria-label="Corners"]')`;
      const saved = () => fs.existsSync(docPath(root, 'dash/look')) ? readDoc(root, 'dash/look').tweaks : null;
      await clickOn(page, buttonNamed('Properties'));
      await clickOn(page, field);
      await page.press('ArrowUp');
      await see(`${field}.value === '9'`);
      await clickOn(page, buttonNamed('Page color'));
      await see(`document.activeElement.matches('[role="option"][aria-selected="true"]')`);
      await page.press('ArrowDown');
      await see(`document.activeElement.matches('[role="option"]') && document.activeElement.textContent.includes('Light only')`);
      await page.press('Enter');
      await see(buttonNamed('Reset Page color'));
      await page.evaluate(`${field}.focus(); ${field}.select()`);
      await page.type('19');
      await clickOn(page, `document.querySelector('.dash-toolbar-center button[aria-label="Save"]')`);
      assert.ok(await until(() => saved()?.corners === 19 && saved()?.page === 'white', 6000));
      await clickOn(page, buttonNamed('Reset Corners'));
      await see(`document.activeElement === ${field} && ${field}.value === ''`);
      await page.press('s', mod);
      assert.ok(await until(() => saved()?.page === 'white' && !Object.hasOwn(saved(), 'corners'), 6000));
      await clickOn(page, buttonNamed('Reset all'));
      await see(`document.activeElement?.hasAttribute('data-dash-style')`);
      await page.press('s', mod);
      assert.ok(await until(() => Object.keys(saved() ?? {}).length === 0, 6000));
      assert.deepEqual(saved(), {});
    });
  });

  it('dismisses a card menu for an external file and accepts only text dropped into a sentence', T, async () => {
    await crossings('', async ({ page, see, mod, root }) => {
      const send = async (position, data) => {
        for (const type of ['dragEnter', 'dragOver', 'drop']) await page.cdp('Input.dispatchDragEvent', { type, ...position, data: { ...data, dragOperationsMask: 1 } });
      };
      await clickOn(page, buttonNamed('Edit the page'));
      const { x, y } = await middleOf(page, `document.querySelector('#afternoon')`);
      await page.rightClick(x, y);
      const menu = `document.querySelector('[role="menu"]')`;
      await see(menu);
      await send(await middleOf(page, menu), { items: [], files: [path.resolve(fixtures, '../../test-artifacts/data/counts.csv')] });
      await see(`!${menu} && document.querySelector('#morning')`);
      const word = `document.querySelector('#morning i')`;
      await clickOn(page, word);
      await see(`${word}.isContentEditable`);
      await send(await middleOf(page, word), { items: [{ mimeType: 'text/plain', data: 'XYZ' }, { mimeType: 'text/html', data: '<b>HTML</b>' }] });
      await see(`${word}.textContent.includes('XYZ')`);
      await page.press('s', mod);
      const saved = () => readDoc(root, 'files/index.html').text;
      assert.ok(await until(() => saved().includes('XYZ'), 7500));
      assert.doesNotMatch(saved(), /<b>HTML<\/b>/);
    });
  });

  it('moves cards from the keyboard and the handle and saves their order', T, async () => {
    await crossings('', async ({ page, see, mod, root }) => {
      const menu = `document.querySelector('[role="menu"]')`;
      const order = `[...document.querySelectorAll('#report article')].map(a => a.id).join(',')`;
      const box = id => `document.querySelector('#${id}')`;
      const grip = id => `[...document.querySelectorAll('.dash-edit-grip')].find(el => Math.abs(el.getBoundingClientRect().top - ${box(id)}.getBoundingClientRect().top) < 48)`;
      await clickOn(page, buttonNamed('Edit the page'));
      const at = await middleOf(page, box('afternoon'));
      await page.rightClick(at.x, at.y);
      await see(menu);
      await page.press('Escape');
      await see(`!${menu} && document.activeElement?.ariaLabel === 'Page, editing'`);
      await page.press('F10', { shift: true });
      await see(menu);
      await clickOn(page, buttonNamed('Move card earlier'));
      await see(`!${menu} && ${order} === 'fieldwork,headline,access'`);
      await see(grip('fieldwork'));
      const last = await middleOf(page, box('access'));
      await page.hover(last.x, last.y);
      await see(grip('access'));
      await clickOn(page, grip('access'));
      await see(menu);
      await page.press('Escape');
      await see(`!${menu}`);
      await page.hover(last.x, last.y);
      await see(grip('access'));
      const from = await middleOf(page, grip('access'));
      const first = await middleOf(page, box('fieldwork'));
      await page.dragMouse([from.x, from.y], [first.x, first.y - 36]);
      await see(`${order} === 'access,fieldwork,headline'`);
      await page.press('s', mod);
      assert.ok(await until(() => /<article id="access".*<article id="fieldwork".*<article id="headline"/s.test(readDoc(root, 'files/index.html').text), 8500));
    });
  });

  it('keeps long labels and controls on screen when resizing the Sources sheet by touch', T, async () => {
    await crossings('?lang=ta#traffic', async ({ page, see }) => {
      await page.cdp('Emulation.setDeviceMetricsOverride', { width: 320, height: 650, mobile: true, deviceScaleFactor: 1 });
      await page.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      const touch = (type, at) => page.cdp('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ ...at, id: 1 }] : [] });
      const tap = async element => {
        await touch('touchStart', await middleOf(page, element));
        await touch('touchEnd');
      };
      const sources = `document.querySelector('[data-dash-sources] button')`;
      const handle = `document.querySelector('.dash-sheet-resizer')`;
      await see(`innerWidth === 320 && !document.querySelector('[data-dash-pencil]')`);
      await tap(sources);
      await see(`${handle}?.ariaValueNow === '325'`);
      const start = await middleOf(page, handle);
      await touch('touchStart', start);
      for (let dy = 10; dy <= 130; dy += 10) await touch('touchMove', { x: start.x, y: start.y - dy });
      await touch('touchEnd');
      await see(`${handle}?.ariaValueNow === '455'`);
      await tap(sources);
      await see(`!${handle} && document.querySelectorAll('#traffic rect').length === 4`);
      await tap(`document.querySelectorAll('#traffic rect')[1]`);
      await see(`document.querySelector('.dash-ask-pill')?.textContent.includes('\u0b89\u0ba4\u0bb5\u0bbf\u0baf\u0bbe\u0bb3\u0bb0\u0bbf\u0b9f\u0bae\u0bcd \u0b95\u0bc7\u0bb3\u0bc1\u0b99\u0bcd\u0b95\u0bb3\u0bcd')`);
      const actions = await page.evaluate(`[...document.querySelectorAll('.dash-ask-pill button')].map(button => {
        const { left, right, width, height } = button.getBoundingClientRect();
        return { left, right, width, height };
      })`);
      assert.equal(actions.length, 4);
      for (const { left, right, width, height } of actions) {
        assert.ok(left >= 12 && right <= 308 && width >= 28 && height >= 28, JSON.stringify(actions));
      }
      await see(`[...document.querySelectorAll('.dash-toolbar button, .dash-ask-pill button')].every(el => {
        const { left, right } = el.getBoundingClientRect();
        return left >= 0 && right <= innerWidth;
      })`);
    });
  });

  async function surveyFile(page, see, mod) {
    await page.press('\\', mod);
    await clickOn(page, `document.querySelector('[data-source-row][aria-label^="Bike survey"]')`);
    const section = `[...document.querySelectorAll('.dash-side h3 > button[aria-expanded]')].find(b => b.textContent.trim() === 'File')`;
    await see(section);
    await page.evaluate(`(() => { const button = ${section}; if (button.ariaExpanded !== 'true') button.click(); })()`);
    const download = `document.querySelector('[aria-label="Download Bike survey"]')`;
    await see(download);
    await page.evaluate(`(() => {
      const send = window.fetch;
      window.requests = [];
      window.fetch = async (url, options) => {
        if (!String(url).includes('_api/downloads')) return send(url, options);
        window.requests.push(options.body);
        return window.refuse ? new Response(JSON.stringify({ code: window.refuse }), { status: 500 }) : send(url, options);
      };
    })()`);
    return download;
  }

  it('retries the exact CSV bytes, defers Details while typing and hides downloads after a refusal', T, async () => {
    await crossings('', async ({ page, see, mod, downloads }) => {
      const download = await surveyFile(page, see, mod);
      const retry = `document.querySelector('[data-export-delivery-download]')`;
      await page.evaluate(`window.refuse = 'unavailable'`);
      await clickOn(page, download);
      await see(`${retry} && document.querySelector('[data-export-delivery-drag]')?.draggable`);
      await page.evaluate(`window.refuse = 'declined'`);
      await clickOn(page, retry);
      await see(`window.requests.length === 2 && !${retry}?.ariaBusy && !${retry}?.disabled`);
      assert.deepEqual(fs.readdirSync(downloads), []);
      await page.evaluate('window.refuse = null');
      await clickOn(page, retry);
      await see(`!${retry} && document.body.innerText.includes('Saved bikes.csv')`);
      const bytes = await page.evaluate('window.requests[0].arrayBuffer().then(b => [...new Uint8Array(b)])');
      assert.ok(await page.evaluate('window.requests.length === 3 && window.requests.every(file => file === window.requests[0])'));
      assert.deepEqual([...fs.readFileSync(path.join(downloads, 'bikes.csv'))], bytes);
      await page.evaluate(`(() => {
        window.refuse = 'unavailable';
        const notes = document.createElement('textarea');
        notes.value = 'keep this';
        document.body.append(notes);
        notes.focus();
        notes.setSelectionRange(2, 6);
        ${download}.click();
      })()`);
      const details = `[...document.querySelectorAll('[data-toast] button')].find(b => b.textContent.trim() === 'Details')`;
      await see(details);
      assert.deepEqual(await page.evaluate(`[!!${retry}, document.activeElement.value, document.activeElement.selectionStart, document.activeElement.selectionEnd]`), [false, 'keep this', 2, 6]);
      await clickOn(page, details);
      await see(retry);
      await page.evaluate(`window.refuse = 'not_writer'`);
      await clickOn(page, retry);
      await see(`!${retry} && !document.querySelector('[data-export-delivery-drag]') && document.body.innerText.includes('Downloads aren\u2019t available')`);
      assert.equal(fs.readdirSync(downloads).length, 1);
    });
  });

  it('keeps drag advice off touch screens and turns off retries for a rejected extension', T, async () => {
    await crossings('', async ({ page, see, mod }) => {
      const download = await surveyFile(page, see, mod);
      await page.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      await page.evaluate(`window.refuse = 'extension_not_enabled'`);
      await clickOn(page, download);
      await see(`document.querySelector('[data-export-delivery-download]')?.disabled`);
      const note = await page.evaluate(`document.querySelector('[data-export-delivery]').innerText`);
      assert.match(note, /save \.csv files yet/);
      assert.doesNotMatch(note, /drag/i);
      assert.equal(await page.evaluate(`document.querySelectorAll('[data-export-delivery] [draggable="true"]').length`), 0);
      await page.press('Escape');
      await see(`!document.querySelector('[data-export-delivery]')`);
      await page.evaluate(`window.refuse = 'declined'`);
      await clickOn(page, download);
      await see('window.requests.length === 2');
      assert.equal(await page.evaluate(`!!document.querySelector('[data-export-delivery]')`), false);
    });
  });

  it('groups file and calculation sources, follows formatted values and returns keyboard focus to the row', T, async () => {
    await crossings('', async ({ page, see, mod }) => {
      const total = `document.querySelector('#total strong')`;
      const row = `document.querySelector('[data-source-row][aria-label^="Sum"]')`;
      const list = `document.querySelector('[data-sources-list]')`;
      await page.press('\\', mod);
      await see(`${list}?.innerText.includes('Calculations') && ${list}.innerText.includes('Files')`);
      await see(`${row}?.innerText.includes('1200')`);
      await page.evaluate(`${total}.insertAdjacentHTML('afterend', '<span data-source="sum">1.2000K</span>')`);
      await see(`${row}.innerText.includes('1.2000K')`);
      await page.evaluate(`${total}.insertAdjacentHTML('afterend', '<span data-source="sum" data-field="other">1200.000</span><span data-source="sum">$1,200.00</span>')`);
      await see(`${row}.ariaLabel === 'Sum, $1,200.00' && ${row}.innerText.includes('$1,200.00')`);
      await clickOn(page, row);
      await see(`document.activeElement.matches('[data-source-detail]') && document.querySelector('[data-source-updated]')`);
      await clickOn(page, buttonNamed('Back to Sources'));
      await see(`document.activeElement === ${list}`);
      await page.evaluate(`${row}.focus()`);
      await page.press('Enter');
      await see(`document.activeElement.ariaLabel === 'Back to Sources'`);
      await page.press('Enter');
      await see(`document.activeElement === ${row}`);
    });
  });

  it('explains an unused source once and keeps its description above the date', T, async () => {
    await crossings('', async ({ page, see, mod }) => {
      await page.press('\\', mod);
      const row = `document.querySelector('[data-source-row][aria-label^="Last winter"]')`;
      const detail = `document.querySelector('[data-source-detail]')`;
      await see(row);
      await clickOn(page, row);
      await see(`${detail}?.innerText.includes('Nothing in this artifact uses this source.')`);
      assert.equal(await page.evaluate(`${detail}.querySelector('h2').innerText.trim()`), 'Last winter');
      await see(`${detail}.querySelector('[data-source-updated]')`);
      assert.equal(await page.evaluate(`${detail}.querySelector('[data-source-updated]').previousElementSibling?.textContent`),
        'Nothing in this artifact uses this source.');
    }, root => {
      writeDoc(root, 'datasets/winter', { ...readDoc(root, 'datasets/bikes'), title: 'Last winter' });
    });
  });

  it('loads only the requested UI language and keeps the page, its text and its keyboard controls intact', T, async () => {
    await crossings('?lang=zh-TW', async ({ page, see, mod, root }) => {
      const original = readDoc(root, 'files/index.html');
      await see(`document.documentElement.lang === 'zh-Hant' && document.getElementById('dash-root').lang === 'en'`);
      assert.deepEqual(await page.evaluate(`performance.getEntriesByType('resource').map(r => r.name.split('/locales/')[1]).filter(Boolean)`), ['zh-Hant.json']);
      assert.equal(await page.evaluate(`document.querySelector('#morning').textContent`), 'The caf\u00e9 stop opened at seven.');
      await clickOn(page, buttonNamed('\u5c6c\u6027'));
      const corners = `document.querySelector('input[aria-label="\u5713\u89d2"]')`;
      const label = `document.querySelector('[data-dash-style] .cursor-ew-resize')`;
      await see(`${corners} && ${label}`);
      const { x, y } = await middleOf(page, label);
      const move = (type, dx, buttons = 1) => page.cdp('Input.dispatchMouseEvent', { type, x: x + dx, y, button: 'left', buttons, clickCount: 1 });
      await move('mouseMoved', 0, 0);
      await move('mousePressed', 0);
      await move('mouseMoved', 13);
      await see(`${corners}.value === '21'`);
      await page.press('Escape');
      await move('mouseMoved', 19);
      await move('mouseReleased', 19, 0);
      assert.equal(await page.evaluate(`${corners}.value`), '21');
      await page.press('f', mod);
      await see(`document.activeElement.ariaLabel === '\u5728\u9801\u9762\u4e2d\u5c0b\u627e'`);
      await page.type('cafe stop');
      await see(`document.querySelector('.dash-find [aria-live]')?.innerText.includes('2')`);
      await page.press('Escape');
      assert.deepEqual(readDoc(root, 'files/index.html'), original);
      assert.equal(fs.existsSync(docPath(root, 'dash/look')), false);
    });
  });

  it('finds visible words across markup, keeps the active result through redraws and clears highlights', T, async () => {
    await crossings('', async ({ page, see, mod }) => {
      const field = `document.querySelector('[aria-label="Find in page"]')`;
      const status = `document.querySelector('.dash-find [aria-live]')?.textContent`;
      const selected = `[...CSS.highlights.get('open-artifacts-find-current')][0]`;
      await page.evaluate(`(() => {
        const words = new Range();
        words.selectNodeContents(document.querySelector('#morning i'));
        document.getSelection().addRange(words);
      })()`);
      await page.press('f', mod);
      await see(`${field}?.value === 'stop'`);
      await page.type('cafe stop');
      await see(`${status} === '1 of 2' && ${selected}.startContainer.parentElement.id === 'morning' && ${selected}.endContainer.parentElement.tagName === 'I'`);
      await page.press('Enter');
      await see(`${status} === '2 of 2'`);
      await page.evaluate(`(() => {
        const line = document.getElementById('afternoon');
        line.insertAdjacentHTML('beforebegin', '<p id="extra">Another Caf\u00e9 stop</p>');
        line.outerHTML = line.outerHTML;
      })()`);
      await see(`${status} === '3 of 3' && ${selected}.startContainer.isConnected && ${selected}.startContainer.parentElement.id === 'afternoon'`);
      await page.press('g', { ...mod, shift: true });
      await see(`${status} === '2 of 3' && ${selected}.startContainer.parentElement.id === 'extra'`);
      await clickOn(page, buttonNamed('Match case'));
      await see(`${status} === 'No matches'`);
      await page.press('f', mod);
      await page.typeIme('\u8857\u533a\u5730\u56fe');
      await see(`${status} === '1 of 1'`);
      await clickOn(page, "document.getElementById('figures')");
      await see(`${status} === 'No matches'`);
      await page.press('f', mod);
      await page.press('Escape');
      await see(`!${field} && !CSS.highlights.has('open-artifacts-find-current')`);
    });
  });

  it('matches rendered spaces, keeps literal runs and locates intersecting hits across inline elements', T, async () => {
    await crossings('', async ({ page, see, mod }) => {
      await page.evaluate(`(() => {
        const block = document.createElement('section');
        block.innerHTML = '<p id="plain">Quiet <b>lane</b></p><pre id="literal">Quiet   lane</pre>' +
          '<p id="again"><b>\u00e1</b><i>a</i>a</p><p id="sum">Total \u2460</p>';
        document.querySelector('#report').prepend(block);
      })()`);
      const status = `document.querySelector('.dash-find [aria-live]')?.textContent`;
      const hit = `[...CSS.highlights.get('open-artifacts-find-current')][0]`;
      await page.press('f', mod);
      await page.type('Quiet   lane');
      await see(`${status} === '1 of 2' && ${hit}.startContainer.parentElement.id === 'plain'`);
      await page.press('Enter');
      await see(`${status} === '2 of 2' && ${hit}.startContainer.parentElement.id === 'literal'`);
      await page.press('f', mod);
      await page.type('aa');
      await see(`${status} === '1 of 2' && ${hit}.startContainer.parentElement.tagName === 'B'`);
      await page.press('Enter');
      await see(`${status} === '2 of 2' && ${hit}.startContainer.parentElement.tagName === 'I' && ${hit}.endOffset === 1`);
      await page.press('f', mod);
      await page.type('Total 1');
      await see(`${status} === 'No matches'`);
    });
  });

  it('scrolls to text waiting to fade in without finding hidden controls or stacked layers', T, async () => {
    await crossings('', async ({ page, see, mod }) => {
      await page.evaluate(`(() => {
        const block = document.createElement('section');
        block.innerHTML = '<button style="opacity:0">Riverside</button><p style="position:absolute;opacity:0">Riverside</p>' +
          '<div hidden>Riverside</div><div style="height:1800px"></div>' +
          '<div id="appear" style="opacity:0"><b>Riverside</b></div><div style="height:800px"></div>';
        document.querySelector('#report').append(block);
        new IntersectionObserver(entries => {
          if (entries.some(entry => entry.isIntersecting)) document.querySelector('#appear').style.opacity = '1';
        }).observe(document.querySelector('#appear'));
      })()`);
      await page.press('f', mod);
      await page.type('Riverside');
      await see(`document.querySelector('.dash-find [aria-live]')?.textContent === '1 of 1' && getComputedStyle(document.querySelector('#appear')).opacity === '1'`);
      await see(`[...CSS.highlights.get('open-artifacts-find-current')][0]?.startContainer.parentElement.closest('#appear') !== null`);
    });
  });

  it('opens a hidden chart by link, shows just the card inside another page and copies its direct link', T, async () => {
    await crossings('#traffic', async ({ page, see, url }) => {
      await see(`!document.getElementById('breakdown').hidden && document.querySelectorAll('#traffic rect').length === 4`);
      await page.evaluate(`(() => {
        const embed = document.createElement('iframe');
        embed.id = 'tile';
        embed.src = ${JSON.stringify(url + '#traffic')};
        document.body.append(embed);
      })()`);
      await see(`document.getElementById('tile').contentDocument?.querySelectorAll('#traffic[data-card-focus] rect').length === 4`);
      const visible = await page.evaluate(`['#traffic', '#counts', 'h1', '.dash-toolbar'].map(selector =>
        Boolean(document.getElementById('tile').contentDocument.querySelector(selector)?.getBoundingClientRect().height))`);
      assert.deepEqual(visible, [true, false, false, false]);
      await page.evaluate(`document.getElementById('tile').remove();
        Object.defineProperty(navigator, 'clipboard', { value: { async writeText(text) { window.copied = text; } } })`);
      await clickOn(page, `document.querySelectorAll('#traffic rect')[1]`);
      await see("document.querySelector('.dash-ask-pill')");
      assert.equal(await page.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Escape', keyCode: 229, composed: true, bubbles: true, cancelable: true
      }))`), true, 'the chart must leave Escape to the input method');
      assert.equal(await page.evaluate(`(() => {
        const first = document.querySelector('.dash-ask-pill button');
        first.focus();
        first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', isComposing: true, bubbles: true, cancelable: true }));
        return first === document.activeElement;
      })()`), true, 'choosing a candidate must not move the focus between chart actions');
      await page.press('ArrowRight');
      await see("document.activeElement === document.querySelectorAll('.dash-ask-pill button')[1]");
      await clickOn(page, buttonNamed('Copy link to chart'));
      assert.equal(await page.evaluate('window.copied'), url + '#traffic');
      await page.press('Escape');
      await see("!document.querySelector('.dash-ask-pill')");
    });
  });

  it('attaches the clicked value and visible table coordinates to dashboard comments', T, async () => {
    await crossings('#traffic', async ({ page, see, mod, readThreads }) => {
      const send = async (message) => {
        await clickOn(page, buttonNamed('Comment on this element'));
        const writing = `document.activeElement?.shadowRoot?.activeElement?.matches('textarea')`;
        await see(writing);
        await page.type(message);
        await page.press('Enter', mod);
        await see(`!${writing}`);
      };
      await see("document.querySelectorAll('#traffic rect').length === 4");
      await clickOn(page, `document.querySelectorAll('#traffic rect')[1]`);
      await send('Verify the count.');
      await page.press('Escape');
      await page.evaluate(`(() => {
        const range = new Range();
        const cells = document.querySelectorAll('#counts tbody td');
        range.setStart(cells[0].firstChild, 0);
        range.setEndAfter(cells[5].lastChild);
        document.getSelection().removeAllRanges();
        document.getSelection().addRange(range);
      })()`);
      await send('Verify the first three rows.');
      const threads = await readThreads();
      assert.equal(threads.length, 2);
      assert.match(threads[0].detail, /bridge = Union, bikes = 468/);
      assert.match(threads[1].detail, /Hawthorn 260 Union 468 King 345/);
      assert.match(threads[1].detail, /row 1, column 1 to row 3, column 2/);
      await page.press('Escape');
      await page.press('Escape');
      await page.evaluate(`document.getElementById('story').click()`);
      await see(`document.getElementById('breakdown').hidden`);
      const tools = `document.querySelector('[data-comments-button]')?.shadowRoot`;
      await page.evaluate(`${tools}.querySelector('button[aria-label="More comment options"]').click()`);
      const show = `[...(${tools}?.querySelectorAll('[role=menuitem]') ?? [])].find(el => el.textContent.includes('Show all comments'))`;
      await see(show);
      await page.evaluate(`${show}.click()`);
      const list = `document.querySelector('[data-comments-panel-layer]')?.shadowRoot`;
      const comment = `[...(${list}?.querySelectorAll('article') ?? [])].find(el => el.textContent.includes('Verify the count.'))`;
      await see(comment);
      await page.evaluate(`${comment}.click()`);
      await see(`!document.getElementById('breakdown').hidden && document.querySelector('#traffic [data-dash-comment-picked]')`);
      assert.equal((await readThreads()).length, 2);
    });
  });

  it('warns after repeated write failures, then clears the warning once Retry stores the change', T, async () => {
    await crossings('', async ({ page, see, root }) => {
      await page.evaluate(`(() => {
        const send = window.fetch;
        window.rejectedSaves = 0;
        Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
        window.dispatchEvent(new Event('offline'));
        window.fetch = async (url, options) => {
          if (String(url).includes('_api/db/write') && String(options?.body).includes('autoPublish')) {
            window.rejectedSaves++;
            if (window.rejectedSaves === 1) await new Promise(resolve => { window.goOnline = () => {
              delete navigator.onLine;
              window.dispatchEvent(new Event('online'));
              resolve();
            }; });
            throw new TypeError('offline');
          }
          return send(url, options);
        };
        window.reconnect = () => { window.fetch = send; };
      })()`);
      await clickOn(page, buttonNamed('Published'));
      const toggle = `[...document.querySelectorAll('[role="menuitemcheckbox"]')].find(i => i.textContent.trim() === 'Auto-publish')`;
      await clickOn(page, toggle);
      await see(`window.goOnline && document.body.innerText.includes('Connection lost. Keep this page open')`);
      await page.evaluate('window.goOnline()');
      await see(`window.rejectedSaves >= 2 && document.body.innerText.includes('Not saved yet')`);
      const retry = `[...document.querySelectorAll('[data-toast] button')].find(b => b.textContent.trim() === 'Retry')`;
      await see(`document.body.innerText.includes('Keep this page open') && ${retry}`);
      await page.press('Escape');
      await page.evaluate('window.reconnect()');
      await clickOn(page, retry);
      assert.ok(await until(() => fs.existsSync(docPath(root, 'dash/settings')) && readDoc(root, 'dash/settings').autoPublish === false, 10000));
      await see(`!document.body.innerText.includes('Keep this page open')`);
    });
  });

  async function holdFirstSave(page, morning, see, mod) {
    await clickOn(page, buttonNamed('Edit the page'));
    await clickOn(page, `${morning}.querySelector('i')`);
    await see(`${morning}.isContentEditable`);
    await page.evaluate(`(() => {
      getSelection().collapse(${morning}, ${morning}.childNodes.length);
      const fetchNow = window.fetch;
      window.fetch = async (url, options) => {
        if (String(url).includes('_api/db/write') && String(options?.body).includes('alpha')) {
          window.fetch = fetchNow;
          await new Promise(resolve => { window.releaseSave = resolve; });
        }
        return fetchNow(url, options);
      };
    })()`);
    await page.type(' alpha');
    await page.press('s', mod);
    await see(`typeof window.releaseSave === 'function'`);
  }

  it('does not replace another editor\u2019s draft between the read and the first write', T, async () => {
    await crossings('', async ({ page, see, mod, root, url }) => {
      const morning = "document.querySelector('#morning')";
      const path = 'drafts/shared/files/index.html';
      const before = readDoc(root, 'files/index.html').text;
      const other = before.replace('opened at seven', 'opens at eight');
      await holdFirstSave(page, morning, see, mod);
      const change = await fetch(new URL('_api/db/write', url), {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ client: 'different-editor', writes: [{ op: 'set', path, data: { text: other } }] }),
      });
      assert.equal(change.status, 200);
      await page.evaluate('window.releaseSave()');
      await see(`document.body.innerText.includes('Someone else changed this page')`);
      assert.equal(readDoc(root, 'files/index.html').text, before);
      assert.equal(readDoc(root, path).text, other);
      assert.ok(await page.evaluate(`${morning}.isContentEditable && ${morning}.textContent.endsWith('alpha')`));
      await clickOn(page, buttonNamed('Use the page'));
      await see(`document.body.innerText.includes('Discard your changes')`);
      await clickOn(page, buttonNamed('Discard'));
      await see(`!${morning}.isContentEditable && ${morning}.textContent.includes('opens at eight')`);
      assert.equal(readDoc(root, path).text, other);
      assert.equal(readDoc(root, 'files/index.html').text, before);
      return [`HTTP 409: ${new URL('_api/db/write', url)}`];
    });
  });

  it('uses the text at each Save keypress even if the previous write is still in flight', T, async () => {
    await crossings('', async ({ page, see, mod, root }) => {
      const morning = "document.querySelector('#morning')";
      const saved = () => readDoc(root, 'files/index.html').text;
      await holdFirstSave(page, morning, see, mod);
      await page.type(' beta');
      await page.press('s', mod);
      await page.type(' gamma');
      await page.evaluate('window.releaseSave()');
      assert.ok(await until(() => saved().includes('alpha beta'), 8500), saved().match(/<p id="morning".+?<\/p>/)?.[0]);
      assert.doesNotMatch(saved(), /gamma/);
      await see(`document.activeElement === ${morning} && ${morning}.textContent.endsWith('gamma') && !document.querySelector('[aria-busy=true]')`);
      await page.press('z', mod);
      await see(`${morning}.textContent.endsWith('alpha beta')`);
      await page.press('z', { ...mod, shift: true });
      await page.press('s', mod);
      assert.ok(await until(() => saved().includes('alpha beta gamma'), 8500));
    });
  });

  it('brings a live value back with Undo when a reader replaces the surrounding text', T, async () => {
    await crossings('', async ({ page, see, mod }) => {
      const total = "document.querySelector('#total')";
      const value = `${total}.querySelector('[data-draw=total]')`;
      const warning = `[...document.querySelectorAll('[data-toast]')].find(t => t.textContent.includes('Removed a live value. Typed text won\u2019t update with the data.'))`;
      const action = `[...${warning}.querySelectorAll('button')].find(b => b.textContent.trim() === 'Undo')`;
      await clickOn(page, buttonNamed('Edit the page'));
      const box = await page.evaluate(`${total}.getBoundingClientRect().toJSON()`);
      await page.click(box.left + 20, box.top + box.height / 2);
      await see(`${total}.isContentEditable`);
      await page.evaluate(`document.getSelection().selectAllChildren(${total})`);
      await page.type('New count');
      await see(`!${value} && ${total}.textContent.includes('New count')`);
      await see(`!!${warning}`);
      await clickOn(page, action);
      await see(`${value}?.textContent === '1200' && document.activeElement === ${total} && !${warning}`);
      await page.evaluate(`document.getSelection().selectAllChildren(${total})`);
      await page.press('Backspace');
      await see(`!${value} && !${warning}`);
      await page.type('Updated');
      await see(`!!${warning}`);
      await page.press('z', mod);
      await page.press('z', mod);
      await see(`${value}?.textContent === '1200' && !${warning}`);
    });
  });

  it('saves twice while typing, preserving a soft break, the address and the caret across publish echoes', T, async () => {
    await crossings('', async ({ page, see, mod, root }) => {
      const morning = "document.querySelector('#morning')";
      const saved = () => readDoc(root, 'files/index.html').text;
      await clickOn(page, buttonNamed('Edit the page'));
      await clickOn(page, `${morning}.querySelector('i')`);
      await see(`${morning}.isContentEditable`);
      await page.evaluate(`document.getSelection().collapse(${morning}, ${morning}.childNodes.length)`);
      await page.press('Enter', { shift: true });
      await page.type('More https://example.org/test ');
      await page.press('s', mod);
      assert.ok(await until(() => saved().includes('<br>More <a href="https://example.org/test"'), 8500));
      await see(`document.activeElement === ${morning}`);
      await page.type('again');
      await page.press('s', mod);
      assert.ok(await until(() => saved().includes('</a> again</p>'), 8500));
      assert.doesNotMatch(saved(), /contenteditable|data-dash-(?:ibeam|words|lift)/);
      await see(`document.activeElement === ${morning} && !document.querySelector('[aria-busy=true]')`);
      await page.press('z', mod);
      await see(`!${morning}.textContent.includes('again') && !!${morning}.querySelector('a')`);
      await page.press('z', { ...mod, shift: true });
      await see(`${morning}.textContent.includes('again')`);
    });
  });

  it('validates typed link addresses, lets Tab reach Save link and returns focus to the selected text', T, async () => {
    await crossings('', async ({ page, see, mod }) => {
      const morning = "document.querySelector('#morning')";
      await clickOn(page, buttonNamed('Edit the page'));
      await clickOn(page, `${morning}.querySelector('i')`);
      await see(`${morning}.isContentEditable`);
      await page.evaluate(`document.getSelection().setBaseAndExtent(${morning}.firstChild, 0, ${morning}.firstChild, 8)`);
      await page.press('k', mod);
      await see("document.activeElement.getAttribute('aria-label') === 'Link URL'");
      await page.type('hello@example.org');
      await page.press('Enter');
      await see("document.querySelector('[data-link-mode] [role=alert]')?.textContent.includes('https://example.com')");
      await page.evaluate('document.activeElement.select()');
      await page.type('example.org/walks');
      await page.press('Tab');
      await see("document.activeElement.getAttribute('aria-label') === 'Save link'");
      await page.press('Enter');
      await see(`document.activeElement === ${morning} && ${morning}.querySelector('a')?.href === 'https://example.org/walks'`);
      assert.equal(await page.evaluate(`${morning}.querySelector('a').textContent`), 'The caf\u00e9');
    });
  });

  it('follows another reader across panels, protects a busy field and releases on Escape or touch', T, async () => {
    const { createTypeServer } = await import('../packages/type-server/src/index.ts');
    const server = createTypeServer({
      secret: 'room-test', idleMs: 0, assetsDir: path.join(typePath(TYPE), 'scripts'), viewerName: 'Ari',
      lanAddresses: () => [], isLocal: req => !req.headers['x-test-guest'],
    });
    const menu = `document.querySelector('[data-tour="people"]')`;
    const lead = `document.querySelector('[data-tour="invite"]')`;
    const pick = `document.querySelector('[data-tour="choose"]')`;
    const message = `document.querySelector('[data-tour="notice"]')`;
    const page = `document.querySelector('.dash-main')`;
    const counts = `document.querySelector('#breakdown')?.hidden === false`;
    const see = async (tab, test) => assert.ok(await tab.waitFor(test, 9000), test);
    const openMenu = async tab => {
      await tab.cdp('Page.bringToFront');
      await clickOn(tab, menu);
      await see(tab, pick);
    };
    const reader = await launch();
    let owner, guest;
    try {
      const root = path.join(tmpDir('data-tour'), 'dashboard');
      fs.cpSync(path.resolve(fixtures, '../../test-artifacts/data/crossings'), root, { recursive: true });
      await server.listen();
      const opened = await server.open({ root, type: TYPE, title: 'Bikes' });
      const shared = await fetch(new URL('/__open-artifacts/share', opened.url), {
        method: 'POST', headers: { authorization: 'Bearer room-test', 'content-type': 'application/json' },
        body: JSON.stringify({ id: opened.id, lan: true }),
      });
      assert.equal(shared.status, 200);
      const { links } = await shared.json();
      owner = await browser.load(opened.url, { ready: `document.querySelector('#total strong')?.textContent === '1200'` });
      guest = await reader.load('about:blank');
      await guest.cdp('Network.setExtraHTTPHeaders', { headers: { 'x-test-guest': '1' } });
      await guest.cdp('Page.navigate', { url: new URL(new URL(links.viewer.url).pathname, opened.url).href });
      await see(guest, `document.querySelector('input[name=name]')`);
      await guest.evaluate(`document.querySelector('[name=name]').value = 'Vic'; document.querySelector('form').requestSubmit()`);
      await see(guest, menu);
      await see(owner, menu);
      for (const tab of [owner, guest]) {
        await tab.evaluate(`document.querySelector('#breakdown').style.minHeight = '2800px'`);
      }
      await openMenu(guest);
      assert.equal(await guest.evaluate(lead), null, 'a viewer could invite everyone');
      // Hold the exit animation open so Escape reaches the selected person before focus moves back.
      const popup = `${pick}?.closest('[role="menu"]')`;
      await guest.evaluate(`${popup}.animate([{ opacity: 1 }, { opacity: 0 }], 100).pause()`);
      await clickOn(guest, pick);
      await see(guest, `${menu}?.getAttribute('aria-label')?.includes('Following Ari')`);
      await owner.evaluate(`document.getElementById('figures').click(); ${page}.scrollTop = (${page}.scrollHeight - ${page}.clientHeight) * .6`);
      await see(guest, counts);
      await see(guest, `Math.abs(${page}.scrollTop / (${page}.scrollHeight - ${page}.clientHeight) - .6) < .02`);
      for (const ime of [{ keyCode: 229 }, { isComposing: true }]) {
        assert.ok(await guest.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Escape', ...${JSON.stringify(ime)}, composed: true, cancelable: true, bubbles: true
        }))`), 'Escape closing the input method should leave the guide in control');
      }
      await see(guest, `!!document.querySelector('[data-tour="frame"]')`);
      assert.ok(await guest.evaluate(`${popup}?.hasAttribute('data-closed') && document.activeElement === ${pick}`));
      await guest.press('Escape');
      await see(guest, `!document.querySelector('[data-tour="frame"]')`);
      await guest.evaluate(`${popup}?.getAnimations().forEach(animation => animation.finish())`);
      await see(guest, `!${pick}`);

      // An open menu still gets the first Escape. The next one ends the tour.
      await openMenu(guest);
      await clickOn(guest, pick);
      await see(guest, `!${pick} && ${menu}?.getAttribute('aria-label')?.includes('Following Ari')`);
      await openMenu(guest);
      await guest.press('Escape');
      await see(guest, `!${pick}`);
      assert.ok(await guest.evaluate(`!!document.querySelector('[data-tour="frame"]')`));
      assert.ok(await guest.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Escape', repeat: true, bubbles: true, cancelable: true
      }))`), 'holding the key after closing the menu ended the tour');
      await guest.press('Escape');
      await see(guest, `!document.querySelector('[data-tour="frame"]')`);
      await guest.evaluate(`(() => {
        const field = document.createElement('input');
        field.id = 'typing';
        document.getElementById('breakdown').prepend(field);
        field.focus();
      })()`);
      await guest.type('Keep this');
      await owner.evaluate(`document.getElementById('story').click()`);
      await openMenu(owner);
      await clickOn(owner, lead);
      await see(guest, message);
      assert.equal(await guest.evaluate(counts), true);
      assert.deepEqual(await guest.evaluate('[document.activeElement.id, document.activeElement.value]'), ['typing', 'Keep this']);
      await guest.cdp('Page.bringToFront');
      await clickOn(guest, `${message}.querySelector('button:last-of-type')`);
      await see(guest, `!${message}`);
      await owner.cdp('Page.bringToFront');
      await clickOn(owner, `${message}.querySelector('button')`);
      await see(owner, `!${message}`);
      await openMenu(owner);
      await clickOn(owner, lead);
      await see(guest, message);
      await guest.cdp('Page.bringToFront');
      await clickOn(guest, `${message}.querySelector('button')`);
      await see(guest, `!document.querySelector('#report').hidden && !${message}`);
      await see(owner, `${message}?.textContent.includes('1 person is following you')`);
      await guest.evaluate(`window.dispatchEvent(new Event('touchstart'))`);
      await see(guest, `${menu}?.getAttribute('aria-label') === 'Here now' && ${message}?.querySelector('button')`);
      await see(owner, `${message}?.textContent.includes('You asked everyone to follow')`);
      await owner.evaluate(`document.getElementById('figures').click()`);
      await owner.cdp('Page.bringToFront');
      await clickOn(owner, `${message}.querySelector('button')`);
      await see(guest, `!document.querySelector('[data-tour="frame"]')`);
      assert.equal(await guest.evaluate(counts), false);
      assert.deepEqual(owner.problems, []);
      assert.deepEqual(guest.problems, []);
    } finally {
      await reader.close();
      await owner?.close();
      await server.stop();
    }
  });

  it('isolates an editing frame from its parent tab and respects a host requesting a read-only view', T, async () => {
    const { createTypeServer } = await import('../packages/type-server/src/index.ts');
    const server = createTypeServer({
      secret: 'edit-frame', idleMs: 0, assetsDir: path.join(typePath(TYPE), 'scripts'), viewerName: 'Mira', lanAddresses: () => [],
    });
    let host;
    try {
      const root = path.join(tmpDir('data-edit-frame'), 'dashboard');
      writeTryingDashboard(root);
      await server.listen();
      const { url } = await server.open({ root, type: TYPE, title: 'Saves' });
      host = await browser.load(new URL('/', url).href, { ready: 'document.readyState === "complete"', ignore: [/\/favicon\.ico$/] });
      const load = async mode => {
        await host.evaluate(`(() => {
          document.body.replaceChildren();
          sessionStorage.setItem('report', 'outer');
          const frame = document.createElement('iframe');
          frame.dataset.embedMode = ${JSON.stringify(mode)};
          frame.src = ${JSON.stringify(url)};
          frame.style.cssText = 'width:800px;height:580px';
          document.body.append(frame);
        })()`);
        assert.ok(await host.waitFor(`document.querySelector('iframe')?.contentWindow?.__writes`, 10000));
      };
      await load('edit');
      const child = `document.querySelector('iframe').contentWindow`;
      const html = `${child}.document.documentElement`;
      assert.ok(await host.evaluate(`${html}.hasAttribute('data-embed-editor')`));
      assert.deepEqual(JSON.parse(await answered(host)), { own: 'ok', team: 'ok' });
      const stored = await host.evaluate(`(() => {
        const tab = ${child}.sessionStorage;
        const before = tab.getItem('report');
        tab.setItem('report','inner');
        const read = tab.getItem('report');
        tab.clear();
        return [before, read, tab.length, sessionStorage.getItem('report')];
      })()`);
      assert.deepEqual(stored, [null, 'inner', 0, 'outer']);
      assert.equal(await host.evaluate(`!!${child}.document.querySelector('.dash-toolbar')`), true);
      await host.evaluate(`${html}.dispatchEvent(new PointerEvent('pointerenter', { pointerType:'mouse' }))`);
      assert.equal(await host.evaluate(`${html}.dataset.embedEditor`), '');
      await host.evaluate(`window.focus();${html}.dispatchEvent(new PointerEvent('pointerleave'))`);
      assert.ok(await host.waitFor(`${html}.dataset.embedEditor === 'away'`, 3000));
      await load('view');
      assert.deepEqual(JSON.parse(await answered(host)), { own: 'This embedded dashboard is view-only.', team: 'This embedded dashboard is view-only.' });
      assert.equal(await host.evaluate(`!!${child}.document.querySelector('.dash-toolbar')`), false);
      assert.deepEqual(host.problems, []);
    } finally {
      await host?.close();
      await server.stop();
    }
  });

  it('lets a commenter’s page save to their own folder only, and a viewer’s page nowhere', T, async () => {
    const { createTypeServer } = await import('../packages/type-server/src/index.ts');
    const server = createTypeServer({
      secret: 'data-guests', idleMs: 0, assetsDir: path.join(typePath(TYPE), 'scripts'),
      lanAddresses: () => [], isLocal: req => !req.headers['x-test-guest'],
    });
    let guest;
    try {
      const root = path.join(tmpDir('data-guests'), 'dashboard');
      writeTryingDashboard(root);
      await server.listen();
      const opened = await server.open({ root, type: TYPE, title: 'Saves' });
      const shared = await fetch(new URL('/__open-artifacts/share', opened.url), {
        method: 'POST',
        headers: { authorization: 'Bearer data-guests', 'content-type': 'application/json' },
        body: JSON.stringify({ id: opened.id, lan: true }),
      });
      assert.equal(shared.status, 200);
      const { links } = await shared.json();
      // The test listener has no LAN interface: each invitation goes to its loopback address.
      const invite = role => new URL(new URL(links[role].url).pathname, opened.url).href;
      guest = await browser.load('about:blank');
      await guest.cdp('Network.setExtraHTTPHeaders', { headers: { 'x-test-guest': '1' } });
      const joinAs = async (role, name) => {
        await guest.cdp('Page.navigate', { url: invite(role) });
        assert.ok(await guest.waitFor("document.querySelector('input[name=name]')", 5000));
        await guest.evaluate(`document.querySelector('[name=name]').value = ${JSON.stringify(name)}; document.querySelector('form').requestSubmit()`);
        assert.ok(await guest.waitFor(writes, 15000), `${role}: the page never tried to save`);
        return JSON.parse(await answered(guest));
      };

      const commenter = await joinAs('commenter', 'Cam');
      assert.equal(commenter.own, 'ok');
      assert.match(commenter.team, /own folder/);
      const users = path.join(root, 'db', 'data', 'users');
      const folders = fs.readdirSync(users).filter(name => name.startsWith('guest-'));
      assert.equal(folders.length, 1);
      assert.deepEqual(readDoc(root, `data/users/${folders[0]}/notes`), { text: 'own' });
      assert.equal(fs.existsSync(docPath(root, 'data/team/notes/n1')), false);

      const viewer = await joinAs('viewer', 'Vic');
      assert.match(viewer.own, /owner and editors/);
      assert.match(viewer.team, /owner and editors/);
      assert.deepEqual(fs.readdirSync(users).filter(name => name.startsWith('guest-')), folders);
      assert.equal(fs.existsSync(docPath(root, 'data/team/notes/n1')), false);
    } finally {
      await guest?.close();
      await server.stop();
    }
  });

  it('offers the formats on an empty dashboard, lists the imported files, and Build hands the agent the pick and the files', T, async () => {
    const { dir } = install(typePath(TYPE), 'data-empty-type');
    const empty = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('data-empty-state'), 'state'), OPEN_ARTIFACTS_USER: 'E2E' });
    const root = path.join(tmpDir('data-empty'), 'dashboard');
    let page, waiter;
    try {
      const opened = await empty.json(['open', root, '--type', TYPE, '--title', 'Imports', '--json']);
      waiter = await empty.start(['wait', root, '--timeout', '60'], { firstLine: false });
      assert.ok(await until(() => fs.existsSync(path.join(root, '_agent', 'waiting')), 10000), 'wait wrote no heartbeat');
      page = await browser.load(opened.url, { ready: "document.querySelector('.dash-empty[data-forms]')", ignore: [/\/favicon\.ico$/] });
      const labels = await page.evaluateAll("[...document.querySelectorAll('.dash-forms label')].map(label => label.textContent.trim()).join('|')");
      assert.ok(labels.includes('Dashboard|Visual analysis|Scrollyteller|Visual short'), labels.join(' / '));
      await page.evaluateAll("document.querySelector('.dash-forms input[value=scroll-story]')?.click()");
      assert.ok(
        await until(async () => (await empty.json(['context', root, '--json'])).context?.form === 'scroll-story', 10000),
        'the picked format never reached the view context',
      );
      const handed = await page.evaluateAll(`(() => {
        const input = document.querySelector('.dash-empty input[type=file]');
        if (!input) return false;
        const files = new DataTransfer();
        files.items.add(new File(['month,sales\\n2026-01,120\\n'], 'sales.csv', { type: 'text/csv' }));
        files.items.add(new File([new Uint8Array([80, 75, 3, 4])], 'Budget.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
        input.files = files.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
      assert.ok(handed.includes(true), 'no file input on the empty page');
      // Picked files are listed by name; nothing goes to the agent until Build.
      const listed = "[...document.querySelectorAll('.dash-picked-file')].map(li => li.dataset.state + ':' + li.querySelector('.dash-picked-name').textContent).join('|')";
      assert.ok(await page.waitFor(`${listed} === 'stored:sales.csv|stored:Budget.xlsx'`, 15000), (await page.evaluateAll(listed)).join(' / '));
      assert.equal(waiter.stdout(), '', 'the agent was asked before Build');
      await page.evaluateAll("document.querySelector('.dash-build')?.click()");
      const { code } = await waiter.exited;
      const said = waiter.stdout();
      assert.equal(code, 0, said);
      assert.match(said, /Build this dashboard as a Scrollyteller from the files I imported/);
      assert.match(said, /"sales\.csv" at \/_blob\/[0-9a-f]{32} \(CSV\)/);
      assert.match(said, /"Budget\.xlsx" at \/_blob\/[0-9a-f]{32} \(Excel workbook\)/);
      assert.deepEqual(fs.readdirSync(path.join(root, '_blobs')).map(name => path.extname(name)).sort(), ['.csv', '.xlsx']);
      // The page says the request reached the agent, and what it held.
      assert.ok(await page.waitFor("document.querySelector('.dash-build-sent[data-status=delivered]')?.innerText.includes('Scrollyteller · sales.csv, Budget.xlsx')", 10000));
      assert.deepEqual(page.problems, []);
    } finally {
      waiter?.child.kill();
      await page?.close();
      await empty.run(['stop']).catch(() => {});
    }
  });

  async function withDataShell(run) {
    const overrides = {
      OPEN_ARTIFACTS_HOME: tmpDir('data-daemon'),
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('data-shell-state'),
      OPEN_ARTIFACTS_USER_TYPES: tmpDir('data-user-types'),
      OPEN_ARTIFACTS_BROWSER: 'none',
      OPEN_ARTIFACTS_CONNECTORS: writeTestConnectors(tmpDir('data-shell-connectors')),
      OPEN_ARTIFACTS_USER: 'Mira',
    };
    const previous = Object.fromEntries(Object.keys(overrides).map(key => [key, process.env[key]]));
    Object.assign(process.env, overrides);
    let daemon;
    try {
      const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
      const { api, readDaemon } = await import('../packages/daemon/src/client.ts');
      daemon = await startDaemon({ port: 0, idleMs: 0, quiet: true, builtinTypesDir: path.dirname(typePath(TYPE)) });
      const state = await readDaemon();
      const made = await api(state, 'tools.call', {
        name: 'Artifact', arguments: { action: 'publish', type_url: `open-artifacts://type/${TYPE}`, title: 'Saves' },
        caller: { harness: 'e2e', session: 'data-shell', workspace: tmpDir('data-workspace') },
      });
      assert.equal(made.error, undefined, JSON.stringify(made.error));
      const id = made.url.split('/').at(-1);
      const root = daemon.store.require(id).root;
      await run(root, `${state.url}/a/${id}`);
    } finally {
      await daemon?.close();
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  }

  it('starts and stops a request to follow from the Shell people menu', T, () => withDataShell(async (root, url) => {
    writeDoc(root, 'dash/meta', { title: 'Morning' });
    writeDoc(root, 'files/index.html', { text: '<main><h1 id="title">Good morning</h1></main>' });
    const page = { ready: "document.querySelector('#dash-root #title')", timeout: 30000 };
    const peers = `document.querySelector('[data-peers]')`;
    const choice = text => `[...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === ${JSON.stringify(text)})`;
    let first, second;
    try {
      first = await browser.load(url, page);
      second = await browser.load(url, page);
      const notice = `document.querySelector('[data-tour="notice"]')`;
      await first.cdp('Page.bringToFront');
      await clickOn(first, peers);
      const other = `document.querySelector('[data-follow="off"]')`;
      const peopleMenu = `document.querySelector('[role="menu"]:has([data-follow])')`;
      // Keep both the selected row and its menu mounted while the editor acknowledges the command.
      const active = `${peers}?.getAttribute('aria-label')?.startsWith('Following ')`;
      assert.ok(await first.waitFor(other, 5000));
      await first.evaluate(`${peopleMenu}.animate([{ opacity: 1 }, { opacity: 0 }], 100).pause()`);
      await clickOn(first, other);
      assert.ok(await first.waitFor(active, 5000), 'the Shell did not follow the other tab');
      assert.ok(await first.evaluate(`${peopleMenu} && document.activeElement?.closest('[role=menu][data-closed]') === ${peopleMenu}`));
      await first.press('Escape');
      assert.ok(await first.waitFor(`${peers} && !${active}`, 5000), 'Escape was lost while the people menu was closing');
      await first.evaluate(`${peopleMenu}?.getAnimations().forEach(animation => animation.finish())`);
      assert.ok(await first.waitFor(`${peers} && !${peopleMenu}`, 5000));

      await clickOn(first, peers);
      await clickOn(first, choice('Follow me'));
      assert.ok(await first.waitFor(`${notice}?.innerText.includes('1 person is following you')`, 10000));
      await clickOn(first, peers);
      await clickOn(first, choice('Turn off Follow me'));
      assert.ok(await until(async () => !(await first.evaluateAll(`Boolean(${notice})`)).includes(true), 5000));
      assert.deepEqual(first.problems, []);
      assert.deepEqual(second.problems, []);
    } finally {
      await second?.close();
      await first?.close();
    }
  }));

  it('opens Sources from Share and asks before publishing a coeditor\u2019s draft', T, () => withDataShell(async (root, url) => {
    writeDoc(root, 'dash/meta', { title: 'Reports' });
    writeDoc(root, 'dash/settings', { autoPublish: false });
    writeDoc(root, 'datasets/total', {
      title: 'Sales', source: { kind: 'call', connector: 'sales', tool: 'run_sql', args: { query: 'select * from orders' } },
    });
    const page = title => ({ text: `<main><h1 id="heading">${title}</h1><p id="sales" data-source="total"></p></main>
<script>dash.onData(() => { document.querySelector('#sales').textContent = dash.data('total').status; });</script>` });
    writeDoc(root, 'files/index.html', page('Live'));
    const share = `document.querySelector('header button[aria-label="Share"]')`;
    const warning = `[...document.querySelectorAll('[role="note"]')].find(n => n.querySelector('button'))`;
    const action = `${warning}?.querySelector('button')`;
    let shell;
    try {
      shell = await browser.load(url, { ready: "document.querySelector('#sales')?.textContent === 'ok'", timeout: 30000 });
      await clickOn(shell, share);
      assert.ok(await shell.waitFor(`${action}?.textContent === 'See sources'`, 5000), 'the Share panel did not mention connector access');
      await clickOn(shell, action);
      assert.ok(await shell.waitFor(`document.querySelector('[data-run-as="sales"]')`, 5000), 'the shortcut did not show the connector');
      const app = (await shell.evaluateAll("document.querySelector('#dash-root #sales') ? location.href : null")).find(Boolean);
      const writes = [
        { op: 'set', path: 'drafts/shared', data: { v: 1, kind: 'edit', by: 'peer', editors: { peer: true }, at: Date.now(), base: '' } },
        { op: 'set', path: 'drafts/shared/files/index.html', data: page('Draft') },
      ];
      const changed = await fetch(new URL('_api/db/write', app), {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client: 'coeditor', writes }),
      });
      assert.equal(changed.status, 200);
      assert.ok(await shell.waitFor("document.querySelector('#heading')?.textContent === 'Draft'", 15000));
      await clickOn(shell, share);
      assert.ok(await shell.waitFor(`${action}?.textContent === 'Publish' && ${warning}?.textContent.includes('unpublished changes')`, 5000));
      await clickOn(shell, action);
      assert.ok(await shell.waitFor(`[...document.querySelectorAll('[role="dialog"]')].some(node => node.innerText.includes('Publish this draft?'))`, 5000));
      assert.deepEqual(readDoc(root, 'files/index.html'), page('Live'));
      assert.deepEqual(shell.problems, []);
    } finally {
      await shell?.close();
    }
  }));

  it('shows a dashboard framed through the Shell at #view-inline read only, with no bar', T, () => withDataShell(async (root, url) => {
    let shell, host, framed;
    try {
      writeTryingDashboard(root);
      const address = `${url}#view-inline`;
      const shareButton = `Boolean(document.querySelector('header button[aria-label="Share"]'))`;
      const inline = `document.documentElement.classList.contains('dash-inline-view')`;

      // Opened on its own, the same address is the Shell with its bar and the full editor, which saves.
      shell = await browser.load(address, { ready: writes });
      assert.ok((await shell.evaluateAll(shareButton)).includes(true));
      assert.deepEqual((await shell.evaluateAll(inline)).filter(Boolean), []);
      assert.deepEqual(JSON.parse(await answered(shell)), { own: 'ok', team: 'ok' });
      assert.equal(await pageHash(shell), '#revenue');
      await shell.close();
      shell = undefined;
      fs.rmSync(path.join(root, 'db', 'data'), { recursive: true, force: true });

      // Framed by another page: no bar, the embedded view, every save refused, and the fragment kept on the Shell and on
      // the page, whose own link leaves it as it was.
      host = await framing(address);
      framed = await browser.load(host.url, { ready: writes });
      assert.ok((await framed.evaluateAll(inline)).includes(true));
      assert.deepEqual((await framed.evaluateAll(shareButton)).filter(Boolean), []);
      assert.deepEqual(JSON.parse(await answered(framed)), { own: 'This embedded dashboard is view-only.', team: 'This embedded dashboard is view-only.' });
      assert.equal(fs.existsSync(path.join(root, 'db', 'data')), false);
      assert.ok((await framed.evaluateAll(`location.pathname === ${JSON.stringify(new URL(url).pathname)} && location.hash`)).includes('#view-inline'));
      assert.equal(await pageHash(framed), '#view-inline');
      assert.deepEqual(framed.problems, []);
    } finally {
      await framed?.close();
      await host?.close();
      await shell?.close();
    }
  }));

  it('gives a page the token names of the dashboards on claude.ai, as its own tokens in light, dark and under a look', T, async () => {
    // A page brought over from claude.ai writes --cds-* and --font-anthropic-* (its spacing, sizes, chart and popover
    // colors, fonts). Before the aliases, most of them were set nowhere here and silently fell back to nothing.
    const { DASH_CLAUDE_TOKEN_ALIASES } = await import('../packages/data-core/src/look.ts');
    const { dir } = install(typePath(TYPE), 'data-claude-type');
    const serving = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('data-claude-state'), 'state'), OPEN_ARTIFACTS_USER: 'E2E' });
    const root = path.join(tmpDir('data-claude'), 'dashboard');
    let page;
    try {
      const load = await run(path.join(fixtures, 'data', 'load.mjs'), [serving.script, root], { env: serving.env() });
      assert.equal(load.code, 0, `the fixture did not load: ${load.stderr}`);
      writeDoc(root, 'dash/look', { light: { ground: '#f3f5f9', card: '#ffffff', text: '#0d1b33', muted: '#5a6780', border: '#d6dce8' }, corners: '4px' });
      const opened = await serving.json(['open', root, '--json']);
      page = await browser.load(opened.url, { ready: "document.querySelector('#dash-root [data-source]')", timeout: 60000, settle: 1000, ignore: [/\/favicon\.ico$/] });
      // Each probe draws with the claude.ai names; its twin with the tokens they stand for.
      const read = mode => `(() => {
        document.documentElement.setAttribute('data-mode', ${JSON.stringify(mode)});
        const place = document.querySelector('#dash-root [data-source]').parentElement;
        const draw = (pad, radius, serif, critical) => {
          const probe = document.createElement('div');
          probe.style.cssText = 'padding:var(' + pad + ');border-radius:var(' + radius + ');font-family:var(' + serif + ');color:var(' + critical + ');background:var(' + (pad.startsWith('--cds') ? '--cds-surface-popover' : '--dash-surface-popover') + ')';
          place.append(probe);
          const style = getComputedStyle(probe);
          return { probe, style, drawn: [style.paddingTop, style.borderTopLeftRadius, style.fontFamily, style.color, style.backgroundColor] };
        };
        const claude = draw('--cds-pad-lg', '--cds-radius', '--font-anthropic-serif', '--cds-chart-status-critical');
        const own = draw('--dash-pad-lg', '--dash-radius', '--font-serif', '--dash-chart-critical');
        const value = name => claude.style.getPropertyValue(name).trim();
        const aliases = ${JSON.stringify(DASH_CLAUDE_TOKEN_ALIASES)};
        const shown = {
          differ: Object.entries(aliases).filter(([alias, token]) => !value(token) || value(alias) !== value(token)).map(([alias, token]) => alias + '=' + value(alias) + ' ' + token + '=' + value(token)),
          claude: claude.drawn, own: own.drawn,
        };
        claude.probe.remove();
        own.probe.remove();
        return shown;
      })()`;
      const light = await page.evaluate(read('light'));
      assert.deepEqual(light.differ, [], 'a claude.ai name is not its token in light');
      assert.deepEqual(light.claude, light.own, 'the claude.ai names draw unlike the tokens in light');
      const [padding, radius, font, , popover] = light.claude;
      assert.equal(padding, '16px');
      assert.equal(radius, '4px', 'the look’s corners did not reach --cds-radius');
      assert.match(font, /Georgia/);
      assert.equal(popover, 'rgb(255, 255, 255)', 'the look’s card did not reach --cds-surface-popover');
      const dark = await page.evaluate(read('dark'));
      assert.deepEqual(dark.differ, [], 'a claude.ai name is not its token in dark');
      assert.deepEqual(dark.claude, dark.own, 'the claude.ai names draw unlike the tokens in dark');
      assert.equal(dark.claude[4], 'rgb(32, 32, 31)', 'the popover color did not follow the dark theme');
    } finally {
      await page?.close();
      await serving.run(['stop']).catch(() => {});
    }
  });

  it('counts the sources on their button, links a failed one from its notice, opens a linked one in its host, and downloads rows a spreadsheet reads as UTF-8', T, async () => {
    // The fixture's sales connector runs: orders loads, and with the Support tab shown tickets loads and broken's tool
    // fails, so the dashboard's notice names one source. The orders source gets a link the page keeps (https, a host).
    const { dir } = install(typePath(TYPE), 'data-sources-type');
    const home = tmpDir('data-sources-home');
    const downloads = path.join(home, 'Downloads');
    fs.mkdirSync(downloads, { recursive: true });
    const sourcing = cli(dir, {
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('data-sources-state'), 'state'),
      HOME: home,
      OPEN_ARTIFACTS_USER: 'E2E',
      OPEN_ARTIFACTS_CONNECTORS: writeTestConnectors(path.join(home, 'connectors')),
    });
    const root = path.join(tmpDir('data-sources'), 'dashboard');
    let page;
    try {
      const load = await run(path.join(fixtures, 'data', 'load.mjs'), [sourcing.script, root], { env: sourcing.env() });
      assert.equal(load.code, 0, `the fixture did not load: ${load.stderr}`);
      writeDoc(root, 'datasets/orders', { ...readDoc(root, 'datasets/orders'), link: 'https://docs.example.com/orders' });
      const opened = await sourcing.json(['open', root, '--json']);
      page = await browser.load(opened.url, { ready: "document.querySelector('#tab-support') && document.querySelector('[data-dash-sources] button')", timeout: 60000, settle: 1000, ignore: [/\/favicon\.ico$/] });
      // The broken source sits on the Support tab; shown, it loads and fails.
      await page.evaluate(`document.querySelector('#tab-support').click()`);
      assert.ok(await page.waitFor(`document.querySelector('[data-dash-sources-notice]')`, 30000), 'the failed source raised no notice');
      assert.ok(await page.waitFor(announced('1 source didn’t load.'), 15000), 'the failed query was not announced');

      // The Sources button carries the count, as its badge and in its name.
      const button = `document.querySelector('[data-dash-sources] button')`;
      // Eight: the fixture's six stored sources and the page's two calculations, as many as the Sources list shows.
      assert.equal(await page.evaluate(`document.querySelector('[data-dash-sources-count]')?.textContent`), '8');
      assert.equal(await page.evaluate(`${button}.getAttribute('aria-label')`), 'Sources (8)');

      // A source with a link opens it in its host, in a new tab.
      await page.evaluate(`${button}.click()`);
      const row = `[...document.querySelectorAll('[data-source-row]')].find(b => b.getAttribute('aria-label').startsWith('Orders by month'))`;
      assert.ok(await page.waitFor(row, 10000), 'the Sources list shows no orders');
      assert.equal(await page.evaluate(`document.querySelectorAll('[data-source-row]').length`), 8, 'the badge does not count what the Sources list shows');
      await page.evaluate(`${row}.click()`);
      assert.ok(await page.waitFor(`document.querySelector('a[data-source-link]')`, 10000), 'the linked source has no link button');
      const opens = await page.evaluate(`(() => { const a = document.querySelector('a[data-source-link]'); return { href: a.href, target: a.target, rel: a.rel, name: a.getAttribute('aria-label') }; })()`);
      assert.deepEqual(opens, {
        href: 'https://docs.example.com/orders',
        target: '_blank',
        rel: 'noopener noreferrer',
        name: 'Open Orders by month in docs.example.com (opens in a new tab)',
      });

      // Its rows download as CSV starting with a byte order mark, so spreadsheets read them as UTF-8.
      const download = `document.querySelector('[aria-label="Download Orders by month"]')`;
      // The Result section starts folded; opened, its rows offer Download.
      const result = `[...document.querySelectorAll('.dash-side h3 > button[aria-expanded]')].find(b => b.textContent.trim() === 'Result')`;
      assert.ok(await page.waitFor(result, 30000), 'the orders source shows no Result');
      await page.evaluate(`(() => { const b = ${result}; if (b.getAttribute('aria-expanded') !== 'true') b.click(); })()`);
      assert.ok(await page.waitFor(download, 30000), 'the orders result has no Download');
      await page.evaluate(`${download}.click()`);
      const saved = () => fs.readdirSync(downloads).find(name => /^orders.*\.csv$/.test(name));
      assert.ok(await until(saved, 15000), `no CSV was saved: ${fs.readdirSync(downloads)}`);
      const bytes = fs.readFileSync(path.join(downloads, saved()));
      assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'the CSV has no byte order mark');
      assert.match(bytes.subarray(3).toString('utf8').split('\n')[0], /\bregion\b.*\brevenue\b/, 'the CSV does not start with the orders’ columns');

      // The notice names how many sources didn’t load; the count is a link to them, here to the one source in detail.
      const notice = `document.querySelector('[data-dash-sources-notice]')`;
      const link = `[...${notice}.querySelectorAll('button')].find(b => b.textContent === '1 source')`;
      assert.ok(await page.waitFor(link, 30000), `the count in the notice is not a link: ${await page.evaluate(`${notice}?.innerText`)}`);
      assert.match(await page.evaluate(`${notice}.innerText`), /1 source didn’t load\./);
      await page.evaluate(`${link}.click()`);
      assert.ok(await page.waitFor(`document.querySelector('[aria-label="Broken source"]')`, 10000), 'the count did not open the failed source');
    } finally {
      await page?.close();
      await sourcing.run(['stop']).catch(() => {});
    }
  });

  it('prints the dashboard itself, not a blank sheet, beside nothing of the editor', T, async () => {
    // Issue #24: #dash-root carries the print path's mark too, and the rule hiding every unmarked child of a marked
    // element hid the dashboard's own content. The PDF button and the browser's Print both mark the path; `beforeprint`
    // does it here, under print media, as the dialog would lay the page out.
    const { dir } = install(typePath(TYPE), 'data-print-type');
    const printing = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('data-print-state'), 'state'), OPEN_ARTIFACTS_USER: 'E2E' });
    const root = path.join(tmpDir('data-print'), 'dashboard');
    let page;
    try {
      const load = await run(path.join(fixtures, 'data', 'load.mjs'), [printing.script, root], { env: printing.env() });
      assert.equal(load.code, 0, `the fixture did not load: ${load.stderr}`);
      const opened = await printing.json(['open', root, '--json']);
      page = await browser.load(opened.url, { ready: "document.querySelector('#dash-root [data-source]')", timeout: 60000, settle: 1500, ignore: [/\/favicon\.ico$/] });
      await page.cdp('Emulation.setEmulatedMedia', { media: 'print' });
      const shown = `(() => {
        const root = document.getElementById('dash-root');
        const note = document.querySelector('[data-dash-print-note]');
        const beside = [...document.body.querySelectorAll('*')].filter(e => !e.contains(root) && !root.contains(e) && !e.closest('[data-dash-print-note]') && e.getClientRects().length > 0);
        return { height: Math.round(root.getBoundingClientRect().height), text: root.innerText.trim(), note: note?.getClientRects().length > 0 ? note.innerText.trim() : '', beside: beside.length };
      })()`;
      const before = await page.evaluate(shown);
      assert.match(before.text, /Sales and signups/, 'the fixture drew no title');
      await page.evaluate("window.dispatchEvent(new Event('beforeprint'))");
      assert.ok(await page.evaluate("document.getElementById('dash-root').hasAttribute('data-dash-print-path')"), 'beforeprint marked no path');
      const printed = await page.evaluate(shown);
      assert.match(printed.text, /Sales and signups/, `the printed dashboard is blank: ${JSON.stringify(printed)}`);
      assert.equal(printed.height, before.height, 'the dashboard printed at another length');
      assert.match(printed.note, /^Data as of /, 'the data note did not print under the dashboard');
      assert.equal(printed.beside, 0, 'the editor around the dashboard printed');
      await page.evaluate("window.dispatchEvent(new Event('afterprint'))");
      assert.equal(await page.evaluate("document.querySelectorAll('[data-dash-print-path]').length"), 0, 'afterprint left the path marked');
    } finally {
      await page?.close();
      await printing.run(['stop']).catch(() => {});
    }
  });

  it('exports the dashboard as a PDF file made in the page, and keeps Print as its own entry', { timeout: 150000 }, async () => {
    // Export → PDF used to open the print dialog. It now saves a file: a copy of the dashboard laid out as it prints,
    // one paper wide, each page a picture under its selectable words. Print… stays, for the dialog.
    const { dir } = install(typePath(TYPE), 'data-pdf-type');
    // The server saves exports into the user's Downloads folder: a home of the test's own.
    const home = tmpDir('data-pdf-home');
    const downloads = path.join(home, 'Downloads');
    fs.mkdirSync(downloads, { recursive: true });
    const exporting = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('data-pdf-state'), 'state'), HOME: home, OPEN_ARTIFACTS_USER: 'E2E' });
    const root = path.join(tmpDir('data-pdf'), 'dashboard');
    let page;
    try {
      const load = await run(path.join(fixtures, 'data', 'load.mjs'), [exporting.script, root], { env: exporting.env() });
      assert.equal(load.code, 0, `the fixture did not load: ${load.stderr}`);
      const origin = new URL((await exporting.json(['open', root, '--json'])).url).origin;
      const opened = await exporting.json(['open', root, '--shell', origin, '--json']);
      // The server's own root (plain text, no CSP) stands in for the Shell's page, on the same origin.
      page = await browser.load(origin + '/', { ready: 'document.readyState === "complete"', ignore: [/\/favicon\.ico$/] });
      await page.evaluate(`(() => {
        window.__messages = [];
        addEventListener('message', e => window.__messages.push(e.data));
        document.body.innerHTML = '';
        const f = document.createElement('iframe');
        f.src = ${JSON.stringify(opened.url)};
        f.style.cssText = 'border:0;width:1200px;height:800px';
        document.body.append(f);
      })()`);
      const formats = `(window.__messages.filter(m => m?.openArtifacts === 'chrome_report' && m.report?.formats).at(-1)?.report.formats ?? [])`;
      assert.ok(
        await page.waitFor(`${formats}.some(f => f.format === 'pdf' && !f.disabled)`, 60000),
        `the page never offered its PDF: ${JSON.stringify(await page.evaluate(formats))}`,
      );
      const offered = await page.evaluate(formats);
      assert.deepEqual(offered.map(f => f.format), ['pdf', 'print', 'html', 'json']);
      assert.equal(offered.find(f => f.format === 'pdf').more, undefined, 'the PDF row still says it opens something first');
      assert.equal(offered.find(f => f.format === 'print').more, true, 'Print… does not say it opens a dialog');

      const frame = `document.querySelector('iframe').contentDocument`;
      // The Signups tab draws a bar chart from the uploaded file. A print rule of the page's own sends the note under
      // it to a second sheet: only a copy laid out as it prints has two pages.
      await page.evaluate(`(() => {
        const doc = ${frame};
        doc.getElementById('tab-signups').click();
        const style = doc.createElement('style');
        style.textContent = '@media print { #signups .fx-note { break-before: page } } @media screen { #signups .fx-note { break-before: auto } }';
        doc.head.append(style);
        // A box that scrolls on screen (a long table in a short card): paper doesn't scroll, so the copy shows all of it.
        const scroller = doc.createElement('div');
        scroller.id = 'e2e-scroller';
        scroller.style.cssText = 'max-height:80px;overflow-y:auto';
        scroller.innerHTML = Array.from({ length: 60 }, (_, row) => '<div style="height:20px;line-height:20px">Scrolled row ' + (row + 1) + '</div>').join('');
        doc.querySelector('#signups .fx-note').after(scroller);
      })()`);
      assert.ok(await page.waitFor(`${frame}.querySelectorAll('#signups-chart svg rect').length > 0`, 30000), 'the signups chart drew no bars');
      const drawn = await page.evaluate(`${frame}.getElementById('dash-root').innerText`);
      assert.match(drawn, /Sales and signups/, 'the fixture drew no title');
      await page.evaluate(`document.querySelector('iframe').contentWindow.postMessage({ openArtifacts: 'chrome_cmd', cmd: 'export_format', request: 'e2eDashboardPdf000001', format: 'pdf' }, location.origin)`);
      const answers = `window.__messages.filter(m => m?.openArtifacts === 'chrome_export' && m.request === 'e2eDashboardPdf000001')`;
      assert.ok(await page.waitFor(`${answers}.some(m => m.state === 'done' || m.state === 'failed')`, 90000), 'the PDF export never finished');
      assert.deepEqual((await page.evaluate(answers)).map(m => m.state), ['started', 'done'], JSON.stringify(await page.evaluate(answers)));
      const saved = path.join(downloads, 'Sales and signups.pdf');
      assert.ok(await until(() => fs.existsSync(saved) && fs.statSync(saved).size > 0, 30000), `no PDF was saved: ${fs.readdirSync(downloads)}`);
      const file = { path: saved, bytes: fs.readFileSync(saved) };
      const pdf = file.bytes.toString('latin1');
      assert.ok(pdf.startsWith('%PDF-'), 'the download is not a PDF');
      // Headless Chrome speaks en-US: US Letter. The dashboard shows wider than the paper here, so the sheet lies on
      // its side and the copy keeps the dashboard's width (the chart's bars were sized for it by script).
      const shownWidth = await page.evaluate(`Math.ceil(${frame}.getElementById('dash-root').getBoundingClientRect().width)`);
      assert.ok(shownWidth > 980 && shownWidth <= 1200, `the fixture shows at an unexpected width: ${shownWidth}`);
      assert.match(pdf, /\/MediaBox ?\[ ?0 0 792 612 ?\]/, 'the pages are not Letter paper on its side');
      assert.ok(pdf.includes('/DCTDecode'), 'the pages carry no picture');
      // Two sheets from the page's own print rule, and a third for the rows the box scrolled out of sight on screen
      // (1,200 px of them: more than the second sheet has left).
      assert.match(pdf, /\/Type \/Pages[^>]*\/Count 3\b/, 'the print rule did not start a second sheet, or the scrolling box was not printed whole');
      assert.equal(await page.evaluate(`${frame}.getElementById('e2e-scroller').clientHeight`), 80, 'the export changed the scrolling box on the page');

      // The first page's picture shows the dashboard (ink on a light page), not a blank or dark sheet.
      const at = file.bytes.indexOf('/DCTDecode');
      const length = Number(/\/Length (\d+)/.exec(file.bytes.subarray(at, at + 200).toString('latin1'))?.[1]);
      const start = file.bytes.indexOf('stream\n', at) + 'stream\n'.length;
      const picture = `data:image/jpeg;base64,${file.bytes.subarray(start, start + length).toString('base64')}`;
      const seenInk = await page.evaluate(`(async () => {
        const image = new Image();
        image.src = ${JSON.stringify(picture)};
        await image.decode();
        const canvas = Object.assign(document.createElement('canvas'), { width: image.naturalWidth, height: image.naturalHeight });
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
        let dark = 0, light = 0;
        for (let i = 0; i < data.length; i += 4) {
          const luma = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
          if (luma < 96) dark += 1;
          else if (luma > 224) light += 1;
        }
        return { width: canvas.width, height: canvas.height, dark: dark / (data.length / 4), light: light / (data.length / 4) };
      })()`);
      assert.equal(seenInk.width, shownWidth * 2, `the page picture is not the dashboard's width at two pixels a CSS pixel: ${JSON.stringify(seenInk)}`);
      assert.ok(Math.abs(seenInk.width / seenInk.height - 792 / 612) < 0.01, `the page picture is not the sheet's shape: ${JSON.stringify(seenInk)}`);
      assert.ok(seenInk.dark > 0.002, `the PDF page is blank: ${JSON.stringify(seenInk)}`);
      assert.ok(seenInk.light > 0.5, `the PDF page is not in the light look: ${JSON.stringify(seenInk)}`);

      // The live page is as it was: no frame left behind, nothing marked for print.
      assert.equal(await page.evaluate(`${frame}.querySelectorAll('[data-dash-print-copy], [data-dash-print-path]').length`), 0, 'the export left its frame or its print marks behind');
      assert.equal(await page.evaluate(`${frame}.getElementById('dash-root').innerText`), drawn, 'the export changed the page');
    } finally {
      await page?.close();
      await exporting.run(['stop']).catch(() => {});
    }
  });

  it('restores an earlier version from its row in History after asking, and offers no Restore on the current one', T, async () => {
    const { dir } = install(typePath(TYPE), 'data-restore-type');
    // The fixture's sales sources call their connector, so the test one runs.
    const home = tmpDir('data-restore-home');
    const restoring = cli(dir, {
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('data-restore-state'), 'state'),
      HOME: home,
      OPEN_ARTIFACTS_USER: 'E2E',
      OPEN_ARTIFACTS_CONNECTORS: writeTestConnectors(path.join(home, 'connectors')),
    });
    const root = path.join(tmpDir('data-restore'), 'dashboard');
    let page;
    try {
      const load = await run(path.join(fixtures, 'data', 'load.mjs'), [restoring.script, root], { env: restoring.env() });
      assert.equal(load.code, 0, `the fixture did not load: ${load.stderr}`);
      // Listing records the load's own edits as a version first, so the rename is a version of its own.
      await restoring.json(['history', root, '--json']);
      await restoring.json(['write-db', root, JSON.stringify([{ op: 'update', path: 'dash/meta', data: { title: 'Renamed' } }])]);
      const before = (await restoring.json(['history', root, '--json'])).versions;
      assert.ok(before.length >= 2, `the dashboard has ${before.length} version(s)`);
      const [latest, earlier] = before;
      const opened = await restoring.json(['open', root, '--json']);
      page = await browser.load(opened.url, { ready: "document.querySelector('[data-dash-sources] button')", ignore: [/\/favicon\.ico$/] });
      const one = async expression => (await page.evaluateAll(expression)).find(value => value !== null && value !== undefined);

      await page.evaluateAll(`document.querySelector('button[aria-label="History"]')?.click()`);
      assert.ok(await page.waitFor(`document.querySelectorAll('li > [data-version]').length === ${before.length}`, 15000), 'History listed no versions');
      const restoreIn = n => `document.querySelector('[data-version="${n}"]')?.closest('li')?.querySelector('[data-version-restore]')`;
      assert.equal(await one(`document.querySelector('[data-version="${latest.n}"]') ? Boolean(${restoreIn(latest.n)}) : null`), false, 'the current version offers Restore');
      assert.match(await one(`${restoreIn(earlier.n)}?.getAttribute('aria-label') ?? null`), /^Restore the version from /);

      // On a precise pointer the row's Restore shows once the row is hovered, and the mouse can press it.
      const center = selector => `(() => { const r = ${selector}?.getBoundingClientRect(); return r ? [r.x + r.width / 2, r.y + r.height / 2] : null; })()`;
      const hovers = await one(`matchMedia('(hover: hover) and (pointer: fine)').matches`);
      if (hovers) {
        assert.equal(await one(`${restoreIn(earlier.n)} ? getComputedStyle(${restoreIn(earlier.n)}).opacity : null`), '0', 'Restore shows before the row is hovered');
        const [x, y] = await one(center(`document.querySelector('[data-version="${earlier.n}"]')`));
        await page.hover(x, y);
        assert.ok(await page.waitFor(`getComputedStyle(${restoreIn(earlier.n)}).opacity === '1'`, 5000), 'hovering the row did not show its Restore');
        const [bx, by] = await one(center(restoreIn(earlier.n)));
        await page.click(bx, by);
      } else await page.evaluateAll(`${restoreIn(earlier.n)}?.click()`);

      const dialog = `document.querySelector('[role="dialog"]')`;
      assert.ok(await page.waitFor(`${dialog}?.textContent.includes('Restore this earlier version?')`, 5000), 'Restore asked nothing first');
      assert.match(await one(`${dialog}?.textContent ?? null`), /\. Everyone will see it\./);
      // The focus moves in once the dialog is up.
      const focused = `document.activeElement?.closest('[role="dialog"]') ? document.activeElement.textContent.trim() : null`;
      assert.ok(await page.waitFor(`(${focused}) !== null`, 5000), 'the question took no focus');
      assert.equal(await one(focused), 'Cancel', 'the question does not start on Cancel');

      // Cancel puts focus back on the row's Restore and restores nothing.
      await page.evaluateAll(`[...(${dialog}?.querySelectorAll('button') ?? [])].find(b => b.textContent.trim() === 'Cancel')?.click()`);
      assert.ok(await page.waitFor(`!${dialog} && document.activeElement === ${restoreIn(earlier.n)}`, 5000), 'Cancel did not hand focus back to Restore');
      assert.equal((await restoring.json(['history', root, '--json'])).versions.length, before.length);

      await page.evaluateAll(`${restoreIn(earlier.n)}?.click()`);
      assert.ok(await page.waitFor(`${dialog}?.textContent.includes('Restore this earlier version?')`, 5000));
      await page.evaluateAll(`[...(${dialog}?.querySelectorAll('button') ?? [])].find(b => b.textContent.trim() === 'Restore')?.click()`);
      assert.ok(await page.waitFor(`document.body.innerText.includes('Restored.')`, 15000), 'no "Restored." toast');
      assert.ok(await page.waitFor(`document.querySelectorAll('li > [data-version]').length === ${before.length + 1}`, 15000), 'the list shows no new current version');
      assert.equal(await one(`document.activeElement?.getAttribute('data-version') ?? null`), String(earlier.n), 'focus did not go to the restored row');
      assert.equal(await one(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'All versions') ? 'detail' : 'list'`), 'list', 'restoring from the list left the list');
      const after = (await restoring.json(['history', root, '--json'])).versions;
      assert.equal(after.length, before.length + 1);
      assert.equal(await one(`Boolean(${restoreIn(after[0].n)})`), false, 'the new current version offers Restore');
      assert.deepEqual(page.problems, []);
    } finally {
      await page?.close();
      await restoring.run(['stop']).catch(() => {});
    }
  });

  it('writes a note on a version from its row in History, shows it under the row and on the version, edits it and removes it', T, async () => {
    const { dir } = install(typePath(TYPE), 'data-note-type');
    // The fixture's sales sources call their connector, so the test one runs.
    const home = tmpDir('data-note-home');
    const noting = cli(dir, {
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('data-note-state'), 'state'),
      HOME: home,
      OPEN_ARTIFACTS_USER: 'E2E',
      OPEN_ARTIFACTS_CONNECTORS: writeTestConnectors(path.join(home, 'connectors')),
    });
    const root = path.join(tmpDir('data-note'), 'dashboard');
    let page;
    try {
      const load = await run(path.join(fixtures, 'data', 'load.mjs'), [noting.script, root], { env: noting.env() });
      assert.equal(load.code, 0, `the fixture did not load: ${load.stderr}`);
      await noting.json(['history', root, '--json']);
      await noting.json(['write-db', root, JSON.stringify([{ op: 'update', path: 'dash/meta', data: { title: 'Renamed' } }])]);
      const versions = (await noting.json(['history', root, '--json'])).versions;
      assert.ok(versions.length >= 2, `the dashboard has ${versions.length} version(s)`);
      const { n } = versions[1];
      const noteOf = async () => (await noting.json(['history', root, '--json'])).versions.find(v => v.n === n)?.note ?? null;
      const opened = await noting.json(['open', root, '--json']);
      page = await browser.load(opened.url, { ready: "document.querySelector('[data-dash-sources] button')", ignore: [/\/favicon\.ico$/] });
      const one = async expression => (await page.evaluateAll(expression)).find(value => value !== null && value !== undefined);
      const row = `document.querySelector('[data-version="${n}"]')?.closest('li')`;
      const field = `${row}?.querySelector('textarea')`;
      const button = label => `[...(${row}?.querySelectorAll('button') ?? [])].find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
      const noteText = `${row}?.querySelector('[data-version-note]')?.textContent ?? null`;

      await page.evaluateAll(`document.querySelector('button[aria-label="History"]')?.click()`);
      assert.ok(await page.waitFor(`document.querySelectorAll('li > [data-version]').length === ${versions.length}`, 15000), 'History listed no versions');
      const add = `${row}?.querySelector('[data-version-note-add]')`;
      assert.match(await one(`${add}?.getAttribute('aria-label') ?? null`), /^Add a note to the version from /);

      // The pencil opens a field under the row with the focus in it; Enter starts a new line, Save keeps the note.
      await page.evaluateAll(`${add}?.click()`);
      assert.ok(await page.waitFor(`document.activeElement === ${field}`, 5000), 'the note field took no focus');
      assert.equal(await one(`${field}?.getAttribute('aria-label') ?? null`), 'Add a note');
      await page.type('Before the rename');
      await page.press('Enter');
      await page.type('Checked by hand');
      assert.equal(await one(`${field}?.value ?? null`), 'Before the rename\nChecked by hand', 'Enter did not start a new line');
      await shots(page, 'data-note-field.png');
      await page.evaluateAll(`${button('Save')}?.click()`);
      assert.ok(await page.waitFor(`(${noteText}) === 'Before the rename\\nChecked by hand'`, 10000), 'the note does not show under the row');
      assert.equal(await one(`${add} ? 'add' : 'none'`), 'none', 'a row with a note still offers Add a note');
      assert.equal(await noteOf(), 'Before the rename\nChecked by hand');
      await shots(page, 'data-note-shown.png');
      // The focus goes to the note's own pencil.
      assert.ok(await page.waitFor(`/^Edit note on the version from /.test(document.activeElement?.getAttribute('aria-label') ?? '')`, 5000), 'the focus did not go back to the pencil');

      // Escape closes the field with nothing saved, and leaves History open.
      await page.evaluateAll(`document.activeElement?.click()`);
      assert.ok(await page.waitFor(`document.activeElement === ${field}`, 5000), 'Edit note opened no field');
      assert.equal(await one(`${field}?.getAttribute('aria-label') ?? null`), 'Edit note');
      await page.type(' later');
      await page.press('Escape');
      assert.ok(await page.waitFor(`!${field} && (${noteText}) === 'Before the rename\\nChecked by hand'`, 5000), 'Escape did not close the field unchanged');
      assert.ok(await one(`Boolean(document.querySelector('[data-version="${n}"]'))`), 'Escape closed History');

      // An edit keeps the new text, on the row and on the version's own page.
      await page.evaluateAll(`${row}?.querySelector('[data-version-note] button')?.click()`);
      assert.ok(await page.waitFor(`document.activeElement === ${field}`, 5000));
      await page.type(' again');
      await page.evaluateAll(`${button('Save')}?.click()`);
      assert.ok(await page.waitFor(`(${noteText}) === 'Before the rename\\nChecked by hand again'`, 10000), 'the edit does not show');
      assert.equal(await noteOf(), 'Before the rename\nChecked by hand again');
      await page.evaluateAll(`document.querySelector('[data-version="${n}"]')?.click()`);
      assert.ok(await page.waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'All versions')`, 10000), 'the version did not open');
      assert.ok(await one(`document.body.innerText.includes('Checked by hand again')`), 'the version’s page does not show its note');
      await page.evaluateAll(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'All versions')?.click()`);
      assert.ok(await page.waitFor(`Boolean(${row}?.querySelector('[data-version-note] button'))`, 10000), 'the list did not come back');

      // Saving an empty field removes the note.
      await page.evaluateAll(`${row}?.querySelector('[data-version-note] button')?.click()`);
      assert.ok(await page.waitFor(`document.activeElement === ${field}`, 5000));
      const length = await one(`${field}?.value.length ?? null`);
      for (let i = 0; i < length; i++) await page.press('Backspace');
      assert.equal(await one(`${field}?.value ?? null`), '');
      await page.evaluateAll(`${button('Save')}?.click()`);
      assert.ok(await page.waitFor(`!${field} && (${noteText}) === null && Boolean(${add})`, 10000), 'the note is still shown');
      assert.equal(await noteOf(), null);
      assert.deepEqual(page.problems, []);
    } finally {
      await page?.close();
      await noting.run(['stop']).catch(() => {});
    }
  });

  it('shows the shared draft with Publish, brings a discarded one back from History, and offers a viewer See draft', T, async () => {
    const { createTypeServer } = await import('../packages/type-server/src/index.ts');
    const server = createTypeServer({
      secret: 'data-drafts', idleMs: 0, assetsDir: path.join(typePath(TYPE), 'scripts'),
      lanAddresses: () => [], isLocal: req => !req.headers['x-test-guest'],
    });
    let page, guest;
    try {
      const root = path.join(tmpDir('data-drafts'), 'dashboard');
      const titled = title => ({ text: `<main><h1 id="title">${title}</h1></main>\n` });
      writeDoc(root, 'dash/meta', { title: 'Drafts' });
      writeDoc(root, 'files/index.html', titled('Live'));
      // Someone left a change in the shared draft.
      writeDoc(root, 'drafts/shared', { v: 1, kind: 'edit', by: 'someone', at: Date.now(), base: '' });
      writeDoc(root, 'drafts/shared/files/index.html', titled('Draft'));
      await server.listen();
      const opened = await server.open({ root, type: TYPE, title: 'Drafts' });

      const shown = `document.querySelector('h1#title')?.textContent ?? null`;
      const button = label => `[...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent.trim()) === ${JSON.stringify(label)})`;
      const has = async (p, expression) => (await p.evaluateAll(`Boolean(${expression})`)).some(Boolean);
      const title = async p => (await p.evaluateAll(shown)).find(value => value !== null);
      const showing = (p, text, ms = 15000) => p.waitFor(`(${shown}) === ${JSON.stringify(text)}`, ms);

      // A viewer sees the published page, and See draft shows the draft.
      const shared = await fetch(new URL('/__open-artifacts/share', opened.url), {
        method: 'POST',
        headers: { authorization: 'Bearer data-drafts', 'content-type': 'application/json' },
        body: JSON.stringify({ id: opened.id, lan: true }),
      });
      assert.equal(shared.status, 200);
      const { links } = await shared.json();
      guest = await browser.load('about:blank');
      await guest.cdp('Network.setExtraHTTPHeaders', { headers: { 'x-test-guest': '1' } });
      await guest.cdp('Page.navigate', { url: new URL(new URL(links.viewer.url).pathname, opened.url).href });
      assert.ok(await guest.waitFor("document.querySelector('input[name=name]')", 5000));
      await guest.evaluate(`document.querySelector('[name=name]').value = 'Vic'; document.querySelector('form').requestSubmit()`);
      assert.ok(await guest.waitFor(button('See draft'), 20000), 'a viewer is offered no See draft');
      assert.equal(await title(guest), 'Live');
      assert.equal(await has(guest, button('Publish')), false, 'a viewer is offered Publish');
      await guest.evaluateAll(`${button('See draft')}?.click()`);
      assert.ok(await showing(guest, 'Draft'), 'See draft did not show the draft');
      assert.ok(await guest.waitFor(button('See published'), 5000), 'the draft offers no way back');

      // The owner sees the draft, with Publish.
      page = await browser.load(opened.url, { ready: button('Publish'), ignore: [/\/favicon\.ico$/] });
      assert.ok(await showing(page, 'Draft'), 'the owner is not shown the draft');

      // Discard draft asks, keeps the page, and leaves the draft in History.
      await page.evaluateAll(`${button('Draft options')}?.click()`);
      const item = label => `[...document.querySelectorAll('[role="menuitem"]')].find(i => i.textContent.trim() === ${JSON.stringify(label)})`;
      assert.ok(await page.waitFor(item('Discard draft'), 5000), 'the draft options offer no Discard draft');
      await page.evaluateAll(`${item('Discard draft')}?.click()`);
      const dialog = `document.querySelector('[role="dialog"]')`;
      assert.ok(await page.waitFor(`${dialog}?.textContent.includes('Discard this draft?')`, 5000), 'Discard draft asked nothing');
      assert.match((await page.evaluateAll(`${dialog}?.textContent ?? null`)).find(Boolean), /The draft can be restored from History\./);
      await page.evaluateAll(`[...(${dialog}?.querySelectorAll('button') ?? [])].find(b => b.textContent.trim() === 'Discard')?.click()`);
      assert.ok(await showing(page, 'Live'), 'the page did not go back to the published one');
      assert.ok(await page.waitFor(`document.body.innerText.includes('Draft discarded.')`, 10000), 'no "Draft discarded." toast');
      assert.equal(readDoc(root, 'files/index.html').text, titled('Live').text);
      assert.equal(fs.existsSync(docPath(root, 'drafts/shared/files/index.html')), false, 'the discarded change is still in the draft');
      assert.ok(await page.waitFor(button('Published'), 10000), 'no Published menu once the draft is gone');

      assert.ok(await page.waitFor(`document.activeElement.closest('[data-dash-sources]')`, 5000), 'confirming lost the keyboard focus');

      // History lists the discarded draft; its Restore puts the change back in the draft.
      await page.evaluateAll(`${button('History')}?.click()`);
      const restore = `document.querySelector('[data-draft] button[aria-label^="Restore the draft from "]')`;
      assert.ok(await page.waitFor(restore, 15000), 'History lists no discarded draft');
      assert.match((await page.evaluateAll(`document.querySelector('[data-draft]')?.textContent ?? null`)).find(Boolean), /discarded a draft/);
      await page.evaluateAll(`${restore}?.click()`);
      assert.ok(await page.waitFor(button('Publish'), 15000), 'restoring brought no draft back');
      assert.ok(await showing(page, 'Draft'), 'the restored draft is not shown');
      // The open draft's row opens its own page: what publishing it would change, against the published page.
      const draftRow = `document.querySelector('[data-open-draft] button[data-row-main]')`;
      assert.ok(await page.waitFor(draftRow, 10000), 'History lists no open draft');
      await page.evaluateAll(`${draftRow}?.click()`);
      assert.ok(await page.waitFor(`${button('All versions')} && [...document.querySelectorAll('h3')].some(h => h.textContent.includes('Draft'))`, 10000), 'the open draft has no page of its own');
      const draftPage = `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'All versions')?.closest('div')?.parentElement?.innerText ?? ''`;
      assert.ok(await has(page, `(${draftPage}).includes('Edited the page') && (${draftPage}).includes('index.html')`), 'the draft’s page shows no change');
      await page.evaluateAll(`${button('All versions')}?.click()`);
      assert.ok(await page.waitFor(draftRow, 5000), 'All versions did not go back to the list');
      await page.evaluateAll(`${button('History')}?.click()`);

      // Publish writes the draft into the dashboard for everyone.
      await page.evaluateAll(`${button('Publish')}?.click()`);
      assert.ok(await until(() => readDoc(root, 'files/index.html').text === titled('Draft').text, 15000), 'Publish wrote nothing');
      assert.ok(await page.waitFor(button('Published'), 15000), 'no Published menu after publishing');
      assert.equal(fs.existsSync(docPath(root, 'drafts/shared/files/index.html')), false, 'the published change is still in the draft');
      assert.ok(await until(async () => !(await has(guest, button('See draft'))) && !(await has(guest, button('See published'))), 15000), 'the viewer still has a draft to see');
      assert.ok(await showing(guest, 'Draft'), 'the viewer does not see what was published');

      // Auto-publish is a switch in the menu, which stays open as it is turned off.
      await page.evaluateAll(`${button('Published')}?.click()`);
      const auto = `[...document.querySelectorAll('[role="menuitemcheckbox"]')].find(i => i.textContent.trim() === 'Auto-publish')`;
      assert.ok(await page.waitFor(`${auto}?.getAttribute('aria-checked') === 'true'`, 5000), 'the menu offers no Auto-publish that is on');
      await page.evaluateAll(`${auto}?.click()`);
      assert.ok(await until(() => fs.existsSync(docPath(root, 'dash/settings')) && readDoc(root, 'dash/settings').autoPublish === false, 10000), 'turning Auto-publish off wrote nothing');
      assert.ok(await page.waitFor(`${auto}?.getAttribute('aria-checked') === 'false'`, 5000), 'the menu closed, or the switch did not turn off');
      await page.press('Escape');

      // A contributor can have gone offline by the time someone publishes the draft.
      await guest.close();
      guest = undefined;
      const { participants } = await (await fetch(new URL('_api/participants', opened.url))).json();
      const contributor = participants.find(({ name }) => name === 'Vic');
      assert.ok(contributor);
      const head = readDoc(root, 'drafts/shared');
      const changes = [
        { op: 'set', path: 'drafts/shared', data: { ...head, editors: { [contributor.id]: true, absent: true, unknown: true } } },
        { op: 'set', path: 'drafts/shared/files/index.html', data: titled('Pending') },
      ];
      const changed = await fetch(new URL('_api/db/write', opened.url), {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client: 'coeditor', writes: changes }),
      });
      assert.equal(changed.status, 200);
      assert.ok(await showing(page, 'Pending'));
      await clickOn(page, button('Publish'));
      const question = `[...document.querySelectorAll('[role="dialog"]')].find(node => node.textContent.includes('Publish this draft?'))`;
      assert.ok(await page.waitFor(`${question}?.innerText.includes('Vic and someone else')`, 5000), 'the dialog omitted an offline editor');
      await page.press('Escape');
      assert.ok(await page.waitFor(`!${question}`, 5000));
      assert.equal(readDoc(root, 'files/index.html').text, titled('Draft').text);
      assert.deepEqual(page.problems, []);
    } finally {
      await guest?.close();
      await page?.close();
      await server.stop();
    }
  });

  it('draws a shared draft that changes only the page with the dashboard’s own sources, when the page opens on it', T, async () => {
    const { createTypeServer } = await import('../packages/type-server/src/index.ts');
    const server = createTypeServer({ secret: 'data-draft-sources', idleMs: 0, assetsDir: path.join(typePath(TYPE), 'scripts'), lanAddresses: () => [] });
    let page;
    try {
      const root = path.join(tmpDir('data-draft-sources'), 'dashboard');
      const titled = title =>
        `<meta name="dash-one-writer">\n<main><h1 id="title">${title}</h1><p>Notes: <b id="count" data-draw="count" data-source="notes">—</b></p></main>\n` +
        `<script>dash.draw('count', el => { const notes = dash.data('notes'); el.textContent = notes.status === 'ok' ? String(notes.data.length) : '—'; });</script>\n`;
      writeDoc(root, 'dash/meta', { title: 'Draft sources' });
      writeDoc(root, 'datasets/notes', { title: 'Notes', source: { kind: 'store', path: 'data/team/notes' } });
      writeDoc(root, 'data/team/notes/a', { text: 'One' });
      writeDoc(root, 'data/team/notes/b', { text: 'Two' });
      writeDoc(root, 'files/index.html', { text: titled('Live') });
      // A change to the page alone waits in the shared draft: its sources are the dashboard's.
      writeDoc(root, 'drafts/shared', { v: 1, kind: 'edit', by: 'someone', at: Date.now(), base: '', editors: { someone: true } });
      writeDoc(root, 'drafts/shared/files/index.html', { text: titled('Draft') });
      await server.listen();
      const opened = await server.open({ root, type: TYPE, title: 'Draft sources' });
      page = await browser.load(opened.url, { ready: `document.querySelector('h1#title')`, ignore: [/\/favicon\.ico$/] });
      const one = async expression => (await page.evaluateAll(expression)).find(value => value !== null && value !== undefined);
      assert.ok(await page.waitFor(`document.querySelector('h1#title')?.textContent === 'Draft'`, 15000), 'the page did not open on the shared draft');
      assert.ok(
        await page.waitFor(`document.querySelector('#count')?.textContent === '2'`, 15000),
        `the draft's page did not read the dashboard's source: ${await one(`document.querySelector('#count')?.textContent ?? null`)}`,
      );
      // A dashboard of saved rows has no live query or refresh button, but its loading announcement still needs to end.
      assert.ok(await page.waitFor(announced('Data updated'), 15000), 'the saved rows loaded without a completion announcement');
      assert.deepEqual(page.problems, []);
    } finally {
      await page?.close();
      await server.stop();
    }
  });

  it('keeps hand edits in the shared draft as they are made, with Undo and Redo on their own, and publishes them once the pencil is put down', T, async () => {
    const { createTypeServer } = await import('../packages/type-server/src/index.ts');
    const server = createTypeServer({ secret: 'data-joint', idleMs: 0, assetsDir: path.join(typePath(TYPE), 'scripts'), lanAddresses: () => [] });
    let page;
    try {
      const root = path.join(tmpDir('data-joint'), 'dashboard');
      writeDoc(root, 'dash/meta', { title: 'Joint' });
      writeDoc(root, 'files/index.html', { text: '<meta name="dash-one-writer">\n<main><h1 id="title">Live</h1><p id="body">Some words.</p></main>\n' });
      await server.listen();
      const opened = await server.open({ root, type: TYPE, title: 'Joint' });
      page = await browser.load(opened.url, { ready: `document.querySelector('[data-dash-pencil]') && document.querySelector('h1#title')`, ignore: [/\/favicon\.ico$/] });
      const one = async expression => (await page.evaluateAll(expression)).find(value => value !== null && value !== undefined);
      const button = label => `[...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent.trim()) === ${JSON.stringify(label)})`;
      const draftFile = docPath(root, 'drafts/shared/files/index.html');
      const draftText = () => (fs.existsSync(draftFile) ? JSON.parse(fs.readFileSync(draftFile, 'utf8')).text ?? null : null);

      await page.evaluateAll(`document.querySelector('[data-dash-pencil]')?.click()`);
      assert.ok(await page.waitFor(`document.querySelector('[data-dash-mode]')`, 10000), 'the pencil did not start editing');
      const [x, y] = await one(`(() => { const h = document.querySelector('h1#title'); if (!h) return null; const range = document.createRange(); range.selectNodeContents(h); const r = range.getBoundingClientRect(); return [r.right - 2, r.y + r.height / 2]; })()`);
      await page.click(x, y);
      assert.ok(await page.waitFor(`document.querySelector('h1#title')?.isContentEditable || document.activeElement?.closest?.('[contenteditable="true"]')`, 5000), 'clicking the title did not start typing');
      await page.press('End');
      await page.type(' now');
      // A pause in the typing, longer than edits rest before they are kept, leaves the caret where it was.
      await new Promise(resolve => setTimeout(resolve, 1500));
      assert.equal(await one(`document.activeElement?.id ?? null`), 'title', 'a pause in the typing ended it');
      await page.type(' then');
      // Ending the typing makes a step; the step goes into the shared draft a moment later, with no Save.
      await page.press('Escape');
      assert.ok(await until(() => draftText()?.includes('Live now then'), 10000), `the change did not reach the shared draft: ${draftText()}`);
      assert.equal(readDoc(root, 'files/index.html').text.includes('Live now'), false, 'the change was published');
      assert.equal(await one(`Boolean(${button('Save')})`), false, 'editing in the shared draft offers Save');
      const alone = `document.querySelector('.dash-edit-history[data-usable]')`;
      assert.ok(await page.waitFor(alone, 5000), 'Undo and Redo do not stand on their own');
      assert.equal(await one(`${alone}?.querySelector('button[aria-label="Undo"]')?.disabled ?? null`), false);

      // Undo takes the change back out of the draft; Redo puts it back.
      await page.evaluateAll(`${alone}?.querySelector('button[aria-label="Undo"]')?.click()`);
      assert.ok(await until(() => !draftText()?.includes('Live now'), 10000), `Undo left the change in the draft: ${draftText()}`);
      await page.evaluateAll(`${alone}?.querySelector('button[aria-label="Redo"]')?.click()`);
      assert.ok(await until(() => draftText()?.includes('Live now then'), 10000), `Redo did not put the change back: ${draftText()}`);

      // Back to using the page, with auto-publish on and nobody else's changes in the draft, it goes live a moment later.
      await page.evaluateAll(`document.querySelector('button[aria-label="Use the page"]')?.click()`);
      assert.ok(await page.waitFor(`!document.querySelector('[data-dash-mode]')`, 10000), 'the pencil did not stop editing');
      assert.equal(await one(`document.querySelector('h1#title')?.textContent ?? null`), 'Live now then');
      assert.ok(await until(() => readDoc(root, 'files/index.html').text.includes('Live now then'), 15000), 'the hand edit was not published after the pencil was put down');
      assert.ok(await until(() => draftText() === null, 10000), `the published change is still in the draft: ${draftText()}`);
      assert.ok(await page.waitFor(button('Published'), 10000), 'no Published menu once the draft went live');
      assert.deepEqual(page.problems, []);
    } finally {
      await page?.close();
      await server.stop();
    }
  });

  it('publishes the agent’s changes to the shared draft when its turn ends, and holds them when auto-publish is off', T, async () => {
    const { dir } = install(typePath(TYPE), 'data-turn-type');
    const turning = cli(dir, {
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('data-turn-state'), 'state'),
      HOME: tmpDir('data-turn-home'),
      OPEN_ARTIFACTS_USER: 'E2E',
    });
    const titled = title => ({ text: `<main><h1 id="title">${title}</h1></main>\n` });
    const button = label => `[...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent.trim()) === ${JSON.stringify(label)})`;
    const said = `[...document.querySelectorAll('[role="status"][aria-live]')].map(region => region.textContent).join(' ')`;
    // A dashboard whose shared draft already holds a change, so the agent's turn writes into the draft.
    const dashboard = (name, settings) => {
      const root = path.join(tmpDir(`data-turn-${name}`), 'dashboard');
      writeDoc(root, 'dash/meta', { title: name });
      if (settings) writeDoc(root, 'dash/settings', settings);
      writeDoc(root, 'files/index.html', titled('Live'));
      writeDoc(root, 'drafts/shared', { v: 1, kind: 'edit', by: 'E2E', at: Date.now(), base: '' });
      writeDoc(root, 'drafts/shared/files/index.html', titled('Draft'));
      return root;
    };
    const pages = [];
    const waiters = [];
    try {
      for (const [name, settings, expected] of [['on', null, 'Agent'], ['off', { autoPublish: false }, 'Live']]) {
        const root = dashboard(name, settings);
        const opened = await turning.json(['open', root, '--json']);
        const page = await browser.load(opened.url, { ready: button('Publish'), ignore: [/\/favicon\.ico$/] });
        pages.push(page);
        // A waiting agent is there to work; its write starts a turn, and a quiet spell after it ends the turn.
        const waiter = await turning.start(['wait', root, '--timeout', '90'], { firstLine: false });
        waiters.push(waiter);
        // Everything read out from here on is kept, since a later message replaces an earlier one in the live region.
        await page.evaluateAll(`(() => { window.__said = []; new MutationObserver(() => window.__said.push(${said})).observe(document.body, { subtree: true, childList: true, characterData: true }); })()`);
        await turning.json(['write-db', root, JSON.stringify([{ op: 'set', path: 'drafts/shared/files/index.html', data: titled('Agent') }])]);
        assert.ok(await page.waitFor(`window.__said?.some(text => text.includes('The agent is working'))`, 15000), `${name}: no turn was read out`);
        assert.equal(readDoc(root, 'files/index.html').text, titled('Live').text, `${name}: the draft went live during the turn`);
        if (expected === 'Agent') {
          assert.ok(await until(() => readDoc(root, 'files/index.html').text === titled('Agent').text, 30000), 'the draft was not published when the turn ended');
          assert.ok(await page.waitFor(button('Published'), 10000), 'no Published menu once the draft went live');
        } else {
          // The host counts the agent busy for 8 s after its write, and the page waits 2 s more before the turn ends.
          await new Promise(resolve => setTimeout(resolve, 16000));
          assert.equal(readDoc(root, 'files/index.html').text, titled('Live').text, 'the draft was published with auto-publish off');
          assert.ok(await page.waitFor(button('Publish'), 5000), 'the held draft offers no Publish');
        }
        assert.deepEqual(page.problems, []);
      }
    } finally {
      for (const waiter of waiters) waiter.child.kill();
      for (const page of pages) await page.close();
      await turning.run(['stop']).catch(() => {});
    }
  });

  it('holds the agent’s changes when the shared draft also has someone else’s, or the dashboard changed after the draft began', T, async () => {
    const { dir } = install(typePath(TYPE), 'data-hold-type');
    const turning = cli(dir, {
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('data-hold-state'), 'state'),
      HOME: tmpDir('data-hold-home'),
      OPEN_ARTIFACTS_USER: 'E2E',
    });
    const titled = title => ({ text: `<main><h1 id="title">${title}</h1></main>\n` });
    const button = label => `[...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent.trim()) === ${JSON.stringify(label)})`;
    const said = `[...document.querySelectorAll('[role="status"][aria-live]')].map(region => region.textContent).join(' ')`;
    const pages = [];
    const waiters = [];
    try {
      for (const [name, head, notice] of [
        // Someone else edited the draft before the agent's turn.
        ['others', { editors: { Someone: true } }, 'The draft also has someone else’s changes, so it wasn’t published automatically.'],
        // The draft began from a dashboard that isn't the one there now.
        ['changed', { base: 'an-earlier-dashboard' }, 'This artifact changed after the draft was started.'],
      ]) {
        const root = path.join(tmpDir(`data-hold-${name}`), 'dashboard');
        writeDoc(root, 'dash/meta', { title: name });
        writeDoc(root, 'files/index.html', titled('Live'));
        writeDoc(root, 'drafts/shared', { v: 1, kind: 'edit', by: 'Someone', at: Date.now(), base: '', ...head });
        writeDoc(root, 'drafts/shared/files/index.html', titled('Draft'));
        const opened = await turning.json(['open', root, '--json']);
        const page = await browser.load(opened.url, { ready: button('Publish'), ignore: [/\/favicon\.ico$/] });
        pages.push(page);
        const waiter = await turning.start(['wait', root, '--timeout', '90'], { firstLine: false });
        waiters.push(waiter);
        // What is read out, and whether the notice has shown, are kept: both go again after a while.
        await page.evaluateAll(`(() => { window.__said = []; new MutationObserver(() => { window.__said.push(${said}); if (document.body.innerText.includes(${JSON.stringify(notice)})) window.__noticed = true; }).observe(document.body, { subtree: true, childList: true, characterData: true }); })()`);
        await turning.json(['write-db', root, JSON.stringify([{ op: 'set', path: 'drafts/shared/files/index.html', data: titled('Agent') }])]);
        assert.ok(await page.waitFor(`window.__said?.some(text => text.includes('The agent is working'))`, 15000), `${name}: no turn was read out`);
        // The turn ends, and the draft is held rather than published.
        assert.ok(await until(() => readDoc(root, 'drafts/shared').held === true, 30000), `${name}: the draft was not held when the turn ended`);
        assert.ok(await page.waitFor(`window.__noticed === true || document.body.innerText.includes(${JSON.stringify(notice)})`, 10000), `${name}: no word of why the draft was held`);
        assert.equal(readDoc(root, 'files/index.html').text, titled('Live').text, `${name}: the held draft went live`);
        assert.equal(readDoc(root, 'drafts/shared/files/index.html').text, titled('Agent').text, `${name}: the agent's change left the draft`);
        assert.ok(await page.waitFor(button('Publish'), 5000), `${name}: the held draft offers no Publish`);
        assert.deepEqual(page.problems, []);
      }
    } finally {
      for (const waiter of waiters) waiter.child.kill();
      for (const page of pages) await page.close();
      await turning.run(['stop']).catch(() => {});
    }
  });

  it('writes a source edited in Sources into the shared draft, where it waits for Publish with auto-publish off', T, async () => {
    const { createTypeServer, ConnectorsHost } = await import('../packages/type-server/src/index.ts');
    const home = tmpDir('data-source-draft-home');
    const host = new ConnectorsHost({ file: writeTestConnectors(path.join(home, 'connectors')) });
    const server = createTypeServer({ secret: 'data-source-draft', idleMs: 0, assetsDir: path.join(typePath(TYPE), 'scripts'), lanAddresses: () => [], connectors: host });
    let page;
    try {
      const root = path.join(tmpDir('data-source-draft'), 'dashboard');
      writeDoc(root, 'dash/meta', { title: 'Source draft' });
      writeDoc(root, 'dash/settings', { autoPublish: false });
      writeDoc(root, 'datasets/orders', {
        title: 'North orders',
        source: { kind: 'call', connector: 'sales', tool: 'run_sql', args: { query: "select * from orders where region = 'North'" } },
      });
      writeDoc(root, 'files/index.html', { text: '<main><h1>Orders</h1><p id="orders" data-source="orders">—</p></main>\n' });
      await server.listen();
      const opened = await server.open({ root, type: TYPE, title: 'Source draft' });
      const button = label => `[...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent.trim()) === ${JSON.stringify(label)})`;
      page = await browser.load(opened.url, { ready: "document.querySelector('[data-dash-sources] button')", timeout: 60000, settle: 500, ignore: [/\/favicon\.ico$/] });
      const draftFile = docPath(root, 'drafts/shared/datasets/orders');
      const inDraft = () => (fs.existsSync(draftFile) ? JSON.parse(fs.readFileSync(draftFile, 'utf8')) : null);

      // Sources, the orders row, and a description saved from its dialog.
      await page.evaluate(`document.querySelector('[data-dash-sources] button').click()`);
      const row = `document.querySelector('[data-source-row]')`;
      assert.ok(await page.waitFor(row, 10000), 'the Sources list shows no orders');
      await page.evaluate(`${row}.click()`);
      assert.ok(await page.waitFor(button('Edit North orders'), 10000), 'the source offers no Edit');
      await page.evaluate(`${button('Edit North orders')}.click()`);
      const field = `document.querySelector('[role="dialog"] textarea')`;
      assert.ok(await page.waitFor(field, 10000), 'the source has no Description field');
      await page.evaluate(`${field}.focus()`);
      await page.type('North only.');
      await page.evaluateAll(`[...(document.querySelector('[role="dialog"]')?.querySelectorAll('button[type="submit"]') ?? [])].find(b => b.textContent.trim() === 'Save')?.click()`);
      assert.ok(await until(() => inDraft()?.description === 'North only.', 10000), `the edit did not reach the shared draft: ${JSON.stringify(inDraft())}`);
      assert.equal(inDraft().title, 'North orders', 'the draft holds less than the whole source');
      assert.equal(readDoc(root, 'datasets/orders').description, undefined, 'the edit went live');
      assert.ok(await page.waitFor(button('Publish'), 10000), 'the draft with the edit offers no Publish');

      // Publish takes it live and empties the draft.
      await page.evaluateAll(`${button('Publish')}?.click()`);
      assert.ok(await until(() => readDoc(root, 'datasets/orders').description === 'North only.', 15000), 'Publish did not take the edit live');
      assert.ok(await until(() => inDraft() === null, 10000), 'the published edit is still in the draft');
      assert.deepEqual(page.problems, []);
    } finally {
      await page?.close();
      await server.stop();
      await host.close();
    }
  });

  it('shows the card of a page link that leads away, reads out Corners held at its bound, and offers the pencil', T, async () => {
    const { dir } = install(typePath(TYPE), 'data-links-type');
    // The fixture's sales sources call their connector, so the test one runs.
    const home = tmpDir('data-links-home');
    const linking = cli(dir, {
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('data-links-state'), 'state'),
      HOME: home,
      OPEN_ARTIFACTS_USER: 'E2E',
      OPEN_ARTIFACTS_CONNECTORS: writeTestConnectors(path.join(home, 'connectors')),
    });
    const root = path.join(tmpDir('data-links'), 'dashboard');
    let page;
    try {
      const load = await run(path.join(fixtures, 'data', 'load.mjs'), [linking.script, root], { env: linking.env() });
      assert.equal(load.code, 0, `the fixture did not load: ${load.stderr}`);
      const index = readDoc(root, 'files/index.html');
      writeDoc(root, 'files/index.html', { ...index, text: `<p id="away">Read <a href="https://www.example.com/guide/start">the guide</a> first.</p>\n${index.text}` });
      const opened = await linking.json(['open', root, '--json']);
      page = await browser.load(opened.url, { ready: "document.querySelector('#away a') && document.querySelector('[data-dash-sources] button')", ignore: [/\/favicon\.ico$/] });

      // Resting the pointer on the link shows its card: the host first, the path after it, and Copy link.
      const [x, y] = await page.evaluate(`(() => { const r = document.querySelector('#away a').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
      await page.hover(x, y);
      const card = `document.querySelector('[data-link-details]')`;
      assert.ok(await page.waitFor(card, 5000), 'resting on the link showed no card');
      assert.equal(await page.evaluate(`${card}.getAttribute('aria-label')`), 'Link details');
      assert.equal(await page.evaluate(`${card}.querySelector('a[target="_blank"]')?.getAttribute('aria-label') ?? null`), 'https://www.example.com/guide/start');
      assert.match(await page.evaluate(`${card}.textContent`), /^example\.com\/guide\/start/);
      assert.equal(await page.evaluate(`Boolean(${card}.querySelector('button[aria-label="Copy link"]'))`), true, 'the card has no Copy link');
      // Off the link and the card, it goes.
      await page.hover(x, y + 200);
      assert.ok(await page.waitFor(`!${card}`, 5000), 'the card stayed after the pointer left');

      // The owner of a dashboard with a page may edit it.
      assert.ok(await page.waitFor(`document.querySelector('[data-dash-pencil]')`, 10000), 'a dashboard with a page offers no pencil');

      // Corners typed past its top is held there, and that is read out.
      await page.evaluate(`document.querySelector('button[aria-label="Properties"]').click()`);
      const field = `document.querySelector('input[aria-label="Corners"]')`;
      assert.ok(await page.waitFor(field, 10000), 'the Properties panel has no Corners field');
      await page.evaluate(`(() => { const input = ${field}; input.focus(); input.select(); })()`);
      await page.type('40');
      await page.press('Enter');
      const said = `[...document.querySelectorAll('[role="status"][aria-live]')].map(region => region.textContent).join(' ')`;
      assert.ok(await page.waitFor(`(${said}).includes('Changed to 32. Corners can’t go higher.')`, 5000), `nothing read out the bound: ${await page.evaluate(said)}`);
      assert.equal(await page.evaluate(`${field}.value`), '32');
      assert.deepEqual(page.problems, []);
    } finally {
      await page?.close();
      await linking.run(['stop']).catch(() => {});
    }
  });

  it('runs a calculation that reads the filters again when a filter changes, and no other', T, async () => {
    // A calc over a file (which no filter reloads) that calls dash.params(): only the filters can make it run again.
    const { dir } = install(typePath(TYPE), 'data-calc-filter-type');
    const filtering = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('data-calc-filter-state'), 'state'), OPEN_ARTIFACTS_USER: 'E2E' });
    const root = path.join(tmpDir('data-calc-filter'), 'dashboard');
    let page;
    try {
      const load = await run(path.join(fixtures, 'data', 'load.mjs'), [filtering.script, root], { env: filtering.env() });
      assert.equal(load.code, 0, `the fixture did not load: ${load.stderr}`);
      const index = readDoc(root, 'files/index.html');
      writeDoc(root, 'files/index.html', {
        ...index,
        text: `${index.text}\n<p id="by-filter"><output data-draw="by-filter" data-source="signups_by_filter">—</output> <output data-draw="no-filter" data-source="signups_count">—</output></p>\n`,
      });
      const app = readDoc(root, 'files/app.js');
      writeDoc(root, 'files/app.js', {
        ...app,
        text: `${app.text}
window.__calcRuns = { filtered: 0, plain: 0 };
dash.calc('signups_by_filter', {
  inputs: ['signups'],
  fn: (signups) => { window.__calcRuns.filtered++; return (dash.params().region || 'all') + ':' + signups.length; },
});
dash.calc('signups_count', { inputs: ['signups'], fn: (signups) => { window.__calcRuns.plain++; return signups.length; } });
dash.draw('by-filter', el => { const d = dash.data('signups_by_filter'); el.textContent = d.status === 'ok' ? d.data : '—'; });
dash.draw('no-filter', el => { const d = dash.data('signups_count'); el.textContent = d.status === 'ok' ? d.data : '—'; });
`,
      });
      const opened = await filtering.json(['open', root, '--json']);
      const shown = `document.querySelector('[data-draw="by-filter"]')?.textContent`;
      page = await browser.load(opened.url, { ready: `/^all:\\d+$/.test(${shown} ?? '')`, timeout: 60000, ignore: [/\/favicon\.ico$/] });
      const first = await page.evaluate(shown);
      const rows = Number(first.split(':')[1]);
      assert.ok(rows > 0, `the calc saw no signups: ${first}`);
      const runs = async () => JSON.parse((await page.evaluateAll(`window.__calcRuns ? JSON.stringify(window.__calcRuns) : null`)).find(Boolean));
      const setFilter = region => page.evaluateAll(`typeof dash === 'object' && window.__calcRuns ? (dash.setParams({ region: ${JSON.stringify(region)} }), true) : false`);
      assert.deepEqual(await runs(), { filtered: 1, plain: 1 });

      // The page sets the filter: the calc that read it shows the new value, and the one that didn't never ran again.
      assert.ok((await setFilter('South')).includes(true), 'no frame holds the page’s dash');
      assert.ok(await page.waitFor(`${shown} === 'South:${rows}'`, 10000), `the calc kept its first answer: ${await page.evaluate(shown)}`);
      assert.deepEqual(await runs(), { filtered: 2, plain: 1 });
      assert.equal(await page.evaluate(`document.querySelector('[data-draw="no-filter"]').textContent`), String(rows));

      // Clear filters (the page's own button) takes it back.
      await page.evaluate(`document.getElementById('clear-filters').click()`);
      assert.ok(await page.waitFor(`${shown} === 'all:${rows}'`, 10000), `clearing the filter left ${await page.evaluate(shown)}`);
      assert.deepEqual(await runs(), { filtered: 3, plain: 1 });
    } finally {
      await page?.close();
      await filtering.run(['stop']).catch(() => {});
    }
  });

  it('names people in a reply with @: the list, arrows, Escape, a pick, and whom the reply names', T, async () => {
    const { dir } = install(typePath(TYPE), 'data-mentions-type');
    const naming = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('data-mentions-state'), 'state'), OPEN_ARTIFACTS_USER: 'E2E' });
    const root = path.join(tmpDir('data-mentions'), 'dashboard');
    let page;
    try {
      const load = await run(path.join(fixtures, 'data', 'load.mjs'), [naming.script, root], { env: naming.env() });
      assert.equal(load.code, 0, `the fixture did not load: ${load.stderr}`);
      const at = new Date(0).toISOString();
      const file = path.join(root, 'comments.json');
      fs.writeFileSync(file, JSON.stringify({
        version: 1,
        threads: [{
          id: 'c_totals', anchor: '#dash-root', label: 'Page', location: { file: 'files/index.html', selector: '#dash-root' }, status: 'open', createdAt: at, updatedAt: at,
          messages: [
            { id: 'm_ana', author: { kind: 'person', name: 'Ana' }, text: 'Check the totals', at },
            { id: 'm_bob', author: { kind: 'person', name: 'Bob' }, text: 'Agreed', at },
          ],
        }],
      }));
      const opened = await naming.json(['open', root, '--json']);
      // No connectors here: the fixture's sales source cannot load, which is not what this is about.
      page = await browser.load(opened.url, { ready: "document.querySelector('#dash-root [data-source]')", timeout: 60000, settle: 1000, ignore: [/\/favicon\.ico$/, /\/_api\/mcp\/call$/] });
      const layer = "document.querySelector('[data-comment-layer]')?.shadowRoot";
      assert.ok(await page.waitFor(`${layer}?.querySelector('[data-comment-pin]')`, 10000), 'the thread has no pin');
      await page.evaluate(`${layer}.querySelector('[data-comment-pin]').click()`);
      const box = `${layer}?.querySelector('textarea[aria-label=Reply]')`;
      assert.ok(await page.waitFor(box, 5000), 'the card has no reply box');
      await page.evaluate(`${box}.focus()`);
      const list = `${layer}?.querySelector('[role=listbox][aria-label="Mention suggestions"]')`;
      const rows = `[...(${list}?.querySelectorAll('[role=option]') ?? [])].map(o => o.lastElementChild.textContent + (o.getAttribute('aria-selected') === 'true' ? '*' : ''))`;
      const said = `${layer}?.querySelector('[data-mention-status]')?.textContent`;

      // @ lists who the thread names (the viewer left out), the first row highlighted; the box points at it.
      await page.type('@');
      assert.ok(await page.waitFor(list, 5000), 'typing @ opened no list');
      assert.deepEqual(await page.evaluate(rows), ['Ana*', 'Bob']);
      // Drawn at the @, 288px wide, inside the window.
      const placed = await page.evaluate(`(() => {
        const l = ${list}.getBoundingClientRect(), b = ${box}.getBoundingClientRect();
        return { width: l.width, inside: l.top >= 0 && l.bottom <= innerHeight && l.left >= 0 && l.right <= innerWidth, near: Math.abs(l.left - b.left) < 24, shown: getComputedStyle(${list}).visibility };
      })()`);
      assert.deepEqual(placed, { width: 288, inside: true, near: true, shown: 'visible' });
      assert.equal(await page.evaluate(`${box}.getAttribute('aria-expanded')`), 'true');
      assert.equal(await page.evaluate(`${layer}.getElementById(${box}.getAttribute('aria-activedescendant'))?.lastElementChild.textContent`), 'Ana');
      assert.equal(await page.evaluate(said), 'Ana, 1 of 2');
      // The arrows move the highlight and wrap; the status says where it is.
      await page.press('ArrowDown');
      assert.ok(await page.waitFor(`(${said}) === 'Bob, 2 of 2'`, 2000), `ArrowDown: ${await page.evaluate(said)}`);
      await page.press('ArrowDown');
      assert.ok(await page.waitFor(`(${said}) === 'Ana, 1 of 2'`, 2000), `ArrowDown wraps: ${await page.evaluate(said)}`);
      // Escape closes the list only: the card and the draft stay.
      await page.press('Escape');
      assert.ok(await page.waitFor(`!${list}`, 2000), 'Escape left the list open');
      assert.equal(await page.evaluate(`${box}.value`), '@');
      assert.ok(await page.evaluate(`Boolean(${box})`), 'Escape closed the card');

      // A new @ opens it again; Enter puts the name in instead of sending.
      await page.press('Backspace');
      await page.type('@bo');
      assert.ok(await page.waitFor(`JSON.stringify(${rows}) === '["Bob*"]'`, 2000), `@bo: ${JSON.stringify(await page.evaluate(rows))}`);
      await page.press('Enter');
      assert.ok(await page.waitFor(`${box}.value === '@Bob ' && !${list}`, 2000), `the pick: ${await page.evaluate(`${box}.value`)}`);
      assert.ok(await page.waitFor(`(${said}) === 'Bob added'`, 2000), `after the pick: ${await page.evaluate(said)}`);
      assert.equal(await page.evaluate(`${layer}.querySelector('[data-mention-marks] .text-accent')?.textContent`), '@Bob', 'the box draws no mention');
      await page.type('please look');
      await page.press('Enter');

      const reply = () => JSON.parse(fs.readFileSync(file, 'utf8')).threads[0].messages[2];
      assert.ok(await until(() => reply()?.text === '@Bob please look', 10000), 'the reply was not saved');
      assert.deepEqual(reply().to, ['Bob']);
      // The card draws the name as a mention.
      assert.ok(await page.waitFor(`[...${layer}.querySelectorAll('[data-mention]')].some(m => m.textContent === '@Bob')`, 5000), 'the reply draws no mention');
      assert.deepEqual(page.problems, []);
    } finally {
      await page?.close();
      await naming.run(['stop']).catch(() => {});
    }
  });

  it('writes a comment on the whole dashboard from All comments, and tags a message sent to the agent', T, async () => {
    const { dir } = install(typePath(TYPE), 'data-whole-type');
    const whole = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('data-whole-state'), 'state'), OPEN_ARTIFACTS_USER: 'E2E' });
    const root = path.join(tmpDir('data-whole'), 'dashboard');
    let page;
    try {
      const load = await run(path.join(fixtures, 'data', 'load.mjs'), [whole.script, root], { env: whole.env() });
      assert.equal(load.code, 0, `the fixture did not load: ${load.stderr}`);
      const at = new Date(0).toISOString();
      const file = path.join(root, 'comments.json');
      fs.writeFileSync(file, JSON.stringify({
        version: 1,
        threads: [{
          id: 'c_totals', anchor: '#dash-root', label: 'Page', location: { file: 'files/index.html', selector: '#dash-root' }, status: 'open', createdAt: at, updatedAt: at,
          messages: [
            // Sent to the agent with the box ticked: the card leads with the agent's tag.
            { id: 'm_ana', author: { kind: 'person', name: 'Ana' }, text: 'Check the totals', at, to: ['agent'] },
            { id: 'm_bob', author: { kind: 'person', name: 'Bob' }, text: 'Agreed', at },
          ],
        }],
      }));
      const opened = await whole.json(['open', root, '--json']);
      page = await browser.load(opened.url, { ready: "document.querySelector('#dash-root [data-source]')", timeout: 60000, settle: 1000, ignore: [/\/favicon\.ico$/, /\/_api\/mcp\/call$/] });
      const layer = "document.querySelector('[data-comment-layer]')?.shadowRoot";
      assert.ok(await page.waitFor(`${layer}?.querySelector('[data-comment-pin]')`, 10000), 'the thread has no pin');
      await page.evaluate(`${layer}.querySelector('[data-comment-pin]').click()`);
      assert.ok(await page.waitFor(`${layer}?.querySelector('[data-comment-card]')`, 5000), 'the pin opened no card');
      const tags = `[...${layer}.querySelectorAll('[data-sent-to-agent]')].map(t => t.textContent)`;
      assert.deepEqual(await page.evaluate(tags), ['@Agent'], 'only the message sent to the agent leads with its tag');
      await page.evaluate(`${layer}.querySelector('[data-comment-card] button[aria-label="Close"]').click()`);
      assert.ok(await page.waitFor(`!${layer}?.querySelector('[data-comment-card]')`, 5000), 'the card did not close');

      // All comments: "Add comment" opens a composer in the panel.
      const button = "document.querySelector('[data-comments-button]')?.shadowRoot";
      await page.evaluate(`${button}.querySelector('button[aria-label="More comment options"]').click()`);
      const showAll = `[...(${button}?.querySelectorAll('[role=menuitem]') ?? [])].find(el => el.textContent.includes('Show all comments'))`;
      assert.ok(await page.waitFor(showAll, 5000), 'the comments menu has no Show all comments');
      await page.evaluate(`${showAll}.click()`);
      // The closing menu hands the focus back to its button: let it, before the composer takes it.
      await page.waitFor(`${button}?.activeElement?.matches('[aria-label="More comment options"]')`, 2000);
      const panelRoot = "document.querySelector('[data-comments-panel-layer]')?.shadowRoot";
      const panel = `${panelRoot}?.querySelector('[data-comments-panel]')`;
      assert.ok(await page.waitFor(`${panel}?.querySelector('[data-comments-compose]')`, 5000), 'the panel has no Add comment');
      await page.evaluate(`${panel}.querySelector('[data-comments-compose]').click()`);
      const box = `${panel}?.querySelector('textarea[aria-label="Add a comment"]')`;
      assert.ok(await page.waitFor(`${box} && ${panelRoot}.activeElement === ${box}`, 5000), 'the composer did not open with the focus in it');
      // Escape closes the composer, not the panel.
      await page.press('Escape');
      assert.ok(await page.waitFor(`!${box} && ${panel}?.querySelector('[data-comments-compose]')`, 2000), 'Escape did not close the composer alone');
      await page.evaluate(`${panel}.querySelector('[data-comments-compose]').click()`);
      assert.ok(await page.waitFor(`${box} && ${panelRoot}.activeElement === ${box}`, 5000), 'the composer did not open again');

      // The @ list works here too, drawn over the panel.
      await page.type('@bo');
      const list = `${panelRoot}?.querySelector('[role=listbox][aria-label="Mention suggestions"]')`;
      assert.ok(await page.waitFor(list, 5000), 'typing @ opened no list');
      assert.ok(await page.evaluate(`${list}.closest('[data-layer-portal]') !== null`), 'the list is not in the layer portal');
      await page.press('Enter');
      assert.ok(await page.waitFor(`${box}.value === '@Bob '`, 2000), `the pick: ${await page.evaluate(`${box}.value`)}`);
      await page.type('the whole page is too busy');
      await page.press('Enter');

      const made = () => JSON.parse(fs.readFileSync(file, 'utf8')).threads.find((t) => t.id !== 'c_totals');
      assert.ok(await until(() => made()?.messages[0]?.text === '@Bob the whole page is too busy', 10000), 'the comment was not saved');
      const thread = made();
      assert.equal(thread.anchor, '');
      assert.equal(thread.label, 'Whole artifact');
      // On the whole dashboard: the page's file, named as the dashboard with its title, at the page's width now.
      assert.equal(thread.location.file, 'files/index.html');
      assert.equal(thread.location.selector, undefined);
      assert.deepEqual(thread.location.target, { id: 'files/index.html', kind: 'dashboard', label: 'Sales and signups' });
      assert.equal(thread.location.space.kind, 'dashboard');
      assert.equal(thread.location.space.at.file, 'files/index.html');
      assert.deepEqual(thread.messages[0].to, ['Bob']);

      // Its row says what it is on; its card opens beside the panel; it has no pin.
      assert.ok(await page.waitFor(`${panel}?.querySelector('[data-comment-whole-artifact]')?.textContent.includes('Whole artifact')`, 5000), 'the row does not say Whole artifact');
      const card = `${panelRoot}?.querySelector('[data-comments-whole-card] [data-comment-card]')`;
      assert.ok(await page.waitFor(`${card}?.textContent.includes('the whole page is too busy')`, 5000), 'the new thread opened no card');
      const beside = await page.evaluate(`(() => {
        const c = ${card}.getBoundingClientRect(), p = ${panel}.getBoundingClientRect();
        return { left: c.right <= p.left, top: Math.abs(c.top - p.top) < 2 };
      })()`);
      assert.deepEqual(beside, { left: true, top: true });
      assert.equal(await page.evaluate(`${layer}?.querySelectorAll('[data-comment-pin]').length ?? 0`), 1, 'the whole-dashboard thread has a pin');
      assert.deepEqual(page.problems, []);
    } finally {
      await page?.close();
      await whole.run(['stop']).catch(() => {});
    }
  });

  it('offers no pencil on a dashboard whose files have no page', T, async () => {
    const { dir } = install(typePath(TYPE), 'data-pageless-type');
    const pageless = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('data-pageless-state'), 'state'), OPEN_ARTIFACTS_USER: 'E2E' });
    const root = path.join(tmpDir('data-pageless'), 'dashboard');
    let page;
    try {
      const load = await run(path.join(fixtures, 'data', 'load.mjs'), [pageless.script, root], { env: pageless.env() });
      assert.equal(load.code, 0, `the fixture did not load: ${load.stderr}`);
      fs.rmSync(docPath(root, 'files/index.html'));
      const opened = await pageless.json(['open', root, '--json']);
      page = await browser.load(opened.url, { ready: "document.querySelector('.dash-empty')", settle: 1000, ignore: [/\/favicon\.ico$/] });
      assert.equal(await page.evaluate(`Boolean(document.querySelector('[data-dash-pencil]'))`), false, 'a dashboard with no page offers the pencil');
    } finally {
      await page?.close();
      await pageless.run(['stop']).catch(() => {});
    }
  });

  it('locks Edit file from the moment Save is pressed, while a slow loader reads the new text', T, async () => {
    const { dir } = install(typePath(TYPE), 'data-slow-loader-type');
    const slow = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('data-slow-loader-state'), 'state'), OPEN_ARTIFACTS_USER: 'E2E' });
    const root = path.join(tmpDir('data-slow-loader'), 'dashboard');
    let page;
    try {
      const src = path.join(tmpDir('data-slow-loader-src'), 'notes.txt');
      fs.writeFileSync(src, 'first\nsecond\n');
      const up = await slow.run(['upload', root, src, '--name', 'notes.txt']);
      assert.equal(up.code, 0, up.stderr);
      const url = up.stdout.trim().split('\t')[0];
      writeDoc(root, 'dash/meta', { title: 'Slow loader', lang: 'en' });
      writeDoc(root, 'datasets/notes', { title: 'Notes', source: { kind: 'file', url, name: 'notes.txt', format: 'text' }, updated: { at: '2026-11-01T00:00:00Z', by: 'e2e' } });
      writeDoc(root, 'files/index.html', { text: '<main><h1>Notes</h1><p data-draw="n" data-source="notes">—</p></main>\n<script src="app.js"></script>\n' });
      writeDoc(root, 'files/app.js', {
        text: "dash.loader('notes', { description: 'One row per line, after 2 s.', fn: async ({ answer }) => { await new Promise(r => setTimeout(r, 2000)); return String(answer).split('\\n').filter(Boolean).map(line => ({ line })); } });\ndash.draw('n', el => { const d = dash.data('notes'); el.textContent = d.status === 'ok' ? d.data.length + ' lines' : d.status; });\n",
      });
      const opened = await slow.json(['open', root, '--json']);
      page = await browser.load(opened.url, { ready: "document.querySelector('[data-dash-sources] button')", timeout: 60000, settle: 500, ignore: [/\/favicon\.ico$/] });
      assert.ok(await page.waitFor(announced('Data updated'), 15000), 'the file loaded without a completion announcement');
      const button = label => `[...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent.trim()) === ${JSON.stringify(label)})`;

      // Sources, the notes row, its File section and the pencil.
      await page.evaluate(`document.querySelector('[data-dash-sources] button').click()`);
      assert.ok(await page.waitFor(`document.querySelector('[data-source-row]')`, 10000), 'the Sources list shows no notes');
      await page.evaluate(`document.querySelector('[data-source-row]').click()`);
      assert.ok(await page.waitFor(button('File'), 10000), 'the source has no File section');
      await page.evaluate(`${button('File')}.click()`);
      assert.ok(await page.waitFor(`document.querySelector('[data-edit-file="notes"]')`, 10000), 'the file offers no pencil');
      await page.evaluate(`document.querySelector('[data-edit-file="notes"]').click()`);
      const field = `document.querySelector('[role="dialog"] textarea')`;
      assert.ok(await page.waitFor(`${field}?.value.includes('second')`, 10000), 'Edit file shows no text');
      await page.evaluate(`${field}.focus(); ${field}.setSelectionRange(${field}.value.length, ${field}.value.length)`);
      await page.type('third');

      // Save: while the loader reads the new text, Save, Test and the text are locked and the dialog says Saving….
      const save = `[...document.querySelectorAll('[role="dialog"] button[type="submit"]')].find(b => b.textContent.trim() === 'Save')`;
      await page.evaluate(`${save}.click()`);
      const locked = await page.evaluate(
        `JSON.stringify({ save: ${save}?.disabled, test: ${button('Test')}?.disabled, text: ${field}?.readOnly, status: document.querySelector('[role="dialog"] [role="status"]')?.textContent })`,
      );
      assert.deepEqual(JSON.parse(locked), { save: true, test: true, text: true, status: 'Saving…' }, 'Edit file is not locked while the loader runs');
      await page.evaluate(`${field}.focus()`);
      await page.type('fourth');
      assert.equal(await page.evaluate(`${field}.value`), 'first\nsecond\nthird', 'text typed while saving went into the field');

      // The dialog closes on the text Save was pressed with, written once.
      assert.ok(await page.waitFor(`!document.querySelector('[role="dialog"] textarea')`, 15000), 'Edit file did not close after saving');
      assert.ok(await until(() => readDoc(root, 'datasets/notes').source.url !== url, 10000), 'the file was not saved');
      const saved = readDoc(root, 'datasets/notes').source.url;
      const blob = fs.readdirSync(path.join(root, '_blobs')).find(name => name.startsWith(saved.split('/').at(-1)));
      assert.equal(fs.readFileSync(path.join(root, '_blobs', blob), 'utf8'), 'first\nsecond\nthird');
      assert.deepEqual(page.problems, []);
    } finally {
      await page?.close();
      await slow.run(['stop']).catch(() => {});
    }
  });

  it('lets the owner share a connector’s access from Sources, so a viewer’s page loads its query', T, async () => {
    // A viewer's page has no connectors: its live query stays unavailable until the owner picks Your access for the
    // sales connector. Then the owner's computer runs the approved query for the viewer, and the page shows its rows.
    const { createTypeServer, ConnectorsHost } = await import('../packages/type-server/src/index.ts');
    const home = tmpDir('data-shared-home');
    const connectors = writeTestConnectors(path.join(home, 'connectors'));
    const host = new ConnectorsHost({ file: connectors });
    const server = createTypeServer({
      secret: 'data-shared', idleMs: 0, assetsDir: path.join(typePath(TYPE), 'scripts'), viewerName: 'Ada Lovelace',
      lanAddresses: () => [], isLocal: req => !req.headers['x-test-guest'], connectors: host,
    });
    const rowsShown = `(window.__orders ?? null)`;
    const shown = async page => (await page.evaluateAll(rowsShown)).find(value => value !== null) ?? null;
    let owner;
    let guest;
    try {
      const root = path.join(tmpDir('data-shared'), 'dashboard');
      writeDoc(root, 'dash/meta', { title: 'Shared' });
      writeDoc(root, 'dash/params', { region: 'North' });
      writeDoc(root, 'datasets/orders', {
        title: 'North orders',
        source: {
          kind: 'call', connector: 'sales', tool: 'run_sql',
          args: { query: "select * from orders where region = '{{region}}' or region = '{{region}}'" },
          langs: { query: 'sql' },
          rules: { region: { type: 'string', description: 'Choose an area', enum: ['North', 'South'] } },
        },
      });
      writeDoc(root, 'datasets/old', {
        title: 'Old report',
        source: { kind: 'call', connector: 'sales', tool: 'retired_report', args: {} },
      });
      writeDoc(root, 'files/index.html', { text: '<main><h1>Orders</h1><p id="orders" data-source="orders">\u2014</p><p data-source="old"></p></main>\n<script src="app.js"></script>\n' });
      writeDoc(root, 'files/app.js', {
        text: `dash.onData(() => {
  const orders = dash.data('orders');
  const old = dash.data('old');
  window.__oldReport = old.status === 'loading' ? null : old;
  window.__orders = orders.status === 'ok' ? String(orders.rows.length) : orders.status;
  document.getElementById('orders').textContent = window.__orders;
});
`,
      });
      await server.listen();
      const opened = await server.open({ root, type: TYPE, title: 'Shared' });
      const invited = await fetch(new URL('/__open-artifacts/share', opened.url), {
        method: 'POST',
        headers: { authorization: 'Bearer data-shared', 'content-type': 'application/json' },
        body: JSON.stringify({ id: opened.id, lan: true }),
      });
      assert.equal(invited.status, 200);
      const { links } = await invited.json();

      guest = await browser.load('about:blank');
      await guest.cdp('Network.setExtraHTTPHeaders', { headers: { 'x-test-guest': '1' } });
      await guest.cdp('Page.navigate', { url: new URL(new URL(links.viewer.url).pathname, opened.url).href });
      assert.ok(await guest.waitFor("document.querySelector('input[name=name]')", 5000));
      await guest.evaluate(`document.querySelector('[name=name]').value = 'Vic'; document.querySelector('form').requestSubmit()`);
      assert.ok(await until(async () => { const value = await shown(guest); return value !== null && value !== 'loading' && value; }, 30000), 'the viewer’s page never read its source');
      assert.notEqual(await shown(guest), '4', 'the viewer’s page loaded the query with no shared access');

      owner = await browser.load(opened.url, { ready: "document.querySelector('[data-dash-sources] button')", timeout: 60000, settle: 500, ignore: [/\/favicon\.ico$/] });
      assert.ok(await until(async () => (await shown(owner)) === '4', 30000), 'the owner’s page did not load the query');
      await owner.evaluate(`document.querySelector('[data-dash-sources] button').click()`);
      const trigger = `document.querySelector('[data-run-as="sales"]')`;
      assert.ok(await owner.waitFor(trigger, 10000), 'the sales group has no Load data using');
      assert.equal(await owner.evaluate(`${trigger}.textContent.trim()`), 'Each viewer');
      assert.equal(await owner.evaluate(`${trigger}.getAttribute('aria-label')`), 'sales: Load data using Their access');
      await clickOn(owner, `document.querySelector('[aria-label="About sources"]')`);
      const sharing = `[...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent.includes('Live sharing'))`;
      await clickOn(owner, sharing, 'Live sharing');
      assert.ok(await owner.waitFor(`document.querySelector('[role="dialog"]')?.innerText.includes('filter values')`, 5000));
      await owner.press('Escape');
      assert.ok(await owner.waitFor(`!document.querySelector('[role="dialog"]')`, 5000));
      await clickOn(owner, trigger);
      assert.ok(await owner.waitFor(`document.querySelector('[role="menu"]')?.innerText.includes('full results')`, 5000));
      const choice = label => `[...document.querySelectorAll('[role="menuitemradio"]')].find(item => item.textContent.startsWith('${label}'))`;
      const yours = choice('Your access');
      const theirs = choice('Their access');
      assert.equal(await owner.evaluate(`${theirs}.getAttribute('aria-checked')`), 'true');
      assert.ok(await owner.evaluate(`${yours}.innerText.includes('your connector access')`));
      await clickOn(owner, yours, 'Your access');
      assert.ok(await owner.waitFor(`document.querySelector('[data-share-line]')?.textContent === 'You\u2019re sharing access to 2 queries.'`, 15000), 'the owner\u2019s page does not say it shares');
      const mark = () => (fs.existsSync(docPath(root, 'dash/settings')) ? readDoc(root, 'dash/settings').shared?.sales : undefined);
      assert.ok(await until(mark, 15000), 'the share was not saved in dash/settings');
      assert.deepEqual({ ...mark(), at: 0 }, { id: 'owner', name: 'Ada Lovelace', at: 0 });
      // The owner's page loads the query through the share as well.
      assert.ok(await until(async () => (await shown(owner)) === '4', 30000), `the owner’s page shows ${await shown(owner)}`);
      // Repeated blanks have one entry showing the current value. Only the editor reveals the entire rule.
      const north = `document.querySelector('[data-source-row][aria-label^="North orders"]')`;
      const panel = `document.querySelector('section[aria-label="Sources"]')`;
      await clickOn(owner, north);
      const query = `[...${panel}.querySelectorAll('button')].find(b => b.textContent.startsWith('Query') && b.textContent.includes('1 parameter'))`;
      assert.ok(await owner.waitFor(query, 5000));
      await clickOn(owner, query);
      const parameter = `${panel}.querySelector('[data-filter-name="region"]')`;
      assert.ok(await owner.waitFor(`${parameter}?.innerText.includes('Choose an area')`, 5000), 'no filter description');
      assert.match(await owner.evaluate(`${parameter}.innerText`), /North/);
      assert.equal(await owner.evaluate(`${panel}.querySelectorAll('[data-filter-name]').length`), 1);
      assert.match(await owner.evaluate(`${panel}.innerText`), /Viewers can change these values/);
      await owner.evaluate(`${parameter}.focus()`);
      assert.ok(await owner.waitFor(`${panel}.querySelectorAll('[data-filter-ref="region"][data-active]').length === 2`, 3000));
      await clickOn(owner, `document.querySelector('[aria-label="Edit North orders"]')`);
      const dialog = `document.querySelector('[role="dialog"]')`;
      const rules = `[...${dialog}.querySelectorAll('button')].find(b => b.textContent === 'Show rules')`;
      assert.ok(await owner.waitFor(`${dialog} && ${rules}`, 5000));
      await clickOn(owner, rules);
      assert.ok(await owner.waitFor(`${dialog}.innerText.includes('South') && ${dialog}.innerText.includes('Hide rules')`, 3000));
      await owner.press('Escape');
      assert.ok(await owner.waitFor(`!${dialog}`, 5000));
      await clickOn(owner, `document.querySelector('[aria-label="Back to Sources"]')`);
      // The approval stays beside the connectors, out of the dashboard's folder.
      assert.ok(fs.existsSync(path.join(path.dirname(connectors), 'connector-shares.json')));
      assert.equal(fs.readdirSync(root, { recursive: true }).some(name => String(name).includes('connector-shares')), false);

      // The viewer's page hears the share and loads the query with the owner's access.
      // A page in a tab behind another draws nothing new, so the viewer's comes to the front.
      await guest.cdp('Page.bringToFront');
      assert.ok(await until(async () => (await shown(guest)) === '4', 30000), `the viewer’s page shows ${await shown(guest)}`);

      // A reader may choose another allowed value without changing the owner's filter or the template.
      await guest.evaluateAll("typeof dash === 'object' && typeof window.__orders === 'string' && dash.setParams({ region: 'South' })");
      assert.ok(await until(async () => (await guest.evaluateAll("typeof dash === 'object' && dash.data('orders')?.rows?.[0]?.region")).includes('South'), 10000));
      assert.ok((await owner.evaluateAll("typeof dash === 'object' && dash.data('orders')?.rows?.[0]?.region")).includes('North'));

      // The owner can fix the missing tool. The guest sees the reason to wait, without the server's diagnostic.
      const report = async page => (await page.evaluateAll('window.__oldReport ?? null')).find(Boolean);
      for (const who of [owner, guest]) {
        const expected = who === guest ? 'Paused until Ada Lovelace updates the query.' : 'Ask the agent to update the query.';
        assert.ok(await until(async () => (await report(who))?.message?.includes(expected), 10000), JSON.stringify(await report(who)));
        const old = await report(who);
        assert.equal(old.status, who === guest ? 'declined' : 'error');
        assert.doesNotMatch(JSON.stringify(old), /retired_report|unknown tool/i);
        if (who === guest) await guest.evaluate(`document.querySelector('[data-dash-sources] button').click()`);
        const oldRow = `[...document.querySelectorAll('[data-source-row]')].find(b => b.textContent.includes('Old report'))`;
        assert.ok(await who.waitFor(oldRow, 5000));
        await who.evaluate(`${oldRow}.click()`);
        assert.ok(await who.waitFor(`document.querySelector('section[aria-label="Sources"]')?.innerText.includes(${JSON.stringify(expected)})`, 5000));
      }

      // Changing the query in the file cannot extend an existing approval, even while its previous answer is cached.
      const before = mark().at;
      const data = readDoc(root, 'datasets/orders');
      data.source.args = { query: 'select * from orders' };
      const change = await fetch(new URL('_api/db/write', opened.url), {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ client: 'other-editor', writes: [{ op: 'set', path: 'datasets/orders', data }] }),
      });
      assert.equal(change.status, 200, await change.text());
      assert.ok(await until(async () => (await shown(guest)) === 'declined', 10000), `the guest sees ${await shown(guest)} before approval`);
      await owner.cdp('Page.bringToFront');
      await clickOn(owner, `document.querySelector('[aria-label="Back to Sources"]')`);
      const approve = `document.querySelector('[data-source-group] [role="note"] button')`;
      assert.ok(await owner.waitFor(approve, 5000), 'the owner cannot approve a changed query');
      assert.equal(mark().at, before);
      await clickOn(owner, approve);
      assert.ok(await until(() => mark()?.at > before, 10000), 'approving the change did not save a new share');
      assert.ok(await until(async () => (await shown(owner)) === '16', 10000), `owner after approval: ${await shown(owner)}`);
      await guest.cdp('Page.bringToFront');
      assert.ok(await until(async () => (await shown(guest)) === '16', 10000), `guest after approval: ${await shown(guest)}`);
      await clickOn(guest, `document.querySelector('[aria-label="Back to Sources"]')`);
      await clickOn(guest, trigger);
      assert.ok(await guest.waitFor(`${choice('Ada Lovelace\u2019s access')}?.getAttribute('aria-checked') === 'true'`, 5000));
      assert.equal(await guest.evaluate(`${theirs}.getAttribute('aria-disabled')`), 'true');
      await guest.press('Escape');
      await owner.cdp('Page.bringToFront');
      await clickOn(owner, trigger);
      assert.ok(await owner.waitFor(`${yours}?.getAttribute('aria-checked') === 'true'`, 5000));
      await clickOn(owner, theirs, 'Their access');
      assert.ok(await until(() => !mark(), 10000), 'the menu did not revoke access');
      await guest.cdp('Page.bringToFront');
      assert.ok(await until(async () => (await shown(guest)) === 'declined', 15000), 'the stopped share left a result on the guest page');
      assert.ok((await guest.evaluateAll("typeof dash === 'object' && dash.data('orders').rows.length")).includes(0));
    } finally {
      await owner?.close();
      await guest?.close();
      await server.stop();
      await host.close();
    }
  });

  it('names its toast region, covers the window while the panel edge is dragged, and says when a retried load is in', T, async () => {
    const { dir } = install(typePath(TYPE), 'data-chrome-type');
    const chrome = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('data-chrome-state'), 'state'), OPEN_ARTIFACTS_USER: 'E2E' });
    const root = path.join(tmpDir('data-chrome'), 'dashboard');
    let page;
    try {
      const load = await run(path.join(fixtures, 'data', 'load.mjs'), [chrome.script, root], { env: chrome.env() });
      assert.equal(load.code, 0, `the fixture did not load: ${load.stderr}`);
      const opened = await chrome.json(['open', root, '--json']);
      const sources = "document.querySelector('[data-dash-sources] button')";
      page = await browser.load(opened.url, { ready: sources, timeout: 60000, settle: 500, ignore: [/\/favicon\.ico$/, /_api\/db\/list/, /ERR_BLOCKED_BY_CLIENT/] });
      assert.equal(await page.evaluate(`document.querySelector('[role="region"][aria-label="Notifications"]') !== null`), true, 'the toasts have no named region');

      // A drag on the panel's edge puts a see-through layer with the resize cursor over the window, and the release takes it away.
      await page.evaluate(`${sources}.click()`);
      assert.ok(await page.waitFor(`document.querySelector('.dash-panel-resizer')`, 10000), 'the Sources panel has no edge');
      const [x, y] = JSON.parse(await page.evaluate(`JSON.stringify((r => [r.x + r.width / 2, r.y + r.height / 2])(document.querySelector('.dash-panel-resizer').getBoundingClientRect()))`));
      const mouse = (type, at, buttons) => page.cdp('Input.dispatchMouseEvent', { type, x: at, y, button: 'left', buttons, clickCount: 1 });
      const cover = `(c => c && JSON.stringify({ cursor: getComputedStyle(c).cursor, hidden: c.getAttribute('aria-hidden') }))(document.querySelector('[data-drag-cover]'))`;
      await mouse('mouseMoved', x, 0);
      await mouse('mousePressed', x, 1);
      assert.equal(await page.evaluate(cover), null, 'the layer is up before the pointer moved');
      for (let n = 1; n <= 5; n++) await mouse('mouseMoved', x - n * 16, 1);
      assert.deepEqual(JSON.parse(await page.evaluate(cover)), { cursor: 'col-resize', hidden: 'true' });
      await mouse('mouseReleased', x - 80, 0);
      assert.equal(await page.evaluate(cover), null, 'the layer stayed up after the release');

      // The documents do not load: Retry, pressed once they can, says the content is in and leaves focus in it.
      await page.cdp('Network.setBlockedURLs', { urls: ['*/_api/db/list*'] });
      await page.evaluate('location.reload()');
      const retry = `[...document.querySelectorAll('button')].find(b => /^(The latest content failed to load|Showing (your|a) saved copy)/.test(b.textContent.trim()))`;
      assert.ok(await page.waitFor(retry, 30000), 'a load that failed offers no Retry');
      await page.cdp('Network.setBlockedURLs', { urls: [] });
      const [rx, ry] = JSON.parse(await page.evaluate(`JSON.stringify((r => [r.x + 4, r.y + r.height / 2])(${retry}.getBoundingClientRect()))`));
      await page.click(rx, ry);
      assert.ok(await page.waitFor(announced('The latest content loaded'), 15000), 'nothing said the content loaded');
      assert.equal(await page.evaluate(`Boolean(document.activeElement?.closest('[data-dash-content]'))`), true, 'focus did not land in the content');
    } finally {
      await page?.close();
      await chrome.run(['stop']).catch(() => {});
    }
  });
});

/**
 * Drawing on the dashboard in comment mode with the shared annotation tools, with real pointer and key events: the
 * toolbar and its keys, marks round a chart's bar and an arrow to it, undo and redo, moving and resizing, a label,
 * steps; the composer beside the marks; what is stored (marks in dashboard pixels naming the chart, its bar and the
 * table's rows, the filters and the tab in the space, the picture); numbered pins, marks shown again and following the
 * chart when the page above it grows and when the window narrows; the picture once the chart is gone; marks added to
 * a plain comment; leaving with marks; a picture that cannot be taken (a frame in the region, a refused encoding);
 * what the agent is sent; marks drawn scrolled and on a sharper screen. With OA_E2E_SHOTS set to a folder, it saves
 * screenshots there (`data-marks-*`).
 */
describe(`${TYPE} comment marks`, { skip: skip() || browserSkip }, () => {
  const TOOLS = `document.querySelector('[data-annotate-toolbar]')?.shadowRoot`;
  /** Everything matching a selector in the page, inside open shadow roots too. */
  const deep = sel => `((sel) => { const out = []; const walk = r => { for (const el of r.querySelectorAll('*')) { if (el.matches(sel)) out.push(el); if (el.shadowRoot) walk(el.shadowRoot); } }; walk(document); return out; })(${JSON.stringify(sel)})`;
  const named = (label, sel = 'button') => `${deep(sel)}.find(b => (b.getAttribute('aria-label') || b.textContent.trim()) === ${JSON.stringify(label)})`;
  const toolNames = `[...(${TOOLS}?.querySelectorAll('button') ?? [])].map(b => b.getAttribute('aria-label') || b.textContent.trim())`;
  // A shape tool shows on the Shapes button, which names it in its description.
  const toolPressed = `[...(${TOOLS}?.querySelectorAll('[data-annotate-tools] button[aria-pressed="true"]') ?? [])].map(b => (b.dataset.annotateMenu ? b.getAttribute('aria-description') : b.getAttribute('aria-label'))).join()`;
  const toolButton = label => `[...(${TOOLS}?.querySelectorAll('button') ?? [])].find(b => (b.getAttribute('aria-label') || b.textContent.trim()) === ${JSON.stringify(label)})`;
  const commenting = `document.documentElement.hasAttribute('data-dash-comment-layer')`;
  const composerField = `${deep('[data-comment-layer]')}.flatMap(l => [...(l.shadowRoot?.querySelectorAll('textarea') ?? [])]).find(t => t.closest('[data-comment-marks-line]') === null)`;
  const markButton = `${deep('[data-comment-mark]')}[0]?.textContent.trim()`;
  const scroller = `document.querySelector('[data-dash-content]')`;
  const shotsDir = screenshots().dir;
  let browser, serving, root, p, mac;

  before(async () => {
    browser = await launch();
    const { dir } = install(typePath(TYPE), 'data-marks');
    const folder = tmpDir('data-marks');
    serving = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(folder, 'state'), OPEN_ARTIFACTS_USER: 'Rider', HOME: folder });
    root = path.join(folder, 'counts');
    fs.cpSync(path.resolve(fixtures, '../../test-artifacts/data/crossings'), root, { recursive: true });
    const { url } = await serving.json(['open', root, '--json']);
    p = await browser.load(url + '#breakdown', { ready: "document.querySelector('#counts tbody')?.textContent.includes('468')" });
    await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    mac = await p.evaluate("navigator.platform.includes('Mac')");
    // A filter changed from the page's defaults: the marks' space says so.
    await p.evaluate(`dash.setParams({ season: 'winter' }); 1`);
    assert.ok(await p.waitFor(`dash.params().season === 'winter'`, 6000));
  });
  after(async () => {
    await p?.close();
    await serving?.run(['stop', root]).catch(() => {});
    await browser?.close();
    removeTmp();
  });

  const threads = () => {
    const file = path.join(root, 'comments.json');
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).threads : [];
  };
  const threadWith = text => threads().find(t => t.messages.some(m => m.text === text));
  /** A point of the page (px from the top-left corner of `#dash-root`) in the window, as it is scrolled now. */
  const onPage = (x, y) => p.evaluate(`(() => { const r = document.getElementById('dash-root').getBoundingClientRect(); return [r.left + ${x}, r.top + ${y}]; })()`);
  /** A window point on the page. */
  const toPage = ([x, y]) => p.evaluate(`(() => { const r = document.getElementById('dash-root').getBoundingClientRect(); return [${x} - r.left, ${y} - r.top]; })()`);
  /** An element's box on the page. */
  const boxOn = sel => p.evaluate(`(() => { const o = document.getElementById('dash-root').getBoundingClientRect(); const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height }; })()`);
  /**
   * Clicks an element where it rests: found again at each look (a pin or a card may be drawn again as the page takes an
   * edit), and in the same place on two looks 50 ms apart, within 4 s.
   */
  const click = async el => {
    const where = `(() => { const e = ${el}; if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`;
    const end = Date.now() + 4000;
    let at = await p.evaluate(where);
    for (;;) {
      if (Date.now() > end) break;
      await new Promise(resolve => setTimeout(resolve, 50));
      const now = await p.evaluate(where);
      if (now && at && now[0] === at[0] && now[1] === at[1]) break;
      at = now ?? at;
    }
    assert.ok(at && await p.evaluate(`!!(${el})`), `nothing to click: ${el.slice(0, 160)}`);
    await p.click(...at);
  };
  /** A pointer drag in small steps, as a mouse moves. */
  const drag = async (from, to) => {
    await p.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0], y: from[1] });
    await p.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: from[0], y: from[1], button: 'left', buttons: 1, clickCount: 1 });
    for (let n = 1; n <= 8; n++) await p.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0] + (to[0] - from[0]) * n / 8, y: from[1] + (to[1] - from[1]) * n / 8, button: 'left', buttons: 1 });
    await p.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to[0], y: to[1], button: 'left', buttons: 0, clickCount: 1 });
  };
  const dragOnPage = async (from, to) => drag(await onPage(...from), await onPage(...to));
  /** Whether a canvas of the marks (being drawn, or posted ones shown again) shows the mark red near a page point. */
  const inkAt = async (x, y) => {
    const [cx, cy] = await onPage(x, y);
    return p.evaluate(`(() => {
      for (const canvas of ${deep('canvas')}) {
        if (!canvas.closest('.dash-annotate-marks, [data-comment-marks]')) continue;
        const r = canvas.getBoundingClientRect();
        if (!r.width || ${cx} < r.left || ${cx} > r.right || ${cy} < r.top || ${cy} > r.bottom) continue;
        const fx = canvas.width / r.width, fy = canvas.height / r.height;
        const px = Math.round((${cx} - r.left) * fx), py = Math.round((${cy} - r.top) * fy), reach = Math.ceil(4 * fx);
        const d = canvas.getContext('2d').getImageData(Math.max(0, px - reach), Math.max(0, py - reach), reach * 2 + 1, reach * 2 + 1).data;
        for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128 && d[i] > 180 && d[i + 1] < 110 && d[i + 2] < 110) return true;
      }
      return false;
    })()`);
  };
  const key = (k, options) => p.press(k, options);
  const undo = () => key('z', { meta: mac, ctrl: !mac });
  const redo = () => key('z', { meta: mac, ctrl: !mac, shift: true });
  const near = (actual, expected, slack = 4) => assert.ok(Math.abs(actual - expected) <= slack, `${actual} is not within ${slack} of ${expected}`);
  const shot = async name => { if (shotsDir) await p.screenshot(path.join(shotsDir, `data-marks-${name}.png`)); };
  const dark = async (name, on = true) => {
    // The system's dark mode, which the editor and the page follow when no theme is pinned.
    await p.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
    await new Promise(resolve => setTimeout(resolve, 200));
    if (name) await shot(name);
  };
  /** Comment mode on with the Comments button, or off with the toolbar's Close. */
  const setComments = async on => {
    if ((await p.evaluate(commenting)) === on) return;
    if (on) await p.evaluate(`document.querySelector('[data-comments-button]').shadowRoot.querySelector('button[aria-label="Comments"]').click(); 1`);
    else await click(toolButton('Close'));
    if (!await p.waitFor(on ? `${commenting} && !!${TOOLS}` : `!${commenting}`, 5000)) {
      await shot('fail-comments-' + on);
      assert.fail(`comment mode did not turn ${on ? 'on' : 'off'}`);
    }
  };
  /**
   * Closes the open comment card and goes back to the comment tool. `n`: a thread just posted. The page opens its card
   * once the post's answer is back, a moment after `comments.json` has the thread (about 20 ms; under load the test
   * reads the file first): its card is waited for and closed, so it does not open over the next case's drawing.
   */
  const closeCard = async n => {
    const close = `${deep('button')}.find(b => b.getAttribute('aria-label') === 'Close' && b.getRootNode() !== ${TOOLS})`;
    if (n !== undefined && !await p.waitFor(`${deep('[data-comment-card]')}.some(card => /#${n}(?!\\d)/.test(card.textContent))`, 6000)) {
      await shot(`fail-card-${n}`);
      assert.fail(`the card of #${n} did not open after its post`);
    }
    if (await p.evaluate(`!!${close}`)) await click(close);
    assert.ok(await p.waitFor(`!${close}`, 3000), 'the card stayed open');
    await setComments(true);
    await click(toolButton('Comment'));
  };
  /**
   * Holds back the page's answer to each new comment for `ms` (0: no more), after the server has written it: the page
   * then hears of a post well after `comments.json` has it, as on a busy machine.
   */
  const lateAnswers = ms => p.evaluate(`(() => {
    window.__lateMs = ${ms};
    if (!window.__fetch) {
      window.__fetch = window.fetch;
      window.fetch = async function (input, init) {
        const answer = await window.__fetch.call(this, input, init);
        if (window.__lateMs > 0 && String(input?.url ?? input).includes('/_api/comments/create')) await new Promise(resolve => setTimeout(resolve, window.__lateMs));
        return answer;
      };
    }
    return 1;
  })()`);
  /** For a case that draws from the start: no card open, comment mode on with the comment tool, no marks left over. */
  const startDrawing = async () => {
    await closeCard();
    if (await p.evaluate(`(${toolButton('Write comment')})?.getAttribute('aria-disabled') === null`)) {
      await shot('fail-marks-left');
      assert.fail('marks from an earlier case are still drawn and not posted');
    }
  };
  const pin = n => `${deep('[data-comment-number]')}.find(el => el.getAttribute('data-comment-number') === '${n}')`;
  const picture = (message, folder = root) => readPng(fs.readFileSync(path.join(folder, '_comments', message.id, message.annotation.picture.file)));
  const writePage = async edit => {
    const doc = JSON.parse(fs.readFileSync(path.join(root, 'db/files/index.html.json'), 'utf8'));
    await serving.json(['write-db', root, JSON.stringify([{ op: 'set', path: 'files/index.html', data: { text: edit(doc.text) } }])]);
  };

  it('shows the toolbar in comment mode and takes the tool keys first', T, async () => {
    await setComments(true);
    const names = await p.evaluate(toolNames);
    for (const name of ['Comment', 'Pen', 'Shapes', 'Text', 'Close']) assert.ok(names.includes(name), `${name} missing from ${names}`);
    for (const name of ['Undo', 'Write comment']) assert.equal(names.includes(name), false, `${name} shows before anything is drawn`);
    assert.equal(await p.evaluate(toolPressed), 'Comment');
    await shot('toolbar-light');
    await dark('toolbar-dark');
    await dark(null, false);
    await key('p');
    assert.equal(await p.evaluate(toolPressed), 'Pen');
    await key('r');
    assert.equal(await p.evaluate(toolPressed), 'Rectangle');
    await key('a');
    assert.equal(await p.evaluate(toolPressed), 'Arrow');
    await click(toolButton('Shapes'));
    assert.ok(await p.waitFor(`${deep('[role="menuitemcheckbox"]')}.length > 2`, 3000), 'no shapes menu');
    await shot('shapes-menu-light');
    await key('Escape');
    assert.ok(await p.waitFor(`!${deep('[role="menu"]')}.some(menu => menu.getBoundingClientRect().height > 0)`, 3000), 'the shapes menu stayed open');
    // Focus stays on the toolbar (the menu gives it back to its button, whose tip may show): the keys act from there
    // as on the page.
    await key('v');
    assert.equal(await p.evaluate(toolPressed), 'Comment');
    // With nothing drawn, Escape ends comment mode (the first press, even with the button's tip open); the tab and the
    // filter are as they were.
    await key('Escape');
    assert.ok(await p.waitFor(`!${commenting}`, 4000), 'Escape left comment mode on');
    assert.equal(await p.evaluate(`document.getElementById('breakdown').hidden`), false);
    // A narrow window: the toolbar fits over the page.
    await p.cdp('Emulation.setDeviceMetricsOverride', { width: 420, height: 760, deviceScaleFactor: 1, mobile: false });
    try {
      await setComments(true);
      const fits = `(() => { const r = ${TOOLS}.querySelector('[data-annotate-tools]').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.top > innerHeight / 2; })()`;
      assert.ok(await p.waitFor(fits, 4000), 'the toolbar does not fit a narrow window');
      await shot('toolbar-narrow-light');
      await dark('toolbar-narrow-dark');
      await dark(null, false);
    } finally {
      await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    }
  });

  let bar, chart;
  it('draws a box round a bar and an arrow to it, and selects, undoes, moves and resizes them', T, async () => {
    await setComments(true);
    bar = await boxOn('#traffic svg g:nth-of-type(2) rect');
    chart = await boxOn('#traffic [data-source="bikes"]');
    await key('r');
    await dragOnPage([bar.x - 14, bar.y - 10], [bar.x + bar.w + 14, bar.y + bar.h + 10]);
    assert.equal(await p.evaluate(toolPressed), 'Comment', 'the tool goes back to pick with the box selected');
    const names = await p.evaluate(toolNames);
    for (const name of ['Undo', 'Redo', 'Clear all', 'Write comment']) assert.ok(names.includes(name), `${name} missing from ${names}`);
    assert.ok(await inkAt(bar.x - 14, bar.y + bar.h / 2), 'no box drawn');
    // The chart's tooltips and filters did not see the press: the tab and the filter are unchanged.
    assert.equal(await p.evaluate(`dash.params().season`), 'winter');
    await shot('mark-selected-light');
    await undo();
    assert.equal(await inkAt(bar.x - 14, bar.y + bar.h / 2), false, 'undo left the box');
    await redo();
    assert.ok(await inkAt(bar.x - 14, bar.y + bar.h / 2), 'redo did not bring the box back');
    // Select it by its top edge (a quarter along, clear of the handles), move it 10 left, then pull its bottom-right
    // corner 12 right.
    const edge = [bar.x - 14 + (bar.w + 28) / 4, bar.y - 10];
    await p.click(...await onPage(...edge));
    await dragOnPage(edge, [edge[0] - 10, edge[1]]);
    assert.ok(await inkAt(bar.x - 24, bar.y + bar.h / 2), 'the box did not move');
    assert.equal(await inkAt(bar.x - 14, bar.y + bar.h / 2), false, 'the box stayed');
    await dragOnPage([bar.x + bar.w + 4, bar.y + bar.h + 10], [bar.x + bar.w + 16, bar.y + bar.h + 10]);
    assert.ok(await inkAt(bar.x + bar.w + 16, bar.y + bar.h / 2), 'the box did not grow');
    await key('Escape');
    assert.ok(await p.evaluate(commenting), 'Escape with a selection left comment mode');
    await key('a');
    await dragOnPage([chart.x + chart.w + 60, chart.y - 30], [bar.x + bar.w + 20, bar.y]);
    assert.ok(await inkAt(chart.x + chart.w + 40, chart.y - 30 + (bar.y - chart.y + 30) * 0.2), 'no arrow');
  });

  it('types a label in white and stamps steps that number themselves again after a delete', T, async () => {
    await key('t');
    await p.click(...await onPage(chart.x + 20, chart.y + chart.h - 20));
    assert.ok(await p.waitFor(`${deep('[data-annotate-text-field]')}.length === 1`, 4000), 'no text field');
    await p.type('Too long');
    await shot('text-editor-light');
    await key('Enter', { meta: mac, ctrl: !mac });
    assert.ok(await p.waitFor(`${deep('[data-annotate-text-field]')}.length === 0`, 4000), 'the label was not committed');
    await click(toolButton('Shapes'));
    await click(`${deep('[role="menuitemcheckbox"]')}.find(item => item.textContent.includes('Step'))`);
    assert.equal(await p.evaluate(toolPressed), 'Step');
    const table = await boxOn('#counts table');
    await p.click(...await onPage(table.x - 20, table.y + 40));
    await p.click(...await onPage(table.x - 20, table.y + 80));
    await key('v');
    await p.click(...await onPage(table.x - 20, table.y + 40));
    await key('Delete');
    await shot('marks-every-kind-light');
    await dark('marks-every-kind-dark');
    await dark(null, false);
  });

  let first;
  it('posts the marks with the words, in dashboard pixels naming the chart, its bar and the filters', T, async () => {
    await click(toolButton('Write comment'));
    assert.ok(await p.waitFor(`${markButton} === 'Marks · 4'`, 4000), `Mark button: ${await p.evaluate(markButton)}`);
    const card = await p.evaluate(`(() => { const r = ${deep('[data-comment-card]')}[0]?.getBoundingClientRect(); return r && { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })()`);
    const [left, top] = await onPage(bar.x - 24, bar.y - 10);
    const [right, bottom] = await onPage(bar.x + bar.w + 16, bar.y + bar.h + 10);
    assert.ok(card && (card.left >= right || card.right <= left || card.top >= bottom || card.bottom <= top), `the composer covers the marks: ${JSON.stringify({ card, left, top, right, bottom })}`);
    await shot('composer-beside-marks-light');
    await p.type('Union looks too long');
    await key('Enter');
    assert.ok(await until(() => threadWith('Union looks too long'), 10000), 'not posted');
    first = threadWith('Union looks too long');
    const message = first.messages[0];
    const annotation = message.annotation;
    assert.ok(annotation, 'no annotation');
    const width = await p.evaluate(`Math.round(document.getElementById('dash-root').getBoundingClientRect().width)`);
    assert.equal(annotation.space.kind, 'dashboard');
    assert.equal(annotation.space.unit, 'px');
    assert.equal(annotation.space.width, width);
    assert.equal(annotation.space.at.file, 'files/index.html');
    assert.equal(annotation.space.at.tab, 'breakdown');
    assert.equal(annotation.space.at.filters, 'season=winter');
    assert.equal(annotation.space.height, undefined);
    assert.deepEqual(annotation.marks.map(m => m.kind), ['rect', 'arrow', 'text', 'step']);
    const [rect, arrow, text, step] = annotation.marks;
    const union = annotation.targets.findIndex(t => t.kind === 'point' && /bridge = Union/.test(t.label));
    assert.ok(union >= 0, JSON.stringify(annotation.targets));
    assert.match(annotation.targets[union].label, /^Bicycles per bridge · bridge = Union, bikes = 468/);
    assert.match(annotation.targets[union].id, /\[bridge=Union\]$/);
    assert.ok(rect.covers?.includes(union), JSON.stringify(rect));
    assert.ok(arrow.to !== undefined, JSON.stringify(arrow));
    near(rect.x1, bar.x - 24, 1);
    near(rect.y1, bar.y - 10, 1);
    near(rect.x2, bar.x + bar.w + 16, 1);
    assert.equal(text.text, 'Too long');
    assert.equal(step.value, '1');
    // Where the comment is, for the agent: marks on the chart and beside the table hang on the tab panel holding both,
    // named by its id in the page's file.
    assert.equal(first.location.file, 'files/index.html');
    assert.equal(first.location.target.kind, 'section', JSON.stringify(first.location));
    assert.equal(first.location.target.id, 'breakdown');
    assert.equal(first.location.target.label, 'Counts', 'the tab panel is not named by its tab');
    assert.equal(first.location.space.at.tab, 'breakdown');
    // The picture: the chart with the marks on it, within the limits; and its thumbnail.
    const folder = path.join(root, '_comments', message.id);
    const png = picture(message);
    assert.deepEqual([png.width, png.height], [annotation.picture.width, annotation.picture.height]);
    assert.ok(Math.max(png.width, png.height) <= 1600);
    const red = pixelsLike(png, [224, 49, 49]);
    assert.ok(red && red.n > 100, 'no marks in the picture');
    const orange = pixelsLike(png, [203, 113, 45], 30);
    assert.ok(orange && orange.n > 100, 'the Union bar is not in the picture');
    assert.ok(orange.x1 > red.x1 && orange.x2 < red.x2, `the bar is not inside the box in the picture: ${JSON.stringify({ orange, red })}`);
    assert.ok(pixelsLike(png, [38, 132, 122], 30)?.n > 100, 'the other bars are not in the picture');
    // The words as the page draws them: the chart's and the table's titles as heavy as a cell (the page sets them so),
    // lighter than the table's head; not the browser's bold for a heading.
    const scale = (orange.x2 - orange.x1 + 1) / bar.w;
    const inPicture = b => ({ x: orange.x1 + (b.x - bar.x) * scale, y: orange.y1 + (b.y - bar.y) * scale, w: b.w * scale, h: b.h * scale });
    const stroke = async sel => strokeIn(png, inPicture(await boxOn(sel)));
    const [title, head, cell] = [await stroke('#traffic h2'), await stroke('#counts th'), await stroke('#counts tbody td')];
    assert.ok(title < (head + cell) / 2, `the chart's title is drawn bold in the picture: strokes ${JSON.stringify({ title, head, cell })} px`);
    // The table's head starts at its left, as the page sets it (not the browser's centred head).
    const th = inPicture(await boxOn('#counts th'));
    let ink = -1;
    for (let col = Math.round(th.x); col < th.x + th.w && ink < 0; col++) {
      for (let row = Math.round(th.y); row < th.y + th.h; row++) if (png.pixel(col, row).slice(0, 3).reduce((a, b) => a + b) < 330) { ink = col; break; }
    }
    assert.ok(ink >= 0 && ink - th.x < 8 * scale, `the table's head does not start at its left in the picture: ink at ${ink}, cell from ${th.x}`);
    assert.equal(fs.readFileSync(path.join(folder, 'thumb.webp')).subarray(0, 4).toString(), 'RIFF');
    if (shotsDir) fs.copyFileSync(path.join(folder, annotation.picture.file), path.join(shotsDir, 'data-marks-stored-1.png'));
  });

  it('numbers the pins, shows the marks while their thread is open, and lists the comment with its thumbnail', T, async () => {
    assert.ok(await p.waitFor(`!!${pin(first.n)}`, 4000), 'no numbered pin');
    assert.ok(await p.waitFor(`${deep('[data-comment-card]')}.some(card => card.textContent.includes('#${first.n}'))`, 4000), `the card does not say #${first.n}`);
    await shot('card-with-marks-light');
    await closeCard();
    // A plain comment on the table: numbered next, with the table as its target.
    await p.click(...await onPage((await boxOn('#counts table')).x + 40, (await boxOn('#counts table')).y + 50));
    assert.ok(await p.waitFor(`!!${composerField}`, 4000), 'no composer on the table');
    await p.type('Plain words');
    await key('Enter');
    assert.ok(await until(() => threadWith('Plain words'), 10000), 'not posted');
    const plain = threadWith('Plain words');
    assert.equal(plain.n, first.n + 1);
    assert.equal(plain.messages[0].annotation, undefined);
    assert.ok(plain.location.target?.id, JSON.stringify(plain.location));
    assert.equal(plain.location.space.kind, 'dashboard');
    await closeCard(plain.n);
    assert.equal(await inkAt(bar.x - 24, bar.y + bar.h / 2), false, 'marks show with no thread open');
    await click(pin(first.n));
    assert.ok(await until(() => inkAt(bar.x - 24, bar.y + bar.h / 2), 4000), 'the open thread shows no marks');
    // Scrolled away and back, the marks stay on the bar.
    await p.evaluate(`${scroller}.scrollTop = 160; 1`);
    assert.ok(await until(() => inkAt(bar.x - 24, bar.y + bar.h / 2), 4000), 'the marks did not follow the scroll');
    await p.evaluate(`${scroller}.scrollTop = 0; 1`);
    await closeCard();
    // All comments: by number, with the thumbnail.
    const tools = `document.querySelector('[data-comments-button]')?.shadowRoot`;
    await p.evaluate(`${tools}.querySelector('button[aria-label="More comment options"]').click()`);
    const show = `[...(${tools}?.querySelectorAll('[role=menuitem]') ?? [])].find(el => el.textContent.includes('Show all comments'))`;
    assert.ok(await p.waitFor(show, 4000));
    await p.evaluate(`${show}.click()`);
    const panel = `document.querySelector('[data-comments-panel-layer]')?.shadowRoot`;
    assert.ok(await p.waitFor(`[...(${panel}?.querySelectorAll('[data-comment-number]') ?? [])].some(el => el.textContent.includes('#${first.n}'))`, 6000), 'the list has no numbers');
    assert.ok(await p.waitFor(`[...(${panel}?.querySelectorAll('[data-annotation-thumb] img') ?? [])].some(img => img.complete && img.naturalWidth > 0)`, 6000), 'no thumbnail in the list');
    await shot('list-thumbnails-light');
    await dark('list-thumbnails-dark');
    await dark(null, false);
    await p.evaluate(`[...${panel}.querySelectorAll('[data-comments-panel] button[aria-label="Close"]')].at(0)?.click(); 1`);
    assert.ok(await p.waitFor(`!${panel}?.querySelector('[data-comments-panel]')`, 4000), 'the list stayed open');
    await closeCard();
  });

  let boxThread;
  it('keeps marks round the chart with it when the page above grows and the window narrows, and shows the picture once it is gone', T, async () => {
    await setComments(true);
    await click(toolButton('Comment'));
    await key('r');
    await dragOnPage([chart.x - 6, chart.y - 6], [chart.x + chart.w + 6, chart.y + chart.h + 6]);
    await click(toolButton('Write comment'));
    assert.ok(await p.waitFor(`${markButton} === 'Marks · 1'`, 4000));
    await p.type('Round the chart');
    await key('Enter');
    assert.ok(await until(() => threadWith('Round the chart'), 10000), 'not posted');
    boxThread = threadWith('Round the chart');
    assert.equal(boxThread.location.target.kind, 'chart', JSON.stringify(boxThread.location));
    // Someone adds 200 px above the chart in the page's file while the thread is open: the marks go down with it.
    await writePage(text => text.replace('<article id="traffic"', '<p id="added" style="height:200px;margin:0">Added above</p><article id="traffic"'));
    assert.ok(await p.waitFor(`!!document.getElementById('added') && document.querySelector('#counts tbody')?.textContent.includes('468')`, 10000), 'the edit did not reach the page');
    const moved = await boxOn('#traffic [data-source="bikes"]');
    assert.ok(moved.y > chart.y + 150, `the chart did not move: ${moved.y}`);
    if (!await p.evaluate(`!!${deep('[data-comment-card]')}[0]`)) await click(pin(boxThread.n));
    assert.ok(await until(() => inkAt(moved.x - 6, moved.y + moved.h / 2), 4000), 'the marks did not follow the chart');
    assert.equal(await inkAt(chart.x - 6, chart.y + 4), false, 'the marks stayed where the chart was');
    // A narrow window reflows the page: the marks go with the chart, or the card shows the picture; never elsewhere.
    await p.cdp('Emulation.setDeviceMetricsOverride', { width: 560, height: 900, deviceScaleFactor: 1, mobile: false });
    try {
      await new Promise(resolve => setTimeout(resolve, 400));
      const narrow = await boxOn('#traffic [data-source="bikes"]');
      const follows = await until(() => inkAt(narrow.x - 4, narrow.y + narrow.h / 2), 3000);
      const pictured = await p.evaluate(`${deep('[data-annotation-picture] figcaption')}.length > 0`);
      assert.ok(follows || pictured, 'at a narrow width the marks neither follow the chart nor fall back to the picture');
      await shot('narrow-marks-light');
    } finally {
      await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    }
    await closeCard();
    // The chart taken out of the page: its pin opens a card with the picture as it was posted, and says so.
    await writePage(text => text.replace(/<div data-source="bikes">[\s\S]*?<\/div>/, ''));
    try {
      assert.ok(await p.waitFor(`!document.querySelector('#traffic [data-source="bikes"]')`, 10000), 'the chart is still on the page');
      await setComments(true);
      if (await p.evaluate(`!!${pin(boxThread.n)}`)) await click(pin(boxThread.n));
      else {
        // An orphaned thread has no pin on the page: All comments opens it.
        const tools = `document.querySelector('[data-comments-button]')?.shadowRoot`;
        await p.evaluate(`${tools}.querySelector('button[aria-label="More comment options"]').click()`);
        const show = `[...(${tools}?.querySelectorAll('[role=menuitem]') ?? [])].find(el => el.textContent.includes('Show all comments'))`;
        assert.ok(await p.waitFor(show, 4000));
        await p.evaluate(`${show}.click()`);
        const row = `[...(document.querySelector('[data-comments-panel-layer]')?.shadowRoot?.querySelectorAll('article') ?? [])].find(el => el.textContent.includes('Round the chart'))`;
        assert.ok(await p.waitFor(row, 6000), 'the thread is not in the list');
      }
      assert.ok(await p.waitFor(`${deep('[data-annotation-picture] img')}.length >= 1`, 6000), 'no picture for the thread whose chart is gone');
      assert.match(await p.evaluate(`${deep('[data-annotation-picture] figcaption')}[0]?.textContent ?? ''`), /changed/);
      await shot('fallback-picture-light');
      await key('Escape');
    } finally {
      const original = JSON.parse(fs.readFileSync(path.resolve(fixtures, '../../test-artifacts/data/crossings/db/files/index.html.json'), 'utf8')).text;
      await writePage(() => original);
    }
    assert.ok(await p.waitFor(`!document.getElementById('added') && !!document.querySelector('#traffic [data-source="bikes"] svg rect')`, 10000), 'the page did not come back');
    await setComments(true);
    await closeCard();
  });

  it('adds marks to a comment on the total and keeps the table as its place', T, async () => {
    const table = await boxOn('#counts table');
    await p.click(...await onPage(table.x + 40, table.y + 50));
    assert.ok(await p.waitFor(`${markButton} === 'Add marks'`, 4000), 'no Add marks button');
    await assertMarkInHeader({ run: expr => p.evaluate(expr), deep: deep });
    await click(named('Add marks'));
    await key('o');
    await dragOnPage([table.x - 16, table.y + 30], [table.x + table.w + 16, table.y + 110]);
    await click(toolButton('Write comment'));
    assert.ok(await p.waitFor(`${markButton} === 'Marks · 1'`, 4000));
    await p.type('About the table');
    await key('Enter');
    assert.ok(await until(() => threadWith('About the table'), 10000));
    const thread = threadWith('About the table');
    const [ellipse] = thread.messages[0].annotation.marks;
    assert.equal(ellipse.kind, 'ellipse');
    // The rows it rings, by the table's row key, labelled with their values.
    const rows = thread.messages[0].annotation.targets.filter(t => t.kind === 'row');
    assert.ok(rows.some(t => /\[bridge=Hawthorn\]$/.test(t.id) && /Morning survey · Hawthorn/.test(t.label)), JSON.stringify(thread.messages[0].annotation.targets));
    assert.ok(/counts|table/.test(thread.anchor), thread.anchor);
    await closeCard(thread.n);
  });

  it('asks before leaving with marks that are not posted, from Close and Escape', T, async () => {
    await key('r');
    await dragOnPage([chart.x + 20, chart.y + 20], [chart.x + 120, chart.y + 80]);
    const question = `${deep('[data-annotate-discard]')}[0]`;
    await click(toolButton('Close'));
    assert.ok(await p.waitFor(`!!${question}`, 4000), 'no question');
    await shot('discard-question-light');
    await click(named('Keep editing'));
    assert.ok(await p.waitFor(`!${question} && ${commenting}`, 4000));
    assert.ok(await inkAt(chart.x + 20, chart.y + 50), 'Keep editing lost the marks');
    await key('Escape');
    await key('Escape');
    if (!await p.waitFor(`!!${question}`, 4000)) {
      await shot('fail-escape');
      assert.fail(`Escape left with the marks: focus on ${await p.evaluate(`(() => { let el = document.activeElement; while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement; return el?.outerHTML.slice(0, 160); })()`)}`);
    }
    await click(named('Discard'));
    assert.ok(await p.waitFor(`!${commenting}`, 4000), 'Discard left comment mode on');
    await setComments(true);
    assert.equal((await p.evaluate(toolNames)).includes('Write comment'), false, 'the marks came back');
  });

  it('offers to try again or post without a picture when the picture cannot be taken', T, async () => {
    // A frame from another site in the region: it cannot be drawn, so the picture fails rather than show a hole.
    await p.evaluate(`(() => { const f = document.createElement('iframe'); f.id = 'elsewhere'; f.src = 'about:blank'; f.style.cssText = 'width:200px;height:60px;border:0;background:#888'; document.querySelector('#traffic').append(f); })(); 1`);
    const frame = await boxOn('#elsewhere');
    // From the chart down past the frame: the marks hang on the card holding both, which stays when the frame goes.
    await key('r');
    await dragOnPage([chart.x + 4, chart.y + 40], [frame.x + frame.w + 10, frame.y + frame.h + 6]);
    await click(toolButton('Write comment'));
    await p.type('Frame here');
    await key('Enter');
    if (!await p.waitFor(`!!${named('Try again')}`, 8000)) {
      await shot('fail-frame');
      assert.fail('no Try again for a frame');
    }
    assert.equal(threadWith('Frame here'), undefined, 'posted with a blank picture');
    assert.equal(await p.evaluate(`${deep('[data-comment-card]')}[0]?.textContent.includes('elsewhere')`), false, 'the marks hang on the frame');
    await shot('picture-failed-frame-light');
    await p.evaluate(`document.getElementById('elsewhere').remove(); 1`);
    if (!await p.waitFor(`!!${named('Try again')}`, 2000)) {
      await shot('fail-frame-removed');
      assert.fail(`Try again went with the frame: ${await p.evaluate(markButton)}`);
    }
    await click(named('Try again'));
    assert.ok(await until(() => threadWith('Frame here')?.messages[0].annotation?.picture, 10000), 'Try again did not post the picture');
    await closeCard(threadWith('Frame here').n);
    // A picture that never comes: Post without picture.
    const encode = 'HTMLCanvasElement.prototype';
    await p.evaluate(`${encode}.__toBlob = ${encode}.toBlob; ${encode}.toBlob = function () {}; 1`);
    try {
      await key('r');
      await dragOnPage([chart.x + 20, chart.y + 20], [chart.x + 120, chart.y + 80]);
      await click(toolButton('Write comment'));
      await p.type('Picture stuck');
      await key('Enter');
      assert.ok(await p.waitFor(`!!${named('Post without picture')}`, 10000), 'no Post without picture after the wait');
      await shot('picture-failed-light');
      // The page hears of this post 400 ms after the file has it: its card, opening then, is still closed before the
      // next case draws (before, the card opened over the chart and the next box landed on it).
      await lateAnswers(400);
      await click(named('Post without picture'));
      assert.ok(await until(() => threadWith('Picture stuck'), 10000));
      const stuck = threadWith('Picture stuck').messages[0];
      assert.equal(stuck.annotation?.marks.length, 1);
      assert.equal(stuck.annotation.picture, undefined);
      await closeCard(threadWith('Picture stuck').n);
    } finally {
      await lateAnswers(0);
      await p.evaluate(`${encode}.toBlob = ${encode}.__toBlob ?? ${encode}.toBlob; 1`);
    }
  });

  it('sends the agent the number, the chart, the filters, the marks naming the bar and the picture', { timeout: 60000 }, async () => {
    await startDrawing();
    const waiter = await serving.start(['wait', root, '--timeout', '60'], { firstLine: false });
    let posted;
    try {
      assert.ok(await until(() => fs.existsSync(path.join(root, '_agent', 'waiting')), 10000), 'the agent is not waiting');
      await key('r');
      await dragOnPage([bar.x - 14, bar.y - 10], [bar.x + bar.w + 14, bar.y + bar.h + 10]);
      await click(toolButton('Write comment'));
      // The box of the composer for a new comment (a card with no number), not a reply's in a thread's card.
      const box = `${deep('[role="checkbox"]')}.find(b => { const card = b.closest('[data-comment-card]'); return card && !/#\\d/.test(card.textContent); })`;
      if (!await p.waitFor(`!!${box}`, 6000)) {
        await shot('fail-send-composer');
        assert.fail(`no composer for a new comment with Send to Agent: cards ${await p.evaluate(`JSON.stringify(${deep('[data-comment-card]')}.map(card => card.textContent.slice(0, 60)))`)}`);
      }
      if ((await p.evaluate(`${box}.getAttribute('aria-checked')`)) !== 'true') await click(box);
      await p.type('Check this count');
      await key('Enter');
      const { code } = await Promise.race([waiter.exited, new Promise(resolve => setTimeout(() => resolve({ code: 'timeout' }), 20000))]);
      const text = waiter.stdout();
      if (code !== 0) await shot('fail-send');
      assert.equal(code, 0, text + waiter.stderr() + JSON.stringify(threadWith('Check this count') ?? null));
      const thread = threadWith('Check this count');
      posted = thread.n;
      assert.match(text, new RegExp(`Comment: #${thread.n}\\b`));
      assert.match(text, /Where: [^\n]*Bicycles per bridge[^\n]*tab breakdown[^\n]*filters season=winter/);
      assert.match(text, /Target box: x [\d.]+, y [\d.]+, w [\d.]+, h [\d.]+, in dashboard pixels/);
      assert.match(text, /Marks \(1\)[^\n]*\n {2}1\. [^\n]*box[^\n]*around[^\n]*bridge = Union/);
      const file = /Picture: (.+)/.exec(text)?.[1]?.trim();
      assert.ok(file && fs.existsSync(file), `no picture file: ${file}`);
      if (shotsDir) fs.copyFileSync(file, path.join(shotsDir, 'data-marks-stored-2.png'));
    } finally {
      waiter.child.kill();
    }
    await closeCard(posted);
  });

  for (const [ratio, scrolled] of [[1, 140], [2, 0], [2, 220]]) {
    it(`keeps a box drawn ${scrolled ? `scrolled ${scrolled} px` : 'unscrolled'} on a ${ratio}× screen where the pointer was, and its picture in line`, T, async () => {
      // 640 px tall: the dashboard scrolls 220 px and more (at 900 it scrolled 30 px at most).
      await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 640, deviceScaleFactor: ratio, mobile: false });
      try {
        assert.ok(await p.waitFor(`devicePixelRatio === ${ratio} && innerHeight === 640`, 3000), `the window is not at ${ratio}×, 640 px tall`);
        await startDrawing();
        // The page may lay out again at the new size: scrolled until it shows the scroll.
        assert.ok(await p.waitFor(`(${scroller}.scrollTop = ${scrolled}, Math.abs(${scroller}.scrollTop - ${scrolled}) < 1)`, 3000), `not scrolled to ${scrolled}: ${await p.evaluate(`JSON.stringify([${scroller}.scrollTop, ${scroller}.scrollHeight, ${scroller}.clientHeight])`)}`);
        await key('r');
        assert.ok(await p.waitFor(`${toolPressed} === 'Rectangle'`, 3000), `R took ${await p.evaluate(toolPressed)}, not the box`);
        // A press on a pin (an earlier case's thread) opens that thread rather than drawing: the box starts clear of them.
        const [from, to] = await clearDrag(p, [Math.round((await onPage(bar.x - 30, 0))[0]), 330], [Math.round((await onPage(bar.x + 200, 0))[0]), 430]);
        await drag(from, to);
        await drawnAt(p, deep('.dash-annotate-marks canvas'), ratio, async () => {
          await shot(`fail-no-box-${ratio}-${scrolled}`);
          return `tool ${await p.evaluate(toolPressed)}, cards ${await p.evaluate(`${deep('[data-comment-card]')}.length`)}, at the start ${await pressLandsOn(p, from)}`;
        });
        const [x1, y1] = await toPage(from);
        const [x2, y2] = await toPage(to);
        const rootBox = await p.evaluate(`JSON.stringify(document.getElementById('dash-root').getBoundingClientRect())`);
        // What shows of the dashboard, in page pixels: its scroller, less the Ask box's room (8 px above it).
        const view = await p.evaluate(`(() => {
          const o = document.getElementById('dash-root').getBoundingClientRect();
          const content = document.querySelector('[data-dash-content]');
          const r = content.getBoundingClientRect();
          const top = r.top + content.clientTop;
          const ask = document.querySelector('.dash-ask-box')?.getBoundingClientRect();
          const bottom = ask && ask.height > 0 ? Math.min(top + content.clientHeight, ask.top - 8) : top + content.clientHeight;
          return { x: r.left + content.clientLeft - o.left, y: top - o.top, w: content.clientWidth, h: bottom - top };
        })()`);
        await click(toolButton('Write comment'));
        const words = `Drawn at ${ratio} ${scrolled}`;
        await p.type(words);
        await key('Enter');
        assert.ok(await until(() => threadWith(words), 10000), 'not posted');
        const posted = threadWith(words);
        const message = posted.messages[0];
        const [rect] = message.annotation.marks;
        assert.ok(Math.abs(rect.x1 - x1) <= 1 && Math.abs(rect.y1 - y1) <= 1, `drawn from ${[x1, y1]}, stored ${[rect.x1, rect.y1]}; root ${rootBox}, ${JSON.stringify(from)}`);
        near(rect.x2, x2, 1);
        near(rect.y2, y2, 1);
        const png = picture(message);
        assert.ok(Math.max(png.width, png.height) <= 1600, `picture ${png.width}×${png.height}`);
        const half = rect.width / 2;
        const frame = message.annotation.frame;
        // What was in view, and the marks with 80 px round them where they reach past it.
        const left = Math.min(view.x, Math.min(frame.x, rect.x1 - half) - 80);
        const top = Math.min(view.y, Math.min(frame.y, rect.y1 - half) - 80);
        const right = Math.max(view.x + view.w, Math.max(frame.x + frame.w, rect.x2 + half) + 80);
        const scale = png.width / (right - left);
        const red = pixelsLike(png, [224, 49, 49]);
        assert.ok(red, 'no marks in the picture');
        near(red.x1, (rect.x1 - half - left) * scale, 3);
        near(red.y1, (rect.y1 - half - top) * scale, 3);
        await closeCard(posted.n);
      } finally {
        await p.evaluate(`${scroller}.scrollTop = 0; 1`);
        await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      }
    });
  }

  // Enter with a shape tool puts the shape over the middle of the dashboard as it shows: the page's scroller less the
  // Ask box's room, not the window the layer spans (the toolbar above, the side panel beside).
  for (const [width, height, scrolled] of [[1280, 900, 260], [420, 520, 200]]) {
    it(`adds a box with Enter in the middle of the dashboard as it shows, ${width} px wide, scrolled ${scrolled} px`, T, async () => {
      await p.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      try {
        // The page lays out again at the new width a moment later: scrolled until it is.
        assert.ok(await p.waitFor(`(${scroller}.scrollTop = ${scrolled}, ${scroller}.scrollTop > 0)`, 3000), 'the page did not scroll');
        await setComments(true);
        await key('r');
        assert.equal(await p.evaluate(toolPressed), 'Rectangle');
        await p.evaluate(`${scroller}.focus(); 1`);
        await key('Enter');
        // The red box's edges on the canvas, in window pixels.
        const inkBox = `(() => {
          const canvas = ${deep('.dash-annotate-marks canvas')}[0];
          if (!canvas) return null;
          const r = canvas.getBoundingClientRect(), fx = canvas.width / r.width, fy = canvas.height / r.height;
          const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
          let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
          for (let i = 0; i < d.length; i += 4) {
            if (!(d[i + 3] > 128 && d[i] > 180 && d[i + 1] < 110 && d[i + 2] < 110)) continue;
            const x = (i / 4) % canvas.width, y = Math.floor(i / 4 / canvas.width);
            x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y);
          }
          return x2 < 0 ? null : { x: r.left + (x1 + x2) / 2 / fx, y: r.top + (y1 + y2) / 2 / fy };
        })()`;
        assert.ok(await p.waitFor(`!!${inkBox}`, 4000), 'Enter drew no box');
        const at = await p.evaluate(inkBox);
        const shows = await p.evaluate(`(() => {
          const c = ${scroller}, r = c.getBoundingClientRect(), ask = document.querySelector('.dash-ask-box')?.getBoundingClientRect();
          const top = r.top + c.clientTop, bottom = ask && ask.height > 0 ? Math.min(top + c.clientHeight, ask.top - 8) : top + c.clientHeight;
          return { x: r.left + c.clientLeft + c.clientWidth / 2, y: (top + bottom) / 2, window: [innerWidth / 2, innerHeight / 2] };
        })()`);
        assert.ok(Math.abs(at.x - shows.x) <= 4 && Math.abs(at.y - shows.y) <= 4, `the box is centred at ${JSON.stringify(at)}, the dashboard shows round ${JSON.stringify(shows)}`);
        await undo();
        assert.equal(await p.waitFor(`!${inkBox}`, 3000), true, 'undo left the box');
        await setComments(false);
      } finally {
        await p.evaluate(`${scroller}.scrollTop = 0; 1`);
        await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      }
    });
  }

  it('tells the Shell it offers marks, and opens comment mode with the pen when the Shell asks for it', T, async () => {
    const origin = new URL(await p.evaluate('location.href')).origin;
    const opened = await serving.json(['open', root, '--shell', origin, '--json']);
    // The server's own root stands in for the Shell's page, on the same origin, and keeps what the dashboard sends it.
    const host = await browser.load(origin + '/', { ready: 'document.readyState === "complete"', ignore: [/\/favicon\.ico$/] });
    try {
      await host.evaluate(`(() => {
        window.__messages = [];
        addEventListener('message', e => window.__messages.push(e.data));
        document.body.innerHTML = '';
        const f = document.createElement('iframe');
        f.src = ${JSON.stringify(opened.url)};
        f.style.cssText = 'border:0;width:1200px;height:800px';
        document.body.append(f);
      })()`);
      const report = `(window.__messages.filter(m => m?.openArtifacts === 'chrome_report' && m.report?.comments).at(-1)?.report.comments ?? {})`;
      assert.ok(await host.waitFor(`${report}.available === true`, 30000), `the dashboard reported no comments: ${JSON.stringify(await host.evaluate(report))}`);
      assert.equal(await host.evaluate(`${report}.annotate`), true, 'the dashboard did not say it offers marks');
      // As the Shell's "Mark…" does: comment mode on, the pen in hand.
      await host.evaluate(`document.querySelector('iframe').contentWindow.postMessage({ openArtifacts: 'chrome_cmd', cmd: 'comments_mode', on: true, tool: 'pen' }, location.origin)`);
      const frame = `document.querySelector('iframe').contentDocument`;
      const pressed = `[...(${frame}.querySelector('[data-annotate-toolbar]')?.shadowRoot?.querySelectorAll('[data-annotate-tools] button[aria-pressed="true"]') ?? [])].map(b => b.getAttribute('aria-label')).join()`;
      assert.ok(await host.waitFor(`${frame}.documentElement.hasAttribute('data-dash-comment-layer') && ${pressed} === 'Pen'`, 6000), `comment mode with the pen did not open: ${await host.evaluate(pressed)}`);
      assert.ok(await host.waitFor(`${report}.on === true`, 4000), 'the dashboard did not report comment mode on');
    } finally {
      await host.close();
    }
  });

  it('numbers seeded threads by people and the agent, open, resolved, with news and two on one chart', T, async () => {
    await setComments(false);
    const chartAnchor = first.anchor;
    const tableAnchor = threadWith('Plain words').anchor;
    const at = '2026-12-01T10:00:00.000Z';
    const space = first.messages[0].annotation.space;
    const thread = (n, anchor, author, extra = {}, marked = true) => {
      const id = `m_seed${n}`;
      if (marked) {
        fs.mkdirSync(path.join(root, '_comments', id), { recursive: true });
        fs.copyFileSync(path.join(root, '_comments', first.messages[0].id, 'marked.png'), path.join(root, '_comments', id, 'marked.png'));
        fs.copyFileSync(path.join(root, '_comments', first.messages[0].id, 'thumb.webp'), path.join(root, '_comments', id, 'thumb.webp'));
      }
      return {
        id: `c_seed${n}`, n, anchor, label: anchor === chartAnchor ? first.label : 'Table', location: { file: 'files/index.html', selector: anchor }, status: 'open', createdAt: at, updatedAt: at,
        messages: [{ id, author, text: `Thread ${n}`, at, ...(marked ? { annotation: { ...first.messages[0].annotation, space, capturedAt: at } } : {}) }],
        ...extra,
      };
    };
    const seeded = [
      thread(7, chartAnchor, { kind: 'user', name: 'Rider' }),
      thread(42, chartAnchor, { kind: 'agent', name: 'Agent' }, { status: 'resolved' }),
      thread(128, chartAnchor, { kind: 'user', name: 'Ada' }, { updatedAt: '2026-12-02T10:00:00.000Z' }),
      thread(1024, tableAnchor, { kind: 'user', name: 'Grace' }, {}, false),
    ];
    const before = JSON.parse(fs.readFileSync(path.join(root, 'comments.json'), 'utf8'));
    fs.writeFileSync(path.join(root, 'comments.json'), JSON.stringify({ version: 1, next: 1025, threads: seeded }));
    try {
      await p.evaluate('location.reload()');
      assert.ok(await p.waitFor("document.querySelector('#counts tbody')?.textContent.includes('468')", 15000));
      const numbers = `${deep('[data-comment-number]')}.map(el => el.getAttribute('data-comment-number')).filter(Boolean)`;
      assert.ok(await p.waitFor(`['7', '128', '1024'].every(n => ${numbers}.includes(n))`, 8000), `pins: ${await p.evaluate(numbers)}`);
      await shot('numbered-pins-light');
      await dark('numbered-pins-dark');
      await dark(null, false);
    } finally {
      fs.writeFileSync(path.join(root, 'comments.json'), JSON.stringify(before));
    }
  });

  it('ends with the page as it was and no problems in it', T, async () => {
    const original = JSON.parse(fs.readFileSync(path.resolve(fixtures, '../../test-artifacts/data/crossings/db/files/index.html.json'), 'utf8')).text;
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'db/files/index.html.json'), 'utf8')).text, original);
    assert.deepEqual(p.problems, []);
  });
  it('reaches the annotation tools, Write comment and the comment field with the keyboard, and goes back', T, async () => {
    await setComments(true);
    const doc = 'document';
    const seen = await walkAnnotateKeys(p, { doc, frame: null, artifact: `${doc}.querySelector('[data-dash-content]')` });
    if (process.env.E2E_ANNOTATE_KEYS) console.log('annotate keys', JSON.stringify(seen));
  });
});

/** A PNG's size and pixels (8-bit RGB or RGBA, not interlaced, as a canvas encodes it). */
function readPng(bytes) {
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'not a PNG');
  let at = 8, width = 0, height = 0, channels = 0;
  const data = [];
  while (at < bytes.length) {
    const length = bytes.readUInt32BE(at);
    const kind = bytes.toString('latin1', at + 4, at + 8);
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (kind === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      assert.equal(body[8], 8, 'bit depth');
      assert.equal(body[12], 0, 'interlaced');
      channels = { 2: 3, 6: 4 }[body[9]];
      assert.ok(channels, `colour type ${body[9]}`);
    } else if (kind === 'IDAT') data.push(body);
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const value = raw[y * (stride + 1) + 1 + x];
      const a = x >= channels ? out[y * stride + x - channels] : 0;
      const b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= channels && y > 0 ? out[(y - 1) * stride + x - channels] : 0;
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      out[y * stride + x] = (value + [0, a, b, (a + b) >> 1, paeth][filter]) & 255;
    }
  }
  return { width, height, pixel: (x, y) => [...out.subarray(y * stride + x * channels, y * stride + x * channels + 3)] };
}

/** The box of the pixels in a PNG close to a colour (null when there are none). */
/** The mean width (px) of the dark strokes across the rows of a box of a picture: thicker for bold text. */
function strokeIn(png, { x, y, w, h }) {
  let runs = 0, dark = 0;
  for (let row = Math.max(0, Math.round(y)); row < Math.min(png.height, Math.round(y + h)); row++) {
    let run = 0;
    for (let col = Math.max(0, Math.round(x)); col <= Math.min(png.width, Math.round(x + w)); col++) {
      const [r, g, b] = col < png.width ? png.pixel(col, row) : [255, 255, 255];
      if (r + g + b < 330) run++;
      else if (run > 0) {
        runs++;
        dark += run;
        run = 0;
      }
    }
  }
  return runs ? dark / runs : 0;
}

function pixelsLike(png, [r, g, b], within = 40) {
  let box = null;
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const [pr, pg, pb] = png.pixel(x, y);
      if (Math.abs(pr - r) + Math.abs(pg - g) + Math.abs(pb - b) > within) continue;
      box = box ? { x1: Math.min(box.x1, x), y1: Math.min(box.y1, y), x2: Math.max(box.x2, x), y2: Math.max(box.y2, y), n: box.n + 1 } : { x1: x, y1: y, x2: x, y2: y, n: 1 };
    }
  }
  return box;
}
