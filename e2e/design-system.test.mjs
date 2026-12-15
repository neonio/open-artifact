// End-to-end tests of the design-system type: the shared main path (lib/editor.mjs), plus what only a design
// system has: `generate`, uploads into an asset group, `list`, the Welcome page of an empty system, and files dropped
// on an asset group.
//
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { inflateSync } from 'node:zlib';
import { launch, screenshots } from './lib/browser.mjs';
import { cli } from './lib/cli.mjs';
import { buttonNamed, clickOn, editorSuite, serverRecord, startWait, textIn, typeInto } from './lib/editor.mjs';
import { png, until } from './lib/http.mjs';
import { browserOff, copyFixture, install, removeTmp, skipFor, tmpDir, typePath } from './lib/target.mjs';
import { assertMarkInHeader, clearDrag, drawnAt, pressLandsOn } from './lib/annotate-drawing.mjs';
import { walkAnnotateKeys } from './lib/annotate-keys.mjs';

const T = { timeout: 90000 };
const README = 'project/README.md';
// Preview frames have their own empty documents. Absence of a control must be
// checked in the actual editor or those frames would satisfy it immediately.
const inEditor = (page, expression, ms) => until(() => page.evaluate(`!!document.querySelector('.ds-pages') && Boolean(${expression})`), ms);
const typeInBook = (page, text) => page.evaluate(`(() => {
  const editor = document.querySelector('[contenteditable=true][aria-label="README.md"]');
  editor.focus();
  const range = document.createRange();
  range.selectNodeContents(editor.querySelector('p')); range.collapse(false);
  const selection = getSelection();
  selection.removeAllRanges(); selection.addRange(range);
  document.execCommand('insertText', false, ${JSON.stringify(text)});
})()`);

const indexOf = root => JSON.parse(fs.readFileSync(path.join(root, 'project', 'design-system.json'), 'utf8'));

editorSuite({
  type: 'design-system',
  make: (ctx, root) => copyFixture('design-system', root),
  broken: (ctx, root) => {
    copyFixture('design-system', root);
    const file = path.join(root, 'project', 'design-system.json');
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), namespace: 'Smoke System' }));
  },
  pageText: 'Smoke System',
  save: { file: README, edit: text => `${text}\nSaved by the page.\n` },
  diskEdit: {
    apply: ctx => fs.appendFileSync(path.join(ctx.root, README), '\nEdited on disk, shown on the overview.\n'),
    text: 'Edited on disk, shown on the overview.',
  },

  offline(ctx) {
    it('check refuses a namespace that is no JavaScript name, and design-system.json that is no JSON', T, async () => {
      const bad = path.join(tmpDir('ds-namespace'), 'artifact');
      ctx.spec.broken(ctx, bad);
      const out = await ctx.cli.run(['check', bad, '--json']);
      assert.equal(out.code, 1);
      assert.ok(out.json.findings.some(f => f.level === 'error' && /namespace/i.test(f.message)), out.stdout);
      fs.writeFileSync(path.join(bad, 'project', 'design-system.json'), '{ not json');
      const json = await ctx.cli.run(['check', bad]);
      assert.equal(json.code, 1, json.stdout);
    });

    it('generate writes the generated files, then finds them up to date', T, async () => {
      const root = path.join(tmpDir('ds-generate'), 'artifact');
      copyFixture('design-system', root);
      const first = await ctx.cli.run(['generate', root]);
      assert.equal(first.code, 0, first.stderr);
      assert.match(first.stdout, /^wrote {3}project\/tokens\.css$/m, first.stdout);
      assert.ok(fs.existsSync(path.join(root, 'project', 'tokens.css')));
      const again = await ctx.cli.run(['generate', root]);
      assert.equal(again.code, 0);
      assert.equal(again.stdout.trim(), 'Generated files are up to date.');
    });

    it('upload --group prints the record for an asset group, which the index then takes', T, async () => {
      const root = path.join(tmpDir('ds-upload'), 'artifact');
      copyFixture('design-system', root);
      const file = path.join(tmpDir('ds-upload-src'), 'Mark.png');
      fs.writeFileSync(file, png([9, 8, 7]));
      const out = await ctx.cli.json(['upload', root, file, '--group', 'Logos']);
      assert.equal(out.record.name, 'Mark.png');
      assert.match(out.url, /^\/_blob\/[0-9a-f]{32}$/);
      assert.equal(out.record.type, 'image/png');
      assert.deepEqual(out.indexPath.slice(0, 3), ['assetGroups', 'Logos', 'files']);
      assert.equal(out.shownAs, 'assets/Logos/Mark.png');
      assert.ok(fs.readdirSync(path.join(root, '_blobs')).some(f => f.startsWith(out.record.blob)), 'nothing under _blobs/');
      // As `next` says, the agent writes the record into the index.
      const index = indexOf(root);
      index.assetGroups.Logos.files[out.indexPath[3]] = out.record;
      index.assetGroups.Logos.order.push(out.record.name);
      fs.writeFileSync(path.join(root, 'project', 'design-system.json'), JSON.stringify(index, null, 2));
      const check = await ctx.cli.run(['check', root]);
      assert.equal(check.code, 0, check.stdout);
      const noGroup = await ctx.cli.run(['upload', root, file]);
      assert.notEqual(noGroup.code, 0);
      assert.match(noGroup.stderr + noGroup.stdout, /MISSING_GROUP/);
      const slash = await ctx.cli.run(['upload', root, file, '--group', 'a/b']);
      assert.equal(slash.code, 1, slash.stdout);
    });

    it('list finds the design system', T, async () => {
      const found = await ctx.cli.json(['list', path.dirname(ctx.root)]);
      assert.equal(found.systems.length, 1, JSON.stringify(found));
      assert.equal(found.systems[0].namespace, 'SmokeSystem');
      assert.equal(found.systems[0].root, ctx.root);
    });
  },

  online(ctx) {
    it('keeps saved mail bytes and type in the project and in older versions', T, async () => {
      const name = 'project/assets/Inbox/Brief.MSG';
      const bytes = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 1, 2, 3]);
      const { url, root } = await ctx.openNew('saved-mail', (ctx, root) => {
        ctx.spec.make(ctx, root);
        fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
        fs.writeFileSync(path.join(root, name), bytes);
      });
      const verify = async (route) => {
        const res = await fetch(new URL(route, url));
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('content-type'), 'application/vnd.ms-outlook');
        assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes);
      };
      await verify(name);
      const { versions } = await (await fetch(new URL('_api/history', url))).json();
      fs.appendFileSync(path.join(root, name), Buffer.from([4]));
      await verify(`_api/history/file?n=${versions[0].n}&path=${encodeURIComponent(name)}`);
    });

    it('recognizes an unnamed saved message in current and versioned reads', T, async () => {
      const name = 'project/brief';
      const bytes = Buffer.alloc(1024);
      Buffer.from('d0cf11e0a1b11ae1', 'hex').copy(bytes);
      bytes.set([3, 0, 254, 255, 9, 0], 26);
      bytes[512 + 66] = 5;
      Buffer.from('0b0d020000000000c000000000000046', 'hex').copy(bytes, 512 + 80);
      const { url, root } = await ctx.openNew('mail-kind', (ctx, root) => {
        ctx.spec.make(ctx, root);
        fs.writeFileSync(path.join(root, name), bytes);
      });
      const { versions } = await (await fetch(new URL('_api/history', url))).json();
      for (const route of [name, `_api/file?path=${encodeURIComponent(name)}`,
        `_api/history/file?n=${versions[0].n}&path=${encodeURIComponent(name)}`]) {
        const response = await fetch(new URL(route, url));
        assert.equal(response.headers.get('content-type'), 'application/vnd.ms-outlook');
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
      }
      bytes[512 + 80] = 0;
      fs.writeFileSync(path.join(root, name), bytes);
      const other = await fetch(new URL(name, url));
      assert.equal(other.headers.get('content-type'), 'application/octet-stream');
    });

    it('the host and CLI agree on encoded groups and imported blobs resolve by logical path', T, async () => {
      const { root, url } = await ctx.openNew('unicode');
      const { secret } = serverRecord(ctx);
      const file = path.join(tmpDir('ds-unicode'), '标记 1.png');
      const bytes = png([4, 6, 8]);
      fs.writeFileSync(file, bytes);
      const group = '品牌 A';
      const groupKey = '~e5~93~81~e7~89~8c~20A';
      const cli = await ctx.cli.json(['upload', root, file, '--group', group]);
      assert.equal(cli.indexPath[1], groupKey);
      const action = await fetch(new URL('/__open-artifacts/actions/upload', url), {
        method: 'POST', headers: { authorization: 'Bearer ' + secret, 'content-type': 'application/json' },
        body: JSON.stringify({ root, args: { group, file } }),
      });
      assert.equal(action.status, 200);
      const { upload } = await action.json();
      assert.deepEqual(upload.indexPath, cli.indexPath);
      assert.deepEqual(upload.record, cli.record);
      const index = indexOf(root);
      index.assetGroups[groupKey] = { name: group, files: { [cli.indexPath[3]]: cli.record } };
      fs.writeFileSync(path.join(root, 'project/design-system.json'), JSON.stringify(index));
      fs.renameSync(path.join(root, '_blobs'), path.join(root, 'project/_blobs'));
      const logical = new URL('project/assets/' + encodeURIComponent(group) + '/' + encodeURIComponent(cli.record.name), url);
      for (const target of [logical, new URL(cli.url, url)]) {
        const response = await fetch(target);
        assert.equal(response.status, 200, target.href);
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
      }
      fs.mkdirSync(path.join(root, 'project/assets', group), { recursive: true });
      const replacement = png([6, 8, 1]);
      fs.writeFileSync(path.join(root, 'project/assets', group, cli.record.name), replacement);
      assert.deepEqual(Buffer.from(await (await fetch(logical)).arrayBuffer()), replacement);
    });
  },

  chrome(ctx) {
    async function prepareExport(t) {
      const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
      const workspace = tmpDir('ds-cancel');
      const root = path.join(workspace, 'book');
      copyFixture('design-system', root);
      fs.writeFileSync(path.join(root, 'project', '.draft'), 'do not export');
      const previous = process.env.OPEN_ARTIFACTS_HOME;
      process.env.OPEN_ARTIFACTS_HOME = path.join(workspace, 'daemon');
      t.after(() => {
        if (previous === undefined) delete process.env.OPEN_ARTIFACTS_HOME;
        else process.env.OPEN_ARTIFACTS_HOME = previous;
      });
      const daemon = await startDaemon({ port: 0, quiet: true, builtinTypesDir: ctx.work });
      const browser = await ctx.browser();
      let page;
      t.after(async () => {
        await page?.close();
        await browser.dropDownloads();
        daemon.close();
      });
      const artifact = await daemon.tools.call('Artifact', { action: 'adopt', folder: root, type_url: 'open-artifacts://type/design-system' }, { harness: 'cli', session: null, workspace });
      page = await browser.load(artifact.view_url, { ready: "document.querySelector('.ds-pages')" });
      const downloads = tmpDir('ds-archive');
      await browser.downloadsTo(downloads);
      const pick = async () => {
        await clickOn(page, buttonNamed('Share'));
        await clickOn(page, buttonNamed('Export'));
        await clickOn(page, "document.querySelector('[data-export-row]')");
      };
      await page.evaluate(`document.addEventListener('click', event => {
        const link = event.target.closest?.('a[download]');
        if (link) (window.exportAttempts ??= []).push(link.download);
      }, true)`);
      return { pick, page, downloads };
    }

    it('cancels an in-progress design system archive and reports omissions on the next export', T, async (t) => {
      const { pick, page, downloads } = await prepareExport(t);
      // Hold the response body after the real permission and size checks.
      await page.evaluate(`(() => {
        const get = window.fetch;
        window.fetch = async (...args) => {
          const result = await get(...args);
          if (args[1]?.method === 'HEAD' || !result.headers.get('Content-Type')?.includes('application/zip')) return result;
          window.fetch = get;
          window.heldArchive = true;
          return new Response(new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array([80, 75]));
              args[1].signal.addEventListener('abort', () => {
                window.cancelledArchive = true;
                controller.error(new DOMException('cancelled', 'AbortError'));
              });
            }
          }), { headers: result.headers });
        };
      })()`);
      await pick();
      assert.ok(await page.waitFor('!!window.heldArchive', 4000));
      await clickOn(page, buttonNamed('Cancel export'));
      assert.ok(await page.waitFor('!!window.cancelledArchive', 3000));
      assert.ok(await page.waitFor(textIn('Export cancelled'), 3000));
      // Chrome can put unrelated temporary downloads in a shared profile.
      assert.deepEqual(await page.evaluate('window.exportAttempts ?? []'), []);
      assert.deepEqual(fs.readdirSync(downloads).filter(name => /\.zip(?:\.crdownload)?$/i.test(name)), []);
      await pick();
      assert.ok(await page.waitFor(textIn('Project items left out'), 5000));
      const file = () => fs.readdirSync(downloads).find((name) => name.endsWith('.zip'));
      assert.ok(await until(file, 7000));
      const zip = fs.readFileSync(path.join(downloads, file()));
      assert.ok(zip.includes(Buffer.from('project/README.md')));
      assert.equal(zip.includes(Buffer.from('project/.draft')), false);
      assert.equal(await page.evaluate(textIn('.draft')), false, 'the message exposed a hidden path');
      assert.deepEqual(await page.evaluate('window.exportAttempts'), [file()]);
    });

    it('keeps a policy refusal distinct from a failed or incomplete export and offers a retry', T, async (t) => {
      const { pick, page } = await prepareExport(t);
      await page.evaluate(`(() => {
        const real = window.fetch;
        window.fetch = async (...args) => {
          const request = args[1];
          if (request?.method === 'HEAD') {
            if (window.testReply === 'network') throw new Error('Offline during export');
            if (window.testReply === 'short') return real(...args);
            if (window.testReply === 403) window.policy = true;
            return new Response(null, { status: window.testReply });
          }
          if (window.policy && request?.signal) {
            window.policy = false;
            return Response.json({ message: 'Downloads disabled here' }, { status: 403 });
          }
          const answer = await real(...args);
          if (window.testReply === 'short' && answer.headers.get('content-type')?.includes('application/zip')) {
            return new Response('partial', { headers: answer.headers });
          }
          return answer;
        };
      })()`);
      for (const [status, message, danger] of [
        [403, 'Downloads disabled here', false], [413, 'over what a zip holds', false],
        [409, "can't be zipped", false], [500, 'HTTP 500', true],
        ['network', 'Offline during export', true], ['short', 'The ZIP is incomplete', true],
      ]) {
        await page.evaluate(`window.testReply = ${JSON.stringify(status)}`);
        await pick();
        const card = `[...document.querySelectorAll('[data-toast]')].find(el => el.textContent.includes(${JSON.stringify(message)}))`;
        assert.ok(await page.waitFor(`!!(${card})`, 4500), message);
        assert.equal(await page.evaluate(`!!(${card}).querySelector('.fill-danger')`), danger, message);
        await page.evaluate(`(${card}).querySelector('button')?.click()`);
        assert.deepEqual(await page.evaluate('window.exportAttempts ?? []'), []);
      }
    });

    it('the global shell shares, exports the project ZIP and anchors comments on tokens', T, async (t) => {
      const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
      const workspace = tmpDir('ds-frame');
      const root = path.join(workspace, 'system');
      copyFixture('design-system', root);
      const previous = process.env.OPEN_ARTIFACTS_HOME;
      process.env.OPEN_ARTIFACTS_HOME = path.join(workspace, 'daemon');
      t.after(() => {
        if (previous === undefined) delete process.env.OPEN_ARTIFACTS_HOME;
        else process.env.OPEN_ARTIFACTS_HOME = previous;
      });
      const daemon = await startDaemon({ port: 0, quiet: true, builtinTypesDir: ctx.work });
      const browser = await ctx.browser();
      let page;
      try {
        const artifact = await daemon.tools.call('Artifact', { action: 'adopt', folder: root, type_url: 'open-artifacts://type/design-system' }, { harness: 'cli', session: null, workspace });
        page = await browser.load(artifact.view_url, { ready: "document.querySelector('[data-comments-button]')" });
        const shellButton = "document.querySelector('[data-comments-button] button')";
        assert.ok(await page.evaluate(shellButton + ' !== null'), 'the shell owns the comment button');
        assert.ok(await page.waitFor("document.querySelector('.ds-pages')"));
        assert.ok(await page.waitFor(`${textIn('1 text style.')} && ${textIn('3 tokens in 2 themes.')} && ${textIn('0 files in 1 group.')}`), 'section counts match the fixture');
        const editorControls = await page.evaluateAll("document.querySelector('.ds-pages') ? document.querySelectorAll('header [data-comments-button], header button[aria-label=Share], [data-export-row], [data-comment-badge]').length : null");
        assert.deepEqual(editorControls.filter(value => value !== null), [0], 'the framed editor has no duplicate controls or new-thread badges in browse mode');
        await clickOn(page, buttonNamed('Share'));
        // The cards start closed: this network's is opened by its row.
        assert.ok(await page.waitFor("document.querySelector('[data-share-card-toggle=local]')"));
        await clickOn(page, "document.querySelector('[data-share-card-toggle=local]')");
        assert.ok(await page.waitFor("document.querySelector('[aria-label=\"General access\"]')"));
        await clickOn(page, buttonNamed('Export'));
        const downloadDir = tmpDir('ds-frame-zip');
        await browser.downloadsTo(downloadDir);
        await clickOn(page, "document.querySelector('[data-export-row]')");
        const zip = () => fs.readdirSync(downloadDir).find(f => f.endsWith('.zip'));
        assert.ok(await until(zip, 15000), 'the shell downloaded the project archive');
        const bytes = fs.readFileSync(path.join(downloadDir, zip()));
        assert.equal(bytes.readUInt32LE(0), 0x04034b50);
        assert.ok(bytes.includes(Buffer.from('project/design-system.json')));

        await clickOn(page, shellButton);
        assert.ok(await page.waitFor("document.querySelector('main[data-commenting]')"));
        await page.evaluateAll("document.querySelector('button[aria-label^=\"ink in light\"]')?.click()");
        const layer = "document.querySelector('[data-comment-layer]')?.shadowRoot";
        assert.ok(await page.waitFor(layer + "?.querySelector('[data-comment-card] textarea')"));
        assert.ok(!(await page.evaluateAll("!!document.querySelector('button[aria-label^=\"ink in light\"][aria-expanded=true]')")).includes(true), 'commenting on the swatch also opened its color picker');
        await page.type('Review this token');
        await page.press('Enter');
        const commentFile = path.join(root, 'comments.json');
        assert.ok(await until(() => fs.existsSync(commentFile) && fs.readFileSync(commentFile, 'utf8').includes('Review this token'), 10000));
        const { threads } = JSON.parse(fs.readFileSync(commentFile, 'utf8'));
        assert.deepEqual(JSON.parse(threads[0].anchor), { kind: 'token', family: 'color', name: 'ink' });
        await clickOn(page, shellButton);
        assert.ok(await page.waitFor("document.querySelector('[data-comments-dot]')"), 'the shell shows the new comment');
        assert.ok(await page.waitFor(`document.querySelector('.ds-pages') && !${layer}?.querySelector('[data-comment-card]')`), 'leaving comment mode closes the thread card');
        await clickOn(page, buttonNamed('More comment options'));
        await clickOn(page, "[...document.querySelectorAll('[role=menuitem]')].find(el => el.textContent.includes('Show all comments'))");
        assert.ok(await page.waitFor("document.querySelector('[data-comments-panel-layer]')?.shadowRoot?.querySelector('[data-comments-panel]')?.textContent.includes('Review this token')"));
        await page.close();
        const localized = new URL(artifact.view_url);
        localized.searchParams.set('lang', 'de');
        page = await browser.load(localized.href, { ready: "document.querySelector('[data-comments-button]')" });
        assert.ok(await page.waitFor(`document.documentElement.lang === 'de-DE' &&
          document.querySelector('[data-system-nav=colors]')?.textContent.trim() === 'Farben'`, 6000));
        assert.ok(await page.waitFor(textIn('Warm paper surfaces')));
        assert.deepEqual(page.problems, []);
      } finally {
        await page?.close();
        await browser.dropDownloads();
        daemon.close();
      }
    });

    // 2026-11-27: a comment begun on an item is set aside on its pin while one on the whole system is written.
    it('guests can copy token values but only a commenter can enter comment mode', T, async () => {
      const { createTypeServer } = await import('../packages/type-server/src/index.ts');
      const secret = crypto.randomUUID();
      const server = createTypeServer({
        assetsDir: path.join(ctx.typeDir, 'scripts'), idleMs: 0, secret,
        isLocal: (req) => req.headers['x-test-owner'] === 'yes', lanAddresses: () => [],
      });
      const root = tmpDir('ds-guests');
      copyFixture('design-system', root);
      const tokens = path.join(root, 'project/tokens.json');
      const before = fs.readFileSync(tokens);
      await server.listen(0, '127.0.0.1');
      try {
        const { id, url } = await server.open({ root, type: 'design-system' });
        const share = await fetch(new URL('/__open-artifacts/share', url), {
          method: 'POST',
          headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json', 'x-test-owner': 'yes' },
          body: JSON.stringify({ id, lan: true }),
        });
        assert.equal(share.status, 200);
        const { links } = await share.json();
        const name = 'document.querySelector("input[name=name]")';
        const mode = 'document.querySelector("main[data-commenting]")';
        for (const role of ['viewer', 'commenter']) {
          const link = new URL(new URL(links[role].url).pathname, url);
          const page = await (await ctx.browser()).load(link.href, { ready: name });
          try {
            await typeInto(page, name, role);
            await page.press('Enter');
            assert.ok(await page.waitFor(textIn('Warm paper surfaces')));
            assert.ok(await page.waitFor(textIn(role === 'viewer' ? 'You can view this design system' : 'You can view and comment')));
            assert.equal(await page.evaluate(`!!document.querySelector('[contenteditable=true], [data-system-tools] [aria-label="Undo or redo"]')`), false);
            await clickOn(page, 'document.querySelector("[data-system-nav=colors]")');
            await clickOn(page, buttonNamed('ink options'));
            const menu = 'document.querySelector("[role=menu]")';
            assert.ok(await page.waitFor(`${menu}?.innerText.includes('Copy value')`));
            assert.doesNotMatch(await page.evaluate(`${menu}.innerText`), /Rename|Delete/);
            await page.press('Escape');
            assert.ok(await inEditor(page, `!${menu}`));
            await page.press('c');
            if (role === 'commenter') assert.ok(await inEditor(page, mode));
            else assert.equal(await page.evaluate(`!!${mode}`), false);
            assert.deepEqual(page.problems, []);
          } finally {
            await page.close();
          }
        }
        assert.deepEqual(fs.readFileSync(tokens), before);
      } finally {
        await server.stop();
      }
    });

    it('writes a comment on the whole system from All comments, setting aside one begun on a token until its pin is pressed', T, async (t) => {
      const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
      const workspace = tmpDir('ds-whole');
      const root = path.join(workspace, 'system');
      copyFixture('design-system', root);
      const previous = process.env.OPEN_ARTIFACTS_HOME;
      process.env.OPEN_ARTIFACTS_HOME = path.join(workspace, 'daemon');
      t.after(() => {
        if (previous === undefined) delete process.env.OPEN_ARTIFACTS_HOME;
        else process.env.OPEN_ARTIFACTS_HOME = previous;
      });
      const daemon = await startDaemon({ port: 0, quiet: true, builtinTypesDir: ctx.work });
      const browser = await ctx.browser();
      let page;
      try {
        const artifact = await daemon.tools.call('Artifact', { action: 'adopt', folder: root, type_url: 'open-artifacts://type/design-system' }, { harness: 'cli', session: null, workspace });
        page = await browser.load(artifact.view_url, { ready: "document.querySelector('[data-comments-button]')" });
        const shellButton = "document.querySelector('[data-comments-button] button')";
        const inFrame = async (expression) => (await page.evaluateAll(`document.querySelector('.ds-pages') ? (${expression}) : undefined`)).find((value) => value !== undefined && value !== null);
        const itemLayer = "document.querySelector('[data-comment-layer]')?.shadowRoot";
        const panel = "document.querySelector('[data-comments-panel-layer]')?.shadowRoot?.querySelector('[data-comments-panel]')";
        const box = `${panel}?.querySelector('textarea[aria-label="Add a comment"]')`;
        const parked = `${itemLayer}?.querySelector('[data-comment-parked]')`;
        assert.ok(await page.waitFor("document.querySelector('.ds-pages')"));
        await clickOn(page, shellButton);
        assert.ok(await page.waitFor("document.querySelector('main[data-commenting]')"));
        await page.evaluateAll("document.querySelector('button[aria-label^=\"ink in light\"]')?.click()");
        assert.ok(await page.waitFor(itemLayer + "?.querySelector('[data-comment-card] textarea')"));
        await page.type('Darker ink');
        // The panel's composer opens with nothing refused; the words wait on the token's pin.
        await clickOn(page, buttonNamed('More comment options'));
        await clickOn(page, "[...document.querySelectorAll('[role=menuitem]')].find(el => el.textContent.includes('Show all comments'))");
        assert.ok(await page.waitFor(`${panel}?.querySelector('[data-comments-compose]')`, 5000), 'the panel has no Add comment');
        await page.evaluateAll(`${panel}?.querySelector('[data-comments-compose]')?.click()`);
        assert.ok(await page.waitFor(`${box} && ${box}.value === '' && ${parked} && !${itemLayer}?.querySelector('[data-comment-card] textarea')`, 5000), 'the comment on the token was not set aside');
        assert.equal(await inFrame(`${parked}.getAttribute('aria-label')`), 'Your draft comment');
        assert.ok(!(await page.evaluateAll(`!!${panel}?.querySelector('[data-comments-compose-refused]')`)).includes(true), 'the panel refused');
        await page.evaluateAll(`${box}?.focus()`);
        await page.type('The system reads well');
        await page.press('Enter');
        const commentFile = path.join(root, 'comments.json');
        const saved = () => fs.existsSync(commentFile) && JSON.parse(fs.readFileSync(commentFile, 'utf8')).threads.find((thread) => thread.messages.some((m) => m.text === 'The system reads well'));
        assert.ok(await until(saved, 10000), 'the comment on the whole system was not saved');
        assert.equal(saved().anchor, '{}');
        assert.equal(saved().label, 'Whole design system');
        assert.ok(await page.waitFor(`${panel}?.querySelector('[data-comment-whole-artifact]')?.textContent.includes('Whole artifact')`, 5000), 'the row does not say Whole artifact');
        // The pin takes the comment up again, with its words, beside the token.
        await page.evaluateAll(`${parked}?.click()`);
        assert.ok(await page.waitFor(`${itemLayer}?.querySelector('[data-comment-card] textarea')?.value === 'Darker ink' && !${parked}`, 5000), 'the comment set aside did not come back with its words');
        assert.deepEqual(page.problems, []);
      } finally {
        await page?.close();
        daemon.close();
      }
    });

    it('preserves custom token files through generate and the first editor save', T, async () => {
      const root = path.join(tmpDir('ds-authored'), 'artifact');
      copyFixture('design-system', root);
      const project = path.join(root, 'project');
      const manual = { 'tokens.css': ':root { --mine: green }\n', 'api/tokens.md': '# Our colors\n\nMint green.\n' };
      fs.mkdirSync(path.join(project, 'api'), { recursive: true });
      for (const [file, text] of Object.entries(manual)) fs.writeFileSync(path.join(project, file), text);
      const check = () => {
        for (const [file, text] of Object.entries(manual)) assert.equal(fs.readFileSync(path.join(project, file), 'utf8'), text);
      };
      const first = await ctx.cli.run(['generate', root]);
      assert.equal(first.code, 0, first.stderr);
      check();
      const manifest = path.join(project, 'manifest.json');
      fs.unlinkSync(manifest);
      const out = await ctx.cli.json(['open', root, '--json']);
      const page = await (await ctx.browser()).load(out.url, { ready: textIn('Warm paper surfaces') });
      try {
        assert.ok(await until(() => fs.existsSync(manifest), 10000));
        check();
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('the overview shows the README, and opening the page writes the generated files', T, async () => {
      const page = ctx.page();
      assert.ok(page, 'the page did not open');
      assert.ok(await page.waitFor(textIn('Warm paper surfaces, one terracotta accent.'), 10000), 'the overview does not show the README');
      for (const file of ['tokens.css', 'manifest.json']) {
        assert.ok(await until(() => fs.existsSync(path.join(ctx.root, 'project', file)), 10000), `opening the page did not write project/${file}`);
      }
    });

    it('an empty system offers to start from code, and that request reaches wait', T, async () => {
      const root = path.join(tmpDir('ds-empty'), 'Empty System');
      fs.mkdirSync(root);
      const out = await ctx.cli.json(['open', root, '--type', 'design-system', '--title', 'Empty System', '--json']);
      const w = await startWait(ctx, root, 60);
      const page = await (await ctx.browser()).load(out.url, { ready: textIn('Sync from GitHub'), settle: 800 });
      try {
        await clickOn(page, `[...document.querySelectorAll('button')].find(b => b.textContent.startsWith('Sync from GitHub'))`, 'Sync from GitHub');
        const { code, stdout } = await w.done;
        assert.equal(code, 0, stdout);
        assert.match(stdout, /GitHub repository/);
        assert.deepEqual(page.problems, []);
      } finally {
        w.child.kill('SIGTERM');
        await page.close();
      }
    });

    it('hands the connector route to the agent with its source-selection instructions', T, async () => {
      const root = path.join(tmpDir('ds-connectors'), 'Empty System');
      fs.mkdirSync(root);
      const out = await ctx.cli.json(['open', root, '--type', 'design-system', '--json']);
      const w = await startWait(ctx, root, 60);
      const page = await (await ctx.browser()).load(out.url, { ready: textIn('Build from connectors') });
      try {
        await clickOn(page, `[...document.querySelectorAll('button')].find(b => b.textContent.startsWith('Build from connectors'))`, 'Build from connectors');
        const { code, stdout } = await w.done;
        assert.equal(code, 0, stdout);
        assert.match(stdout, /which sources are available/);
        assert.deepEqual(page.problems, []);
      } finally {
        w.child.kill('SIGTERM');
        await page.close();
      }
    });

    it('keeps the brand book mounted while navigating and renders the selected preview theme', T, async () => {
      const { url } = await ctx.openNew('theme');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      try {
        await clickOn(page, `[...document.querySelectorAll('nav button')].find(b => b.textContent.startsWith('Components'))`, 'Components');
        assert.ok(await page.waitFor(`document.querySelector('iframe[title="Button preview"]')?.contentDocument?.documentElement.dataset.theme === 'light'`, 8000));
        await page.evaluate(`(() => {
          const select = document.querySelector('[aria-label="Component preview theme"]');
          select.value = 'dark';
          select.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        assert.ok(await page.waitFor(`document.querySelector('iframe[title="Button preview"]')?.contentDocument?.documentElement.dataset.theme === 'dark'`, 8000));
        assert.ok(await page.evaluate(textIn('Warm paper surfaces')));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('creates from selected brand files after the asset record is saved', T, async () => {
      const root = path.join(tmpDir('ds-intake'), 'Brand intake');
      fs.mkdirSync(root);
      const out = await ctx.cli.json(['open', root, '--type', 'design-system', '--json']);
      const w = await startWait(ctx, root, 60);
      const page = await (await ctx.browser()).load(out.url, { ready: textIn('Upload brand files') });
      try {
        await clickOn(page, `[...document.querySelectorAll('button')].find(b => b.textContent.startsWith('Upload brand files'))`, 'Upload brand files');
        await page.evaluate(`(() => {
          const dt = new DataTransfer();
          dt.items.add(new File([new Uint8Array(${JSON.stringify([...png([8, 6, 4])])})], 'mark.png', { type: 'image/png' }));
          document.querySelector('input[type=file]').files = dt.files;
          document.querySelector('input[type=file]').dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        assert.ok(await until(() => indexOf(root).assetGroups?.Other?.files?.['mark.png'], 10000), 'selecting a file should save it before the handoff');
        await clickOn(page, buttonNamed('Create design system'), 'Create design system');
        const { code, stdout } = await w.done;
        assert.equal(code, 0, stdout);
        assert.match(stdout, /uploaded brand files/);
        assert.equal(indexOf(root).assetGroups.Other.files['mark.png'].name, 'mark.png');
        // The page goes to where the files landed.
        assert.ok(await page.waitFor(`document.querySelector('nav [aria-current=page]')?.textContent.trim().startsWith('Assets')`, 5000), 'Create did not go to Assets');
        assert.deepEqual(page.problems, []);
      } finally {
        w.child.kill('SIGTERM');
        await page.close();
      }
    });

    it('shows a passage under its heading, and Enter scrolls to the paragraph across sections', T, async () => {
      const { root, url } = await ctx.openNew('passage');
      const text = Array.from({ length: 40 }, (_, i) => `## Panel ${i}\n\nIntroductory text for panel ${i}.`);
      text[30] += '\n\nUse the dotted **plum** [pattern](https://example.org/) on the front flap.';
      fs.writeFileSync(path.join(root, README), text.join('\n\n'));
      const page = await (await ctx.browser()).load(url, { ready: textIn('Panel 30') });
      try {
        await clickOn(page, `document.querySelector('nav [aria-current]')`);
        await page.evaluate(`document.querySelector('[data-search]').focus()`);
        await page.cdp('Input.insertText', { text: 'panel 30 plum pattern' });
        assert.ok(await page.waitFor(`Array.from(document.querySelectorAll('nav button')).some(b =>
          b.textContent.includes('Panel 30') && b.textContent.includes('plum pattern'))`, 2500), 'the result includes the heading and the visible text');
        await page.press('Enter');
        assert.ok(await page.waitFor(`(() => {
          const hit = Array.from(document.querySelectorAll('p')).find(p => p.textContent.includes('plum pattern'));
          const rect = hit?.getBoundingClientRect();
          return rect && rect.top > 0 && rect.bottom < innerHeight && !document.querySelector('[data-search]').value;
        })()`), 'the matching block is in view');
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('runs ordinary HTML previews and explains when a component needs a missing bundle', T, async () => {
      const { root, url } = await ctx.openNew('plain-preview');
      const card = path.join(root, 'project', 'components', 'Badge');
      fs.mkdirSync(card, { recursive: true });
      const preview = path.join(card, 'preview.html');
      fs.writeFileSync(preview, '<strong>Badge in plain HTML</strong>');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      try {
        await page.evaluate(`Array.from(document.querySelectorAll('nav button')).find(b => b.textContent.trim() === 'Components').click()`);
        assert.ok(await page.waitFor(`document.querySelector('iframe[title="Badge preview"]')?.contentDocument?.body?.innerText.includes('Badge in plain HTML')`));
        fs.writeFileSync(preview, '<brand-badge>Live badge</brand-badge>');
        assert.ok(await page.waitFor(`document.body.textContent.includes('components/bundle.js is missing')`, 6000));
        fs.writeFileSync(path.join(card, '..', 'bundle.js'), "customElements.define('brand-badge',class extends HTMLElement{connectedCallback(){this.innerText='Mounted badge'}})");
        assert.ok(await page.waitFor(`document.querySelector('iframe[title="Badge preview"]')?.contentDocument?.body?.innerText.includes('Mounted badge')`, 7000));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('changes a paragraph style from the selection and keeps the words in the saved file', T, async () => {
      const { root, url } = await ctx.openNew('paragraph-style');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      try {
        await page.evaluate(`(() => {
          const box = document.querySelector('[aria-label="README.md"][contenteditable]');
          box.focus();
          const words = box.querySelector('p').firstChild;
          getSelection().setBaseAndExtent(words, 0, words, 3);
        })()`);
        const style = `document.querySelector('[aria-label="Text style"]')`;
        assert.ok(await page.waitFor(`${style}?.textContent.includes('Body')`, 2000));
        await clickOn(page, style);
        const choices = `[...document.querySelectorAll('[data-book-style]')]`;
        assert.ok(await page.waitFor(`${choices}.length === 4`));
        assert.deepEqual(await page.evaluate(`${choices}.map(b=>b.innerText.trim())`), ['Body', 'Heading 1', 'Heading 2', 'Quote']);
        await clickOn(page, `${choices}[1]`);
        const readme = path.join(root, README);
        assert.ok(await until(() => fs.readFileSync(readme, 'utf8').includes('## The design system the smoke test opens.'), 5000),
          fs.readFileSync(readme, 'utf8'));
        assert.ok(await page.waitFor(`document.activeElement.isContentEditable`, 2400), 'focus returns to the text');
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('pastes visible link and bold text as one undo step, leaving hidden and unsafe destinations out', T, async () => {
      const { root, url } = await ctx.openNew('rich-paste');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const readme = path.join(root, README);
      try {
        assert.ok(await until(() => fs.readFileSync(readme, 'utf8').includes('<!-- open-artifacts:usage'), 5000));
        const original = fs.readFileSync(readme, 'utf8');
        await page.evaluate(`(() => {
          const box = document.querySelector('[aria-label="README.md"][contenteditable]');
          box.focus();
          getSelection().selectAllChildren(box.querySelector('p'));
          const clipboardData = new DataTransfer();
          clipboardData.setData('text/plain','Visit the guide now.');
          clipboardData.setData('text/html', '<p><strong>Visit</strong> <a href="https://example.org/guide">the guide</a>' +
            '<a href="https://example.org/hidden" style="display:none">hidden</a> <a href="file:///example">now</a>.</p>');
          box.dispatchEvent(new ClipboardEvent('paste',{ bubbles:true, cancelable:true, clipboardData }));
        })()`);
        const saved = () => fs.readFileSync(readme, 'utf8');
        assert.ok(await until(() => saved().includes('**Visit** [the guide](https://example.org/guide) now.'), 4500), saved());
        assert.doesNotMatch(saved(), /file:|hidden/);
        await page.press('z', undoKey);
        assert.ok(await until(() => saved() === original, 4500), saved());
        await page.press('z', { ...undoKey, shift: true });
        assert.ok(await until(() => saved().includes('**Visit** [the guide](https://example.org/guide) now.'), 4500), saved());
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });


    it('keeps edits made during a slow refresh and retries a failed read before writing', T, async () => {
      const { root, url } = await ctx.openNew('slow-refresh');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const readme = path.join(root, README);
      const disk = () => fs.readFileSync(readme, 'utf8');
      try {
        await page.evaluate(`(() => {
          const request = window.fetch;
          window.mode = 'block';
          window.fetch = async (...args) => {
            const url = new URL(args[0], location.href);
            if (url.pathname.endsWith('/_api/file') && url.searchParams.get('path') === 'project/README.md') {
              if (window.mode === 'block') await new Promise(resolve => { window.resume = resolve });
              if (window.mode === 'fail') return new Response('', { status: 503 });
            }
            return request(...args);
          };
        })()`);
        fs.appendFileSync(readme, '\nFirst edit from disk.\n');
        assert.ok(await page.waitFor('!!window.resume', 8000));
        await typeInBook(page, ' Concurrent local change.');
        await page.evaluate("window.mode='ok'; window.resume()");
        assert.ok(await until(() => disk().includes('Concurrent local change.'), 6000), 'an in-flight read lost the typed text');
        assert.match(disk(), /First edit from disk\./);
        await page.evaluate("window.mode='fail'");
        fs.appendFileSync(readme, '\nSecond edit from disk.\n');
        assert.ok(await page.waitFor(textIn('The latest content failed to load.'), 6000), 'the failed refresh was silent');
        await typeInBook(page, ' Waiting here.');
        // Keep automatic retries failing until the click. Otherwise they can remove the button under the pointer.
        await page.evaluate(`window.addEventListener('click', () => { window.mode = 'ok' }, { capture: true, once: true })`);
        await clickOn(page, buttonNamed('Retry'));
        assert.ok(await until(() => disk().includes('Waiting here.'), 7000));
        assert.match(disk(), /Concurrent local change\./);
        assert.match(disk(), /Second edit from disk\./);
      } finally {
        await page.close();
      }
    });

    it('reports blocked draft storage, retries a failed save and stops writes after access is revoked', T, async () => {
      const { root, url } = await ctx.openNew('save-interrupted');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const disk = () => fs.readFileSync(path.join(root, README), 'utf8');
      try {
        await page.evaluate(`(() => {
          const request = window.fetch;
          window.rejectSave = 503;
          window.fetch = (...args) => window.rejectSave && new URL(args[0], location.href).pathname.endsWith('/_api/publish')
            ? Promise.resolve(new Response('', { status: window.rejectSave })) : request(...args);
          const put = Storage.prototype.setItem;
          Storage.prototype.setItem = function (key, value) {
            if (key.endsWith(':draft')) throw new DOMException('storage full', 'QuotaExceededError');
            return put.call(this, key, value);
          };
        })()`);
        await typeInBook(page, ' Only in memory.');
        assert.ok(await page.waitFor(textIn('only while this tab stays open'), 4500), 'a failed write needs an accurate recovery warning');
        assert.doesNotMatch(disk(), /Only in memory/);
        await page.evaluate(`window.addEventListener('click', () => { window.rejectSave = 0 }, { capture: true, once: true })`);
        await clickOn(page, buttonNamed('Retry'));
        assert.ok(await until(() => disk().includes('Only in memory.'), 4000));
        await page.evaluate('window.rejectSave = 403');
        await typeInBook(page, ' Read access only.');
        assert.ok(await page.waitFor(textIn('You can no longer edit this design system'), 6000));
        assert.ok(await inEditor(page, `!document.querySelector('[contenteditable=true][aria-label="README.md"]')`, 4000));
        await page.evaluate("window.rejectSave=0; window.dispatchEvent(new Event('online'))");
        assert.ok(await page.waitFor(textIn('only while this tab stays open'), 2000));
        assert.doesNotMatch(disk(), /Read access only/);
      } finally {
        await page.close();
      }
    });

    it('pauses while offline and resumes without waiting for a timer', T, async () => {
      const { root, url } = await ctx.openNew('offline-signal');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const disk = () => fs.readFileSync(path.join(root, README), 'utf8');
      try {
        await page.evaluate("window.dispatchEvent(new Event('offline'))");
        await typeInBook(page, ' Offline edit.');
        assert.ok(await page.waitFor(textIn('Not saved yet. The server'), 2500));
        await new Promise(resolve => setTimeout(resolve, 1000));
        assert.doesNotMatch(disk(), /Offline edit/);
        await page.evaluate("window.dispatchEvent(new Event('online'))");
        assert.ok(await until(() => disk().includes('Offline edit.'), 3000));
      } finally {
        await page.close();
      }
    });


    it('does not clear a tab draft when a comparison file fails to load', T, async () => {
      const { root, url } = await ctx.openNew('draft-comparison');
      const source = path.join(root, 'project', 'notes.txt');
      fs.writeFileSync(source, 'Disk copy');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      try {
        await page.cdp('Network.setBlockedURLs', { urls: ['*/_api/publish*'] });
        await typeInBook(page, ' Recovered before typing again.');
        const key = await page.evaluate(`(() => {
          const key = Object.keys(sessionStorage).find(name => name.endsWith(':draft'));
          const draft = JSON.parse(sessionStorage.getItem(key));
          draft.edits['notes.txt'] = 'Notes from this tab';
          sessionStorage.setItem(key, JSON.stringify(draft));
          return key;
        })()`);
        const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: `{
          const request = window.fetch;
          window.fetch = (...args) => new URL(args[0], location.href).searchParams.get('path') === 'project/notes.txt'
            ? Promise.resolve(new Response('', { status: 503 })) : request(...args);
        }` });
        await page.cdp('Page.reload', { ignoreCache: true });
        assert.ok(await page.waitFor(textIn('Could not open this design system'), 5000));
        assert.match(await page.evaluate(`sessionStorage.getItem(${JSON.stringify(key)})`), /Notes from this tab/);
        await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
        await page.cdp('Network.setBlockedURLs', { urls: [] });
        await clickOn(page, buttonNamed('Retry'));
        assert.ok(await page.waitFor(textIn('has unsaved edits recovered from this tab'), 7000));
        await typeInBook(page, ' More edits after reload.');
        const keep = name => `[...document.querySelectorAll('button')].find(b => b.textContent === 'Keep mine' && b.parentElement.textContent.includes(${JSON.stringify(name)}))`;
        await clickOn(page, keep('README.md'));
        await clickOn(page, keep('notes.txt'));
        assert.ok(await until(() => fs.readFileSync(source, 'utf8') === 'Notes from this tab', 6000));
        assert.match(fs.readFileSync(path.join(root, README), 'utf8'), /Recovered before typing again\. More edits after reload\./);
      } finally {
        await page.close();
      }
    });

    it('distinguishes optional setup from mandatory setup and announces a blocked edit only once', T, async () => {
      const { root, url } = await ctx.openNew('setup-notice');
      const file = path.join(root, 'project', 'design-system.json');
      const update = fields => fs.writeFileSync(file, JSON.stringify({ ...indexOf(root), ...fields }));
      update({ source: { app: 'design' }, lastChange: { by: 'Tests', via: 'ci', at: new Date().toISOString() } });
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      try {
        const dismiss = buttonNamed('Dismiss setup notice');
        assert.ok(await page.waitFor(dismiss, 3000));
        await clickOn(page, dismiss);
        assert.ok(await inEditor(page, `!(${dismiss})`, 3000));
        await clickOn(page, buttonNamed('Dismiss pipeline notice'));
        await page.cdp('Page.reload', { ignoreCache: true });
        assert.ok(await page.waitFor(textIn('Warm paper surfaces'), 5000));
        assert.equal(await page.evaluate(`!!(${dismiss})`), false);
        update({ editing: 'off' });
        assert.ok(await page.waitFor(textIn('Editing is turned off'), 7000));
        assert.ok(await page.waitFor(buttonNamed('Finish setting up'), 3000));
        assert.equal(await page.evaluate(`!!(${dismiss})`), false);
        const count = await page.evaluate(`(async () => {
          for (let i = 0; i < 5; i++) window.dispatchEvent(new KeyboardEvent('keydown',
            { key: 's', code: 'KeyS', ctrlKey: true, metaKey: true, cancelable: true }));
          await new Promise(resolve => setTimeout(resolve, 250));
          return (document.body.innerText.match(/You can.t edit this artifact/g) || []).length;
        })()`);
        assert.equal(count, 1);
        update({ editing: undefined, upgraded: { at: new Date().toISOString() } });
        assert.ok(await page.waitFor(`!!document.querySelector('[contenteditable=true][aria-label="README.md"]')`, 6000));
        assert.equal(await page.evaluate(`!!(${dismiss})`), false);
      } finally {
        await page.close();
      }
    });


    it('catches up after losing file events and keeps guest changes separate from agent activity', T, async () => {
      const { root, url } = await ctx.openNew('missed-change');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      try {
        await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: `{
          window.WebSocket = class extends WebSocket {
            constructor(...args) {
              super(...args);
              window.stream = this;
              this.addEventListener('message', event => {
                const payload = JSON.parse(event.data);
                if (payload.event !== 'files') return;
                if (window.drop) {
                  event.stopImmediatePropagation();
                  window.missed = true;
                } else if (window.guest) {
                  event.stopImmediatePropagation();
                  this.onmessage({ data: JSON.stringify({ event: 'files', data: { ...payload.data, author: 'guest:Sam' } }) });
                }
              });
            }
          };
        }` });
        await page.cdp('Page.reload', { ignoreCache: true });
        assert.ok(await page.waitFor(`window.stream?.readyState === 1 && ${textIn('Warm paper surfaces')}`, 7000));
        await page.evaluate('window.guest=true');
        fs.appendFileSync(path.join(root, README), '\nEdited by a guest.\n');
        assert.ok(await page.waitFor(textIn('Edited by a guest.'), 7000));
        assert.equal(await page.evaluate("!!document.querySelector('[data-agent-change]')"), false);
        await page.evaluate('window.drop=true');
        fs.appendFileSync(path.join(root, README), '\nThe stream missed this.\n');
        assert.ok(await page.waitFor('window.missed === true', 5000));
        assert.equal(await page.evaluate(textIn('The stream missed this.')), false);
        await page.evaluate('window.oldStream = window.stream; window.drop=false; window.stream.close()');
        assert.ok(await inEditor(page, 'window.stream !== window.oldStream && window.stream.readyState === 1', 8000));
        assert.ok(await page.waitFor(textIn('The stream missed this.'), 8500), 'the project listing was not refreshed on reconnect');
      } finally {
        await page.close();
      }
    });

    it('marks only the changed rows during agent work, respects reduced motion and clears the activity', T, async () => {
      const { root, url } = await ctx.openNew('agent-activity');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const file = path.join(root, 'project', 'tokens.json');
      try {
        await clickOn(page, "document.querySelector('[data-system-nav=colors]')");
        const change = color => {
          const tokens = JSON.parse(fs.readFileSync(file, 'utf8'));
          tokens.color.tokens[1].value.light = color;
          fs.writeFileSync(file, JSON.stringify(tokens));
        };
        await page.evaluate(`(() => {
          window.programs = 0;
          const compile = WebGL2RenderingContext.prototype.createProgram;
          WebGL2RenderingContext.prototype.createProgram = function () {
            window.programs++;
            return compile.call(this);
          };
        })()`);
        change('#112233');
        const row = "document.querySelector('#ds-token-ink[data-agent-change]')";
        assert.ok(await page.waitFor(`!!${row} && !!document.querySelector('[data-agent-status=working]')`, 7000));
        assert.equal(await page.evaluate("document.querySelectorAll('.ds-color-row[data-agent-change]').length"), 1);
        assert.ok(await page.waitFor(`!!document.querySelector('[data-agent-surface]')`, 2500));
        change('#246843');
        assert.ok(await inEditor(page, `${row}?.textContent.toLowerCase().includes('246843') ||
          [...(${row}?.querySelectorAll('input') ?? [])].some(field => field.value.includes('246843'))`, 5000));
        assert.equal(await page.evaluate('window.programs'), 1, 'updating the target recompiled the entire effect');
        await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
        change('#324252');
        assert.ok(await inEditor(page, `!document.querySelector('[data-agent-surface]') && !!${row}`, 4000));
        assert.ok(await inEditor(page, "!document.querySelector('[data-agent-change], [data-agent-status=working]')", 14000));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('shows unavailable steps in one history menu and refreshes it after each step', T, async () => {
      const { url } = await ctx.openNew('history-commands');
      const field = `document.querySelector('input[aria-label="space-4 value"]')`;
      const menu = `document.querySelector('[data-system-tools] button[aria-label="Undo or redo"]')`;
      const item = (i) => `document.querySelectorAll('[role=menuitem]')[${i}]`;
      const disabled = (i) => `${item(i)}?.getAttribute('aria-disabled') === 'true'`;
      const page = await (await ctx.browser()).load(url, { ready: field });
      try {
        assert.ok(await page.waitFor(`!!${menu}`, 1500), 'undo menu');
        await clickOn(page, menu);
        assert.ok(await page.waitFor(`${disabled(0)} && ${disabled(1)}`, 2000));
        assert.equal(await page.evaluate(`${item(0)}.getAttribute('aria-description')`), 'Nothing to undo yet');
        await page.press('Escape');
        await page.evaluate(`${field}.focus()`);
        await page.press('ArrowUp');
        await clickOn(page, menu);
        assert.ok(await page.waitFor(`${field}.value === '17' && !(${disabled(0)}) && ${disabled(1)}`, 2000));
        await clickOn(page, item(0));
        assert.ok(await page.waitFor(`${field}.value === '16' && ${disabled(0)} && !(${disabled(1)})`, 2000));
        await clickOn(page, item(1));
        assert.ok(await page.waitFor(`${field}.value === '17' && !(${disabled(0)}) && ${disabled(1)}`, 2000));
        await page.press('Escape');
        assert.ok(await page.waitFor(`document.activeElement === ${menu}`, 1800));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('lists usable keyboard shortcuts, returns focus, and keeps other dialogs in charge', T, async () => {
      const { url } = await ctx.openNew('hotkeys');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const sheet = `document.querySelector('[data-shortcuts-sheet]')`;
      const search = `document.querySelector('[data-search]')`;
      try {
        assert.ok(await page.waitFor("!!document.querySelector('[data-comments-button]')", 5000));
        await page.evaluate(`${search}.focus()`);
        await page.press('/', undoKey);
        assert.ok(await page.waitFor(`${sheet}?.innerText.includes('Bulleted list')`, 2200));
        for (const label of ['Undo', 'Find', 'Comment', 'Keyboard shortcuts', 'Send to agent']) {
          assert.ok(await page.evaluate(`${sheet}.innerText.includes(${JSON.stringify(label)})`), label);
        }
        await page.press('Escape');
        assert.ok(await inEditor(page, `!${sheet} && document.activeElement === ${search}`, 2500));
        await page.press('m', { ...undoKey, alt: true });
        assert.ok(await page.waitFor(`!!document.querySelector('main[data-commenting]')`, 2000));
        await page.press('m', { ...undoKey, alt: true });
        assert.ok(await inEditor(page, `!document.querySelector('main[data-commenting]')`, 2000));
        await clickOn(page, buttonNamed('Add color group'));
        assert.ok(await page.waitFor(`!!document.querySelector('[data-modal-dialog] input')`, 2000));
        await page.press('/', undoKey);
        assert.equal(await page.evaluate(`!!${sheet}`), false, 'no nested shortcut dialog');
        await page.press('Escape');
        assert.ok(await inEditor(page, `!document.querySelector('[data-modal-dialog]')`, 2000));
        await clickOn(page, buttonNamed('Keyboard shortcuts'));
        assert.ok(await page.waitFor(`!!${sheet}`, 2000));
        await page.press('/', undoKey);
        assert.ok(await inEditor(page, `!${sheet}`, 2500));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('uses list shortcuts across keyboard layouts and moves between active formatting tools', T, async () => {
      const { root, url } = await ctx.openNew('format-keys');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const box = `document.querySelector('[contenteditable=true][aria-label="README.md"]')`;
      const toolbar = `document.querySelector('[role=toolbar][aria-label="Format selection"]')`;
      const select = () => page.evaluate(`(() => {
        const editor = ${box};
        editor.focus();
        const text = editor.querySelector('li,p');
        const range = document.createRange();
        range.selectNodeContents(text);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      })()`);
      const list = (digit, key) => page.evaluate(`${box}.dispatchEvent(new KeyboardEvent('keydown', {
        key: ${JSON.stringify(key)}, code: 'Digit${digit}', shiftKey: true, bubbles: true, cancelable: true, ctrlKey: true, metaKey: true,
      }))`);
      try {
        await select();
        assert.ok(await page.waitFor(`!!${toolbar}`, 2000));
        assert.equal(await list(8, '*'), false);
        assert.ok(await page.waitFor(`!!${box}.querySelector('ul li')`, 2000));
        await select();
        assert.equal(await list(7, '/'), false);
        assert.ok(await page.waitFor(`!!${box}.querySelector('ol li')`, 2000));
        assert.equal(await page.evaluate(`!!document.querySelector('[data-shortcuts-sheet]')`), false);
        await page.evaluate(`${toolbar}.querySelector('button[aria-label="Bold"]').focus()`);
        await page.press('ArrowRight');
        assert.equal(await page.evaluate("document.activeElement.getAttribute('aria-label')"), 'Italic');
        await page.press('End');
        assert.ok(await page.evaluate(`document.activeElement === [...${toolbar}.querySelectorAll('button:not(:disabled)')].at(-1)`));
        await page.press('ArrowRight');
        assert.ok(await page.evaluate(`document.activeElement === ${toolbar}.querySelector('button:not(:disabled)')`));
        assert.ok(await until(() => /^1\. The design system/m.test(fs.readFileSync(path.join(root, README), 'utf8')), 5000), 'the numbered list is saved');
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('uses C outside text to toggle comments and keeps fields and copy shortcuts alone', T, async () => {
      const { url } = await ctx.openNew('comment-key');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      try {
        assert.ok(await page.waitFor("!!document.querySelector('[data-comments-button]')", 5000));
        const key = (extra = '') => page.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',
          { key: 'c', code: 'KeyC', bubbles: true, cancelable: true, ${extra} }))`);
        const on = "!!document.querySelector('main[data-commenting]')";
        await key('metaKey:true, ctrlKey:true');
        await key('keyCode:229');
        await key('isComposing:true');
        assert.equal(await page.evaluate(on), false);
        await key();
        assert.ok(await page.waitFor(on, 2000));
        await key();
        assert.ok(await inEditor(page, '!(' + on + ')', 2000));
        await page.evaluate("document.querySelector('[data-search]').focus()");
        await key();
        assert.equal(await page.evaluate(on), false);
      } finally {
        await page.close();
      }
    });

    it('loads just the requested interface language and keeps project files in their own language', T, async () => {
      const { root, url } = await ctx.openNew('languages', (ctx, root) => {
        ctx.spec.make(ctx, root);
        fs.appendFileSync(path.join(root, README), '\n## Colors\n\nSpacing and Typography.\n');
      });
      // Compare the entire book including the generated block after its normal first write.
      const generated = await ctx.cli.run(['generate', root]);
      assert.equal(generated.code, 0, generated.stderr);
      const browser = await ctx.browser();
      const original = fs.readFileSync(path.join(root, README), 'utf8');
      const labels = [
        ['de-AT', 'de-DE', 'Farben'], ['es-MX', 'es-419', 'Colores'], ['es-ES', 'es-ES', 'Colores'],
        ['fr', 'fr-FR', 'Couleurs'], ['hi-IN', 'hi-IN', '\u0930\u0902\u0917'], ['id', 'id-ID', 'Warna'],
        ['it', 'it-IT', 'Colori'], ['ja-JP', 'ja-JP', '\u30ab\u30e9\u30fc'], ['ko', 'ko-KR', '\uc0c9\uc0c1'],
        ['pt-PT', 'pt-BR', 'Cores'], ['zz', 'en', 'Colors'], ['', 'en', 'Colors'],
      ];
      for (const [query, lang, expected] of labels) {
        const page = await browser.load(`${url}?lang=${query}`, { ready: textIn('Warm paper surfaces'), settle: 80 });
        try {
          assert.equal(await page.evaluate('document.documentElement.lang'), lang, query);
          assert.equal(await page.evaluate(`document.querySelector('[data-system-nav="colors"]').textContent.trim()`), expected);
          assert.deepEqual(await page.evaluate(`performance.getEntriesByType('resource')
            .map(e => e.name.split('/locales/')[1]).filter(Boolean)`), lang === 'en' ? [] : [lang + '.json']);
          if (lang === 'ja-JP') {
            assert.equal(await page.evaluate(`document.querySelector('.ds-theme-head span').textContent`), '\u30c8\u30fc\u30af\u30f3');
            assert.ok(await page.evaluate(`!!document.querySelector('[aria-label*="\u30d5\u30a9\u30f3\u30c8 serif"]')`));
          }
          assert.equal(await page.evaluate('document.title'), 'Smoke System');
          assert.ok(await page.evaluate(`document.querySelector('[aria-label="README.md"]').textContent.includes('Spacing and Typography.')`));
          assert.deepEqual(page.problems, []);
        } finally {
          await page.close();
        }
      }
      assert.equal(fs.readFileSync(path.join(root, README), 'utf8'), original);
    });

    it('keeps the request intact when the welcome action has a localized title', T, async () => {
      const root = path.join(tmpDir('ds-language'), 'Colors');
      fs.mkdirSync(root);
      const out = await ctx.cli.json(['open', root, '--type', 'design-system', '--title', 'Colors', '--json']);
      const page = await (await ctx.browser()).load(out.url + '?lang=ja', { ready: textIn('GitHub') });
      const w = await startWait(ctx, root, 60);
      try {
        const label = 'GitHub \u304b\u3089\u540c\u671f';
        assert.equal(await page.evaluate(`document.querySelector('h1').textContent`), 'Colors');
        const button = `[...document.querySelectorAll('button')].find(b => b.textContent.startsWith(${JSON.stringify(label)}))`;
        await clickOn(page, button, label);
        assert.ok(await page.waitFor(`${textIn('\u30a2\u30b7\u30b9\u30bf\u30f3\u30c8\u306b\u9001\u4fe1\u3057\u307e\u3057\u305f')} || ${textIn('\u30a2\u30b7\u30b9\u30bf\u30f3\u30c8\u3078\u306e\u9001\u4fe1\u5f85\u3061\u3067\u3059')}`, 4000),
          await page.evaluate("document.body.innerText.slice(-300)"));
        const { code, stdout } = await w.done;
        assert.equal(code, 0, stdout);
        assert.match(stdout, /GitHub repository/);
        assert.ok(!stdout.includes(label), stdout);
        assert.deepEqual(page.problems, []);
      } finally {
        w.child.kill('SIGTERM');
        await page.close();
      }
    });

    it('localizes the comment card while saving the same token label for every reader', T, async () => {
      const { root, url } = await ctx.openNew('comment-language');
      const page = await (await ctx.browser()).load(url + '?lang=de', { ready: textIn('Warm paper surfaces') });
      try {
        const layer = "document.querySelector('[data-comment-layer]')?.shadowRoot";
        const field = layer + "?.querySelector('[data-comment-card] textarea')";
        const button = "document.querySelector('[data-comments-button]')?.shadowRoot?.querySelector('button[aria-label=\"Kommentare\"]')";
        assert.ok(await page.waitFor(button, 4000));
        await page.evaluate(button + '.click()');
        assert.ok(await page.waitFor("document.querySelector('main[data-commenting]')"));
        await page.evaluate("document.querySelector('button[aria-label^=\"ink in light\"]')?.click()");
        assert.ok(await page.waitFor(`${field}?.placeholder === 'Dein Kommentar'`, 4000));
        assert.ok(await page.evaluate(`${layer}.textContent.includes('Farbe ink')`));
        await page.type('\u00e4'.repeat(2300));
        await page.press('Enter');
        assert.ok(await page.waitFor(textIn('Dieser Kommentar ist zu lang.'), 3000));
        assert.equal(await page.evaluate(field + '.value.length'), 2300);
        await page.evaluate(field + '.select()');
        await page.type('Colors and Heading 1');
        await page.press('Enter');
        const filename = path.join(root, 'comments.json');
        const saved = () => fs.existsSync(filename) && JSON.parse(fs.readFileSync(filename, 'utf8')).threads[0];
        assert.ok(await until(saved, 6000));
        assert.equal(saved().label, 'Color ink');
        assert.deepEqual(JSON.parse(saved().anchor), { kind: 'token', family: 'color', name: 'ink' });
        assert.equal(saved().messages[0].text, 'Colors and Heading 1');
        assert.ok(await page.waitFor(`${layer}?.querySelector('[aria-label="Erledigen"]')`, 4000));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('keeps an outside edit through Undo and Redo after a local save', T, async () => {
      const { root, url } = await ctx.openNew('remote-undo');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const name = path.join(root, README);
      const read = () => fs.readFileSync(name, 'utf8');
      try {
        await typeInBook(page, ' Local word.');
        await page.evaluate('document.activeElement.blur()');
        assert.ok(await until(() => read().includes('Local word.'), 8000));
        fs.writeFileSync(name, read().replace('# Smoke System', '# Outside heading'));
        assert.ok(await page.waitFor(textIn('Outside heading'), 6000));
        await clickOn(page, buttonNamed('Undo or redo'));
        const step = (label) => `[...document.querySelectorAll('[role=menuitem]')].find(el => el.textContent.trim().startsWith('${label}'))`;
        await clickOn(page, step('Undo'));
        assert.ok(await until(() => !read().includes('Local word.'), 8000));
        assert.ok(read().includes('Outside heading'), read());
        await clickOn(page, step('Redo'));
        assert.ok(await until(() => read().includes('Local word.'), 8000));
        assert.ok(read().includes('Outside heading'), read());
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('applies a permission change that arrives while the opening files are still being read', T, async () => {
      const { root, url } = await ctx.openNew('during-load');
      const file = path.join(root, 'project', 'design-system.json');
      const original = indexOf(root);
      fs.writeFileSync(file, JSON.stringify({ ...original, editing: 'off' }));
      const page = await (await ctx.browser()).load(url, { ready: textIn('Editing is turned off') });
      try {
        await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: `{
          const request = window.fetch;
          window.fetch = async (...args) => {
            const response = await request(...args);
            if (new URL(args[0], location.href).searchParams.get('path') === 'project/design-system.json' && !window.resumeOpening) {
              await new Promise(resolve => { window.resumeOpening = resolve; });
            }
            return response;
          };
        }` });
        await page.cdp('Page.reload', { ignoreCache: true });
        assert.ok(await page.waitFor(`!!window.resumeOpening`, 5000), 'the old index is waiting');
        fs.writeFileSync(file, JSON.stringify(original));
        fs.appendFileSync(path.join(root, README), '\nA change during opening.\n');
        // Let the watcher publish both changes before the initial snapshot is ready.
        await new Promise(resolve => setTimeout(resolve, 750));
        await page.evaluate('window.resumeOpening()');
        assert.ok(await page.waitFor(`!!document.querySelector('[contenteditable=true][aria-label="README.md"]') && ${textIn('A change during opening.')}`, 6000));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('compares recovered drafts and uses a free name for a copy when editing resumes', T, async () => {
      const { root, url } = await ctx.openNew('draft-access');
      const project = name => path.join(root, 'project', name);
      const file = project('design-system.json');
      const notes = project('notes.txt');
      fs.writeFileSync(notes, 'Current notes');
      fs.writeFileSync(project('field.notes.txt'), 'Current field notes');
      fs.writeFileSync(project('field.notes-mine.txt'), 'A previous copy');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      try {
        await page.cdp('Network.setBlockedURLs', { urls: ['*/_api/publish*'] });
        await typeInBook(page, ' Waiting for permission.');
        const key = await page.evaluate(`Object.keys(sessionStorage).find(name => name.endsWith(':draft'))`);
        assert.ok(key);
        const index = indexOf(root);
        fs.writeFileSync(file, JSON.stringify({ ...index, editing: 'off' }));
        assert.ok(await page.waitFor(textIn('Editing is turned off'), 6000));
        await page.evaluate(`(() => {
          const key = ${JSON.stringify(key)};
          const draft = JSON.parse(sessionStorage.getItem(key));
          draft.edits['notes.txt'] = 'Draft notes';
          draft.edits['field.notes.txt'] = 'Unsaved field notes';
          sessionStorage.setItem(key, JSON.stringify(draft));
        })()`);
        await page.cdp('Page.reload', { ignoreCache: true });
        assert.ok(await inEditor(page, `${textIn('Editing is turned off')} && !${textIn('Waiting for permission.')}`, 7000));
        await page.cdp('Network.setBlockedURLs', { urls: [] });
        fs.writeFileSync(file, JSON.stringify(index));
        assert.ok(await page.waitFor(textIn('has unsaved edits recovered from this tab'), 6000));
        assert.match(await page.evaluate(`sessionStorage.getItem(${JSON.stringify(key)})`), /Draft notes/);
        assert.equal(fs.readFileSync(notes, 'utf8'), 'Current notes');
        assert.doesNotMatch(fs.readFileSync(path.join(root, README), 'utf8'), /Waiting for permission/);
        const choose = (name, action) => `[...document.querySelectorAll('button')].find(b =>
          b.textContent === "${action}" && b.parentElement.textContent.startsWith("${name} "))`;
        await clickOn(page, choose('field.notes.txt', 'See changes'));
        const preview = "document.querySelector('[role=dialog] pre')?.innerText";
        assert.ok(await inEditor(page, `(${preview})?.includes('Current field notes') && (${preview})?.includes('Unsaved field notes')`, 3000));
        await page.press('Escape');
        assert.ok(await inEditor(page, "!document.querySelector('[role=dialog]')", 3000));
        await clickOn(page, choose('field.notes.txt', 'Keep as copy'));
        await clickOn(page, choose('notes.txt', 'Use theirs'));
        await clickOn(page, choose('README.md', 'Keep mine'));
        assert.ok(await until(() => fs.readFileSync(path.join(root, README), 'utf8').includes('Waiting for permission.'), 8000));
        assert.equal(fs.readFileSync(notes, 'utf8'), 'Current notes');
        const copy = project('field.notes-mine-2.txt');
        assert.ok(await until(() => fs.existsSync(copy) && fs.readFileSync(copy, 'utf8') === 'Unsaved field notes', 8000));
        assert.equal(fs.readFileSync(project('field.notes.txt'), 'utf8'), 'Current field notes');
        assert.equal(fs.readFileSync(project('field.notes-mine.txt'), 'utf8'), 'A previous copy');
        assert.ok(await inEditor(page, `!sessionStorage.getItem(${JSON.stringify(key)})`, 3000));
      } finally {
        await page.close();
      }
    });

    it('cancels a slow preview on close and catches up on changes made during a preview', T, async () => {
      const { root, url } = await ctx.openNew('slow-history');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const read = () => fs.readFileSync(path.join(root, README), 'utf8');
      const row = "document.querySelectorAll('aside section button[aria-expanded]')[1]";
      const preview = "[...document.querySelectorAll('aside button')].find(b => b.textContent === 'Preview')";
      try {
        await typeInBook(page, ' In the newest version.');
        await page.evaluate('document.activeElement.blur()');
        assert.ok(await until(() => read().includes('In the newest version.'), 7000));
        await clickOn(page, buttonNamed('Version history'));
        assert.ok(await page.waitFor(row, 5000));
        await clickOn(page, row);
        await page.evaluate(`(() => {
          const request = window.fetch;
          window.fetch = async (...args) => {
            const target = new URL(args[0], location.href);
            if (target.pathname.endsWith('/_api/history/file') && target.searchParams.get('path') === 'project/README.md' && !window.releasePreview) {
              await new Promise(resolve => { window.releasePreview = resolve; });
              const response = await request(...args);
              window.readFinished = true;
              return response;
            }
            return request(...args);
          };
        })()`);
        await clickOn(page, preview);
        assert.ok(await page.waitFor('!!window.releasePreview', 4000));
        await clickOn(page, "document.querySelector('aside button[aria-label=\"Close\"]')");
        await page.evaluate('window.releasePreview()');
        assert.ok(await page.waitFor('window.readFinished', 5000));
        await page.evaluate('new Promise(resolve => setTimeout(resolve, 250))');
        assert.equal(await page.evaluate(textIn('Read-only preview.')), false, 'the closed preview replaced the current files');
        assert.ok(await page.evaluate(textIn('In the newest version.')));
        await clickOn(page, buttonNamed('Version history'));
        await clickOn(page, row);
        await clickOn(page, preview);
        assert.ok(await page.waitFor(textIn('Read-only preview.'), 5000));
        assert.equal(await page.evaluate(textIn('In the newest version.')), false);
        assert.match(read(), /In the newest version/);
        fs.appendFileSync(path.join(root, README), '\nChanged during preview.\n');
        await clickOn(page, buttonNamed('Back to current'));
        assert.ok(await page.waitFor(textIn('Changed during preview.'), 7000));
        assert.ok(await page.evaluate(textIn('In the newest version.')));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('fits history and the file view on narrow screens and restores a previous file', T, async () => {
      const { root, url } = await ctx.openNew('small-history');
      const page = await (await ctx.browser()).load(url + '?lang=de', { ready: textIn('Warm paper surfaces') });
      const read = () => fs.readFileSync(path.join(root, README), 'utf8');
      try {
        await typeInBook(page, ' New text.');
        await page.evaluate('document.activeElement.blur()');
        assert.ok(await until(() => read().includes('New text.'), 7000));
        await clickOn(page, buttonNamed('Versionsverlauf'));
        const rows = "document.querySelectorAll('aside section button[aria-expanded]')";
        assert.ok(await page.waitFor(rows + '.length >= 2', 5000));
        for (const width of [768, 412, 320]) {
          await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 740, deviceScaleFactor: 1, mobile: false });
          assert.ok(await inEditor(page, `(() => {
            const panel = document.querySelector('aside'), main = document.querySelector('main');
            return innerWidth === ${width} && document.documentElement.scrollWidth === innerWidth
              && main.clientHeight >= 120 && main.scrollWidth <= main.clientWidth + 1
              && panel.clientHeight >= 120 && panel.getBoundingClientRect().bottom <= innerHeight + 1;
          })()`, 1500), 'history covers the document at ' + width);
        }
        await page.evaluate(`[...${rows}].at(-1).click()`);
        const file = "[...document.querySelectorAll('aside button')].find(b => b.title && b.querySelector('span')?.textContent === 'README.md')";
        assert.ok(await page.waitFor(file, 2500));
        await page.evaluate(`(${file}).click()`);
        const restoreFile = "[...document.querySelectorAll('aside button')].find(b => b.textContent === 'Datei wiederherstellen')";
        await clickOn(page, restoreFile);
        await clickOn(page, buttonNamed('Wiederherstellen'));
        assert.ok(await until(() => !read().includes('New text.') && read().includes('Warm paper surfaces'), 7000));
        assert.ok(await inEditor(page, `!document.querySelector('main').textContent.includes('New text.')`, 5000));
        await page.evaluate(`document.querySelector('aside button[aria-label="Schlie\u00dfen"]').click()`);
        await page.evaluate("document.querySelector('[data-system-nav=files]').click()");
        const tokenFile = "[...document.querySelectorAll('main nav button')].find(b => b.textContent === 'tokens.json')";
        assert.ok(await page.waitFor(tokenFile, 3000));
        await page.evaluate(`(${tokenFile}).click()`);
        assert.ok(await inEditor(page, `document.querySelector('main textarea')?.clientWidth > 210 &&
          document.querySelector('main').scrollWidth <= document.querySelector('main').clientWidth + 1`, 3000));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('keeps the text being typed in Files when another writer changes the same line', T, async () => {
      const { root, url } = await ctx.openNew('raw-conflict');
      const file = path.join(root, 'project', 'notes.txt');
      fs.writeFileSync(file, 'Start');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      try {
        await page.evaluate("document.querySelector('[data-system-nav=files]').click()");
        await clickOn(page, buttonNamed('notes.txt'));
        const field = "document.querySelector('main textarea[aria-label=\u0022notes.txt\u0022]')";
        assert.ok(await page.waitFor(field + "?.value === 'Start'", 4000));
        await page.evaluate(`${field}.focus(); ${field}.select()`);
        await page.type('My own words');
        fs.writeFileSync(file, 'Other words');
        assert.ok(await page.waitFor(buttonNamed('Keep mine'), 5000), 'my words were lost without a choice');
        assert.equal(await page.evaluate(field + '.value'), 'My own words');
        assert.equal(fs.readFileSync(file, 'utf8'), 'Other words');
        await clickOn(page, buttonNamed('Keep mine'));
        assert.ok(await until(() => fs.readFileSync(file, 'utf8') === 'My own words', 5000));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('opens an older file during a slow read of the current one and retries the right revision', T, async () => {
      const root = path.join(tmpDir('ds-file-versions'), 'system');
      copyFixture('design-system', root);
      const file = path.join(root, 'project', 'notes.txt');
      fs.writeFileSync(file, 'Original');
      const { url } = await ctx.cli.json(['open', root, '--type', 'design-system', '--json']);
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      try {
        await typeInBook(page, ' Second revision.');
        await page.evaluate('document.activeElement.blur()');
        assert.ok(await until(() => fs.readFileSync(path.join(root, README), 'utf8').includes('Second revision.'), 6000));
        fs.writeFileSync(file, 'Latest');
        await page.evaluate(`(() => {
          const request = window.fetch;
          window.fetch = async (...args) => {
            const target = new URL(args[0], location.href);
            if (target.pathname.endsWith('/_api/file') && target.searchParams.get('path') === 'project/notes.txt') {
              if (!window.resumeFile) {
                const response = await request(...args);
                await new Promise(resolve => { window.resumeFile = resolve; });
                window.finishedFile = true;
                return response;
              }
              if (!window.refusedFile) {
                window.refusedFile = true;
                return new Response('', { status: 503 });
              }
            }
            return request(...args);
          };
        })()`);
        await clickOn(page, buttonNamed('Version history'));
        const rows = "document.querySelectorAll('aside section button[aria-expanded]')";
        assert.ok(await page.waitFor(rows + '.length >= 2', 5000));
        await page.evaluate("document.querySelector('[data-system-nav=files]').click()");
        await clickOn(page, buttonNamed('notes.txt'));
        assert.ok(await page.waitFor('window.resumeFile !== undefined', 3500));
        await page.evaluate(`[...${rows}].at(-1).click()`);
        await clickOn(page, "[...document.querySelectorAll('aside button')].find(b => b.textContent === 'Preview')");
        const field = "document.querySelector('main textarea[aria-label=\u0022notes.txt\u0022]')";
        assert.ok(await page.waitFor(textIn('Read-only preview.'), 7000));
        assert.ok(await page.waitFor(field + "?.value === 'Original'", 4500), 'a read of the current file blocked the selected version');
        assert.ok(await page.evaluate(field + '.readOnly'));
        await page.evaluate('window.resumeFile()');
        assert.ok(await page.waitFor('window.finishedFile', 3000));
        assert.equal(await page.evaluate(field + '.value'), 'Original');
        await clickOn(page, buttonNamed('Back to current'));
        assert.ok(await page.waitFor(textIn('Not loaded.'), 5000));
        await clickOn(page, buttonNamed('Retry'));
        assert.ok(await page.waitFor(field + "?.value === 'Latest'", 4000));
        assert.equal(await page.evaluate(field + '.readOnly'), false);
      } finally {
        await page.close();
      }
    });

    it('shows and downloads the selected revision of a picture in Assets and Files', T, async () => {
      const photo = 'project/assets/Logos/check.png';
      const original = png([17, 100, 200], { width: 23, height: 15 });
      const current = png([42, 45, 57], { width: 31, height: 18 });
      const { root, url } = await ctx.openNew('image-versions', (ctx, root) => {
        ctx.spec.make(ctx, root);
        fs.mkdirSync(path.dirname(path.join(root, photo)), { recursive: true });
        fs.writeFileSync(path.join(root, photo), original);
      });
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const tile = `document.querySelector('[data-asset-tile="Logos/check.png"] img')`;
      const file = "document.querySelector('main img')";
      const expectWidth = async (which, width) => assert.ok(await page.waitFor(which + '?.naturalWidth === ' + width, 6000),
        'Expected ' + which + ' to show the image with width ' + width);
      try {
        await page.evaluate(`(() => {
          const request = window.fetch;
          window.fetch = async (...args) => {
            const url = new URL(args[0], location.href);
            if (!url.pathname.endsWith('/_api/downloads')) return request(...args);
            const data = args[1].body;
            window.download = { name: url.searchParams.get('name'), type: data.type, bytes: [...new Uint8Array(await data.arrayBuffer())] };
            return Response.json({ savedTo: 'Test' });
          };
        })()`);
        fs.writeFileSync(path.join(root, photo), current);
        await typeInBook(page, ' Second revision.');
        await page.evaluate('document.activeElement.blur()');
        assert.ok(await until(() => fs.readFileSync(path.join(root, README), 'utf8').includes('Second revision.'), 6000));
        await page.evaluate("document.querySelector('[data-system-nav=assets]').click()");
        await expectWidth(tile, 31);
        await clickOn(page, buttonNamed('Version history'));
        const rows = "document.querySelectorAll('aside section button[aria-expanded]')";
        assert.ok(await page.waitFor(rows + '.length >= 2', 5000));
        await page.evaluate(`[...${rows}].at(-1).click()`);
        await clickOn(page, "[...document.querySelectorAll('aside button')].find(b => b.textContent === 'Preview')");
        assert.ok(await page.waitFor(textIn('Read-only preview.'), 5000));
        await page.evaluate("document.querySelector('[data-system-nav=assets]').click()");
        await expectWidth(tile, 23);
        await page.evaluate("document.querySelector('[data-system-nav=files]').click()");
        for (const name of ['assets', 'Logos', 'check.png']) {
          const button = `[...document.querySelectorAll('main nav button')].find(b => b.textContent === ${JSON.stringify(name)})`;
          assert.ok(await page.waitFor(button, 2000), name);
          await page.evaluate(`(${button}).click()`);
        }
        await expectWidth(file, 23);
        await clickOn(page, "document.querySelector('main button[aria-label=Download]')");
        assert.ok(await page.waitFor('!!window.download', 5000));
        assert.deepEqual(await page.evaluate('window.download'), { name: 'check.png', type: 'image/png', bytes: [...original] });
        await clickOn(page, buttonNamed('Back to current'));
        await expectWidth(file, 31);
        assert.deepEqual(fs.readFileSync(path.join(root, photo)), current);
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('preserves pasted paragraphs, lists and cell boundaries without joining the copied words', T, async () => {
      const { root, url } = await ctx.openNew('block-paste');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const read = () => fs.readFileSync(path.join(root, README), 'utf8');
      const paste = (text, html) => page.evaluate(`(() => {
        const box = document.querySelector('[contenteditable][aria-label="README.md"]');
        box.focus();
        getSelection().selectAllChildren(box.querySelector('p'));
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/plain', ${JSON.stringify(text)});
        clipboardData.setData('text/html', ${JSON.stringify(html)});
        box.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
      })()`);
      try {
        assert.ok(await until(() => read().includes('<!-- open-artifacts:usage'), 5000));
        const original = read();
        for (const [text, html, expected] of [
          ['Tomato pepper', '<b>Tomato</b><span>pepper</span>', 'Tomato pepper'],
          ['A\tB\nC\tD', '<table><tr><td>A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr></table>', 'A\tB\n\nC\tD'],
          ['Smoke\nPaper\nInk\nGuide\n', '<p>Smoke</p><ul><li><i>Paper</i></li><li><b>Ink</b></li></ul><p><a href="https://example.org">Guide</a></p>',
            'Smoke\n\n- *Paper*\n- **Ink**\n\n[Guide](https://example.org)'],
          ['North\nSouth', '<p><b>North</b></p><p>South</p>', '**North**\n\nSouth'],
          ['Two words', 'Two<a href="https://example.org/blank"> </a>words', 'Two words'],
          ['', '<img alt="A small leaf" src="https://example.org/picture" onerror="window.clipboardScript=true">', 'A small leaf'],
        ]) {
          await paste(text, html);
          assert.ok(await until(() => read().includes(expected), 3500), read().slice(0, 180));
          assert.equal(await page.evaluate("!!window.clipboardScript || !!document.querySelector('[contenteditable] img')"), false);
          assert.doesNotMatch(read(), /example.org\/blank/);
          await page.press('z', undoKey);
          assert.ok(await until(() => read() === original, 3500), 'the complete paste is undone in one step');
        }
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('round-trips line breaks, adjacent emphasis and code spans with internal ticks', T, async () => {
      const { root, url } = await ctx.openNew('inline-runs', (ctx, root) => {
        ctx.spec.make(ctx, root);
        fs.writeFileSync(path.join(root, README), '# Notes\n\nLine one  \nSecond line\nwrapped.\n\n> Quote  \n> Attribution\n');
      });
      const box = `document.querySelector('[contenteditable][aria-label="README.md"]')`;
      const read = () => fs.readFileSync(path.join(root, README), 'utf8');
      const browser = await ctx.browser();
      let page = await browser.load(url, { ready: box });
      try {
        assert.equal(await page.evaluate(`${box}.querySelectorAll('p br').length`), 2, 'hard breaks in a paragraph and a quote');
        assert.equal(await page.evaluate(`${box}.querySelector('p').innerText`), 'Line one\nSecond line wrapped.');
        await page.evaluate(`(() => {
          const box = ${box};
          box.focus();
          const p = box.querySelector('p');
          p.innerHTML = '<b>One</b><strong> two</strong><br>Read <code>x&#96;y</code> <i>to</i><em>day</em>.';
          box.dispatchEvent(new InputEvent('input', { bubbles: true }));
        })()`);
        assert.ok(await until(() => read().includes('**One two**  \nRead ``x`y`` *today*.'), 4200), read());
        await page.close();
        page = await browser.load(url, { ready: box });
        assert.equal(await page.evaluate(`${box}.querySelector('strong')?.textContent`), 'One two');
        assert.equal(await page.evaluate(`${box}.querySelector('em')?.textContent`), 'today');
        assert.equal(await page.evaluate(`${box}.querySelector('code')?.textContent`), 'x`y');
        assert.equal(await page.evaluate(`${box}.querySelectorAll('p br').length`), 2);
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('saves the selected formatting from the keyboard after focusing the toolbar', T, async () => {
      const { root, url } = await ctx.openNew('keyboard-bold');
      const box = `document.querySelector('[contenteditable][aria-label="README.md"]')`;
      const bold = `document.querySelector('[role=toolbar] [aria-label="Bold"]')`;
      const read = () => fs.readFileSync(path.join(root, README), 'utf8');
      const page = await (await ctx.browser()).load(url, { ready: box });
      try {
        await page.evaluate(`(() => {
          ${box}.focus();
          const line = ${box}.querySelector('p').firstChild;
          getSelection().setBaseAndExtent(line, 4, line, 17);
        })()`);
        assert.ok(await page.waitFor(`!!${bold}`, 2000));
        await page.evaluate(`${bold}.focus()`);
        await page.press('Enter');
        assert.ok(await until(() => read().includes('The **design system** the smoke'), 3500), read());
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('turns a typed block marker into a heading, quote or list in one undo step', T, async () => {
      const { root, url } = await ctx.openNew('book-marker');
      const box = `document.querySelector('[contenteditable][aria-label="README.md"]')`;
      const page = await (await ctx.browser()).load(url, { ready: box });
      const read = () => fs.readFileSync(path.join(root, README), 'utf8');
      try {
        for (const [marker, result] of [['##', 'h2:not([data-level])'], ['>', 'blockquote'], ['-', 'ul li'], ['1.', 'ol li']]) {
          await page.evaluate(`(() => {
            const editor = ${box};
            editor.focus();
            const words = editor.querySelector('p').firstChild;
            document.getSelection().collapse(words, 0);
          })()`);
          await page.type(marker + ' ');
          const converted = `[...${box}.querySelectorAll('${result}')].some(el => el.textContent.startsWith('The design system'))`;
          assert.ok(await page.waitFor(converted, 1950), marker + ': ' + await page.evaluate(`${box}.innerHTML.slice(-250)`));
          await page.press('z', undoKey);
          const restored = `${box}.querySelector('p')?.textContent.replaceAll('\\u00a0', ' ').startsWith(${JSON.stringify(marker + ' The design')})`;
          assert.ok(await page.waitFor(restored, 1700), 'restore marker in one undo ' + await page.evaluate(`${box}.innerHTML.slice(-250)`));
          await page.press('z', { ...undoKey, shift: true });
          assert.ok(await page.waitFor(converted, 1700), 'redo the format in one step');
          await page.press('z', undoKey);
          assert.ok(await page.waitFor(restored, 1700));
          await page.press('z', undoKey);
          assert.ok(await page.waitFor(`${box}.querySelector('p')?.textContent.startsWith('The design')`, 1800));
        }
        assert.ok(await until(() => read().includes('\n\nThe design system'), 4600));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('combines edits from the Markdown source field and the file during a focused save', T, async () => {
      const { root, url } = await ctx.openNew('source-save');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const file = path.join(root, README);
      const field = `document.querySelector('[data-system-section=overview] textarea')`;
      try {
        await clickOn(page, `document.querySelector('button[aria-label="Edit Markdown source"]')`);
        assert.ok(await page.waitFor(`document.activeElement === ${field}`, 1700));
        await page.evaluate(`${field}.setSelectionRange(2, 14)`);
        await page.type('Edited title');
        fs.appendFileSync(file, '\nAnother paragraph from disk.\n');
        await new Promise((resolve) => setTimeout(resolve, 750));
        await page.press('s', undoKey);
        const both = () => /^# Edited title[\s\S]*Another paragraph from disk\./.test(fs.readFileSync(file, 'utf8'));
        assert.ok(await until(both, 6500), fs.readFileSync(file, 'utf8'));
        assert.equal(await page.evaluate(`document.activeElement === ${field}`), true);
        await page.press('Escape');
        assert.ok(await page.waitFor(textIn('Another paragraph from disk.'), 1900));
        assert.ok(both());
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('keeps a following word on its own line after replacing the first word with a line from the clipboard', T, async () => {
      const { root, url } = await ctx.openNew('paste-break');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const read = () => fs.readFileSync(path.join(root, README), 'utf8');
      try {
        await page.evaluate(`(() => {
          const box = document.querySelector('[contenteditable][aria-label="README.md"]');
          box.focus();
          const word = box.querySelector('p').firstChild;
          getSelection().setBaseAndExtent(word, 0, word, 4);
          const clipboardData = new DataTransfer();
          clipboardData.setData('text/plain', 'Heading\\r\\n');
          box.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
        })()`);
        assert.ok(await until(() => /Heading\n+design system/.test(read()), 4000), read().slice(0, 180));
        await page.press('z', undoKey);
        assert.ok(await until(() => read().includes('The design system the smoke test opens.'), 4000));
      } finally {
        await page.close();
      }
    });

    it('triple-clicks the same paragraph before and after the toolbar opens and keeps the toolbar in reach', T, async () => {
      const { url } = await ctx.openNew('triple-click', (ctx, root) => {
        ctx.spec.make(ctx, root);
        fs.appendFileSync(path.join(root, README), '\n\n' + Array.from({ length: 48 }, (_, i) => 'Measure twice, sample ' + i + '.').join('\n\n') + '\n');
      });
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const para = `document.querySelector('[contenteditable][aria-label="README.md"] p')`;
      const tools = "document.querySelector('[role=toolbar]')";
      try {
        const { x, y, text } = await page.evaluate(`(() => {
          const r = ${para}.getBoundingClientRect();
          return { x: r.left + 30, y: r.top + r.height / 2, text: ${para}.textContent };
        })()`);
        for (let clicks = 1; clicks <= 3; clicks++) {
          for (const type of ['mousePressed', 'mouseReleased']) {
            await page.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: clicks });
          }
          if (clicks === 1) assert.ok(await page.waitFor(tools, 1500));
        }
        assert.equal(await page.evaluate('getSelection().toString()'), text);
        for (const width of [1050, 360, 320]) {
          await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 740, deviceScaleFactor: 1, mobile: false });
          await page.evaluate(`document.querySelectorAll('[contenteditable][aria-label="README.md"] p')[30].scrollIntoView({ block:'center' })`);
          assert.ok(await inEditor(page, `(() => {
            const r = ${tools}?.getBoundingClientRect();
            const top = document.querySelector('main').getBoundingClientRect().top;
            return r && r.top >= top && r.bottom <= top + 110 && r.left >= 0 && r.right <= innerWidth;
          })()`, 2500), 'formatting is out of reach at ' + width);
        }
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('edits the rendered brand book, preserves untouched Markdown and recovers an unsaved edit on reload', T, async () => {
      const { root, url } = await ctx.openNew('rich');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const readme = path.join(root, README);
      const editor = `document.querySelector('[contenteditable=true][aria-label="README.md"]')`;
      try {
        await page.evaluate(`(() => {
          const box = ${editor};
          box.focus();
          const range = document.createRange();
          range.selectNodeContents(box.querySelector('p'));
          const selection = getSelection();
          selection.removeAllRanges(); selection.addRange(range);
          document.execCommand('bold');
        })()`);
        assert.ok(await until(() => /\*\*The design system the smoke test opens\. Warm paper surfaces, one terracotta accent\.\*\*/.test(fs.readFileSync(readme, 'utf8')), 10000), 'formatted text did not reach README.md');
        assert.match(fs.readFileSync(readme, 'utf8'), /^# Smoke System/m);
        await page.cdp('Network.setBlockedURLs', { urls: ['*/_api/publish*'] });
        await page.evaluate(`(() => {
          const range = document.createRange(); range.selectNodeContents((${editor}).querySelector('p')); range.collapse(false);
          const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
          document.execCommand('insertText', false, ' Restored draft.');
        })()`);
        assert.ok(await page.waitFor(textIn('Restored draft.'), 3000));
        await page.cdp('Page.reload', { ignoreCache: true });
        assert.ok(await page.waitFor(textIn('has unsaved edits recovered from this tab'), 10000), 'unsaved work was not offered after reload');
        await page.cdp('Network.setBlockedURLs', { urls: [] });
        await clickOn(page, buttonNamed('Keep mine'), 'Keep mine');
        assert.ok(await until(() => fs.readFileSync(readme, 'utf8').includes('Restored draft.'), 10000));
      } finally {
        await page.close();
      }
    });

    it('keeps a README change made on disk while the README editor has focus', T, async () => {
      const { root, url } = await ctx.openNew('outside');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const readme = path.join(root, README);
      const editor = `document.querySelector('[contenteditable=true][aria-label="README.md"]')`;
      const typeAtEnd = text => page.evaluate(`(() => {
        const range = document.createRange(); range.selectNodeContents((${editor}).querySelector('p')); range.collapse(false);
        const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
        document.execCommand('insertText', false, ${JSON.stringify(text)});
      })()`);
      try {
        await page.evaluate(`(${editor}).focus()`);
        await typeAtEnd(' Typed first.');
        assert.ok(await until(() => fs.readFileSync(readme, 'utf8').includes('Typed first.'), 10000), 'the first edit did not save');
        await new Promise(resolve => setTimeout(resolve, 1500));
        fs.appendFileSync(readme, '\nWritten on disk by the agent.\n');
        // The editor shows no sign of a change it holds back while focused: give the page time to take it.
        await new Promise(resolve => setTimeout(resolve, 3000));
        await typeAtEnd(' Typed after.');
        assert.ok(await until(() => fs.readFileSync(readme, 'utf8').includes('Typed after.'), 10000), 'the second edit did not save');
        assert.match(fs.readFileSync(readme, 'utf8'), /Written on disk by the agent\./, 'the disk change was written over');
        await page.evaluate(`(${editor}).blur()`);
        await new Promise(resolve => setTimeout(resolve, 1000));
        await page.evaluate(`(${editor}).focus()`);
        await typeAtEnd(' Typed last.');
        assert.ok(await until(() => fs.readFileSync(readme, 'utf8').includes('Typed last.'), 10000), 'the last edit did not save');
        const text = fs.readFileSync(readme, 'utf8');
        assert.match(text, /Written on disk by the agent\./, 'a later save dropped the disk change');
        assert.match(text, /Typed first\. Typed after\./);
      } finally {
        await page.close();
      }
    });

    it('keeps the typed text and says so when the disk changes the line being typed', T, async () => {
      const { root, url } = await ctx.openNew('clash');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const readme = path.join(root, README);
      const editor = `document.querySelector('[contenteditable=true][aria-label="README.md"]')`;
      const typeAtEnd = text => page.evaluate(`(() => {
        const range = document.createRange(); range.selectNodeContents((${editor}).querySelector('p')); range.collapse(false);
        const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
        document.execCommand('insertText', false, ${JSON.stringify(text)});
      })()`);
      try {
        await page.evaluate(`(${editor}).focus()`);
        await typeAtEnd(' Typed first.');
        assert.ok(await until(() => fs.readFileSync(readme, 'utf8').includes('Typed first.'), 10000), 'the first edit did not save');
        await new Promise(resolve => setTimeout(resolve, 1500));
        const savedOutside = fs.readFileSync(readme, 'utf8').replace('Typed first.', 'Typed first. Changed on disk.');
        fs.writeFileSync(readme, savedOutside);
        await new Promise(resolve => setTimeout(resolve, 3000));
        await typeAtEnd(' Typed after.');
        assert.ok(await until(() => fs.readFileSync(readme, 'utf8').includes('Typed after.'), 10000), 'the second edit did not save');
        assert.match(fs.readFileSync(readme, 'utf8'), /Typed first\. Typed after\./);
        assert.ok(await page.waitFor(`document.body.textContent.includes('README also changed outside the page on the lines you are editing')`, 5000), 'no warning');
        // Read versions that History can reopen. A save can rename a temporary file during a directory scan.
        const { versions } = await (await fetch(new URL('_api/history', url))).json();
        const snapshots = await Promise.all(versions.map(async ({ n }) => {
          const file = await fetch(new URL(`_api/history/file?n=${n}&path=${encodeURIComponent(README)}`, url));
          assert.equal(file.status, 200, `could not open README from version ${n}`);
          return file.text();
        }));
        assert.ok(snapshots.includes(savedOutside), 'History opens the complete version saved by the other writer');
      } finally {
        await page.close();
      }
    });

    it('unlocks the editor when an invalid creation marker is repaired on disk', T, async () => {
      const { root, url } = await ctx.openNew('marker', (ctx, root) => {
        ctx.spec.make(ctx, root);
        fs.writeFileSync(path.join(root, 'project/design-system.json'), JSON.stringify({ ...indexOf(root), createdOnFiles: true }));
      });
      const page = await (await ctx.browser()).load(url, { ready: textIn('Editing is paused') });
      try {
        assert.equal(await page.evaluate(`document.querySelectorAll('[contenteditable=true]').length`), 0);
        fs.writeFileSync(path.join(root, 'project/design-system.json'), JSON.stringify({ ...indexOf(root), createdOnFiles: { v: 1, at: new Date().toISOString() } }));
        assert.ok(await page.waitFor(`document.querySelector('[contenteditable=true][aria-label="README.md"]')`, 10000));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('moves the whole cross-group selection from the context menu, checking every name before moving', T, async () => {
      const { root, url } = await ctx.openNew('group-menu', (ctx, root) => {
        ctx.spec.make(ctx, root);
        for (const [folder, name, color] of [['Blue', 'a.png', 90], ['Red', 'b.png', 120], ['Home', 'b.png', 150]]) {
          const dir = path.join(root, 'project/assets', folder);
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(path.join(dir, name), png([color, 7, 8]));
          fs.writeFileSync(path.join(dir, 'README.md'), folder);
        }
      });
      const tile = (group, file) => `document.getElementById('ds-asset-' + encodeURIComponent(${JSON.stringify(`${group}/${file}`)}))`;
      const item = (label) => `[...document.querySelectorAll('[role=menuitem]')].find(b => b.innerText.trim() === ${JSON.stringify(label)})`;
      const open = async () => {
        await page.evaluate(`(() => {
          const target = ${tile('Red', 'b.png')};
          target.scrollIntoView({ block: 'center' });
          target.focus();
          target.dispatchEvent(new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true, cancelable: true }));
        })()`);
        assert.ok(await page.waitFor(`!!${item('Home')}`, 2000), 'the menu lists destinations');
      };
      const dir = path.join(root, 'project/assets');
      const page = await (await ctx.browser()).load(url, { ready: tile('Blue', 'a.png') });
      try {
        await page.evaluate(`${tile('Blue', 'a.png')}.click()`);
        await page.evaluate(`${tile('Red', 'b.png')}.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))`);
        await open();
        for (const label of ['Rename', 'Details', 'Download']) {
          assert.equal(await page.evaluate(`${item(label)}?.getAttribute('aria-disabled')`), 'true', label);
          assert.equal(await page.evaluate(`${item(label)}?.getAttribute('aria-description')`), 'Works on one file at a time');
        }
        await clickOn(page, item('Home'));
        assert.ok(await page.waitFor(textIn('A group or file with that name already exists.'), 3000));
        for (const file of ['Blue/a.png', 'Red/b.png']) assert.ok(fs.existsSync(path.join(dir, file)));
        assert.ok(!fs.existsSync(path.join(dir, 'Home/a.png')));
        assert.deepEqual(fs.readFileSync(path.join(dir, 'Home/b.png')), png([150, 7, 8]));
        await open();
        await clickOn(page, item('New group'));
        const input = `document.querySelector('[data-modal-dialog] input')`;
        assert.ok(await page.waitFor(`!!${input} && ${input} === document.activeElement`, 2400), 'the new group takes focus after the menu closes');
        await page.cdp('Input.insertText', { text: 'K\u00fcste' });
        await page.press('Enter');
        assert.ok(await until(() => fs.existsSync(path.join(dir, 'K\u00fcste/b.png')), 8000));
        assert.deepEqual(fs.readFileSync(path.join(dir, 'K\u00fcste/a.png')), png([90, 7, 8]));
        assert.deepEqual(fs.readFileSync(path.join(dir, 'K\u00fcste/b.png')), png([120, 7, 8]));
        for (const file of ['Blue/a.png', 'Red/b.png']) assert.ok(!fs.existsSync(path.join(dir, file)));
        for (const group of ['Blue', 'Red', 'Home']) assert.equal(fs.readFileSync(path.join(dir, group, 'README.md'), 'utf8'), group);
        assert.deepEqual(indexOf(root).assetGroups['K~c3~bcste'].order, ['a.png', 'b.png']);
        assert.ok(await page.waitFor(`document.activeElement === ${tile('K\u00fcste', 'a.png')}`, 3200), 'the moved file gets focus');
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('moves a selection and renames its group with the physical files and group notes', T, async () => {
      const { root, url } = await ctx.openNew('groups', (ctx, root) => {
        ctx.spec.make(ctx, root);
        fs.mkdirSync(path.join(root, 'project/assets/Logos'), { recursive: true });
        fs.mkdirSync(path.join(root, 'project/assets/目标'), { recursive: true });
        fs.writeFileSync(path.join(root, 'project/assets/目标/README.md'), 'Group note');
        for (const file of ['first.png', 'second.png']) fs.writeFileSync(path.join(root, 'project/assets/Logos', file), png([6, 7, 8]));
      });
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      try {
        await clickOn(page, `[...document.querySelectorAll('nav button')].find(b => b.textContent.startsWith('Assets'))`, 'Assets');
        await page.evaluate(`(async () => {
          const tiles = [...document.querySelectorAll('figure')].filter(el => /first\\.png|second\\.png/.test(el.innerText));
          for (const [i, tile] of tiles.entries()) {
            tile.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: i > 0 }));
            await new Promise(requestAnimationFrame);
          }
        })()`);
        assert.ok(await page.waitFor(textIn('2 selected'), 5000));
        await page.evaluate(`(() => {
          const select = document.querySelector('[aria-label="Move selected files to group"]');
          select.value = '目标'; select.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        const dir = path.join(root, 'project/assets');
        assert.ok(await until(() => fs.existsSync(path.join(dir, '目标/second.png')), 8000));
        await page.evaluate(`document.querySelector('[aria-label="Rename group 目标"]').click()`);
        await page.evaluate(`document.querySelector('[aria-label="Group name"]').select()`);
        await page.type('Library');
        await page.press('Enter');
        // The group note can reach disk before the images and the updated index.
        assert.ok(await until(() => ['README.md', 'first.png', 'second.png'].every(file =>
          fs.existsSync(path.join(dir, 'Library', file))) && indexOf(root).assetGroups?.Library, 8000));
        assert.equal(fs.readFileSync(path.join(dir, 'Library/README.md'), 'utf8'), 'Group note');
        assert.deepEqual(fs.readFileSync(path.join(dir, 'Library/first.png')), png([6, 7, 8]));
        assert.deepEqual(fs.readFileSync(path.join(dir, 'Library/second.png')), png([6, 7, 8]));
        assert.ok(indexOf(root).assetGroups.Library);
        assert.ok(!fs.existsSync(path.join(dir, 'Logos/first.png')));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('drops a folder on the overview and keeps nested documents readable at their project paths', T, async () => {
      const { root, url } = await ctx.openNew('folder');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      try {
        await page.evaluate(`(() => {
          const file = new File(['Brand guidance'], 'guide.md', { type: 'text/markdown' });
          Object.defineProperty(file, 'webkitRelativePath', { value: '手册/notes/guide.md' });
          const dt = new DataTransfer(); dt.items.add(file);
          document.querySelector('[data-system-section=overview]').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
        })()`);
        const guide = path.join(root, 'project/assets/手册/notes/guide.md');
        assert.ok(await until(() => fs.existsSync(guide), 8000));
        assert.equal(fs.readFileSync(guide, 'utf8'), 'Brand guidance');
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('files dropped on an asset group are uploaded into it', T, async () => {
      const { root, url } = await ctx.openNew('drop');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Smoke System'), settle: 800 });
      try {
        await clickOn(page, `[...document.querySelectorAll('nav button, nav a, aside button, aside a')].find(b => b.textContent.trim().startsWith('Assets'))`, 'Assets in the sidebar');
        const section = `[...document.querySelectorAll('section')].find(s => s.querySelector('h2')?.textContent.trim().startsWith('Logos'))`;
        assert.ok(await page.waitFor(section, 10000), 'no Logos group on the Assets page');
        const bytes = [...png([4, 5, 6])];
        await page.evaluate(`(() => {
          const dt = new DataTransfer();
          dt.items.add(new File([new Uint8Array(${JSON.stringify(bytes)})], 'Dropped.png', { type: 'image/png' }));
          const target = ${section};
          target.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
          target.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
        })()`);
        let record;
        assert.ok(
          await until(() => (record = Object.values(indexOf(root).assetGroups.Logos.files).find(r => r.name === 'Dropped.png')), 15000),
          `nothing added to Logos: ${JSON.stringify(indexOf(root).assetGroups.Logos)}`,
        );
        assert.equal(record.type, 'image/png');
        assert.match(record.blob, /^[0-9a-f]{32}$/);
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('rejects broken image headers before upload and finishes the rest of the batch', T, async () => {
      const { root, url } = await ctx.openNew('image-contents');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Smoke System') });
      try {
        await page.evaluate(`(() => {
          const send = window.fetch;
          window.uploads = 0;
          window.fetch = (...args) => {
            if (String(args[0]).includes('/_api/assets')) window.uploads++;
            return send(...args);
          };
          const dt = new DataTransfer();
          dt.items.add(new File(['corrupt'], 'bad.JPG', { type: 'image/jpeg' }));
          dt.items.add(new File([], 'empty.svg', { type: 'image/svg+xml' }));
          dt.items.add(new File([new Uint8Array(${JSON.stringify([...png([7, 4, 8])])})], 'sound.png'));
          const input = document.querySelector('[data-system-section=assets] section input[type=file]');
          input.files = dt.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        const group = () => Object.values(indexOf(root).assetGroups.Logos.files);
        assert.ok(await until(() => group().some((r) => r.name === 'sound.png'), 8000), 'the good image is still saved');
        assert.equal(await page.evaluate('window.uploads'), 1, 'rejected images never reach storage');
        assert.ok(!group().some((r) => ['bad.JPG', 'empty.svg'].includes(r.name)));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('refuses dropped links outside text fields without swallowing text edits', T, async () => {
      const { url } = await ctx.openNew('drop-text');
      const input = `document.querySelector('input[aria-label="space-4 value"]')`;
      const page = await (await ctx.browser()).load(url, { ready: input });
      try {
        const accepts = (target, event) => page.evaluate(`(() => {
          const dt = new DataTransfer();
          dt.setData('text/uri-list', 'https://example.org/');
          return ${target}.dispatchEvent(new DragEvent('${event}', { bubbles: true, cancelable: true, dataTransfer: dt }));
        })()`);
        for (const event of ['dragover', 'drop']) {
          assert.equal(await accepts('document.querySelector("main")', event), false, event);
          assert.equal(await accepts(input, event), true);
        }
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('retries a busy upload and ignores a response with no asset URL', T, async () => {
      const { root, url } = await ctx.openNew('upload-retry');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Smoke System') });
      try {
        await page.evaluate(`(() => {
          const fetchFile = window.fetch;
          window.attempts = 0;
          window.fetch = (...args) => {
            if (String(args[0]).includes('/_api/assets')) {
              window.attempts++;
              if (window.attempts === 1) return Promise.resolve(Response.json({ code: 'rate_limited' }, { status: 429 }));
              if (window.attempts === 3) return Promise.resolve(Response.json({ id: 'f'.repeat(32), sizeBytes: 42 }));
            }
            return fetchFile(...args);
          };
          const dt = new DataTransfer();
          for (const name of ['queued.png', 'invalid.png']) dt.items.add(new File([new Uint8Array(${JSON.stringify([...png([7, 4, 8])])})], name, { type: 'image/png' }));
          const input = document.querySelector('[data-system-section=assets] section input[type=file]');
          input.files = dt.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        assert.ok(await page.waitFor('window.attempts === 3', 7500));
        assert.ok(await page.waitFor(textIn('Could not upload invalid.png'), 2500));
        const records = () => Object.values(indexOf(root).assetGroups.Logos.files);
        assert.ok(await until(() => records().some((r) => r.name === 'queued.png'), 6000));
        assert.ok(!records().some((r) => r.name === 'invalid.png'));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('files dropped on another section go where they landed once they are in', T, async () => {
      const { root, url } = await ctx.openNew('drop-jump');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Smoke System'), settle: 800 });
      const current = `document.querySelector('nav [aria-current=page]')?.textContent.trim() ?? ''`;
      try {
        await clickOn(page, `[...document.querySelectorAll('nav button')].find(b => b.textContent.trim().startsWith('Colors'))`, 'Colors');
        assert.ok(await page.waitFor(`${current}.startsWith('Colors')`, 5000), await page.evaluate(current));
        const bytes = [...png([4, 5, 6])];
        await page.evaluate(`(() => {
          const dt = new DataTransfer();
          dt.items.add(new File([new Uint8Array(${JSON.stringify(bytes)})], 'Landed.png', { type: 'image/png' }));
          document.querySelector('[data-system-section=colors]').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
        })()`);
        assert.ok(await until(() => Object.values(indexOf(root).assetGroups ?? {}).some(group => Object.values(group.files ?? {}).some(r => r.name === 'Landed.png')), 15000), 'the dropped file did not land');
        assert.ok(await page.waitFor(`${current}.startsWith('Assets')`, 5000), `stayed on ${await page.evaluate(current)}`);
        // Only fonts: Typography, even with the toast that says they were added on screen.
        await clickOn(page, `[...document.querySelectorAll('nav button')].find(b => b.textContent.trim().startsWith('Colors'))`, 'Colors again');
        assert.ok(await page.waitFor(`${current}.startsWith('Colors')`, 5000), await page.evaluate(current));
        await page.evaluate(`(() => {
          const dt = new DataTransfer();
          dt.items.add(new File([new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0, 1, 0, 0])], 'Landed-Bold.woff2', { type: 'font/woff2' }));
          document.querySelector('[data-system-section=colors]').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
        })()`);
        assert.ok(await until(() => fs.existsSync(path.join(root, 'project/fonts/Landed-Bold.woff2')), 15000), 'the dropped font did not land');
        assert.ok(await page.waitFor(`${current}.startsWith('Typography')`, 5000), `stayed on ${await page.evaluate(current)}`);
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('ranges across asset tiles, cancels in the dialog and returns to a surviving tile after removal', T, async () => {
      const { root, url } = await ctx.openNew('keyboard-assets', (ctx, root) => {
        ctx.spec.make(ctx, root);
        for (const group of ['Logos', 'Marks']) {
          const dir = path.join(root, 'project/assets', group);
          fs.mkdirSync(dir, { recursive: true });
          for (const [i, file] of ['a.png', 'b.png'].entries()) fs.writeFileSync(path.join(dir, file), png([i, 26, 3, 255]));
        }
      });
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const selected = `document.querySelectorAll('figure.ring-2').length`;
      try {
        await clickOn(page, `[...document.querySelectorAll('nav button')].find(b => b.innerText.startsWith('Assets'))`);
        await clickOn(page, `document.querySelector('figure')`);
        await page.press('a', undoKey);
        assert.ok(await page.waitFor(`${selected} === 4`, 2300));
        await page.press('Escape');
        assert.ok(await page.waitFor(`${selected} === 0`, 2200));
        await clickOn(page, `document.querySelector('figure')`);
        await page.press('ArrowRight', { shift: true });
        assert.ok(await page.waitFor(`${selected} === 2`));
        await page.press('Delete');
        const dialog = `document.querySelector('[data-modal-dialog]')`;
        assert.ok(await page.waitFor(`${dialog}?.textContent.includes('Delete 2 files?') && ${dialog}.contains(document.activeElement)`));
        await page.press('F6');
        assert.ok(await page.evaluate(`!!${dialog}?.contains(document.activeElement)`), 'F6 stays inside a modal');
        await page.press('Escape');
        assert.ok(await inEditor(page, `!${dialog} && document.activeElement.matches('figure')`));
        await page.press('Backspace');
        assert.ok(await page.waitFor(`${dialog}?.textContent.includes('Delete 2 files?') && ${dialog}.contains(document.activeElement)`));
        await clickOn(page, `[...${dialog}.querySelectorAll('button')].find(b=>b.textContent === 'Delete')`);
        assert.ok(await page.waitFor(`document.querySelectorAll('figure').length === 2 && document.activeElement === document.querySelector('figure')`, 5000));
        assert.equal(fs.existsSync(path.join(root, 'project/archived/assets/Logos/b.png')), true);
        assert.ok(indexOf(root).assetGroups.Logos, 'the group is still there');
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('loads asset pictures near the viewport and waits for a distant tile until scrolling', T, async () => {
      const { url } = await ctx.openNew('asset-loading', (ctx, root) => {
        ctx.spec.make(ctx, root);
        const logos = path.join(root, 'project/assets/Logos');
        fs.mkdirSync(logos, { recursive: true });
        for (let i = 10; i < 70; i++) fs.writeFileSync(path.join(logos, `tile-${i}.png`), png([i, 80, 120]));
      });
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const tile = n => `document.querySelector('[data-asset-tile="Logos/tile-${n}.png"] img')`;
      try {
        assert.ok(await page.waitFor(tile(69), 5000));
        await page.evaluate(`${tile(10)}.scrollIntoView({ block: 'start', behavior: 'instant' })`);
        assert.ok(await page.waitFor(`${tile(10)}.naturalWidth > 0`, 5000));
        assert.equal(await page.evaluate(`performance.getEntriesByName(${tile(69)}.src, 'resource').length`), 0, 'the last picture was fetched before scrolling to it');
        await page.evaluate(`${tile(69)}.scrollIntoView({ block: 'center', behavior: 'instant' })`);
        assert.ok(await page.waitFor(`${tile(69)}.naturalWidth > 0`, 5000));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('expands large groups for a hidden search result and selects every tile', T, async () => {
      const { url } = await ctx.openNew('many-tiles', (ctx, root) => {
        ctx.spec.make(ctx, root);
        const dir = path.join(root, 'project/assets/Logos');
        fs.mkdirSync(dir, { recursive: true });
        for (let i = 10; i < 74; i++) fs.writeFileSync(path.join(dir, `asset-${i}.png`), png([i, 8, 3, 255]));
      });
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      try {
        assert.ok(await page.waitFor(`document.querySelectorAll('figure').length === 60 && ${textIn('Show all 64 files')}`, 3000));
        await page.evaluate(`document.querySelector('[data-search]').focus()`);
        await page.cdp('Input.insertText', { text: 'asset-73' });
        await page.press('Enter');
        assert.ok(await page.waitFor(`document.querySelectorAll('figure').length === 64 &&
          document.querySelector('figure[data-focused] img')?.alt === 'asset-73.png'`, 3500));
        await page.evaluate(`document.querySelector('figure[data-focused]').focus()`);
        await page.press('a', undoKey);
        assert.ok(await page.waitFor(`document.querySelectorAll('figure.ring-2').length === 64`));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('Shift picks a run of tiles from the last one picked, and Shift on a picked tile lets it go', T, async () => {
      const { url } = await ctx.openNew('pick-run', (ctx, root) => {
        ctx.spec.make(ctx, root);
        const logos = path.join(root, 'project/assets/Logos');
        fs.mkdirSync(logos, { recursive: true });
        for (const [i, file] of ['a.png', 'b.png', 'c.png', 'd.png'].entries()) fs.writeFileSync(path.join(logos, file), png([i, 7, 8]));
      });
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const tap = (name, keys = {}) => page.evaluate(`[...document.querySelectorAll('figure')].find(el => el.innerText.startsWith(${JSON.stringify(name)})).dispatchEvent(new MouseEvent('click', { bubbles: true, ...${JSON.stringify(keys)} }))`);
      const picked = `[...document.querySelectorAll('figure.ring-2')].map(el => el.querySelector('img')?.alt).sort().join(',')`;
      try {
        await clickOn(page, `[...document.querySelectorAll('nav button')].find(b => b.textContent.startsWith('Assets'))`, 'Assets');
        assert.ok(await page.waitFor(`document.querySelectorAll('figure').length >= 4`, 8000));
        await tap('a.png');
        await tap('c.png', { shiftKey: true });
        assert.ok(await page.waitFor(`${picked} === 'a.png,b.png,c.png'`, 3000), await page.evaluate(picked));
        await tap('b.png', { shiftKey: true });
        assert.ok(await page.waitFor(`${picked} === 'a.png,c.png'`, 3000), await page.evaluate(picked));
        await tap('d.png', { metaKey: true });
        assert.ok(await page.waitFor(`${picked} === 'a.png,c.png,d.png'`, 3000), await page.evaluate(picked));
        await tap('b.png');
        assert.ok(await page.waitFor(`${picked} === 'b.png'`, 3000), await page.evaluate(picked));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('commits a provisional tile order only after a drop in that group', T, async () => {
      const { root, url } = await ctx.openNew('tile-order', (ctx, root) => {
        ctx.spec.make(ctx, root);
        const dir = path.join(root, 'project/assets/Logos');
        fs.mkdirSync(dir, { recursive: true });
        for (const file of ['a.png', 'b.png', 'c.png']) fs.writeFileSync(path.join(dir, file), png([6, 7, 8]));
      });
      const tile = (file) => `document.querySelector('[data-asset-tile="Logos/${file}.png"]')`;
      const order = () => indexOf(root).assetGroups?.Logos?.order ?? [];
      const page = await (await ctx.browser()).load(url, { ready: tile('a') });
      const drag = (file, type) => page.evaluate(`${tile(file)}.dispatchEvent(new DragEvent('${type}', {
        bubbles: true, cancelable: true, dataTransfer: window.movingFiles
      }))`);
      const first = `document.querySelector('[data-asset-tile]')?.dataset.assetTile`;
      try {
        const before = order();
        for (const release of ['outside', 'Escape', 'inside']) {
          await page.evaluate('window.movingFiles = new DataTransfer(); true');
          await drag('a', 'dragstart');
          await drag('b', 'dragenter');
          assert.ok(await page.waitFor(`${first} === 'Logos/b.png'`, 1900), 'provisional order');
          if (release === 'Escape') await page.press('Escape');
          if (release === 'inside') {
            await drag('b', 'dragover');
            assert.equal(await drag('b', 'drop'), false, 'accepted by the group');
          }
          await drag('a', 'dragend');
          if (release !== 'inside') {
            assert.ok(await page.waitFor(`${first} === 'Logos/a.png'`, 1700), release);
            assert.deepEqual(order(), before);
          }
        }
        assert.ok(await until(() => order().join(',') === 'b.png,a.png,c.png', 4600));

        // Another editor changes the order while we are still dragging the same three files.
        await page.evaluate('window.movingFiles = new DataTransfer(); true');
        await drag('b', 'dragstart');
        await drag('c', 'dragenter');
        assert.ok(await page.waitFor(`${first} === 'Logos/a.png'`, 1900));
        const index = indexOf(root);
        const fromDisk = ['c.png', 'a.png', 'b.png'];
        index.assetGroups.Logos.order = fromDisk;
        index.assetGroups.Logos.tile = 's';
        fs.writeFileSync(path.join(root, 'project/design-system.json'), JSON.stringify(index));
        assert.ok(await page.waitFor(`document.querySelector('[aria-label="Tile size for Logos"]')?.value === 's'`, 6500));
        await drag('c', 'dragover');
        await drag('c', 'drop');
        await drag('b', 'dragend');
        assert.ok(await page.waitFor(`${first} === 'Logos/c.png'`, 2400), 'keep the incoming order');
        assert.deepEqual(order(), fromDisk);
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('tiles dragged to the top of the view scroll it after a moment', T, async () => {
      const { url } = await ctx.openNew('edge-scroll', (ctx, root) => {
        ctx.spec.make(ctx, root);
        const logos = path.join(root, 'project/assets/Logos');
        fs.mkdirSync(logos, { recursive: true });
        for (const [i, file] of ['a.png', 'b.png', 'c.png'].entries()) fs.writeFileSync(path.join(logos, file), png([i, 9, 9]));
      });
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const scrolled = `document.querySelector('main').scrollTop`;
      try {
        await clickOn(page, `[...document.querySelectorAll('nav button')].find(b => b.textContent.startsWith('Assets'))`, 'Assets');
        assert.ok(await page.waitFor(`document.querySelectorAll('figure').length >= 3 && ${scrolled} > 200`, 8000), `scrolled ${await page.evaluate(scrolled)}`);
        await new Promise(resolve => setTimeout(resolve, 600));
        const from = await page.evaluate(`(() => { const r = [...document.querySelectorAll('figure')].find(el => el.innerText.startsWith('b.png')).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 3]; })()`);
        const top = await page.evaluate(`document.querySelector('main').getBoundingClientRect().top`);
        let before = 0;
        let during = 0;
        await page.dragDrop(from, [from[0], top + 6], {
          over: async () => {
            before = await page.evaluate(scrolled);
            await new Promise(resolve => setTimeout(resolve, 800));
            during = await page.evaluate(scrolled);
          },
        });
        assert.ok(during < before - 60, `the view did not scroll up: ${before} → ${during}`);
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('under reduced motion, animated SVG assets and component previews stand still, unless that would hide what they show', T, async () => {
      const spinner = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><rect x="10" y="10" width="20" height="20" fill="#336"><animateTransform attributeName="transform" type="rotate" values="0 20 20;360 20 20" dur="1s" repeatCount="indefinite"/></rect></svg>';
      const pulse = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><circle cx="20" cy="20" r="10" fill="#336" opacity="0"><animate attributeName="opacity" values="0;1;0" dur="1s" repeatCount="indefinite"/></circle></svg>';
      const { url } = await ctx.openNew('still-svg', (ctx, root) => {
        ctx.spec.make(ctx, root);
        const logos = path.join(root, 'project/assets/Logos');
        fs.mkdirSync(logos, { recursive: true });
        fs.writeFileSync(path.join(logos, 'spinner.svg'), spinner);
        fs.writeFileSync(path.join(logos, 'pulse.svg'), pulse);
        const loader = path.join(root, 'project/components/Loader');
        fs.mkdirSync(loader, { recursive: true });
        fs.writeFileSync(path.join(loader, 'README.md'), '# Loader\n\nShows that something is on its way.\n');
        fs.writeFileSync(path.join(loader, 'preview.html'), `<div id="loader">${spinner.replace('<rect', '<rect id="turning"')}${pulse.replace('<circle', '<circle id="fading"')}</div>`);
      });
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const src = name => `([...document.querySelectorAll('figure img')].find(img => img.alt === ${JSON.stringify(name)})?.getAttribute('src') ?? '')`;
      const drawn = name => `(() => { const s = ${src(name)}; return s.startsWith('data:image/svg+xml') ? decodeURIComponent(s.slice(s.indexOf(',') + 1)) : ''; })()`;
      const reduce = value => page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });
      const inPreview = `(() => { const box = document.getElementById('loader'); if (!box) return undefined; return [box.querySelector('#turning animateTransform').getAttribute('href'), box.querySelector('#fading animate').getAttribute('href')]; })()`;
      const previewState = async () => (await page.evaluateFrames(inPreview)).values.find(v => Array.isArray(v));
      try {
        await clickOn(page, `[...document.querySelectorAll('nav button')].find(b => b.textContent.startsWith('Assets'))`, 'Assets');
        assert.ok(await page.waitFor(`${src('spinner.svg')}.includes('spinner.svg') && ${src('pulse.svg')}.includes('pulse.svg')`, 8000), await page.evaluate(src('spinner.svg')));
        await reduce('reduce');
        // The spinner shows as drawn; the pulse would vanish without its animation, so it keeps running.
        const still = `(() => { const spin = ${drawn('spinner.svg')}, beat = ${drawn('pulse.svg')}; return spin.includes('animation-duration: 0s') && !spin.includes('animateTransform') && beat.includes('repeatCount="indefinite"'); })()`;
        assert.ok(await page.waitFor(still, 8000), `${await page.evaluate(src('spinner.svg'))}\n${await page.evaluate(src('pulse.svg'))}`);
        await reduce('');
        assert.ok(await page.waitFor(`${src('spinner.svg')}.includes('spinner.svg') && !${src('spinner.svg')}.startsWith('data:')`, 5000), await page.evaluate(src('spinner.svg')));

        await clickOn(page, `[...document.querySelectorAll('nav button')].find(b => b.textContent.startsWith('Components'))`, 'Components');
        await page.evaluate(`[...document.querySelectorAll('h2, h3')].find(h => h.textContent.trim() === 'Loader')?.scrollIntoView({ block: 'center' })`);
        assert.ok(await until(async () => (await previewState())?.join() === ',', 10000), `before: ${JSON.stringify(await previewState())}`);
        await reduce('reduce');
        // In the preview, the turning square is let go of; the drawing with the fade is left alone.
        assert.ok(await until(async () => {
          const [turning, fading] = (await previewState()) ?? [];
          return turning?.startsWith('#') && fading === null;
        }, 5000), `reduced: ${JSON.stringify(await previewState())}`);
        // The fade needs a visible, paused frame. A later insertion and a change of repeat count follow the preference too.
        await page.evaluateFrames(`(() => {
          const box = document.getElementById('loader');
          if (!box) return;
          const copy = document.getElementById('fading').closest('svg').cloneNode(true);
          copy.querySelector('circle').id = 'late';
          box.append(copy);
        })()`);
        const held = async (on) => (await page.evaluateFrames(`(() => {
          if (!document.getElementById('late')) return;
          return ['fading', 'late'].every(id => {
            const node = document.getElementById(id);
            return node.closest('svg').animationsPaused() === ${on} && (!${on} || +getComputedStyle(node).opacity > 0);
          });
        })()`)).values.includes(true);
        assert.ok(await until(() => held(true), 2700), 'invisible or running reduced-motion frame');
        await page.evaluateFrames(`document.querySelector('#turning animateTransform')?.setAttribute('repeatCount', '1')`);
        assert.ok(await until(async () => (await previewState())?.[0] === null, 2700));
        await reduce('');
        assert.ok(await until(async () => (await previewState())?.join() === ',', 5000), `after: ${JSON.stringify(await previewState())}`);
        assert.ok(await until(() => held(false), 2400), 'animations stayed paused after turning off reduced motion');
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('a link in the README opens a card that edits and removes it, and saves the Markdown', T, async () => {
      const { root, url } = await ctx.openNew('link-card');
      const readme = path.join(root, README);
      fs.appendFileSync(readme, '\nSee [the guide](https://example.com/guide) first.\n');
      const page = await (await ctx.browser()).load(url, { ready: textIn('See the guide first.') });
      const link = `document.querySelector('[role=textbox] a[data-target]')`;
      const card = `document.querySelector('[data-link-card]')`;
      try {
        await clickOn(page, link, 'the README link');
        assert.ok(await page.waitFor(`${card}?.textContent.includes('example.com/guide')`, 5000), 'no link card at the caret');
        assert.ok(await page.evaluate(`!!${card}.querySelector('button[aria-label="Open link"]')`));
        await clickOn(page, `${card}.querySelector('button[aria-label="Edit link"]')`, 'Edit link');
        assert.ok(await page.waitFor(`document.activeElement?.getAttribute('aria-label') === 'Link address'`, 5000));
        await page.evaluate(`document.activeElement.select()`);
        await page.type('javascript:alert(1)');
        await page.press('Enter');
        assert.ok(await page.waitFor(`${card}?.querySelector('[role=alert]')`, 3000), 'an unsafe address was taken');
        await page.evaluate(`document.activeElement.select()`);
        await page.type('Example.org/new page');
        await page.press('Escape');
        assert.ok(await page.waitFor(`document.activeElement?.getAttribute('role') === 'textbox' && ${card}?.textContent.includes('example.com/guide')`, 5000), 'Escape did not put the address back');
        await clickOn(page, `${card}.querySelector('button[aria-label="Edit link"]')`, 'Edit link');
        await page.evaluate(`document.activeElement.select()`);
        await page.type('example.org/new');
        await page.press('Enter');
        assert.ok(await until(() => fs.readFileSync(readme, 'utf8').includes('See [the guide](https://example.org/new) first.'), 10000), fs.readFileSync(readme, 'utf8'));
        await clickOn(page, link, 'the edited link');
        await clickOn(page, `${card}.querySelector('button[aria-label="Remove link"]')`, 'Remove link');
        assert.ok(await until(() => fs.readFileSync(readme, 'utf8').includes('See the guide first.'), 10000), fs.readFileSync(readme, 'utf8'));
        assert.ok(await inEditor(page, `!${card}`, 3000), 'the card stayed after the link went');
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    const linkPage = async (label) => {
      const { root, url } = await ctx.openNew(label);
      const readme = path.join(root, README);
      fs.appendFileSync(readme, '\nSee [the guide](https://example.com/guide) first.\n');
      const page = await (await ctx.browser()).load(url, { ready: textIn('See the guide first.') });
      return { readme, page };
    };
    const readmeLink = `document.querySelector('[role=textbox] a[data-target]')`;
    const linkCard = `document.querySelector('[data-link-card]')`;
    const undoKey = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const redoKey = undoKey;

    it('checks the address before F6 leaves a link, including from the keyboard shortcut', T, async () => {
      const { page, readme } = await linkPage('link-region');
      try {
        await clickOn(page, readmeLink);
        assert.ok(await page.waitFor(linkCard));
        await page.press('k', undoKey);
        assert.ok(await page.waitFor(`document.activeElement.matches('[data-link-card] input')`, 2000));
        await page.evaluate(`document.activeElement.select()`);
        await page.type('https://not valid');
        await page.press('F6');
        assert.ok(await page.waitFor(`document.activeElement.matches('[data-link-card] input[aria-invalid=true]')`, 2000));
        await page.evaluate(`document.activeElement.select()`);
        await page.type('docs.example.org/guide');
        await page.press('F6');
        assert.ok(await page.waitFor(`!!document.activeElement.closest('header,nav,[data-toast-viewport]')`, 2000));
        assert.ok(await until(() => fs.readFileSync(readme, 'utf8').includes('[the guide](https://docs.example.org/guide)'), 6000));
        await page.evaluate(`document.querySelector('[data-search]').focus()`);
        await page.press('F6');
        assert.ok(await page.waitFor(`!!document.activeElement.closest('main')`));
        await page.press('F6', { shift: true });
        assert.ok(await page.waitFor(`document.activeElement.matches('[data-search]')`));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('closes the link details before Escape finishes editing text', T, async () => {
      const { page } = await linkPage('link-escape');
      try {
        await clickOn(page, readmeLink);
        assert.ok(await page.waitFor(linkCard));
        await page.press('Escape');
        assert.ok(await inEditor(page, `!${linkCard} && document.activeElement.isContentEditable`, 1500));
        await page.press('Escape');
        assert.ok(await inEditor(page, `!document.activeElement.isContentEditable`));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('in comment mode a README link opens no link card', T, async (t) => {
      const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
      const workspace = tmpDir('ds-link-comment');
      const root = path.join(workspace, 'system');
      copyFixture('design-system', root);
      fs.appendFileSync(path.join(root, README), '\nSee [the guide](https://example.com/guide) first.\n');
      const previous = process.env.OPEN_ARTIFACTS_HOME;
      process.env.OPEN_ARTIFACTS_HOME = path.join(workspace, 'daemon');
      t.after(() => {
        if (previous === undefined) delete process.env.OPEN_ARTIFACTS_HOME;
        else process.env.OPEN_ARTIFACTS_HOME = previous;
      });
      const daemon = await startDaemon({ port: 0, quiet: true, builtinTypesDir: ctx.work });
      const browser = await ctx.browser();
      let page;
      // The editor runs in the Shell's frame: put the caret at the end of the link there.
      const caretInLink = `(() => { const link = ${readmeLink}; if (!link) return null; const box = link.closest('[role=textbox]'); box.focus(); const range = document.createRange(); range.selectNodeContents(link); range.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(range); return true; })()`;
      try {
        const artifact = await daemon.tools.call('Artifact', { action: 'adopt', folder: root, type_url: 'open-artifacts://type/design-system' }, { harness: 'cli', session: null, workspace });
        page = await browser.load(artifact.view_url, { ready: "document.querySelector('[data-comments-button]')" });
        assert.ok(await page.waitFor(readmeLink, 10000), 'no README link');
        const shellButton = "document.querySelector('[data-comments-button] button')";
        await clickOn(page, shellButton, 'Comments');
        assert.ok(await page.waitFor("document.querySelector('main[data-commenting]')", 5000), 'comment mode did not start');
        assert.ok((await page.evaluateAll(caretInLink)).includes(true));
        await new Promise(resolve => setTimeout(resolve, 500));
        assert.ok(!(await page.evaluateAll(`!!${linkCard}`)).includes(true), 'a link card showed in comment mode');
        await clickOn(page, shellButton, 'Comments');
        assert.ok(await page.waitFor("document.querySelector('.ds-pages') && !document.querySelector('main[data-commenting]')", 5000));
        assert.ok((await page.evaluateAll(caretInLink)).includes(true));
        assert.ok(await page.waitFor(linkCard, 5000), 'no link card after comment mode ended');
      } finally {
        await page?.close();
        daemon.close();
      }
    });

    it('undo puts back a link address changed in the card, and redo makes the change again', T, async () => {
      const { readme, page } = await linkPage('link-undo');
      try {
        await clickOn(page, readmeLink, 'the README link');
        assert.ok(await page.waitFor(linkCard, 5000), 'no link card');
        await clickOn(page, `${linkCard}.querySelector('button[aria-label="Edit link"]')`, 'Edit link');
        assert.ok(await page.waitFor(`document.activeElement?.getAttribute('aria-label') === 'Link address'`, 5000));
        await page.evaluate(`document.activeElement.select()`);
        await page.type('example.org/new');
        await page.press('Enter');
        assert.ok(await until(() => fs.readFileSync(readme, 'utf8').includes('(https://example.org/new)'), 10000), fs.readFileSync(readme, 'utf8'));
        assert.ok(await page.waitFor(`document.activeElement?.getAttribute('role') === 'textbox'`, 3000), 'the text did not get focus back');
        await page.press('z', undoKey);
        assert.ok(await until(() => fs.readFileSync(readme, 'utf8').includes('See [the guide](https://example.com/guide) first.'), 10000), fs.readFileSync(readme, 'utf8'));
        // The card shows again for the restored address.
        assert.ok(await page.waitFor(linkCard, 3000), 'no link card after undo');
        await page.press('z', { ...redoKey, shift: true });
        assert.ok(await until(() => fs.readFileSync(readme, 'utf8').includes('(https://example.org/new)'), 10000), `redo: ${fs.readFileSync(readme, 'utf8')}`);
        assert.ok(await page.waitFor(`${linkCard}?.textContent.includes('example.org/new')`, 3000), 'the card shows the redone address');
        await page.press('z', undoKey);
        assert.ok(await until(() => fs.readFileSync(readme, 'utf8').includes('See [the guide](https://example.com/guide) first.'), 10000), `undo after redo: ${fs.readFileSync(readme, 'utf8')}`);
        assert.ok(await page.waitFor(linkCard, 3000), 'no link card after the second undo');
        await clickOn(page, `${linkCard}.querySelector('button[aria-label="Remove link"]')`, 'Remove link');
        assert.ok(await until(() => fs.readFileSync(readme, 'utf8').includes('See the guide first.'), 10000), fs.readFileSync(readme, 'utf8'));
        await page.press('z', undoKey);
        assert.ok(await until(() => fs.readFileSync(readme, 'utf8').includes('See [the guide](https://example.com/guide) first.'), 10000), `undo after Remove: ${fs.readFileSync(readme, 'utf8')}`);
        await page.press('z', { ...redoKey, shift: true });
        assert.ok(await until(() => fs.readFileSync(readme, 'utf8').includes('See the guide first.'), 10000), `redo of Remove: ${fs.readFileSync(readme, 'utf8')}`);
        assert.ok(await inEditor(page, `!${linkCard}`, 3000), 'the card stayed after the redone Remove');
        await page.press('z', undoKey);
        assert.ok(await until(() => fs.readFileSync(readme, 'utf8').includes('See [the guide](https://example.com/guide) first.'), 10000), `undo of the redone Remove: ${fs.readFileSync(readme, 'utf8')}`);
        // Typing ends the card's undo: redo has nothing left to make again.
        await page.type('!');
        await page.press('z', { ...redoKey, shift: true });
        await new Promise(resolve => setTimeout(resolve, 600));
        assert.ok(await until(() => /See \[the guide!?\]\(https:\/\/example\.com\/guide\)!? first\./.test(fs.readFileSync(readme, 'utf8')) && fs.readFileSync(readme, 'utf8').includes('!'), 10000), `redo after typing: ${fs.readFileSync(readme, 'utf8')}`);
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('a modifier click on a link while editing opens it', T, async () => {
      const { page } = await linkPage('link-open');
      try {
        await page.evaluate(`window.opened = []; window.open = (href) => { window.opened.push(href); return null; };`);
        const middle = `(() => { const r = ${readmeLink}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`;
        let at = await page.evaluate(middle);
        await page.click(at.x, at.y);
        assert.ok(await page.waitFor(linkCard, 5000));
        assert.deepEqual(await page.evaluate('window.opened'), [], 'a plain click opened the link');
        // The format bar shows above the text once it is being edited, so the link moved.
        at = await page.evaluate(middle);
        await page.click(at.x, at.y, undoKey);
        assert.ok(await page.waitFor(`window.opened.length === 1`, 3000), 'the modifier click did not open the link');
        assert.equal(await page.evaluate('window.opened[0]'), 'https://example.com/guide');
      } finally {
        await page.close();
      }
    });

    it('Link on selected words opens an address field; an address left behind is kept for those words, Escape drops it, Enter adds the link', T, async () => {
      const { root, url } = await ctx.openNew('link-field');
      const readme = path.join(root, README);
      fs.appendFileSync(readme, '\nRead the style notes first.\n');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Read the style notes first.') });
      const box = `[...document.querySelectorAll('[role=textbox]')].find(b => b.textContent.includes('the style notes'))`;
      const pick = `(() => {
        const box = ${box}; box.focus();
        const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        let node; while ((node = walker.nextNode()) && !node.data.includes('style notes'));
        const at = node.data.indexOf('style notes');
        document.getSelection().setBaseAndExtent(node, at, node, at + 'style notes'.length);
        return true;
      })()`;
      const linkButton = `document.querySelector('[role=toolbar] button[aria-label="Link"]')`;
      const field = `document.querySelector('input[aria-label="Link URL"]')`;
      const said = text => `document.querySelector('[role=status]')?.textContent.includes(${JSON.stringify(text)})`;
      try {
        await clickOn(page, box, 'the README text');
        await page.evaluate(pick);
        assert.ok(await page.waitFor(`${linkButton} && !${linkButton}.disabled`, 5000), 'Link stayed off with words selected');
        await clickOn(page, linkButton, 'Link');
        assert.ok(await page.waitFor(`document.activeElement === ${field}`, 3000), 'the address field did not take the focus');
        await page.type('example.com/style');
        // Focus moves back to the text before Enter: the address is kept for these words.
        await page.evaluate(pick);
        assert.ok(await page.waitFor(said('It is kept for these words.'), 3000), 'leaving the field did not say the address was kept');
        await clickOn(page, linkButton, 'Link again');
        assert.ok(await page.waitFor(`${field}?.value === 'example.com/style'`, 3000), 'the kept address did not come back');
        await page.press('Escape');
        assert.ok(await inEditor(page, `!${field} && ${said('The link address was not saved.')} && !${said('kept')}`, 3000), 'Escape did not drop the address');
        await page.evaluate(pick);
        await clickOn(page, linkButton, 'Link after Escape');
        assert.ok(await page.waitFor(`${field}?.value === ''`, 3000), 'Escape kept the address');
        await page.type('example.com/style');
        await page.press('Enter');
        assert.ok(await until(() => fs.readFileSync(readme, 'utf8').includes('Read the [style notes](https://example.com/style) first.'), 10000), fs.readFileSync(readme, 'utf8'));
        assert.equal(await page.evaluate(said('kept')), false, 'a saved address was said to be kept');
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('a typed color previews in the picker, and Escape puts the color back without saving', T, async () => {
      const { root, url } = await ctx.openNew('picker-draft');
      const tokens = path.join(root, 'project', 'tokens.json');
      const page = await (await ctx.browser()).load(url, { ready: `document.querySelector('button[aria-label^="ink in light"]')` });
      const swatch = `document.querySelector('input[aria-label="Color value"]')?.previousElementSibling?.style.background ?? ''`;
      try {
        await page.evaluate(`document.querySelector('button[aria-label^="ink in light"]').scrollIntoView({ block: 'center' })`);
        await clickOn(page, `document.querySelector('button[aria-label^="ink in light"]')`, 'the ink swatch');
        assert.ok(await page.waitFor(`document.querySelector('input[aria-label="Color value"]')`, 5000), 'no color picker');
        const before = fs.readFileSync(tokens, 'utf8');
        const shown = await page.evaluate(swatch);
        await page.evaluate(`(() => { const input = document.querySelector('input[aria-label="Color value"]'); input.focus(); input.select(); })()`);
        await page.type('00ff00');
        assert.ok(await page.waitFor(`(${swatch}).includes('rgb(0, 255, 0)')`, 3000), 'the typed color did not preview');
        await page.press('Escape');
        await new Promise(resolve => setTimeout(resolve, 600));
        assert.equal(fs.readFileSync(tokens, 'utf8'), before, 'Escape saved the draft');
        if (!(await page.evaluate(`!!document.querySelector('input[aria-label="Color value"]')`))) {
          await clickOn(page, `document.querySelector('button[aria-label^="ink in light"]')`, 'the ink swatch again');
        }
        assert.ok(await page.waitFor(`(${swatch}) === ${JSON.stringify(shown)}`, 3000), `Escape did not restore the picker: ${shown} → ${await page.evaluate(swatch)}`);
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('the Enter that picks an input method candidate does not add the color group', T, async () => {
      const { root, url } = await ctx.openNew('ime-enter');
      const tokens = path.join(root, 'project', 'tokens.json');
      const field = `document.querySelector('input[placeholder="Name, e.g. brand"]')`;
      const page = await (await ctx.browser()).load(url, { ready: `[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Add color group')` });
      try {
        await clickOn(page, `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Add color group')`, 'Add color group');
        assert.ok(await page.waitFor(`document.activeElement === ${field}`, 5000), 'the name field did not take focus');
        const before = fs.readFileSync(tokens, 'utf8');
        await page.type('brand');
        // Safari's confirming Enter: key Enter, key code 229, isComposing already false.
        await page.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
        await page.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
        await new Promise(resolve => setTimeout(resolve, 600));
        assert.equal(fs.readFileSync(tokens, 'utf8'), before, 'the input method Enter added the group');
        assert.ok(await page.evaluate(`${field} !== null`), 'the input method Enter closed the dialog');
        await page.press('Enter');
        assert.ok(await until(() => fs.readFileSync(tokens, 'utf8') !== before, 8000), 'a plain Enter did not add the group');
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('an asset tile gets a dark or light backdrop when its mark needs one', T, async () => {
      const svg = fill => `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><rect x="10" y="10" width="20" height="20" fill="${fill}"/></svg>`;
      const { url } = await ctx.openNew('asset-tone', (c, dir) => {
        copyFixture('design-system', dir);
        const logos = path.join(dir, 'project/assets/Logos');
        fs.mkdirSync(logos, { recursive: true });
        fs.writeFileSync(path.join(logos, 'logo-white.svg'), svg('#ffffff'));
        fs.writeFileSync(path.join(logos, 'logo-on-light.svg'), svg('#ffffff'));
        fs.writeFileSync(path.join(logos, 'mark.svg'), svg('#fdfdfd'));
        fs.writeFileSync(path.join(logos, 'ink.svg'), svg('#111111'));
        fs.writeFileSync(path.join(logos, 'photo.png'), png([250, 250, 250]));
      });
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const tones = `Object.fromEntries([...document.querySelectorAll('figure')].map(tile => [tile.querySelector('img')?.alt, tile.firstElementChild?.dataset.tone ?? 'page']))`;
      try {
        await clickOn(page, `[...document.querySelectorAll('nav button')].find(b => b.textContent.startsWith('Assets'))`, 'Assets');
        const want = { 'logo-white.svg': 'dark', 'logo-on-light.svg': 'light', 'mark.svg': 'dark', 'ink.svg': 'light', 'photo.png': 'page' };
        const matches = `(() => { const got = ${tones}; return ${JSON.stringify(Object.entries(want))}.every(([name, tone]) => got[name] === tone); })()`;
        assert.ok(await page.waitFor(matches, 8000), JSON.stringify(await page.evaluate(tones)));
        await page.evaluate(`[...document.querySelectorAll('figure')].find(tile => tile.innerText.startsWith('mark.svg')).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
        assert.ok(await page.waitFor(`document.querySelector('aside[aria-label="Details of mark.svg"] [data-tone="dark"]')`, 5000), 'the details preview kept the page backdrop');
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('keeps a usage draft through a window switch and saves it without losing the caret', T, async () => {
      const { root, url } = await ctx.openNew('usage-switch');
      const tokens = () => JSON.parse(fs.readFileSync(path.join(root, 'project/tokens.json'), 'utf8'));
      const browser = await ctx.browser();
      const page = await browser.load(url, { ready: textIn('Card padding.') });
      const field = `document.querySelector('[data-system-section="spacing"] textarea')`;
      try {
        await page.evaluate(`(${buttonNamed('Card padding.')}).scrollIntoView({ block: 'center' })`);
        await clickOn(page, buttonNamed('Card padding.'));
        assert.ok(await page.waitFor(`document.activeElement === ${field}`, 1500));
        await page.evaluate(`${field}.select()`);
        await page.type('Compact padding.');
        const other = await browser.load('about:blank', { ready: 'document.readyState === "complete"', settle: 100 });
        try {
          assert.ok(await inEditor(page, '!document.hasFocus()', 1800));
        } finally {
          await other.close();
        }
        await page.cdp('Page.bringToFront');
        assert.ok(await page.waitFor(`${field}?.value === 'Compact padding.' && document.activeElement === ${field}`, 2000), 'unfinished text');
        assert.equal(tokens().spacing.tokens[0].usage, 'Card padding.');
        await page.press('s', undoKey);
        assert.ok(await until(() => tokens().spacing.tokens[0].usage === 'Compact padding.', 4200));
        assert.equal(await page.evaluate(`document.activeElement === ${field} && ${field}.selectionStart === ${field}.value.length`), true);
        await page.type(' Extra');
        await page.press('Escape');
        assert.ok(await inEditor(page, `!${field}`, 2000));
        assert.equal(tokens().spacing.tokens[0].usage, 'Compact padding.');
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('leaves an outside value untouched on a clean blur and keeps an actual draft until Escape', T, async () => {
      const { root, url } = await ctx.openNew('outside-row');
      const file = path.join(root, 'project/tokens.json');
      const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
      const field = `document.querySelector('input[aria-label="ink value in light"]')`;
      const page = await (await ctx.browser()).load(url, { ready: field });
      try {
        await page.evaluate(`(${buttonNamed('Card padding.')}).scrollIntoView({ block: 'center' })`);
        await clickOn(page, buttonNamed('Card padding.'));
        assert.ok(await page.waitFor('document.activeElement.matches("textarea")', 2000));
        const first = read();
        first.spacing.tokens[0].usage = 'On panels.';
        first.color.tokens[1].value.light = '#402010';
        fs.writeFileSync(file, JSON.stringify(first));
        assert.ok(await page.waitFor(`${field}.value === '#402010'`, 5500), 'received the first edit');
        await page.evaluate(`${field}.focus(); ${field}.select()`);
        assert.ok(await page.waitFor(textIn('On panels.'), 2000), 'a clean blur must not overwrite another edit');
        await page.type('#fee123');
        const second = read();
        second.spacing.tokens[0].usage = 'On both panels.';
        second.color.tokens[1].value.light = '#112233';
        fs.writeFileSync(file, JSON.stringify(second));
        assert.ok(await page.waitFor(textIn('On both panels.'), 5500), 'received the second edit');
        assert.equal(await page.evaluate(`${field}.value`), '#fee123');
        await page.press('Escape');
        assert.equal(await page.evaluate(`${field}.value`), '#112233');
        assert.equal(read().color.tokens[1].value.light, '#112233');
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('Command/Ctrl-S in a field saves what was typed without leaving the field, on any keyboard layout', T, async () => {
      const { root, url } = await ctx.openNew('save-typed');
      const tokens = path.join(root, 'project', 'tokens.json');
      const field = `document.querySelector('input[aria-label^="ink value in"]')`;
      const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
      const page = await (await ctx.browser()).load(url, { ready: field });
      try {
        await page.evaluate(`(() => { const input = ${field}; input.scrollIntoView({ block: 'center' }); input.focus(); input.select(); })()`);
        await page.type('#123456');
        await page.press('s', mod);
        assert.ok(await until(() => fs.readFileSync(tokens, 'utf8').includes('#123456'), 8000), 'the typed value was not saved');
        assert.equal(await page.evaluate(`document.activeElement === ${field}`), true, 'the field lost focus');
        await page.evaluate(`${field}.select()`);
        await page.type('#654321');
        // A Russian layout: the S key types "ы".
        const key = { key: 'ы', code: 'KeyS', windowsVirtualKeyCode: 83, modifiers: mod.meta ? 4 : 2 };
        await page.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key });
        await page.cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
        assert.ok(await until(() => fs.readFileSync(tokens, 'utf8').includes('#654321'), 8000), 'the non-Latin S did not save');
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('a token the page and the agent both changed keeps the agent’s value and the page’s other edits, without a conflict bar', T, async () => {
      const { root, url } = await ctx.openNew('token-clash');
      const tokens = path.join(root, 'project', 'tokens.json');
      const field = name => `document.querySelector('input[aria-label="${name} value in light"]')`;
      const page = await (await ctx.browser()).load(url, { ready: field('ink') });
      const typeInto = async (name, value) => {
        await page.evaluate(`(() => { const input = ${field(name)}; input.scrollIntoView({ block: 'center' }); input.focus(); input.select(); })()`);
        await page.type(value);
        await page.press('Enter');
        await page.evaluate(`${field(name)}.blur()`);
      };
      const light = () => {
        try {
          const tokensNow = JSON.parse(fs.readFileSync(tokens, 'utf8')).color.tokens;
          return Object.fromEntries(['accent', 'ink', 'warning'].map(name => [name, tokensNow.find(token => token.name === name)?.value?.light]));
        } catch {
          return null;
        }
      };
      try {
        await page.evaluate(`new MutationObserver(() => {
          const text = document.body.textContent;
          if (text.includes('was changed elsewhere while you were editing it')) window.sawConflictBar = true;
          if (text.includes('Merged changes to tokens.json')) window.saidBothKept = true;
        }).observe(document.body, { subtree: true, childList: true, characterData: true })`);
        await typeInto('accent', '#123456');
        await typeInto('ink', '#d06030');
        const disk = JSON.parse(fs.readFileSync(tokens, 'utf8'));
        assert.ok(!JSON.stringify(disk).includes('#d06030'), 'the page saved before the agent wrote, so nothing clashed');
        disk.color.tokens.find(token => token.name === 'ink').value.light = '#b04020';
        disk.color.tokens.push({ name: 'warning', value: { light: '#e0a000', dark: '#f0b020' } });
        fs.writeFileSync(tokens, `${JSON.stringify(disk, null, 2)}\n`);
        const want = { accent: '#123456', ink: '#b04020', warning: '#e0a000' };
        assert.ok(await until(() => JSON.stringify(light()) === JSON.stringify(want), 10000), JSON.stringify(light()));
        assert.ok(await page.waitFor(`${field('ink')}?.value === '#b04020'`, 5000), 'the page still shows its own ink');
        await new Promise(resolve => setTimeout(resolve, 1500));
        assert.deepEqual(light(), want, 'a later save put the page’s ink back');
        assert.equal(await page.evaluate('window.sawConflictBar === true'), false, 'the conflict bar came up');
        assert.equal(await page.evaluate('window.saidBothKept === true'), false, 'the page said both edits were kept');
      } finally {
        await page.close();
      }
    });

    it('a component preview cannot take focus from the page before it is used', T, async () => {
      const { root, url } = await ctx.openNew('preview-focus');
      const dir = path.join(root, 'project', 'components', 'Grabby');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'preview.html'), '<!-- @dsCard group="Inputs" height=80 -->\n<input id="grab"><dialog id="pop"><button>Close</button></dialog><script>window.tries = 0; setInterval(function () { window.tries++; document.getElementById("grab").focus(); if (window.tries === 10) document.getElementById("pop").showModal(); }, 40);</script>\n');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const frame = `document.querySelector('iframe[title="Grabby preview"]')`;
      try {
        await clickOn(page, `[...document.querySelectorAll('nav button')].find(b => b.textContent.startsWith('Components'))`, 'Components');
        assert.ok(await page.waitFor(`${frame}?.contentWindow?.tries > 0`, 10000), 'the preview never ran');
        await page.evaluate(`(() => { const field = document.createElement('input'); field.id = 'typing-here'; document.body.append(field); field.focus(); })()`);
        const tries = await page.evaluate(`${frame}.contentWindow.tries`);
        assert.ok(await page.waitFor(`${frame}.contentWindow.tries > ${tries + 5}`, 5000));
        assert.ok(await page.waitFor(`${frame}.contentWindow.tries > 12`, 5000));
        assert.equal(await page.evaluate(`document.activeElement?.id`), 'typing-here', 'the preview took focus');
        assert.equal(await page.evaluate(`${frame}.contentDocument.getElementById('pop').open`), true, 'the dialog did not show');
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('keeps the right form after an outside press but discards it on Escape or Cancel', T, async () => {
      const { url } = await ctx.openNew('keep-add-form');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const dialog = `document.querySelector('[role="dialog"] input')`;
      const open = async (button) => {
        const trigger = buttonNamed(button);
        await page.evaluate(`(${trigger}).scrollIntoView({ block: 'center' })`);
        await clickOn(page, trigger);
        assert.ok(await page.waitFor(`!!${dialog} && document.activeElement === ${dialog}`, 2500));
      };
      const closed = () => inEditor(page, `!${dialog}`, 2000);
      try {
        for (const button of ['Add color group', 'Add type set']) {
          await open(button);
          await page.type('Studio');
          await page.click(6, 6);
          assert.ok(await closed());
          await open(button);
          assert.equal(await page.evaluate(`${dialog}.value`), 'Studio');
          await page.press('Escape');
          assert.ok(await closed());
          await open(button);
          assert.equal(await page.evaluate(`${dialog}.value`), '', 'Escape discards the draft');
          await page.type('Fresh');
          await clickOn(page, buttonNamed('Cancel'));
          assert.ok(await closed());
          await open(button);
          assert.equal(await page.evaluate(`${dialog}.value`), '', 'Cancel discards the draft');
          await page.press('Escape');
          assert.ok(await closed());
        }
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('lists other font families together in alphabetical order, with system families first', T, async () => {
      const { url } = await ctx.openNew('type-library');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      try {
        await clickOn(page, `[...document.querySelectorAll('nav button')].find(b => b.textContent.startsWith('Typography'))`);
        await clickOn(page, buttonNamed('Add type set'));
        await clickOn(page, `document.querySelector('[role=dialog] [aria-label^="Font of the set:"]')`);
        const list = `document.querySelector('[role=listbox][aria-label="Fonts"]')`;
        assert.ok(await page.waitFor(`${list}?.textContent.includes('All fonts') && ${list}.textContent.includes('ABeeZee')`, 3200));
        const families = await page.evaluate(`[...${list}.querySelectorAll('[role=option]')].map(row => row.children[1].textContent)`);
        assert.ok(families.length > 5, families);
        assert.equal(new Set(families).size, families.length);
        assert.equal(families[0], 'Georgia');
        const others = families.slice(1);
        assert.deepEqual(others, [...others].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
        await page.cdp('Input.insertText', { text: 'Verdana' });
        assert.ok(await page.waitFor(`${list}.querySelector('[role=option]')?.textContent.includes('Verdana')`, 2000));
        await page.press('Enter');
        assert.ok(await inEditor(page, `!${list} && !!document.querySelector('[aria-label="Font of the set: Verdana"]')`, 2500));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('Escape typed outside a font picker open in a dialog closes the picker, and the next Escape the dialog', T, async () => {
      const { url } = await ctx.openNew('dialog-escape');
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const dialog = `!!document.querySelector('[role=dialog] input[placeholder^="Name, e.g. Display"]')`;
      const picker = `!!document.querySelector('[aria-label="Font of the set fonts"]')`;
      const openPicker = async () => {
        await clickOn(page, `document.querySelector('[role=dialog] [aria-label^="Font of the set:"]')`, 'the font picker');
        assert.ok(await page.waitFor(picker, 5000), 'the font picker did not open');
      };
      try {
        await clickOn(page, `[...document.querySelectorAll('nav button')].find(b => b.textContent.startsWith('Typography'))`, 'Typography');
        await clickOn(page, `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Add type set')`, 'Add type set');
        assert.ok(await page.waitFor(dialog, 5000), 'no dialog');
        // The focus back in the dialog's name field while the picker stays open.
        await openPicker();
        await page.evaluate(`document.querySelector('[role=dialog] input[placeholder^="Name, e.g. Display"]').focus()`);
        await page.press('Escape');
        assert.ok(await inEditor(page, `!(${picker})`, 3000), 'the picker stayed open');
        assert.equal(await page.evaluate(dialog), true, 'Escape closed the dialog with the picker');
        // The focus on the page itself.
        await openPicker();
        await page.evaluate(`document.activeElement.blur()`);
        await page.press('Escape');
        assert.ok(await inEditor(page, `!(${picker})`, 3000), 'the picker stayed open');
        assert.equal(await page.evaluate(dialog), true, 'Escape closed the dialog with the picker');
        await page.press('Escape');
        assert.ok(await inEditor(page, `!(${dialog})`, 3000), 'the next Escape left the dialog open');
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('counts generated suffixes when renaming groups and keeps a full 64-character style name', T, async () => {
      const { root, url } = await ctx.openNew('long-names');
      const file = path.join(root, 'project/tokens.json');
      const saved = () => JSON.parse(fs.readFileSync(file, 'utf8'));
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const group = `document.querySelector('[aria-label="Rename surface group"]')`;
      const type = `[...document.querySelectorAll('nav button')].find(b => b.textContent.startsWith('Typography'))`;
      const name = `[...document.querySelectorAll('.ds-style-row button')].find(b => b.textContent === '.body')`;
      const write = async (text) => {
        await page.evaluate('document.activeElement.select()');
        await page.cdp('Input.insertText', { text });
        await page.press('Enter');
      };
      try {
        await page.evaluate(`${group}.focus()`);
        await write('a'.repeat(61));
        assert.ok(await page.waitFor(textIn('Use up to 64 characters'), 2200));
        assert.equal(await page.evaluate(`${group}?.value`), 'surface', 'a rejected change reset the label');
        assert.equal(saved().color.tokens[0].name, 'surface-100');
        const stem = 'b'.repeat(60);
        await page.evaluate(`${group}.focus()`);
        await write(stem);
        assert.ok(await until(() => saved().color.tokens[0].name === `${stem}-100`, 6000));
        await clickOn(page, type);
        assert.ok(await page.waitFor(`!!(${name})`, 3000));
        await clickOn(page, name);
        assert.ok(await page.waitFor('document.activeElement.matches(".ds-style-row textarea")', 2000));
        await write('.' + 'a'.repeat(63) + ' word');
        assert.equal(saved().type.groups[0].styles[0].name, 'body');
        assert.ok(await page.waitFor(`!!(${name})`, 2000));
        await clickOn(page, name);
        assert.ok(await page.waitFor('document.activeElement.matches(".ds-style-row textarea")', 2000));
        await write(`.${stem}   big`);
        assert.ok(await until(() => saved().type.groups[0].styles[0].name === `${stem}-big`, 6000));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('shows the number read when a palette, a scale and a type set contain unrecognized values', T, async () => {
      const { root, url } = await ctx.openNew('partly-read', (ctx, root) => {
        ctx.spec.make(ctx, root);
        const file = path.join(root, 'project', 'tokens.json');
        const tokens = JSON.parse(fs.readFileSync(file, 'utf8'));
        tokens.color.tokens.push({ name: 'bad', value: '{absent}' });
        tokens.spacing.tokens.push({ name: 'spacer', value: 0 }, { name: 'strange', value: 'wide' });
        tokens.type.groups[0].styles.push({ name: 'invalid', fontSize: 'yes' });
        fs.writeFileSync(file, JSON.stringify(tokens));
      });
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      try {
        for (const [key, text] of [['colors', 'Showing 3 of 4'], ['spacing', 'Showing 2 of 3'], ['typography', 'Showing 1 of 2']]) {
          const heading = `document.querySelector('[data-system-section="${key}"] .ds-heading')`;
          assert.ok(await page.evaluate(`${heading}.innerText.includes('${text}')`), text);
        }
        const add = `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Add color group')`;
        await page.evaluate(`${add}.scrollIntoView({block: 'center'})`);
        await clickOn(page, add);
        assert.ok(await page.waitFor(`document.activeElement?.placeholder === 'Name, e.g. brand'`, 3000));
        await page.cdp('Input.insertText', { text: 'Caf\u00e9 Stra\u00dfe' });
        await page.press('Enter');
        const colors = () => JSON.parse(fs.readFileSync(path.join(root, 'project', 'tokens.json'), 'utf8')).color.tokens;
        assert.ok(await until(() => colors().some((t) => t.name === 'cafe-strasse-base'), 5000));
        assert.equal(colors().find((t) => t.name === 'bad').value, '{absent}');
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('names the alias behind an override and restores inheritance without dropping a bad draft into the file', T, async () => {
      const { root, url } = await ctx.openNew('color-clear', (c, dir) => {
        copyFixture('design-system', dir);
        const file = path.join(dir, 'project/tokens.json');
        const tokens = JSON.parse(fs.readFileSync(file, 'utf8'));
        tokens.color.tokens.push({ name: 'tag', value: { Light: '{accent}', Dark: '{ink}' } });
        fs.writeFileSync(file, JSON.stringify(tokens));
      });
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const reset = `document.querySelector('[aria-label="Clear ink in dark"]')`;
      const dark = `document.querySelector('[aria-label="tag value in dark"]')`;
      const saved = () => JSON.parse(fs.readFileSync(path.join(root, 'project/tokens.json'), 'utf8')).color.tokens.at(-1).value;
      try {
        assert.ok(await page.waitFor(`!!${reset}`, 2000), 'clear by alias name');
        await page.evaluate(`${reset}.scrollIntoView({ block: 'center' })`);
        await clickOn(page, reset);
        assert.ok(await until(() => saved() === '{accent}', 5000));
        assert.ok(await page.waitFor(`${dark}.placeholder === '{accent}' && !${reset}`, 1900));
        for (const value of ['{tag}', 'unreadable', '{absent}']) {
          await page.evaluate(`${dark}.focus(); ${dark}.select()`);
          await page.cdp('Input.insertText', { text: value });
          await page.press('Enter');
          assert.ok(await page.waitFor(`${dark}?.value === ''`, 1400), 'refused ' + value);
          assert.equal(saved(), '{accent}');
        }
        await page.evaluate(`${dark}.focus()`);
        await page.type('cc55ff');
        await page.press('Enter');
        assert.ok(await until(() => saved().dark === '#cc55ff', 5000));
        assert.equal(saved().light, '{accent}');
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('offers the clicked theme value, follows color aliases and leaves text menus alone', T, async () => {
      const { root, url } = await ctx.openNew('color-actions', (ctx, root) => {
        ctx.spec.make(ctx, root);
        const file = path.join(root, 'project', 'tokens.json');
        const tokens = JSON.parse(fs.readFileSync(file, 'utf8'));
        tokens.color.tokens.push({ name: 'chip', value: { light: '{accent}', dark: '{ink}' } });
        tokens.color.tokens.push({ name: 'label', value: { light: '{no-such-color}', dark: '#888888' } });
        fs.writeFileSync(file, JSON.stringify(tokens));
      });
      const item = (label) => `[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
      const page = await (await ctx.browser()).load(url, { ready: `document.getElementById('ds-token-chip')` });
      const rightClick = async (selector) => page.evaluate(`(() => {
        const target = document.querySelector(${JSON.stringify(selector)});
        target.scrollIntoView({ block: 'center' });
        const r = target.getBoundingClientRect();
        return target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + 6, clientY: r.top + 8 }));
      })()`);
      try {
        const before = fs.readFileSync(path.join(root, 'project', 'tokens.json'), 'utf8');
        await page.evaluate(`(() => {
          Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
            writeText: () => Promise.reject(new DOMException('Blocked in a frame', 'NotAllowedError')),
          } });
          const command = document.execCommand.bind(document);
          document.execCommand = (name, ...args) => {
            if (name !== 'copy') return command(name, ...args);
            const data = new DataTransfer();
            document.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }));
            window.copiedText = data.getData('text/plain');
            window.copyUsedTextArea = document.activeElement.tagName === 'TEXTAREA';
            return true;
          };
        })()`);
        assert.equal(await rightClick('input[aria-label="chip value in dark"]'), true, 'keep the native text menu');
        assert.equal(await rightClick('button[aria-label^="chip in dark"]'), false, 'right click the dark swatch');
        assert.ok(await page.waitFor(`!!${item('Go to ink')}`, 2000));
        await clickOn(page, item('Copy value'));
        assert.ok(await page.waitFor(`window.copiedText === '#f3ece3'`, 2000), await page.evaluate('window.copiedText'));
        assert.equal(await page.evaluate('window.copyUsedTextArea'), false);
        assert.ok(await inEditor(page, `!document.querySelector('[role=menu]')`, 2500));
        await clickOn(page, `document.querySelector('[aria-label="chip options"]')`);
        assert.ok(await page.waitFor(`!!${item('Go to accent')}`, 2000), 'the row menu follows the first theme');
        await clickOn(page, item('Go to accent'));
        assert.ok(await page.waitFor(`document.querySelector('#ds-token-accent[data-focused]')?.contains(document.activeElement)`, 2000));
        const broken = `[...document.querySelectorAll('#ds-token-label button')].find(b => b.textContent.includes('{no-such-color}'))`;
        await page.evaluate(`${broken}.scrollIntoView({ block: 'center' })`);
        await clickOn(page, broken);
        assert.ok(await page.waitFor(textIn('no-such-color is not in this file'), 2000));
        assert.equal(fs.readFileSync(path.join(root, 'project', 'tokens.json'), 'utf8'), before);
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('opens row and asset actions on touch hold, leaving pen, typing, and scrolling alone', T, async () => {
      const { url } = await ctx.openNew('hold-actions', (c, dir) => {
        copyFixture('design-system', dir);
        fs.mkdirSync(path.join(dir, 'project/assets/Logos'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'project/assets/Logos/mark.png'), png([8, 3, 2]));
      });
      const row = `document.querySelector('[aria-label="space-4 options"]').closest('[data-token-row]')`;
      const tile = `document.querySelector('[data-asset-tile]')`;
      const menu = `document.querySelector('[role="menu"]')`;
      const page = await (await ctx.browser()).load(url, { ready: `document.querySelector('[aria-label="space-4 options"]')` });
      const send = (target, type, kind = 'touch', dx = 0, dy = 0) => page.evaluate(`(() => {
        const el = ${target};
        const r = el.getBoundingClientRect();
        el.dispatchEvent(new PointerEvent('${type}', { bubbles: true, pointerId: 42, pointerType: '${kind}', isPrimary: true,
          cancelable: true, clientX: r.x + 15 + ${dx}, clientY: r.y + 15 + ${dy} }));
      })()`);
      try {
        await page.evaluate(`${row}.scrollIntoView({ block: 'center' })`);
        await send(row, 'pointerdown', 'pen');
        await new Promise((resolve) => setTimeout(resolve, 600));
        assert.equal(await page.evaluate(`!!${menu}`), false, 'pen');
        await send(row, 'pointerup', 'pen');
        await send(row, 'pointerdown');
        await send(row, 'pointermove', 'touch', 5, 4);
        await new Promise((resolve) => setTimeout(resolve, 600));
        assert.equal(await page.evaluate(`!!${menu}`), false, 'scroll');
        await send(row, 'pointerup');
        await send(`${row}.querySelector('input')`, 'pointerdown');
        await new Promise((resolve) => setTimeout(resolve, 600));
        assert.equal(await page.evaluate(`!!${menu}`), false, 'native text menu');
        await send(row, 'pointerup');
        for (const target of [row, tile]) {
          await page.evaluate(`${target}.scrollIntoView({ block: 'center' })`);
          await page.evaluate(`${row}.querySelector('input').focus({ preventScroll: true })`);
          await send(target, 'pointerdown');
          // The scrollIntoView notification may arrive one frame later, with the tile already stationary.
          await page.evaluate('document.activeElement.blur(); window.dispatchEvent(new Event("scroll"))');
          assert.ok(await page.waitFor(`!!${menu}`, 1600), `touch menu for ${target}`);
          await send(target, 'pointerup');
          await page.press('Escape');
          assert.ok(await inEditor(page, `!${menu}`, 2200));
        }
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('opens token actions from the keyboard and focuses an adjacent row after deletion', T, async () => {
      const { root, url } = await ctx.openNew('row-focus', (ctx, root) => {
        ctx.spec.make(ctx, root);
        const file = path.join(root, 'project', 'tokens.json');
        const tokens = JSON.parse(fs.readFileSync(file, 'utf8'));
        tokens.spacing.tokens.push({ name: 'space-6', value: '24px' }, { name: 'space-8', value: '32px' });
        fs.writeFileSync(file, JSON.stringify(tokens));
      });
      const menu = (n) => `document.querySelector('[aria-label="space-${n} options"]')`;
      const remove = `[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent.trim() === 'Delete')`;
      const page = await (await ctx.browser()).load(url, { ready: menu(6) });
      try {
        const native = await page.evaluate(`(() => {
          const item = ${menu(6)};
          item.focus();
          item.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true }));
          const follow = (target) => target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
          return [follow(document.body), follow(document.querySelector('[data-search]'))];
        })()`);
        assert.deepEqual(native, [false, true], 'only suppress the native follow-up outside text fields');
        // Keep a dismissing notice on screen across the next keystroke, even on a slow machine.
        await page.evaluate(`(() => {
          const style = document.createElement('style');
          style.textContent = '[data-toast][data-ending-style] { transition-duration: 2s !important; }';
          document.head.append(style);
        })()`);
        const undoFor = (n) => `[...document.querySelectorAll('[data-toast] button')].find(b =>
          b.textContent.trim() === 'Undo' && b.closest('[data-toast]').textContent.includes('Removed space-${n}'))`;
        for (const [from, to] of [[6, 8], [8, 4]]) {
          if (from === 8) await page.press('Enter');
          assert.ok(await page.waitFor(`!!${remove}`, 2000), 'open the row menu');
          await clickOn(page, remove);
          assert.ok(await inEditor(page, `!${menu(from)} && document.activeElement === ${menu(to)}`, 2600), 'land on the next row or the previous one at the end');
          assert.ok(await page.waitFor(`!!${undoFor(from)}`, 2000), 'every device offers to undo the removal');
        }
        assert.equal(await page.evaluate(`!!${undoFor(6)}`), false, 'only the latest removal can offer Undo');
        await clickOn(page, undoFor(8));
        assert.ok(await inEditor(page, `!!${menu(8)} && !${menu(6)}`, 2000), 'restore only the last row');
        // A second press delivered to the fading action must not consume the previous history entry.
        await page.evaluate(`(${undoFor(8)})?.click()`);
        assert.equal(await page.evaluate(`!!${menu(6)}`), false, 'a dismissed action does not undo another deletion');
        assert.ok(await until(() => JSON.parse(fs.readFileSync(path.join(root, 'project', 'tokens.json'), 'utf8')).spacing.tokens.length === 2, 5000));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('renames a token across source, previews, aliases and Markdown in one undo step', T, async () => {
      const source = 'project/components/src/Badge.tsx';
      const preview = 'project/components/Button/preview.html';
      const { root, url } = await ctx.openNew('token-refs', (c, dir) => {
        c.spec.make(c, dir);
        fs.mkdirSync(path.dirname(path.join(dir, source)), { recursive: true });
        fs.writeFileSync(path.join(dir, source), 'export const paint = "var(--accent, gray)";\n');
        fs.appendFileSync(path.join(dir, README), '\nApply `accent` to this accent.\n');
        const file = path.join(dir, 'project/tokens.json');
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        data.color.tokens.push({ name: 'link', value: { light: '{accent}', print: '{--accent}' } });
        fs.writeFileSync(file, JSON.stringify(data));
      });
      const read = (pathName) => fs.readFileSync(path.join(root, pathName), 'utf8');
      const files = [source, preview, 'project/tokens.json'];
      const before = files.map(read);
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      try {
        const menu = `document.querySelector('[aria-label="accent options"]')`;
        await page.evaluate(`${menu}.scrollIntoView({block:'center'})`);
        await clickOn(page, menu);
        const rename = `[...document.querySelectorAll('[role=menuitem]')].find(b => b.innerText.trim() === 'Rename')`;
        assert.ok(await page.waitFor(`!!(${rename})`, 2300));
        await clickOn(page, rename);
        const input = `document.querySelector('[data-modal-dialog] input')`;
        assert.ok(await page.waitFor(`${input} === document.activeElement`, 2500));
        await page.evaluate(`${input}.select()`);
        await page.cdp('Input.insertText', { text: 'z'.repeat(65) });
        await page.press('Enter');
        assert.ok(await page.waitFor(textIn('Use up to 64 characters'), 2200), 'explain the length limit');
        assert.ok(await page.evaluate(`${input} === document.activeElement`), 'stay in the dialog for a correction');
        await page.evaluate(`${input}.select()`);
        await page.press('Backspace');
        await page.press('Enter');
        assert.ok(await page.waitFor(textIn('A token needs a name'), 2200));
        assert.deepEqual(files.map(read), before, 'an invalid draft did not change references');
        await page.evaluate(`${input}.select()`);
        await page.cdp('Input.insertText', { text: 'space-4' });
        await page.press('Enter');
        assert.ok(await page.waitFor(textIn('space-4 already exists'), 2000));
        assert.ok(await page.evaluate(`!!${input}`), 'a duplicate keeps the name field open');
        await page.evaluate(`${input}.select()`);
        await page.cdp('Input.insertText', { text: 'brand' });
        await page.press('Enter');
        assert.ok(await until(() => read(source).includes('var(--brand, gray)') && read(preview).includes('var(--brand)'), 6000));
        assert.ok(read(README).includes('Apply `brand` to this accent.'));
        assert.deepEqual(JSON.parse(read(files[2])).color.tokens.at(-1).value, { light: '{brand}', print: '{brand}' });
        await page.press('z', undoKey);
        assert.ok(await until(() => files.every((f, i) => read(f) === before[i]), 6000));
        assert.ok(read(README).includes('Apply `accent` to this accent.'));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('scrubs spacing and radius as single steps and undoes from the selected number', T, async () => {
      const { root, url } = await ctx.openNew('scale-drag');
      const saved = (family) => JSON.parse(fs.readFileSync(path.join(root, 'project/tokens.json'), 'utf8'))[family].tokens[0].value;
      const field = (name) => `document.querySelector('input[aria-label="${name} value"]')`;
      const page = await (await ctx.browser()).load(url, { ready: field('space-4') });
      try {
        for (const [name, family, initial] of [['space-4', 'spacing', 16], ['radius-md', 'radius', 8]]) {
          const input = field(name);
          const handle = `document.querySelector('[data-scrub-for="' + ${input}.id + '"]')`;
          assert.ok(await page.evaluate(`!!${handle}`), `missing drag handle for ${name}`);
          await page.evaluate(`${input}.scrollIntoView({ block: 'center' }); ${input}.focus()`);
          const at = await page.evaluate(`(() => { const r = ${handle}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
          const mouse = (type, dx, buttons) => page.cdp('Input.dispatchMouseEvent', {
            type, x: at.x + dx, y: at.y, button: 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1,
          });
          await mouse('mouseMoved', 0, 0);
          await mouse('mousePressed', 0, 1);
          for (let dx = 4; dx <= 16; dx += 4) await mouse('mouseMoved', dx, 1);
          assert.ok(await page.waitFor(`${input}.value === '${initial + 8}'`, 1800), 'live scrub');
          await mouse('mouseReleased', 16, 0);
          assert.ok(await until(() => saved(family) === `${initial + 8}px`, 5000), `saved ${saved(family)}`);
          const selected = `document.activeElement === ${input} && ${input}.selectionStart === 0 && ${input}.selectionEnd === ${input}.value.length`;
          assert.ok(await page.waitFor(selected, 2000), 'the field keeps focus and selects its value');
          await page.press('z', undoKey);
          assert.ok(await until(() => saved(family) === `${initial}px`, 5000), `undo left ${saved(family)}`);
          assert.ok(await page.waitFor(selected, 2000), 'undo selects the restored value');
          await page.press('z', { ...undoKey, shift: true });
          assert.ok(await until(() => saved(family) === `${initial + 8}px`, 5000), 'redo');
        }
        await page.cdp('Input.insertText', { text: '1.25rem' });
        await page.press('Enter');
        assert.ok(await until(() => saved('radius') === '1.25rem', 5000));
        await page.press('ArrowUp');
        assert.ok(await until(() => saved('radius') === '1.3rem', 5000));
        await page.evaluate(`${field('radius-md')}.select()`);
        await page.cdp('Input.insertText', { text: '9no' });
        await page.press('Enter');
        assert.ok(await page.waitFor(`${field('radius-md')}.value === '1.3'`, 2000));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('evaluates spacing arithmetic in the current unit and prevents a stale duplicate on rapid adds', T, async () => {
      const { root, url } = await ctx.openNew('scale-math');
      const tokens = () => JSON.parse(fs.readFileSync(path.join(root, 'project/tokens.json'), 'utf8')).spacing.tokens;
      const field = `document.querySelector('input[aria-label="space-4 value"]')`;
      const page = await (await ctx.browser()).load(url, { ready: field });
      try {
        await page.evaluate(`${field}.focus(); ${field}.select()`);
        await page.cdp('Input.insertText', { text: '8+6*2' });
        await page.press('Enter');
        assert.ok(await page.waitFor(`${field}?.value === '20' && ${field}.getAttribute('aria-valuetext') === '20px'`, 2000));
        await page.evaluate(`(() => {
          const button = [...document.querySelectorAll('[data-system-section=spacing] button')].find(b => b.textContent.trim() === 'Add token');
          button.click(); button.click();
        })()`);
        assert.ok(await until(() => tokens().length === 3, 5000));
        assert.equal(new Set(tokens().map(t => t.name)).size, 3);
        assert.equal(tokens().find((token) => token.name === 'space-4').value, '20px');
        assert.deepEqual(tokens().map((token) => token.value), ['8px', '8px', '20px']);
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('applies rapid shadow changes to the latest layers and keeps individual steps undoable', T, async () => {
      const { root, url } = await ctx.openNew('shadow-steps', (c, dir) => {
        c.spec.make(c, dir);
        const file = path.join(dir, 'project/tokens.json');
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        raw.shadow = { tokens: [{ name: 'lift', value: '0 1px 3px #0003' }] };
        fs.writeFileSync(file, JSON.stringify(raw));
      });
      const card = `document.querySelector('button[aria-label="Edit lift"]')`;
      const page = await (await ctx.browser()).load(url, { ready: card });
      const layers = `document.querySelectorAll('[aria-label="Remove shadow"]').length`;
      try {
        await page.evaluate(`${card}.scrollIntoView({block:'center'})`);
        await clickOn(page, card);
        assert.ok(await page.waitFor(`${layers} === 1`, 2300));
        await page.evaluate(`(() => {
          const add = [...document.querySelectorAll('button')].find(b => b.innerText.trim() === 'Add shadow');
          add.click(); add.click();
        })()`);
        assert.ok(await page.waitFor(`${layers} === 3`, 2000));
        await page.press('Escape');
        assert.ok(await page.waitFor(`${layers} === 0`, 2000));
        await page.press('z', undoKey);
        const value = () => JSON.parse(fs.readFileSync(path.join(root, 'project/tokens.json'), 'utf8')).shadow.tokens[0].value;
        assert.ok(await until(() => (value().light ?? value()).split(', ').length === 2, 5000));
        await page.press('z', undoKey);
        assert.ok(await until(() => value() === '0 1px 3px #0003', 5000));
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('a number field that takes no negative numbers drops a typed minus sign and says so', T, async () => {
      const { root, url } = await ctx.openNew('number-minus', (c, dir) => {
        copyFixture('design-system', dir);
        const file = path.join(dir, 'project', 'tokens.json');
        const tokens = JSON.parse(fs.readFileSync(file, 'utf8'));
        tokens.shadow = { tokens: [{ name: 'shadow-sm', value: '0 1px 2px #00000033', usage: 'Cards.' }] };
        fs.writeFileSync(file, JSON.stringify(tokens));
      });
      const file = path.join(root, 'project', 'tokens.json');
      const saved = () => JSON.parse(fs.readFileSync(file, 'utf8')).shadow.tokens[0].value;
      const page = await (await ctx.browser()).load(url, { ready: `document.querySelector('button[aria-label^="Edit shadow-sm"]')` });
      const blur = `document.querySelector('input[aria-label="Shadow 1 blur"]')`;
      const said = `[...document.querySelectorAll('[aria-live="polite"]')].map(region => region.textContent).join(' | ')`;
      try {
        await page.evaluate(`document.querySelector('button[aria-label^="Edit shadow-sm"]').scrollIntoView({ block: 'center' })`);
        await clickOn(page, `document.querySelector('button[aria-label^="Edit shadow-sm"]')`, 'the shadow');
        assert.ok(await page.waitFor(blur, 5000), 'no shadow editor');
        await page.evaluate(`(() => { const input = ${blur}; input.focus(); input.select(); })()`);
        await page.type('-7');
        await page.press('Enter');
        assert.ok(await until(() => /^0(?:px)? 1px 7px /.test(saved()), 10000), `saved ${saved()}`);
        assert.ok(await page.waitFor(`(${said}).includes('Minus sign ignored. Shadow 1 blur doesn’t take negative numbers.')`, 3000), `said: ${await page.evaluate(said)}`);
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('a shadow field takes a number in px and refuses another unit, saying so', T, async () => {
      const { root, url } = await ctx.openNew('shadow-px', (c, dir) => {
        copyFixture('design-system', dir);
        const file = path.join(dir, 'project', 'tokens.json');
        const tokens = JSON.parse(fs.readFileSync(file, 'utf8'));
        tokens.shadow = { tokens: [{ name: 'shadow-sm', value: '0 1px 2px #00000033', usage: 'Cards.' }] };
        fs.writeFileSync(file, JSON.stringify(tokens));
      });
      const file = path.join(root, 'project', 'tokens.json');
      const saved = () => JSON.parse(fs.readFileSync(file, 'utf8')).shadow.tokens[0].value;
      const page = await (await ctx.browser()).load(url, { ready: `document.querySelector('button[aria-label^="Edit shadow-sm"]')` });
      const blur = `document.querySelector('input[aria-label="Shadow 1 blur"]')`;
      const said = `[...document.querySelectorAll('[aria-live="polite"]')].map(region => region.textContent).join(' | ')`;
      const enter = async (text) => {
        await page.evaluate(`(() => { const input = ${blur}; input.focus(); input.select(); })()`);
        await page.type(text);
        await page.press('Enter');
      };
      try {
        await page.evaluate(`document.querySelector('button[aria-label^="Edit shadow-sm"]').scrollIntoView({ block: 'center' })`);
        await clickOn(page, `document.querySelector('button[aria-label^="Edit shadow-sm"]')`, 'the shadow');
        assert.ok(await page.waitFor(blur, 5000), 'no shadow editor');
        await enter('10px');
        assert.ok(await until(() => /^0(?:px)? 1px 10px /.test(saved()), 10000), `saved ${saved()}`);
        await enter('3em');
        assert.ok(await page.waitFor(`(${said}).includes('Nothing changed. Shadow 1 blur takes a number in px.')`, 3000), `said: ${await page.evaluate(said)}`);
        assert.equal(await page.evaluate(`${blur}.value`), '10');
        assert.match(saved(), /^0(?:px)? 1px 10px /);
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('returns to font upload after removing missing references and can restore them from there', T, async () => {
      const { root, url } = await ctx.openNew('missing-face', (ctx, root) => {
        ctx.spec.make(ctx, root);
        const file = path.join(root, 'project', 'tokens.json');
        const tokens = JSON.parse(fs.readFileSync(file, 'utf8'));
        tokens.type.fonts = [{ family: 'Solstice', file: 'sun.woff2' }, { family: 'Solstice', file: 'fonts/moon.woff2', weight: 700 }];
        fs.writeFileSync(file, JSON.stringify(tokens));
      });
      const list = () => JSON.parse(fs.readFileSync(path.join(root, 'project/tokens.json'), 'utf8')).type.fonts;
      const button = `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Remove missing font references')`;
      const page = await (await ctx.browser()).load(url, { ready: button });
      try {
        const before = list();
        await page.evaluate(`${button}.focus()`);
        await page.press('Enter');
        assert.ok(await until(() => list().length === 0, 5000), 'both missing references were removed');
        assert.ok(await page.waitFor(`document.activeElement.textContent.trim() === 'Upload font' && document.activeElement.matches('button')`, 2000), 'focus returned to Upload font');
        await page.press('z', undoKey);
        assert.ok(await page.waitFor(`!!${button}`, 2000));
        assert.ok(await until(() => list().length === before.length, 5000));
        assert.deepEqual(list(), before);
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('reads out an invalid length and a limit in the language of the controls', T, async () => {
      const { url } = await ctx.openNew('de-length');
      const input = `document.querySelector('input[aria-label="Wert f\u00fcr space-4"]')`;
      const messages = `[...document.querySelectorAll('[aria-live="polite"]')].map(e => e.textContent).join(' ')`;
      const page = await (await ctx.browser()).load(url + '?lang=de', { ready: input });
      try {
        assert.equal(await page.evaluate(`document.querySelector('[data-scrub-for="' + ${input}.id + '"]').title`), 'Zum \u00c4ndern ziehen');
        for (const [text, expected] of [['16in', '\u201eWert f\u00fcr space-4\u201c erwartet eine Zahl in px.'], ['20000', 'Auf 9999 px ge\u00e4ndert.']]) {
          await page.evaluate(`${input}.focus(); ${input}.select()`);
          await page.cdp('Input.insertText', { text });
          await page.press('Enter');
          assert.ok(await page.waitFor(`(${messages}).includes(${JSON.stringify(expected)})`, 3000), await page.evaluate(messages));
        }
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('keeps the style when a size is missing or invalid, and steps in the unit entered', T, async () => {
      const { root, url } = await ctx.openNew('type-units', (_, dir) => {
        copyFixture('design-system', dir);
        const file = path.join(dir, 'project/tokens.json');
        const tokens = JSON.parse(fs.readFileSync(file, 'utf8'));
        Object.assign(tokens.type.groups[0].styles[0], {
          family: '', sample: 'Sand dollar', fontStyle: 'italic', textTransform: 'uppercase', opticalSize: 16,
        });
        fs.writeFileSync(file, JSON.stringify(tokens));
      });
      const file = path.join(root, 'project/tokens.json');
      const saved = () => JSON.parse(fs.readFileSync(file, 'utf8')).type.groups[0].styles[0];
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const field = (label) => `[...document.querySelectorAll('.ds-style-row label')].find(l => l.firstElementChild?.textContent === '${label}')?.querySelector('input')`;
      const enter = async (label, text, key = 'Enter') => {
        await page.evaluate(`(() => { const input = ${field(label)}; input.focus(); input.select(); })()`);
        if (text) await page.cdp('Input.insertText', { text });
        else await page.press('Backspace');
        await page.press(key);
      };
      try {
        await clickOn(page, `[...document.querySelectorAll('nav button')].find(b => b.textContent.startsWith('Typography'))`);
        assert.ok(await page.waitFor(`!!(${field('Size')})`, 3000));
        for (const invalid of ['9bogus', '', '1 / 0']) {
          await enter('Size', invalid);
          assert.ok(await page.waitFor(`(${field('Size')})?.value === '16'`, 1500), `size lost after "${invalid}"`);
          assert.equal(saved().fontSize, '16px');
        }
        await enter('Size', '0.75rem');
        assert.ok(await until(() => saved().fontSize === '0.75rem', 4500), `size ${saved().fontSize}`);
        assert.equal(await page.evaluate(`!!document.querySelector('.ds-style-row [aria-label="Common sizes"]')`), false);
        await page.press('ArrowUp');
        assert.ok(await until(() => saved().fontSize === '0.8rem', 4500), 'step by .05rem');
        await enter('Size', '1.1+0.4');
        assert.ok(await until(() => saved().fontSize === '1.5rem', 4500));
        await enter('Line height', '1.5');
        assert.ok(await until(() => saved().lineHeight === 1.5, 4500), 'switch from px to a ratio');
        await enter('Line height', '18px');
        assert.ok(await until(() => saved().lineHeight === '18px', 4500), 'switch from ratio to px');
        await enter('Tracking', '-0.02em');
        assert.ok(await until(() => saved().letterSpacing === '-0.02em', 4500));
        await enter('Tracking', '');
        assert.ok(await until(() => !('letterSpacing' in saved()), 4500));
        await enter('Weight', 'wrong');
        await enter('Size', '16px', 'ArrowUp');
        assert.ok(await until(() => saved().fontSize === '17px', 4500), 'step in the newly typed unit');
        assert.equal(saved().fontWeight, 400);
        assert.equal(saved().textTransform, 'uppercase');
        const specimen = `document.querySelector('.ds-style-row [style*="text-transform"]')`;
        const checkSample = async (control) => {
          const field = `${specimen}?.querySelector('${control}')`;
          assert.ok(await inEditor(page, `!!${field}`, 2500));
          const actual = await page.evaluate(`(() => {
            const sample = ${field};
            const css = getComputedStyle(sample);
            const properties = ['fontFamily', 'fontStyle', 'fontWeight', 'fontSize', 'lineHeight', 'letterSpacing', 'fontVariationSettings', 'textTransform'];
            const parent = getComputedStyle(sample.parentElement);
            return {
              family: css.fontFamily, italic: css.fontStyle, transform: css.textTransform, size: css.fontSize,
              different: properties.filter(key => css[key] !== parent[key]),
            };
          })()`);
          assert.match(actual.family, /Georgia/);
          assert.equal(actual.italic, 'italic');
          assert.equal(actual.transform, 'uppercase');
          assert.equal(actual.size, '17px');
          assert.deepEqual(actual.different, [], control);
          return field;
        };
        await clickOn(page, await checkSample('button'));
        await checkSample('textarea');
        await page.press('Escape');
        assert.equal(saved().sample, 'Sand dollar');
        const css = fs.readFileSync(path.join(root, 'project/tokens.css'), 'utf8');
        assert.match(css, /\.body \{[^}]*font-family: var\(--font-serif\);[^}]*text-transform: uppercase;/);
        const card = fs.readFileSync(path.join(root, 'project/api/tokens.md'), 'utf8');
        assert.match(card, /`\.body` \| var\(--font-serif\) \| 17px .*?uppercase/);
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('checks the custom pixel size in the common sizes menu and undoes one pick', T, async () => {
      const { root, url } = await ctx.openNew('type-choices', (c, dir) => {
        copyFixture('design-system', dir);
        const file = path.join(dir, 'project/tokens.json');
        const tokens = JSON.parse(fs.readFileSync(file, 'utf8'));
        tokens.type.groups[0].styles[0].fontSize = '128px';
        fs.writeFileSync(file, JSON.stringify(tokens));
      });
      const saved = () => JSON.parse(fs.readFileSync(path.join(root, 'project/tokens.json'), 'utf8')).type.groups[0].styles[0].fontSize;
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const trigger = `document.querySelector('.ds-style-row [aria-label="Common sizes"]')`;
      const checked = `document.querySelector('[role="menuitemradio"][aria-checked="true"]')`;
      try {
        await clickOn(page, `[...document.querySelectorAll('nav button')].find(b => b.textContent.startsWith('Typography'))`);
        assert.ok(await page.waitFor(`!!${trigger}`, 2000), 'size menu');
        await page.evaluate(`${trigger}.scrollIntoView({ block: 'center' })`);
        await clickOn(page, trigger);
        assert.ok(await page.waitFor(`${checked}?.textContent === '128'`, 2000), 'current size');
        assert.ok(await page.waitFor(`(() => {
          const r = ${checked}.getBoundingClientRect();
          return ${checked}.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        })()`, 2000), 'scrolls the current size into view');
        const item = `[...document.querySelectorAll('[role="menuitemradio"]')].find(b => b.textContent === '24')`;
        await page.evaluate(`${item}.scrollIntoView({ block: 'center' })`);
        await clickOn(page, item);
        assert.ok(await until(() => saved() === '24px', 4500), `size ${saved()}`);
        await page.press('z', undoKey);
        assert.ok(await until(() => saved() === '128px', 4500), 'one undo');
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('a unitless line height above 4 is kept at 4, and the field says so', T, async () => {
      const { root, url } = await ctx.openNew('line-height-max');
      const file = path.join(root, 'project', 'tokens.json');
      const saved = () => JSON.parse(fs.readFileSync(file, 'utf8')).type.groups[0].styles[0].lineHeight;
      const page = await (await ctx.browser()).load(url, { ready: textIn('Warm paper surfaces') });
      const field = `[...document.querySelectorAll('label')].find(l => l.firstElementChild?.textContent === 'Line height')?.querySelector('input')`;
      const said = `[...document.querySelectorAll('[aria-live="polite"]')].map(region => region.textContent).join(' | ')`;
      try {
        await clickOn(page, `[...document.querySelectorAll('nav button')].find(b => b.textContent.startsWith('Typography'))`, 'Typography');
        assert.ok(await page.waitFor(`!!(${field})`, 5000), 'no line height field');
        await page.evaluate(`(() => { const input = ${field}; input.focus(); input.select(); })()`);
        await page.type('10');
        await page.press('Enter');
        assert.ok(await until(() => saved() === 4, 10000), `saved ${saved()}`);
        assert.ok(await page.waitFor(`(${said}).includes('Changed to 4. Line height can’t go higher.')`, 3000), `said: ${await page.evaluate(said)}`);
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });

    it('starting a scrub commits the number typed into another field first', T, async () => {
      const { root, url } = await ctx.openNew('scrub-commit', (c, dir) => {
        copyFixture('design-system', dir);
        const file = path.join(dir, 'project', 'tokens.json');
        const tokens = JSON.parse(fs.readFileSync(file, 'utf8'));
        tokens.shadow = { tokens: [{ name: 'shadow-sm', value: '0 1px 2px #00000033', usage: 'Cards.' }] };
        fs.writeFileSync(file, JSON.stringify(tokens));
      });
      const file = path.join(root, 'project', 'tokens.json');
      const saved = () => JSON.parse(fs.readFileSync(file, 'utf8')).shadow.tokens[0].value;
      const page = await (await ctx.browser()).load(url, { ready: `document.querySelector('button[aria-label^="Edit shadow-sm"]')` });
      const blur = `document.querySelector('input[aria-label="Shadow 1 blur"]')`;
      const spread = `document.querySelector('[data-scrub-for="' + document.querySelector('input[aria-label="Shadow 1 spread"]').id + '"]')`;
      try {
        await page.evaluate(`document.querySelector('button[aria-label^="Edit shadow-sm"]').scrollIntoView({ block: 'center' })`);
        await clickOn(page, `document.querySelector('button[aria-label^="Edit shadow-sm"]')`, 'the shadow');
        assert.ok(await page.waitFor(blur, 5000), 'no shadow editor');
        await page.evaluate(`(() => { const input = ${blur}; input.focus(); input.select(); })()`);
        await page.type('9');
        const at = await page.evaluate(`(() => { const r = ${spread}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
        await page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
        await page.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', buttons: 1, clickCount: 1 });
        for (let step = 1; step <= 5; step++) await page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x + step * 4, y: at.y, button: 'left', buttons: 1 });
        await page.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x + 20, y: at.y, button: 'left', buttons: 0, clickCount: 1 });
        assert.ok(await until(() => /^0(?:px)? 1px 9px [1-9]\d*px /.test(saved()), 10000), `saved ${saved()}`);
        assert.deepEqual(page.problems, []);
      } finally {
        await page.close();
      }
    });
  },
});

// 2026-12-13: comment marks on the design system's pages (the shared annotation tools), the place every comment
// records for the agent, and numbered pins beside the items.
describe('design-system comment marks', { skip: skipFor('design-system') || (browserOff && 'no browser') }, () => {
  const TOOLS = `document.querySelector('[data-annotate-toolbar]')?.shadowRoot`;
  /** Everything matching a selector in the page, inside open shadow roots too. */
  const deep = sel => `((sel) => { const out = []; const walk = r => { for (const el of r.querySelectorAll('*')) { if (el.matches(sel)) out.push(el); if (el.shadowRoot) walk(el.shadowRoot); } }; walk(document); return out; })(${JSON.stringify(sel)})`;
  const named = (label, sel = 'button') => `${deep(sel)}.find(b => (b.getAttribute('aria-label') || b.textContent.trim()) === ${JSON.stringify(label)})`;
  const toolNames = `[...(${TOOLS}?.querySelectorAll('button') ?? [])].map(b => b.getAttribute('aria-label') || b.textContent.trim())`;
  // A shape tool shows on the Shapes button, which names it in its description.
  const toolPressed = `[...(${TOOLS}?.querySelectorAll('[data-annotate-tools] button[aria-pressed="true"]') ?? [])].map(b => (b.dataset.annotateMenu ? b.getAttribute('aria-description') : b.getAttribute('aria-label'))).join()`;
  const toolButton = label => `[...(${TOOLS}?.querySelectorAll('button') ?? [])].find(b => (b.getAttribute('aria-label') || b.textContent.trim()) === ${JSON.stringify(label)})`;
  const commenting = `!!document.querySelector('main[data-commenting]')`;
  const composerField = `${deep('[data-comment-layer]')}.flatMap(l => [...(l.shadowRoot?.querySelectorAll('textarea') ?? [])]).find(t => t.closest('[data-comment-marks-line]') === null)`;
  const markButton = `${deep('[data-comment-mark]')}[0]?.textContent.trim()`;
  const scroller = `document.querySelector('main[data-system-main]')`;
  const shotsDir = screenshots().dir;
  let browser, serving, root, p, mac;

  before(async () => {
    browser = await launch();
    const { dir } = install(typePath('design-system'), 'ds-marks');
    const folder = tmpDir('ds-marks');
    serving = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(folder, 'state'), OPEN_ARTIFACTS_USER: 'Rider', HOME: folder });
    root = path.join(folder, 'system');
    copyFixture('design-system', root);
    const { url } = await serving.json(['open', root, '--json']);
    p = await browser.load(url, { ready: "!!document.querySelector('#ds-token-ink [data-token-cell]')" });
    await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    mac = await p.evaluate("navigator.platform.includes('Mac')");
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
  const sheet = section => `document.querySelector('[data-system-section="${section}"]')`;
  /** A point of a page (px from its sheet's top-left corner) in the window, as it is scrolled now. */
  const onPage = (section, x, y) => p.evaluate(`(() => { const r = ${sheet(section)}.getBoundingClientRect(); return [r.left + ${x}, r.top + ${y}]; })()`);
  /** A window point in a page's px. */
  const toPage = (section, [x, y]) => p.evaluate(`(() => { const r = ${sheet(section)}.getBoundingClientRect(); return [${x} - r.left, ${y} - r.top]; })()`);
  /** An element's box on a page. */
  const boxOn = (section, sel) => p.evaluate(`(() => { const o = ${sheet(section)}.getBoundingClientRect(); const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height }; })()`);
  /** Scrolls a page's element to the column's middle, and waits for the scroll to settle. */
  const bring = async sel => {
    await p.evaluate(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' }); 1`);
    let last = '';
    for (let n = 0; n < 20; n++) {
      await new Promise(resolve => setTimeout(resolve, 60));
      const now = await p.evaluate(`String(${scroller}.scrollTop)`);
      if (now === last) break;
      last = now;
    }
  };
  const centre = el => p.evaluate(`(() => { const r = (${el}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  const click = async el => {
    assert.ok(await p.waitFor(`!!(${el})`, 4000), `nothing to click: ${el.slice(0, 160)}`);
    let at = await centre(el);
    for (let n = 0; n < 20; n++) {
      await new Promise(resolve => setTimeout(resolve, 50));
      const now = await centre(el);
      if (now[0] === at[0] && now[1] === at[1]) break;
      at = now;
    }
    await p.click(...at);
  };
  /** A pointer drag in small steps, as a mouse moves. */
  const drag = async (from, to) => {
    await p.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0], y: from[1] });
    await p.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: from[0], y: from[1], button: 'left', buttons: 1, clickCount: 1 });
    for (let n = 1; n <= 8; n++) await p.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0] + (to[0] - from[0]) * n / 8, y: from[1] + (to[1] - from[1]) * n / 8, button: 'left', buttons: 1 });
    await p.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to[0], y: to[1], button: 'left', buttons: 0, clickCount: 1 });
  };
  const dragOnPage = async (section, from, to) => drag(await onPage(section, ...from), await onPage(section, ...to));
  /** Whether a canvas of the marks (being drawn, or posted ones shown again) shows red near a page point. */
  const inkAt = async (section, x, y) => {
    const [cx, cy] = await onPage(section, x, y);
    return p.evaluate(`(() => {
      for (const canvas of ${deep('canvas')}) {
        if (!canvas.closest('[data-ds-annotate-marks], [data-comment-marks]')) continue;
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
  const shot = async name => { if (shotsDir) await p.screenshot(path.join(shotsDir, `ds-marks-${name}.png`)); };
  const dark = async (name, on = true) => {
    await p.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
    // The theme fades for a moment.
    await new Promise(resolve => setTimeout(resolve, 300));
    if (name) await shot(name);
  };
  /** Comment mode on with C, or off with the toolbar's Close. */
  const setComments = async on => {
    if ((await p.evaluate(commenting)) === on) return;
    if (on) {
      // C outside a text field: whatever field the last step left focused lets go first.
      await p.evaluate(`document.activeElement?.blur(); ${scroller}.focus({ preventScroll: true }); 1`);
      await key('c');
    } else await click(toolButton('Close'));
    if (!await p.waitFor(on ? `${commenting} && !!${TOOLS}` : `!${commenting}`, 5000)) {
      await shot('fail-comments-' + on);
      const why = await p.evaluate(`JSON.stringify({ popup: document.querySelector('[role=dialog], [role=menu], [role=listbox]')?.outerHTML?.slice(0, 300), active: document.activeElement?.outerHTML?.slice(0, 200), commenting: ${commenting} })`);
      assert.fail(`comment mode did not turn ${on ? 'on' : 'off'}: ${why}`);
    }
  };
  /**
   * Closes the open comment card and goes back to the comment tool. `n`: a thread just posted. The page opens its card
   * once the post's answer is back, a moment after `comments.json` has the thread: its card is waited for and closed,
   * so it does not open over the next case's drawing.
   */
  const closeCard = async n => {
    const close = `${deep('button')}.find(b => b.getAttribute('aria-label') === 'Close' && b.getRootNode() !== ${TOOLS} && b.closest('[data-comment-card]'))`;
    if (n !== undefined && !await p.waitFor(`${deep('[data-comment-card]')}.some(card => /#${n}(?!\\d)/.test(card.textContent))`, 6000)) {
      await shot(`fail-card-${n}`);
      assert.fail(`the card of #${n} did not open after its post`);
    }
    if (await p.evaluate(`!!${close}`)) await click(close);
    assert.ok(await p.waitFor(`!${close}`, 3000), 'the card stayed open');
    await setComments(true);
    await click(toolButton('Comment'));
  };
  /** For a case that draws from the start: no card open, comment mode on with the comment tool, no marks left over. */
  const startDrawing = async () => {
    await closeCard();
    if (await p.evaluate(`(${toolButton('Write comment')})?.getAttribute('aria-disabled') === null`)) {
      await shot('fail-marks-left');
      assert.fail('marks from an earlier case are still drawn and not posted');
    }
  };
  /** Picks the colour of the next marks from the toolbar. */
  const inkColor = async name => {
    await click(toolButton('Ink color'));
    await click(`${deep('[role^="menuitem"]')}.find(item => item.textContent.trim() === ${JSON.stringify(name)})`);
    assert.ok(await p.waitFor(`!${deep('[role="menu"]')}.some(menu => menu.getBoundingClientRect().height > 0)`, 3000), 'the colour menu stayed open');
  };
  const pin = n => `${deep('[data-comment-number]')}.find(el => el.getAttribute('data-comment-number') === '${n}')`;
  const picture = message => readPng(fs.readFileSync(path.join(root, '_comments', message.id, message.annotation.picture.file)));
  const editTokens = edit => {
    const file = path.join(root, 'project', 'tokens.json');
    fs.writeFileSync(file, JSON.stringify(edit(JSON.parse(fs.readFileSync(file, 'utf8')))));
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
    await click(toolButton('Shapes'));
    assert.ok(await p.waitFor(`${deep('[role="menuitemcheckbox"]')}.length > 2`, 3000), 'no shapes menu');
    await shot('shapes-menu-light');
    await key('Escape');
    assert.ok(await p.waitFor(`!${deep('[role="menu"]')}.some(menu => menu.getBoundingClientRect().height > 0)`, 3000), 'the shapes menu stayed open');
    await p.evaluate(`${scroller}.focus({ preventScroll: true }); 1`);
    await key('v');
    assert.equal(await p.evaluate(toolPressed), 'Comment');
    // With nothing drawn, Escape ends comment mode.
    await key('Escape');
    assert.ok(await p.waitFor(`!${commenting}`, 4000), 'Escape left comment mode on');
    // A narrow window: the toolbar fits over the pages.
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

  let swatch, row;
  it('draws a box round a swatch and an arrow to it, and selects, undoes, moves and resizes them, without opening its colour picker', T, async () => {
    await setComments(true);
    await bring('#ds-token-ink');
    swatch = await boxOn('colors', '#ds-token-ink [data-token-cell="light"]');
    row = await boxOn('colors', '#ds-token-ink');
    await key('r');
    await dragOnPage('colors', [swatch.x - 10, swatch.y - 8], [swatch.x + swatch.w + 10, swatch.y + swatch.h + 8]);
    assert.equal(await p.evaluate(toolPressed), 'Comment', 'the tool goes back to pick with the box selected');
    const names = await p.evaluate(toolNames);
    for (const name of ['Undo', 'Redo', 'Clear all', 'Write comment']) assert.ok(names.includes(name), `${name} missing from ${names}`);
    assert.ok(await inkAt('colors', swatch.x - 10, swatch.y + swatch.h / 2), 'no box drawn');
    assert.equal(await p.evaluate(`!!document.querySelector('[role=dialog], [data-color-picker]')`), false, 'the press opened the swatch');
    await shot('mark-selected-light');
    await undo();
    assert.equal(await inkAt('colors', swatch.x - 10, swatch.y + swatch.h / 2), false, 'undo left the box');
    await redo();
    assert.ok(await inkAt('colors', swatch.x - 10, swatch.y + swatch.h / 2), 'redo did not bring the box back');
    // Select it by its top edge, move it 6 left, then pull its bottom-right corner 8 right.
    const edge = [swatch.x - 10 + (swatch.w + 20) / 4, swatch.y - 8];
    await p.click(...await onPage('colors', ...edge));
    await dragOnPage('colors', edge, [edge[0] - 6, edge[1]]);
    assert.ok(await inkAt('colors', swatch.x - 16, swatch.y + swatch.h / 2), 'the box did not move');
    await dragOnPage('colors', [swatch.x + swatch.w + 4, swatch.y + swatch.h + 8], [swatch.x + swatch.w + 12, swatch.y + swatch.h + 8]);
    assert.ok(await inkAt('colors', swatch.x + swatch.w + 12, swatch.y + swatch.h / 2), 'the box did not grow');
    await key('Escape');
    assert.ok(await p.evaluate(commenting), 'Escape with a selection left comment mode');
    await key('a');
    await dragOnPage('colors', [row.x + 40, row.y - 30], [swatch.x - 18, swatch.y + 6]);
    assert.ok(await inkAt('colors', row.x + 40 + (swatch.x - 58) * 0.2, row.y - 30 + (swatch.y + 36 - row.y) * 0.2), 'no arrow');
  });

  it('types a label in white and stamps steps that name themselves again after a delete', T, async () => {
    // With the arrow still selected, a colour would go to it: Escape lets it go first.
    await key('Escape');
    await key('t');
    await inkColor('White');
    await p.click(...await onPage('colors', swatch.x + 16, swatch.y + 12));
    assert.ok(await p.waitFor(`${deep('[data-annotate-text-field]')}.length === 1`, 4000), 'no text field');
    await p.type('Too dark');
    await shot('text-editor-light');
    await key('Enter', { meta: mac, ctrl: !mac });
    assert.ok(await p.waitFor(`${deep('[data-annotate-text-field]')}.length === 0`, 4000), 'the label was not committed');
    await click(toolButton('Shapes'));
    await click(`${deep('[role="menuitemcheckbox"]')}.find(item => item.textContent.includes('Step'))`);
    assert.equal(await p.evaluate(toolPressed), 'Step');
    // A new tool lets the label go, so red is for the steps and the marks after them.
    await inkColor('Red');
    await p.click(...await onPage('colors', row.x + row.w - 20, row.y - 14));
    await p.click(...await onPage('colors', row.x + row.w - 50, row.y - 14));
    await key('v');
    await p.click(...await onPage('colors', row.x + row.w - 20, row.y - 14));
    await key('Delete');
    await shot('marks-every-kind-light');
    await dark('marks-every-kind-dark');
    await dark(null, false);
  });

  let first;
  it('posts the marks in the colors page\'s pixels, naming the swatch, with a picture of the row', T, async () => {
    await click(toolButton('Write comment'));
    assert.ok(await p.waitFor(`${markButton} === 'Marks · 4'`, 4000), `Mark button: ${await p.evaluate(markButton)}`);
    const card = await p.evaluate(`(() => { const r = ${deep('[data-comment-card]')}[0]?.getBoundingClientRect(); return r && { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })()`);
    const [left, top] = await onPage('colors', swatch.x - 16, swatch.y - 8);
    const [right, bottom] = await onPage('colors', swatch.x + swatch.w + 12, swatch.y + swatch.h + 8);
    assert.ok(card && (card.left >= right || card.right <= left || card.top >= bottom || card.bottom <= top), `the composer covers the marks: ${JSON.stringify({ card, left, top, right, bottom })}`);
    await shot('composer-beside-marks-light');
    await p.type('The ink is too dark here');
    await key('Enter');
    assert.ok(await until(() => threadWith('The ink is too dark here'), 10000), 'not posted');
    first = threadWith('The ink is too dark here');
    const message = first.messages[0];
    const annotation = message.annotation;
    assert.ok(annotation, 'no annotation');
    const width = await p.evaluate(`Math.round(${sheet('colors')}.getBoundingClientRect().width)`);
    assert.deepEqual(annotation.space, { kind: 'system', unit: 'px', width, at: { section: 'colors' } });
    assert.deepEqual(annotation.marks.map(m => m.kind), ['rect', 'arrow', 'text', 'step']);
    const [rect, arrow, text, step] = annotation.marks;
    const light = annotation.targets.findIndex(t => t.id === 'color.ink[light]');
    assert.ok(light >= 0, JSON.stringify(annotation.targets));
    assert.equal(annotation.targets[light].kind, 'swatch');
    assert.match(annotation.targets[light].label, /^color\.ink in Light #2b2118/);
    assert.ok(rect.covers?.includes(light), JSON.stringify(rect));
    assert.ok(arrow.to !== undefined, JSON.stringify(arrow));
    near(rect.x1, swatch.x - 16, 1);
    near(rect.y1, swatch.y - 8, 1);
    near(rect.x2, swatch.x + swatch.w + 12, 1);
    assert.equal(text.text, 'Too dark');
    assert.equal(text.color, '#ffffff');
    assert.equal(step.value, '1');
    // Where the comment is: the marks hang on the ink row, named as tokens.json names it, with its value.
    assert.equal(first.location.target.id, 'color.ink', JSON.stringify(first.location));
    assert.equal(first.location.target.kind, 'color token');
    assert.equal(first.location.target.label, 'color.ink #2b2118');
    assert.equal(first.location.space.at.section, 'colors');
    assert.deepEqual(JSON.parse(first.anchor), { kind: 'token', family: 'color', name: 'ink' });
    // The picture: what was in view with the swatch and the marks, within the limits, without the hover outline or a pin; and its thumbnail.
    const folder = path.join(root, '_comments', message.id);
    const png = picture(message);
    assert.deepEqual([png.width, png.height], [annotation.picture.width, annotation.picture.height]);
    assert.ok(Math.max(png.width, png.height) <= 1600);
    const red = pixelsLike(png, [224, 49, 49]);
    assert.ok(red && red.n > 100, 'no marks in the picture');
    // The page round them is in the picture too (it shows what was in view), its text in the same ink: the swatch is
    // the solid block of ink inside the marks.
    const ink = pixelsLike(png, [43, 33, 24], 12, red);
    assert.ok(ink && ink.n > 400, `the ink swatch is not inside the box in the picture: ${JSON.stringify({ ink, red })}`);
    assert.ok(ink.x1 > red.x1 && ink.x2 < red.x2, `the swatch is not inside the box in the picture: ${JSON.stringify({ ink, red })}`);
    assert.ok(red.x2 - red.x1 < png.width * 0.8 || red.y2 - red.y1 < png.height * 0.6, `the picture is cut to the marks: ${JSON.stringify({ red, width: png.width, height: png.height })}`);
    assert.ok(pixelsLike(png, [243, 236, 227], 12)?.n > 400, 'the dark theme\'s swatch is not in the picture');
    assert.equal(pixelsLike(png, [174, 115, 3], 20), null, 'the comment outline is in the picture');
    assert.equal(fs.readFileSync(path.join(folder, 'thumb.webp')).subarray(0, 4).toString(), 'RIFF');
    if (shotsDir) fs.copyFileSync(path.join(folder, annotation.picture.file), path.join(shotsDir, 'ds-marks-stored-1.png'));
  });

  /** Opens All comments, from the comments button's menu. */
  const openList = async () => {
    const tools = `document.querySelector('[data-comments-button]')?.shadowRoot`;
    await p.evaluate(`${tools}.querySelector('button[aria-label="More comment options"]').click()`);
    const show = `[...(${tools}?.querySelectorAll('[role=menuitem]') ?? [])].find(el => el.textContent.includes('Show all comments'))`;
    assert.ok(await p.waitFor(show, 4000), 'no Show all comments');
    await p.evaluate(`${show}.click()`);
  };
  const panel = `document.querySelector('[data-comments-panel-layer]')?.shadowRoot`;
  const closeList = async () => {
    await p.evaluate(`[...${panel}.querySelectorAll('[data-comments-panel] button[aria-label="Close"]')].at(0)?.click(); 1`);
    assert.ok(await p.waitFor(`!${panel}?.querySelector('[data-comments-panel]')`, 4000), 'the list stayed open');
  };

  let plain;
  it('numbers the pins, shows the marks while their thread is open, and lists the comment with its thumbnail', T, async () => {
    assert.ok(await p.waitFor(`!!${pin(first.n)}`, 4000), 'no numbered pin');
    assert.ok(await p.waitFor(`${deep('[data-comment-card]')}.some(card => card.textContent.includes('#${first.n}'))`, 4000), `the card does not say #${first.n}`);
    await shot('card-with-marks-light');
    await closeCard();
    // A plain comment on the accent row: numbered next, with the token as its target and the page as its space.
    const accent = await boxOn('colors', '#ds-token-accent');
    await p.click(...await onPage('colors', accent.x + 60, accent.y + 20));
    assert.ok(await p.waitFor(`!!${composerField}`, 4000), 'no composer on the accent row');
    await p.type('Plain words');
    await key('Enter');
    assert.ok(await until(() => threadWith('Plain words'), 10000), 'not posted');
    plain = threadWith('Plain words');
    assert.equal(plain.n, first.n + 1);
    assert.equal(plain.messages[0].annotation, undefined);
    assert.deepEqual({ id: plain.location.target.id, kind: plain.location.target.kind, label: plain.location.target.label }, { id: 'color.accent', kind: 'color token', label: 'color.accent #c2562b' });
    assert.ok(plain.location.target.bounds?.[2] > 0, JSON.stringify(plain.location));
    assert.equal(plain.location.space.at.section, 'colors');
    await closeCard();
    assert.equal(await inkAt('colors', swatch.x - 16, swatch.y + swatch.h / 2), false, 'marks show with no thread open');
    await click(pin(first.n));
    assert.ok(await until(() => inkAt('colors', swatch.x - 16, swatch.y + swatch.h / 2), 4000), 'the open thread shows no marks');
    // Scrolled away and back, the marks stay on the swatch.
    await p.evaluate(`${scroller}.scrollTop += 120; 1`);
    assert.ok(await until(() => inkAt('colors', swatch.x - 16, swatch.y + swatch.h / 2), 4000), 'the marks did not follow the scroll');
    await p.evaluate(`${scroller}.scrollTop -= 120; 1`);
    assert.ok(await until(() => inkAt('colors', swatch.x - 16, swatch.y + swatch.h / 2), 4000), 'the marks did not come back with the scroll');
    await closeCard();
    await openList();
    assert.ok(await p.waitFor(`[...(${panel}?.querySelectorAll('[data-comment-number]') ?? [])].some(el => el.textContent.includes('#${first.n}'))`, 6000), 'the list has no numbers');
    assert.ok(await p.waitFor(`[...(${panel}?.querySelectorAll('[data-annotation-thumb] img') ?? [])].some(img => img.complete && img.naturalWidth > 0)`, 6000), 'no thumbnail in the list');
    await shot('list-thumbnails-light');
    await dark('list-thumbnails-dark');
    await dark(null, false);
    await closeList();
    await closeCard();
  });

  it('keeps search, section links and the swatch\'s own editor working outside comment mode', T, async () => {
    await setComments(false);
    await click(`[...document.querySelectorAll('nav button, nav a, aside button')].find(el => el.textContent.trim() === 'Typography')`);
    assert.ok(await p.waitFor(`(() => { const r = ${sheet('typography')}.getBoundingClientRect(); return r.top < 200 && r.bottom > 200; })()`, 4000), 'the section link did not scroll to Typography');
    await bring('#ds-token-ink');
    const picker = `document.querySelector('button[aria-label^="ink in light"]')`;
    await click(picker);
    assert.ok(await p.waitFor(`${picker}.getAttribute('aria-expanded') === 'true'`, 4000), 'the swatch did not open its colour picker');
    await key('Escape');
    assert.ok(await p.waitFor(`${picker}.getAttribute('aria-expanded') !== 'true'`, 4000), 'the colour picker stayed open');
    // In comment mode the same press starts a comment on the row instead.
    await setComments(true);
    await click(toolButton('Comment'));
    await click(picker);
    assert.ok(await p.waitFor(`!!${composerField}`, 4000), 'no composer on the swatch in comment mode');
    assert.notEqual(await p.evaluate(`${picker}.getAttribute('aria-expanded')`), 'true', 'comment mode also opened the colour picker');
    await key('Escape');
    await setComments(true);
    await click(toolButton('Comment'));
  });

  it('turns comment mode on with C pressed while a swatch\'s picker is still closing', T, async () => {
    await setComments(false);
    await bring('#ds-token-ink');
    const picker = `document.querySelector('button[aria-label^="ink in light"]')`;
    await click(picker);
    assert.ok(await p.waitFor(`${picker}.getAttribute('aria-expanded') === 'true'`, 4000), 'the swatch did not open its colour picker');
    // A slow way out (a busy computer): C comes while the picker is closing. Escape closes it at once (data-instant, no
    // transition), and a slowed transition did not hold it: it left within a frame or two, before or after C. An
    // animation does hold it, until it ends.
    await p.evaluate(`(() => {
      const style = document.createElement('style');
      style.id = 'slow-close';
      style.textContent = '@keyframes slow-close { from { opacity: 1; } to { opacity: 0; } } [data-ending-style] { animation: slow-close 1.5s linear forwards !important; }';
      document.head.append(style);
      window.__closingAtC = null;
      addEventListener('keydown', e => { if (e.key === 'c') window.__closingAtC = !!document.querySelector('[role=dialog][data-ending-style], [data-ending-style] [role=dialog]'); }, { capture: true });
      return 1;
    })()`);
    await key('Escape');
    const closing = `!!document.querySelector('[role=dialog][data-ending-style], [data-ending-style] [role=dialog]')`;
    assert.ok(await p.waitFor(closing, 3000), `Escape did not start closing the picker: ${await p.evaluate(`${picker}.getAttribute('aria-expanded')`)}`);
    await p.evaluate(`document.activeElement?.blur(); ${scroller}.focus({ preventScroll: true }); 1`);
    await key('c');
    assert.equal(await p.evaluate('window.__closingAtC'), true, 'the picker had already gone: C did not meet it closing');
    const on = await p.waitFor(`${commenting} && !!${TOOLS}`, 4000);
    await p.evaluate(`document.getElementById('slow-close')?.remove(); 1`);
    assert.ok(on, 'C did not turn comment mode on while the picker was closing');
    // As the case before left it, for the cases after: comment mode on, the Comment tool in hand.
    await click(toolButton('Comment'));
  });

  let boxThread;
  it('keeps marks round a row with it when tokens are added above and the window narrows, and shows the picture once it is gone', T, async () => {
    await bring('#ds-token-accent');
    const accent = await boxOn('colors', '#ds-token-accent');
    await key('r');
    await dragOnPage('colors', [accent.x - 4, accent.y - 4], [accent.x + accent.w + 4, accent.y + accent.h + 4]);
    await click(toolButton('Write comment'));
    assert.ok(await p.waitFor(`${markButton} === 'Marks · 1'`, 4000));
    await p.type('Round the accent');
    await key('Enter');
    assert.ok(await until(() => threadWith('Round the accent'), 10000), 'not posted');
    boxThread = threadWith('Round the accent');
    assert.equal(boxThread.location.target.id, 'color.accent', JSON.stringify(boxThread.location));
    // Someone adds two tokens before it in tokens.json while the thread is open: the marks go down with the row.
    editTokens(tokens => ({ ...tokens, color: { ...tokens.color, tokens: [{ name: 'ash', value: { light: '#999999', dark: '#666666' } }, { name: 'bone', value: { light: '#dddddd', dark: '#444444' } }, ...tokens.color.tokens] } }));
    assert.ok(await p.waitFor(`!!document.querySelector('#ds-token-bone')`, 10000), 'the edit did not reach the page');
    const moved = await boxOn('colors', '#ds-token-accent');
    assert.ok(moved.y > accent.y + 40, `the row did not move: ${moved.y} from ${accent.y}`);
    if (!await p.evaluate(`!!${deep('[data-comment-card]')}[0]`)) await click(pin(boxThread.n));
    assert.ok(await until(() => inkAt('colors', moved.x - 4, moved.y + moved.h / 2), 4000), 'the marks did not follow the row');
    assert.equal(await inkAt('colors', accent.x - 4, accent.y + 6), false, 'the marks stayed where the row was');
    // A narrow window reflows the page: the marks go with the row, or the card shows the picture; never elsewhere.
    await p.cdp('Emulation.setDeviceMetricsOverride', { width: 560, height: 900, deviceScaleFactor: 1, mobile: false });
    try {
      await new Promise(resolve => setTimeout(resolve, 400));
      await bring('#ds-token-accent');
      const narrow = await boxOn('colors', '#ds-token-accent');
      const follows = await until(() => inkAt('colors', narrow.x - 4, narrow.y + narrow.h / 2), 3000);
      const pictured = await p.evaluate(`${deep('[data-annotation-picture] figcaption')}.length > 0`);
      assert.ok(follows || pictured, 'at a narrow width the marks neither follow the row nor fall back to the picture');
      await shot('narrow-marks-light');
      await dark('narrow-marks-dark');
      await dark(null, false);
    } finally {
      await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    }
    await closeCard();
    // The token taken out: its thread opens with the picture as it was posted, and says so.
    editTokens(tokens => ({ ...tokens, color: { ...tokens.color, tokens: tokens.color.tokens.filter(t => t.name !== 'accent') } }));
    assert.ok(await p.waitFor(`!document.querySelector('#ds-token-accent')`, 10000), 'the token is still on the page');
    await setComments(true);
    if (await p.evaluate(`!!${pin(boxThread.n)}`)) await click(pin(boxThread.n));
    else {
      await openList();
      const row = `[...(${panel}?.querySelectorAll('article') ?? [])].find(el => el.textContent.includes('Round the accent'))`;
      assert.ok(await p.waitFor(row, 6000), 'the thread is not in the list');
      await p.evaluate(`${row}.click(); 1`);
    }
    assert.ok(await p.waitFor(`${deep('[data-annotation-picture] img')}.length >= 1`, 6000), 'no picture for the thread whose token is gone');
    await shot('fallback-picture-light');
    await dark('fallback-picture-dark');
    await dark(null, false);
    await key('Escape');
    if (await p.evaluate(`!!${panel}?.querySelector('[data-comments-panel]')`)) await closeList();
    editTokens(tokens => ({ ...tokens, color: { ...tokens.color, tokens: [...tokens.color.tokens.filter(t => t.name !== 'ash' && t.name !== 'bone'), { name: 'accent', value: { light: '#c2562b', dark: '#e07a50' }, usage: 'Links and the primary button.' }] } }));
    assert.ok(await p.waitFor(`!document.querySelector('#ds-token-bone') && !!document.querySelector('#ds-token-accent')`, 10000), 'the tokens did not come back');
    await setComments(true);
    await closeCard();
  });

  it('adds marks to a comment on a text style and keeps the style as its place', T, async () => {
    await bring('[data-system-section="typography"] [data-comment-part="sample"]');
    const sample = await boxOn('typography', '[data-system-section="typography"] [data-comment-part="sample"]');
    await p.click(...await onPage('typography', sample.x + 20, sample.y + sample.h / 2));
    assert.ok(await p.waitFor(`${markButton} === 'Add marks'`, 4000), `no Add marks button: ${await p.evaluate(markButton)}`);
    await assertMarkInHeader({ run: expr => p.evaluate(expr), deep: deep });
    await click(named('Add marks'));
    await key('o');
    await dragOnPage('typography', [sample.x - 8, sample.y - 8], [sample.x + Math.min(sample.w, 300) + 8, sample.y + sample.h + 8]);
    await click(toolButton('Write comment'));
    assert.ok(await p.waitFor(`${markButton} === 'Marks · 1'`, 4000));
    await p.type('About the body style');
    await key('Enter');
    assert.ok(await until(() => threadWith('About the body style'), 10000));
    const thread = threadWith('About the body style');
    const [ellipse] = thread.messages[0].annotation.marks;
    assert.equal(ellipse.kind, 'ellipse');
    assert.deepEqual(JSON.parse(thread.anchor), { kind: 'style', name: 'body' });
    assert.equal(thread.location.target.id, 'type.styles.body');
    assert.match(thread.location.target.label, /^type\.styles\.body 16px \/ 24px/);
    assert.ok(thread.messages[0].annotation.targets.some(t => t.id === 'type.styles.body sample'), JSON.stringify(thread.messages[0].annotation.targets));
    assert.equal(thread.messages[0].annotation.space.at.section, 'typography');
    await closeCard();
  });

  let button;
  it('marks a component\'s preview: the button inside its frame is named and drawn in the picture', T, async () => {
    await bring('[data-system-section="components"]');
    assert.ok(await p.waitFor(`!!document.querySelector('[data-system-section="components"] iframe')?.contentDocument?.querySelector('button')`, 8000), 'no preview of the button');
    await bring('[data-system-section="components"] iframe');
    const frame = await boxOn('components', '[data-system-section="components"] iframe');
    button = await p.evaluate(`(() => { const f = document.querySelector('[data-system-section="components"] iframe'); const o = ${sheet('components')}.getBoundingClientRect(); const fr = f.getBoundingClientRect(); const r = f.contentDocument.querySelector('button').getBoundingClientRect(); const k = fr.width / f.contentDocument.documentElement.clientWidth; return { x: fr.left - o.left + r.left * k, y: fr.top - o.top + r.top * k, w: r.width * k, h: r.height * k }; })()`);
    assert.ok(button.w > 20 && frame.w > 0, JSON.stringify({ button, frame }));
    await key('r');
    await dragOnPage('components', [button.x - 10, button.y - 10], [button.x + button.w + 10, button.y + button.h + 10]);
    await shot('frame-marks-light');
    await click(toolButton('Write comment'));
    await p.type('The button is cramped');
    await key('Enter');
    if (!await until(() => threadWith('The button is cramped'), 10000)) {
      await shot('fail-frame-post');
      assert.fail(`not posted: ${await p.evaluate(markButton)}`);
    }
    const thread = threadWith('The button is cramped');
    const message = thread.messages[0];
    assert.equal(thread.location.target.id, 'Button', JSON.stringify(thread.location));
    assert.equal(thread.location.target.kind, 'component');
    const inFrame = message.annotation.targets.findIndex(t => t.id === 'Button preview: button “Smoke button”');
    assert.ok(inFrame >= 0, JSON.stringify(message.annotation.targets));
    assert.ok(message.annotation.marks[0].covers?.includes(inFrame), JSON.stringify(message.annotation.marks[0]));
    const png = picture(message);
    const red = pixelsLike(png, [224, 49, 49]);
    const accent = pixelsLike(png, [194, 86, 43], 16);
    assert.ok(accent && accent.n > 300, 'the button inside the frame is not in the picture');
    assert.ok(red && accent.x1 > red.x1 && accent.x2 < red.x2 && accent.y1 > red.y1 && accent.y2 < red.y2, `the button is not inside the box: ${JSON.stringify({ red, accent })}`);
    if (shotsDir) fs.copyFileSync(path.join(root, '_comments', message.id, message.annotation.picture.file), path.join(shotsDir, 'ds-marks-stored-frame.png'));
    await closeCard();
  });

  it('asks before leaving with marks that are not posted, from Close and Escape', T, async () => {
    await bring('#ds-token-ink');
    await key('r');
    await dragOnPage('colors', [swatch.x + 20, swatch.y + 10], [swatch.x + 120, swatch.y + 60]);
    const question = `${deep('[data-annotate-discard]')}[0]`;
    await click(toolButton('Close'));
    assert.ok(await p.waitFor(`!!${question}`, 4000), 'no question');
    await shot('discard-question-light');
    await click(named('Keep editing'));
    assert.ok(await p.waitFor(`!${question} && ${commenting}`, 4000));
    assert.ok(await inkAt('colors', swatch.x + 20, swatch.y + 30), 'Keep editing lost the marks');
    await key('Escape');
    await key('Escape');
    if (!await p.waitFor(`!!${question}`, 4000)) {
      await shot('fail-escape');
      assert.fail(`Escape left with the marks: focus on ${await p.evaluate(`(() => { let el = document.activeElement; while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement; return el?.outerHTML.slice(0, 160); })()`)}; ${await p.evaluate(commenting)} ${await p.evaluate(toolNames)}`);
    }
    await click(named('Discard'));
    assert.ok(await p.waitFor(`!${commenting}`, 4000), 'Discard left comment mode on');
    await setComments(true);
    assert.equal((await p.evaluate(toolNames)).includes('Write comment'), false, 'the marks came back');
  });

  it('offers to try again or post without a picture when the picture cannot be taken', T, async () => {
    // A frame whose page cannot be read: it cannot be drawn, so the picture fails rather than show a hole.
    await p.evaluate(`(() => { const f = document.createElement('iframe'); f.id = 'closed-frame'; f.setAttribute('sandbox', ''); f.srcdoc = '<p>closed</p>'; f.style.cssText = 'width:200px;height:40px;border:0'; document.querySelector('#ds-token-ink').append(f); })(); 1`);
    assert.ok(await p.waitFor(`!!document.getElementById('closed-frame')`, 2000));
    const frame = await boxOn('colors', '#closed-frame');
    await key('r');
    await dragOnPage('colors', [frame.x - 6, frame.y - 6], [frame.x + frame.w + 6, frame.y + frame.h + 6]);
    await click(toolButton('Write comment'));
    await p.type('Frame here');
    await key('Enter');
    if (!await p.waitFor(`!!${named('Try again')}`, 8000)) {
      await shot('fail-frame');
      assert.fail('no Try again for a frame');
    }
    assert.equal(threadWith('Frame here'), undefined, 'posted with a blank picture');
    await shot('picture-failed-frame-light');
    await p.evaluate(`document.getElementById('closed-frame').remove(); 1`);
    await click(named('Try again'));
    assert.ok(await until(() => threadWith('Frame here')?.messages[0].annotation?.picture, 10000), 'Try again did not post the picture');
    await closeCard();
    // A picture that never comes: Post without picture.
    const encode = 'HTMLCanvasElement.prototype';
    await p.evaluate(`${encode}.__toBlob = ${encode}.toBlob; ${encode}.toBlob = function () {}; 1`);
    try {
      await key('r');
      await dragOnPage('colors', [swatch.x + 20, swatch.y + 10], [swatch.x + 120, swatch.y + 60]);
      await click(toolButton('Write comment'));
      await p.type('Picture stuck');
      await key('Enter');
      assert.ok(await p.waitFor(`!!${named('Post without picture')}`, 10000), 'no Post without picture after the wait');
      await shot('picture-failed-light');
      await click(named('Post without picture'));
      assert.ok(await until(() => threadWith('Picture stuck'), 10000));
      const stuck = threadWith('Picture stuck').messages[0];
      assert.equal(stuck.annotation?.marks.length, 1);
      assert.equal(stuck.annotation.picture, undefined);
    } finally {
      await p.evaluate(`${encode}.toBlob = ${encode}.__toBlob ?? ${encode}.toBlob; 1`);
    }
    await closeCard();
  });

  it('marks an open file in Files, in that file\'s own space, and goes back to the colors page from the list', T, async () => {
    await setComments(false);
    await click(`[...document.querySelectorAll('nav button, nav a, aside button')].find(el => el.textContent.trim().startsWith('Files'))`);
    await click(`[...document.querySelectorAll('.ds-files button, .ds-files a, .ds-files [role=treeitem]')].find(el => el.textContent.trim() === 'README.md')`);
    assert.ok(await p.waitFor(`!!document.querySelector('.ds-files [data-comment-item]')`, 6000), 'no file open');
    await setComments(true);
    await click(toolButton('Comment'));
    const file = await p.evaluate(`(() => { const r = document.querySelector('.ds-files [data-comment-item]').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
    await key('r');
    await drag([file.x + 30, file.y + 30], [file.x + 230, file.y + 90]);
    await click(toolButton('Write comment'));
    await p.type('About this file');
    await key('Enter');
    assert.ok(await until(() => threadWith('About this file'), 10000), 'not posted');
    const thread = threadWith('About this file');
    assert.deepEqual(thread.messages[0].annotation.space.at, { section: 'files', file: 'README.md' });
    assert.equal(thread.location.target.id, 'README.md');
    assert.equal(thread.location.target.kind, 'file');
    await closeCard();
    // The first comment, opened from the list while Files is in front: the colors page comes back with its marks.
    await openList();
    const row = `[...(${panel}?.querySelectorAll('article') ?? [])].find(el => el.textContent.includes('The ink is too dark here'))`;
    assert.ok(await p.waitFor(row, 6000), 'the thread is not in the list');
    await p.evaluate(`${row}.click(); 1`);
    assert.ok(await p.waitFor(`!!${sheet('colors')} && !document.querySelector('.ds-files')`, 6000), 'the colors page did not come back');
    const ink = await boxOn('colors', '#ds-token-ink [data-token-cell="light"]');
    assert.ok(await until(() => inkAt('colors', ink.x - 16, ink.y + ink.h / 2), 6000), 'no marks on the colors page');
    if (await p.evaluate(`!!${panel}?.querySelector('[data-comments-panel]')`)) await closeList();
    await closeCard();
  });

  it('sends the agent the number, the swatch, the marks naming it and the picture', { timeout: 60000 }, async () => {
    await bring('#ds-token-ink');
    const waiter = await serving.start(['wait', root, '--timeout', '60'], { firstLine: false });
    try {
      assert.ok(await until(() => fs.existsSync(path.join(root, '_agent', 'waiting')), 10000), 'the agent is not waiting');
      const cell = await boxOn('colors', '#ds-token-ink [data-token-cell="dark"]');
      await key('r');
      await dragOnPage('colors', [cell.x - 8, cell.y - 8], [cell.x + cell.w + 8, cell.y + cell.h + 8]);
      await click(toolButton('Shapes'));
      await click(`${deep('[role="menuitemcheckbox"]')}.find(item => item.textContent.includes('Step'))`);
      await p.click(...await onPage('colors', cell.x + 24, cell.y + cell.h / 2));
      assert.ok(await p.waitFor(`${markButton} === 'Marks · 2' || ${toolNames}.includes('Write comment')`, 2000));
      await click(toolButton('Write comment'));
      const box = `${deep('[role="checkbox"]')}[0]`;
      assert.ok(await p.waitFor(`!!${box}`, 6000), 'no Send to Agent');
      if ((await p.evaluate(`${box}.getAttribute('aria-checked')`)) !== 'true') await click(box);
      await p.type('Check the dark ink');
      await key('Enter');
      const { code } = await Promise.race([waiter.exited, new Promise(resolve => setTimeout(() => resolve({ code: 'timeout' }), 20000))]);
      const text = waiter.stdout();
      if (code !== 0) await shot('fail-send');
      assert.equal(code, 0, text + waiter.stderr());
      const thread = threadWith('Check the dark ink');
      assert.match(text, new RegExp(`Comment: #${thread.n}\\b`));
      assert.match(text, /Where: [^\n]*color\.ink/);
      assert.match(text, /Target box: x [\d.]+, y [\d.]+, w [\d.]+, h [\d.]+/);
      assert.match(text, /Marks \(2\)[^\n]*\n {2}1\. [^\n]*box[^\n]*around[^\n]*color\.ink in Dark/);
      assert.match(text, /\n {2}2\. [^\n]*step 1 of 1 at /);
      const file = /Picture: (.+)/.exec(text)?.[1]?.trim();
      assert.ok(file && fs.existsSync(file), `no picture file: ${file}`);
      if (shotsDir) fs.copyFileSync(file, path.join(shotsDir, 'ds-marks-stored-2.png'));
    } finally {
      waiter.child.kill();
    }
    await closeCard();
  });

  for (const [ratio, scrolled] of [[1, 140], [2, 0], [2, 220]]) {
    it(`keeps a box drawn ${scrolled ? `scrolled ${scrolled} px further` : 'as it is'} on a ${ratio}× screen where the pointer was, and its picture in line`, T, async () => {
      await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: ratio, mobile: false });
      try {
        assert.ok(await p.waitFor(`devicePixelRatio === ${ratio}`, 3000), `the window is not at ${ratio}×`);
        await startDrawing();
        await bring('#ds-token-ink');
        const scrollTo = await p.evaluate(`Math.min(${scroller}.scrollTop + ${scrolled}, ${scroller}.scrollHeight - ${scroller}.clientHeight)`);
        await p.evaluate(`${scroller}.scrollTop = ${scrollTo}; 1`);
        assert.ok(await p.waitFor(`Math.abs(${scroller}.scrollTop - ${scrollTo}) < 1`, 3000), `not scrolled to ${scrollTo}`);
        await key('r');
        assert.ok(await p.waitFor(`${toolPressed} === 'Rectangle'`, 3000), `R took ${await p.evaluate(toolPressed)}, not the box`);
        // A press on a pin (an earlier case's thread) opens that thread rather than drawing: the box starts clear of them.
        const [from, to] = await clearDrag(p, [Math.round((await onPage('colors', 300, 0))[0]), 330], [Math.round((await onPage('colors', 520, 0))[0]), 430]);
        await drag(from, to);
        await drawnAt(p, deep('[data-ds-annotate-marks] canvas'), ratio, async () => {
          await shot(`fail-no-box-${ratio}-${scrolled}`);
          return `tool ${await p.evaluate(toolPressed)}, cards ${await p.evaluate(`${deep('[data-comment-card]')}.length`)}, at the start ${await pressLandsOn(p, from)}`;
        });
        const section = await p.evaluate(`(() => { const y = ${(from[1] + to[1]) / 2}; return [...document.querySelectorAll('[data-system-section]')].find(s => { const r = s.getBoundingClientRect(); return r.top <= y && r.bottom >= y; })?.dataset.systemSection; })()`);
        const [x1, y1] = await toPage(section, from);
        const [x2, y2] = await toPage(section, to);
        await click(toolButton('Write comment'));
        const words = `Drawn at ${ratio} ${scrolled}`;
        await p.type(words);
        await key('Enter');
        assert.ok(await until(() => threadWith(words), 10000), 'not posted');
        const posted = threadWith(words);
        const message = posted.messages[0];
        assert.equal(message.annotation.space.at.section, section);
        const [rect] = message.annotation.marks;
        assert.ok(Math.abs(rect.x1 - x1) <= 1 && Math.abs(rect.y1 - y1) <= 1, `drawn from ${[x1, y1]}, stored ${[rect.x1, rect.y1]}`);
        near(rect.x2, x2, 1);
        near(rect.y2, y2, 1);
        const png = picture(message);
        assert.ok(Math.max(png.width, png.height) <= 1600, `picture ${png.width}×${png.height}`);
        const red = pixelsLike(png, [224, 49, 49]);
        assert.ok(red, 'no marks in the picture');
        // The box is as wide against its height in the picture as it was drawn.
        const drawn = (rect.x2 - rect.x1) / (rect.y2 - rect.y1);
        const shown = (red.x2 - red.x1) / (red.y2 - red.y1);
        assert.ok(Math.abs(drawn - shown) < 0.1, `drawn ${drawn}, in the picture ${shown}`);
        await closeCard(posted.n);
      } finally {
        await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      }
    });
  }

  /**
   * The pins of the ink row (7 and 128) and the accent row (1024) sit after the words of the row's name and usage, level
   * with the name: inside the sheet, side by side without overlapping, and over none of the row's words, swatches,
   * values or its options button.
   */
  const pinsClear = async width => {
    const ok = `(() => {
      const box = el => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
      const meets = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const pins = ${deep('[data-comment-number]')}.map(el => ({ n: el.getAttribute('data-comment-number'), ...box(el) }));
      const sheet = box(${sheet('colors')});
      const rows = { ink: ['7', '128'], accent: ['1024'] };
      const problems = [];
      for (const [name, numbers] of Object.entries(rows)) {
        const row = document.getElementById('ds-token-' + name);
        const own = pins.filter(p => numbers.includes(p.n));
        if (own.length !== numbers.length) { problems.push(name + ': pins ' + JSON.stringify(own)); continue; }
        // The words of the name and the usage (their text, not the boxes holding them).
        const range = document.createRange();
        const rects = [...row.querySelector('[data-row-words]').querySelectorAll('*')].flatMap(el => [...el.childNodes]).filter(n => n.nodeType === 3 && n.textContent.trim()).flatMap(n => { range.selectNodeContents(n); return [...range.getClientRects()]; });
        const title = { left: Math.min(...rects.map(r => r.left)), top: Math.min(...rects.map(r => r.top)), right: Math.max(...rects.map(r => r.right)), bottom: Math.max(...rects.map(r => r.bottom)) };
        const keep = [...row.querySelectorAll('[data-token-cell], [data-token-options]')].map(box).filter(b => b.right > b.left);
        for (const pin of own) {
          if (pin.left < sheet.left || pin.right > sheet.right) problems.push(pin.n + ' leaves the sheet ' + JSON.stringify([pin, sheet]));
          if (pin.left < title.right) problems.push(pin.n + ' covers the words ' + JSON.stringify([pin, title]));
          for (const b of keep) if (meets(pin, b)) problems.push(pin.n + ' covers ' + JSON.stringify(b));
          if (Math.abs(pin.top - title.top) > 2) problems.push(pin.n + ' is not level with the name ' + JSON.stringify([pin, title]));
        }
        for (const a of own) for (const b of own) if (a !== b && meets(a, b)) problems.push(a.n + ' overlaps ' + b.n);
      }
      return problems.length ? problems : true;
    })()`;
    assert.ok(await p.waitFor(`${ok} === true`, 4000), `at ${width} px: ${JSON.stringify(await p.evaluate(ok))}`);
  };

  it('numbers seeded threads by people and the agent, open, resolved, with news and two on one row', T, async () => {
    await setComments(false);
    const at = '2026-12-01T10:00:00.000Z';
    const marked = first.messages[0];
    const thread = (n, source, author, extra = {}, withMarks = true) => {
      const id = `m_seed${n}`;
      if (withMarks) {
        fs.mkdirSync(path.join(root, '_comments', id), { recursive: true });
        for (const name of ['marked.png', 'thumb.webp']) fs.copyFileSync(path.join(root, '_comments', marked.id, name), path.join(root, '_comments', id, name));
      }
      return {
        id: `c_seed${n}`, n, anchor: source.anchor, label: source.label, location: source.location, status: 'open', createdAt: at, updatedAt: at,
        messages: [{ id, author, text: `Thread ${n}`, at, ...(withMarks ? { annotation: { ...marked.annotation, capturedAt: at } } : {}) }],
        ...extra,
      };
    };
    const seeded = [
      thread(7, first, { kind: 'user', name: 'Rider' }),
      thread(42, first, { kind: 'agent', name: 'Agent' }, { status: 'resolved' }),
      thread(128, first, { kind: 'user', name: 'Ada' }, { updatedAt: '2026-12-02T10:00:00.000Z' }),
      thread(1024, plain, { kind: 'user', name: 'Grace' }, {}, false),
    ];
    const before = JSON.parse(fs.readFileSync(path.join(root, 'comments.json'), 'utf8'));
    fs.writeFileSync(path.join(root, 'comments.json'), JSON.stringify({ version: 1, next: 1025, threads: seeded }));
    try {
      const origin = await p.evaluate('performance.timeOrigin');
      await p.evaluate('location.reload()');
      assert.ok(await p.waitFor(`performance.timeOrigin !== ${origin} && !!document.querySelector('#ds-token-ink [data-token-cell]')`, 15000), 'no reload');
      await bring('#ds-token-ink');
      await setComments(true);
      const numbers = `${deep('[data-comment-number]')}.map(el => el.getAttribute('data-comment-number')).filter(Boolean)`;
      assert.ok(await p.waitFor(`['7', '128', '1024'].every(n => ${numbers}.includes(n))`, 8000), `pins: ${await p.evaluate(numbers)}`);
      await pinsClear(1280);
      await shot('numbered-pins-light');
      await dark('numbered-pins-dark');
      await dark(null, false);
      try {
        for (const width of [560, 420]) {
          await p.cdp('Emulation.setDeviceMetricsOverride', { width, height: 760, deviceScaleFactor: 1, mobile: false });
          await bring('#ds-token-ink');
          await pinsClear(width);
          if (width === 560) {
            await shot('numbered-pins-narrow-light');
            await dark('numbered-pins-narrow-dark');
            await dark(null, false);
          }
        }
      } finally {
        await p.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      }
    } finally {
      fs.writeFileSync(path.join(root, 'comments.json'), JSON.stringify(before));
    }
  });

  it('ends with no problems on the page', T, async () => {
    assert.deepEqual(p.problems, []);
  });
  it('reaches the annotation tools, Write comment and the comment field with the keyboard, and goes back', T, async () => {
    await setComments(true);
    const doc = 'document';
    const seen = await walkAnnotateKeys(p, { doc, frame: null, artifact: `${doc}.querySelector('main[data-system-main]')` });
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

/** The box of the pixels in a PNG close to a colour, within `inside` (null when there are none). */
function pixelsLike(png, [r, g, b], within = 40, inside = { x1: 0, y1: 0, x2: png.width - 1, y2: png.height - 1 }) {
  let box = null;
  for (let y = Math.max(0, inside.y1); y <= Math.min(png.height - 1, inside.y2); y++) {
    for (let x = Math.max(0, inside.x1); x <= Math.min(png.width - 1, inside.x2); x++) {
      const [pr, pg, pb] = png.pixel(x, y);
      if (Math.abs(pr - r) + Math.abs(pg - g) + Math.abs(pb - b) > within) continue;
      box = box ? { x1: Math.min(box.x1, x), y1: Math.min(box.y1, y), x2: Math.max(box.x2, x), y2: Math.max(box.y2, y), n: box.n + 1 } : { x1: x, y1: y, x2: x, y2: y, n: 1 };
    }
  }
  return box;
}
