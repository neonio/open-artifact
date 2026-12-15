// End-to-end tests of the docs type's command line and editor: create a doc from markdown, read its tabs
// and outline, edit a tab and suggest an edit, add and remove tabs and a dropdown list in one batch, export markdown,
// Word and a page to print (and PDF when Chrome is here), import them back as tabs, archive the folder; open, wait
// and stop.
//
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { after, afterEach, before, describe, it } from 'node:test';
import { findChrome, launch, screenshots } from './lib/browser.mjs';
import { cli } from './lib/cli.mjs';
import { png, until } from './lib/http.mjs';
import { buttonNamed, checkCanvasPinch, chromeSkip, clickOn, pinchOver, startWait, textIn } from './lib/editor.mjs';
import { browserOff, install, removeTmp, tmpDir, typePath } from './lib/target.mjs';
import { assertCardPicture, assertClearStart, assertMarkInHeader, drawnAt, pressLandsOn } from './lib/annotate-drawing.mjs';
import { walkAnnotateKeys } from './lib/annotate-keys.mjs';

const T = { timeout: 90000 };
const TYPE = 'docs';
/** The bar's comments button: comment mode on and off (its caret's menu shows and hides the comments list). */
const COMMENTS_BUTTON = `document.querySelector('[data-comments-button] button[aria-pressed]')`;
const COMMENTS_CARET = `document.querySelector('[data-comments-button] button[aria-label="More comment options"]')`;
const commentsMenuItem = start => `[...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent.trim().startsWith(${JSON.stringify(start)}))`;
/** Shows the comments list (`open`) or hides it, from the comments button's menu. */
async function commentsList(page, open = true) {
  await clickOn(page, COMMENTS_CARET, 'the comments caret');
  await clickOn(page, commentsMenuItem(open ? 'Show all comments' : 'Hide comments'), open ? 'Show all comments' : 'Hide comments');
}
const PRINT_ITEM = `[...document.querySelectorAll('[role="menuitem"]:not([aria-disabled="true"])')].find(item => item.textContent.trim() === 'Print')`;
const SOURCE = ['# Plan', '', 'Intro words with a [link](https://example.com).', '', '## Goals', '', '- One', '- Two', '', '| Owner | Task |', '| --- | --- |', '| Ana | Design |', ''].join('\n');

async function pointInEditor(page, element) {
  const where = () => page.evaluate(`(() => {
    const frame = document.querySelector('iframe[name="open-artifacts-shell"]');
    const rect = (document => (${element})?.getBoundingClientRect())(frame.contentDocument);
    const outer = frame.getBoundingClientRect();
    return rect?.width ? [outer.x + rect.x + rect.width / 2, outer.y + rect.y + rect.height / 2] : null;
  })()`);
  // A menu that is still opening moves under the pointer: click once the control has stopped where it is.
  let point = null;
  assert.ok(
    await until(async () => {
      const before = point;
      point = await where();
      return !!point && !!before && point[0] === before[0] && point[1] === before[1];
    }),
    'Missing editor control: ' + element,
  );
  return point;
}

async function clickInEditor(page, element) {
  await page.click(...await pointInEditor(page, element));
}

function skip() {
  const dir = typePath(TYPE);
  if (!fs.existsSync(path.join(dir, 'SKILL.md'))) return `${TYPE} is not in ${dir}`;
  const missing = ['scripts/cli.mjs', 'scripts/editors/docs/index.html', 'scripts/pdf-reader.mjs'].filter(f => !fs.existsSync(path.join(dir, f)));
  return missing.length ? `${TYPE} is not built (npm run build): no ${missing.join(', ')}` : false;
}

describe(TYPE, { skip: skip() }, () => {
  const ctx = {};
  const tabs = async root => (await ctx.cli.json(['read', root])).files;
  const call = (verb, root, body) => ctx.cli.json([verb, root, JSON.stringify(body)]);

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    ctx.home = tmpDir('docs-home');
    ctx.cli = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('docs-state'), 'state'), HOME: ctx.home, OPEN_ARTIFACTS_USER: 'E2E' });
    ctx.root = path.join(tmpDir('docs-root'), 'plan');
    const source = path.join(tmpDir('docs-src'), 'plan.md');
    fs.writeFileSync(source, SOURCE);
    const created = await ctx.cli.json(['create', ctx.root, '--markdown', source, '--name', 'Plan']);
    assert.equal(created.created.name, 'Plan');
    ctx.tab = created.lids.f;
  });

  after(async () => {
    await ctx.cli?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('create writes doc/doc.json and a tab, check passes it, read gives the outline', T, async () => {
    assert.ok(fs.existsSync(path.join(ctx.root, 'doc', 'doc.json')));
    const check = await ctx.cli.run(['check', ctx.root, '--json']);
    assert.equal(check.code, 0, check.stdout);
    assert.equal(check.json.type, TYPE);
    assert.deepEqual((await tabs(ctx.root)).map(file => file.id), [ctx.tab]);
    const outline = await ctx.cli.run(['read', ctx.root, ctx.tab]);
    assert.equal(outline.code, 0, outline.stderr);
    assert.match(outline.stdout, /heading='1'>Plan</);
    assert.match(outline.stdout, /<list [^>]*kind='bullet'/);
    const markdown = await ctx.cli.run(['read', ctx.root, ctx.tab, '--markdown']);
    assert.match(markdown.stdout, /\| Ana \| Design \|/);
  });

  it('update writes blocks from markdown; a suggested edit stays out of exports until it is accepted', T, async () => {
    const plain = await call('update', ctx.root, { tab: ctx.tab, ops: [{ op: 'insert', target: { kind: 'root' }, source: { markdown: '## Risks\n\nNone yet, **so far**.' } }] });
    assert.match(plain.xml, /heading='2'>Risks</);
    const suggested = await call('update', ctx.root, { tab: ctx.tab, suggest: true, ops: [{ op: 'insert', target: { kind: 'root' }, source: { markdown: 'A suggested line.' } }] });
    assert.match(suggested.suggestId, /^sg_/);
    const open = await ctx.cli.json(['read', ctx.root, ctx.tab, '--suggestions']);
    assert.deepEqual(open.suggestions.map(s => [s.id, s.via]), [[suggested.suggestId, 'agent']]);
    const exported = await ctx.cli.run(['export', ctx.root, '--tab', ctx.tab]);
    assert.match(exported.stdout, /None yet, \*\*so far\*\*\./);
    assert.doesNotMatch(exported.stdout, /A suggested line/);
    const refused = await ctx.cli.run(['update', ctx.root, JSON.stringify({ tab: ctx.tab, ops: [{ op: 'delete', target: { kind: 'blocks', ids: ['nope.1'] } }] })]);
    assert.equal(refused.code, 1, refused.stdout);
  });

  it('batch adds a tab and a dropdown list at once; delete removes a tab but never the last', T, async () => {
    const out = await call('batch', ctx.root, {
      batch: [
        { verb: 'create', object: 'file', payload: { birthName: 'Notes' } },
        { verb: 'create', object: 'enum', payload: { name: 'Status', options: [{ name: 'Open' }, { name: 'Done' }] } },
      ],
    });
    assert.equal(out.acks.length, 2);
    const notes = out.acks[0].minted;
    assert.match(notes, /^[0-9a-f]{8}-[0-9a-f]{4}$/);
    assert.deepEqual((await tabs(ctx.root)).map(file => file.name), ['Tab 1', 'Notes']);
    await call('delete', ctx.root, { ref: { object: 'file', id: notes } });
    assert.deepEqual((await tabs(ctx.root)).map(file => file.id), [ctx.tab]);
    const last = await ctx.cli.run(['delete', ctx.root, JSON.stringify({ ref: { object: 'file', id: ctx.tab } })]);
    assert.equal(last.code, 1);
  });

  it('export writes Word and a page to print; import brings markdown and Word back as new tabs', T, async () => {
    const out = tmpDir('docs-out');
    const docx = path.join(out, 'plan.docx');
    const html = path.join(out, 'plan.html');
    assert.equal((await ctx.cli.run(['export', ctx.root, '--format', 'docx', '--out', docx])).code, 0);
    assert.equal(fs.readFileSync(docx).subarray(0, 2).toString(), 'PK');
    assert.equal((await ctx.cli.run(['export', ctx.root, '--format', 'html', '--out', html])).code, 0);
    assert.match(fs.readFileSync(html, 'utf8'), /<h1[^>]*>Plan<\/h1>/);
    const md = path.join(out, 'extra.md');
    fs.writeFileSync(md, '# Extra\n\n- [ ] A task\n- [x] Done\n');
    const fromMarkdown = await ctx.cli.json(['import', ctx.root, md, '--name', 'Extra']);
    assert.equal(fromMarkdown.format, 'markdown');
    const fromWord = await ctx.cli.json(['import', ctx.root, docx, '--name', 'From Word']);
    assert.equal(fromWord.format, 'docx');
    const names = (await tabs(ctx.root)).map(file => file.name);
    assert.deepEqual(names, ['Tab 1', 'Extra', 'From Word']);
    const word = (await tabs(ctx.root)).find(file => file.name === 'From Word');
    const back = await ctx.cli.run(['export', ctx.root, '--tab', word.id]);
    assert.match(back.stdout, /None yet, \*\*so far\*\*\./);
  });

  it('export prints a PDF with Chrome, and import reads its words back', { ...T, skip: browserOff ? 'E2E_BROWSER=0' : findChrome() ? false : 'no Chrome found' }, async () => {
    const pdf = path.join(tmpDir('docs-pdf'), 'plan.pdf');
    const out = await ctx.cli.run(['export', ctx.root, '--tab', ctx.tab, '--format', 'pdf', '--paper', 'a4', '--out', pdf], { env: { CHROME_PATH: findChrome() } });
    assert.equal(out.code, 0, out.stderr);
    assert.equal(fs.readFileSync(pdf).subarray(0, 4).toString(), '%PDF');
    const imported = await ctx.cli.json(['import', ctx.root, pdf, '--name', 'From PDF']);
    assert.equal(imported.format, 'pdf');
    const tab = (await tabs(ctx.root)).find(file => file.name === 'From PDF');
    const words = await ctx.cli.run(['export', ctx.root, '--tab', tab.id]);
    assert.match(words.stdout, /Intro words/);
  });

  it('a selection comment can be written and posted with the comments list open', { ...T, skip: chromeSkip() }, async () => {
    const { url } = await ctx.cli.json(['open', ctx.root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('Intro words'), ignore: [/\/favicon\.ico$/] });
      await commentsList(page);
      await clickInEditor(page, "document.querySelector('.doc-text h1')");
      await page.press('Home');
      await page.press('End', { shift: true });
      await clickInEditor(page, buttonNamed('Comment'));
      const field = 'aside[aria-label="Comments"] textarea[aria-label="Add a comment"]';
      assert.ok(await page.waitFor(`document.activeElement.matches('${field}')`, 5000), 'the list did not focus the new comment');
      await page.type('Ready for review');
      await page.press('Enter');
      assert.ok(await page.waitFor(`document.querySelector('aside')?.innerText.includes('Ready for review') && !document.querySelector('${field}')`, 5000));
      const { threads } = await ctx.cli.json(['comments', ctx.root, '--json']);
      assert.equal(threads[0].messages[0].text, 'Ready for review');
      assert.equal((await page.evaluateAll(`document.querySelector('.doc-text h1')?.textContent`)).find(Boolean), 'Plan');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });

  describe('a new comment on the selection', () => {
    const WORDS = `(document.querySelector('iframe[name="open-artifacts-shell"]')?.contentDocument)`;
    const marked = `[...(${WORDS}?.querySelectorAll('[data-comment="__new"]') ?? [])].map(el => el.textContent).join('')`;
    const composerBox = `${WORDS}?.querySelector('[data-comment-composer] textarea')`;

    /** Double-clicks `word` in the doc (selects it). */
    async function pickWord(page, word) {
      let point;
      assert.ok(await until(async () => (point = await page.evaluate(`(() => {
        const frame = document.querySelector('iframe[name="open-artifacts-shell"]');
        const doc = frame.contentDocument;
        const walk = doc.createTreeWalker(doc.querySelector('.doc-text'), NodeFilter.SHOW_TEXT);
        for (let node; (node = walk.nextNode());) {
          const at = node.data.indexOf(${JSON.stringify(word)});
          if (at < 0) continue;
          const range = doc.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + ${word.length});
          const rect = range.getBoundingClientRect(), outer = frame.getBoundingClientRect();
          return [outer.x + rect.x + rect.width / 2, outer.y + rect.y + rect.height / 2];
        }
        return null;
      })()`))), `no "${word}" in the doc`);
      await page.clickTimes(...point, 2);
      assert.ok(await page.waitFor(`String(${WORDS}?.getSelection()) === ${JSON.stringify(word)}`, 3000), `"${word}" is not selected`);
      // The editor takes the selection a moment after the page shows it.
      await new Promise(resolve => setTimeout(resolve, 300));
    }

    async function openDoc(name) {
      const root = path.join(tmpDir('docs-pick'), name);
      const source = path.join(tmpDir('docs-pick-src'), `${name}.md`);
      fs.writeFileSync(source, '# Dates\n\nDelivery date and review date are both open\n');
      const created = await ctx.cli.json(['create', root, '--markdown', source, '--name', name]);
      const { url } = await ctx.cli.json(['open', root, '--json']);
      const browser = await launch();
      const page = await browser.load(url, { ready: textIn('review date'), ignore: [/\/favicon\.ico$/] });
      assert.ok(await page.waitFor(`${WORDS}?.querySelector('.doc-text')?.innerText.includes('review date')`, 10000), 'the doc is not shown');
      return { root, tab: created.lids.f, browser, page };
    }

    // 2026-11-30: the composer waited for the page's writes to land before it read the selection, so a click
    // elsewhere meanwhile (a slow or unreachable server) put the comment on other words.
    it('takes the words selected when Comment is pressed, while the page’s writes have not landed', { ...T, skip: chromeSkip() }, async () => {
      const { root, tab, browser, page } = await openDoc('Held');
      try {
        // The page's writes wait until let go: a server that is slow to answer.
        await page.evaluateAll(`(() => {
          if (window.__held) return;
          window.__held = [];
          window.__hold = true;
          const send = window.fetch;
          window.fetch = function (input, init) {
            const where = typeof input === 'string' ? input : input?.url ?? String(input);
            if (window.__hold && where.includes('_api/doc/call')) return new Promise(go => window.__held.push(go)).then(() => send.call(this, input, init));
            return send.call(this, input, init);
          };
        })()`);
        await pickWord(page, 'open');
        await page.press('End');
        await page.type('!');
        assert.ok(await until(async () => (await page.evaluateAll('window.__held?.length ?? 0')).some(n => n > 0), 5000), 'no write is waiting');
        await pickWord(page, 'Delivery');
        await page.press('m', { ...(process.platform === 'darwin' ? { meta: true } : { ctrl: true }), alt: true });
        assert.ok(await page.waitFor(`!!${composerBox}`, 3000), 'the comment did not open while a write was waiting');
        assert.equal(await page.evaluate(marked), 'Delivery');
        await pickWord(page, 'review');
        assert.equal(await page.evaluate(marked), 'Delivery', 'the new comment moved with the selection');
        await page.evaluateAll(`(() => { window.__hold = false; (window.__held ?? []).splice(0).forEach(go => go()); })()`);
        await clickInEditor(page, `document.querySelector('[data-comment-composer] textarea')`);
        await page.type('Is this the final date?');
        await page.press('Enter');
        assert.ok(await until(async () => (await ctx.cli.json(['comments', root, '--json'])).threads.length === 1, 8000), 'the comment was not posted');
        const [thread] = (await ctx.cli.json(['comments', root, '--json'])).threads;
        assert.equal(thread.where, 'Delivery');
        assert.match((await ctx.cli.run(['read', root, tab, '--markdown'])).stdout, /both open!/);
        assert.deepEqual(page.problems, []);
      } finally {
        await browser.close();
      }
    });

    it('does not post a comment whose words were deleted while it was written, and keeps the words typed', { ...T, skip: chromeSkip() }, async () => {
      const { root, tab, browser, page } = await openDoc('Gone');
      try {
        await pickWord(page, 'review');
        assert.ok(await page.waitFor(`document.querySelector('[role="toolbar"][aria-label="Formatting"]') && ${buttonNamed('Comment')}`, 5000), 'no selection toolbar');
        await clickInEditor(page, buttonNamed('Comment'));
        assert.ok(await page.waitFor(`!!${composerBox}`, 3000), 'no new comment');
        await clickInEditor(page, `document.querySelector('[data-comment-composer] textarea')`);
        await page.type('Who reviews it?');
        // Meanwhile the agent takes the line out.
        const line = (await ctx.cli.run(['read', root, tab])).stdout.match(/<paragraph id='([^']+)'[^>]*>Delivery/)?.[1];
        assert.ok(line, 'no id for the line');
        await call('update', root, { tab, ops: [{ op: 'delete', target: { kind: 'blocks', ids: [line] }, force: true }] });
        assert.ok(await page.waitFor(`!${WORDS}?.querySelector('.doc-text')?.innerText.includes('review date')`, 8000), 'the line is still shown');
        await page.press('Enter');
        assert.ok(await page.waitFor(`(${WORDS}?.body?.innerText || '').includes('The text you were commenting on was deleted.')`, 8000), 'no word that the text went');
        assert.ok(await page.waitFor(`${composerBox}?.value === 'Who reviews it?'`, 2000), 'the words typed were lost');
        assert.deepEqual((await ctx.cli.json(['comments', root, '--json'])).threads, []);
        assert.deepEqual(page.problems, []);
      } finally {
        await browser.close();
      }
    });

    it('sets a comment with words in it aside when another is started; its card opens it again, and Discard throws it away', { ...T, skip: chromeSkip() }, async () => {
      const { root, browser, page } = await openDoc('Aside');
      const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
      const card = `${WORDS}?.querySelector('[data-aside-draft] button[aria-label^="Your unsent comment"]')`;
      // The margin cards slide into place after a card comes or goes: click one once they have stopped and nothing covers it.
      const clear = sel => `(() => { const el = ${WORDS}?.querySelector('${sel}'); const r = el?.getBoundingClientRect(); return !!r?.width && el.contains(el.ownerDocument.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })()`;
      const settle = async sel => {
        await new Promise(resolve => setTimeout(resolve, 400));
        assert.ok(await page.waitFor(clear(sel), 3000), `${sel} is covered`);
      };
      try {
        const focused = `${WORDS}?.activeElement === ${composerBox}`;
        await pickWord(page, 'Delivery');
        await page.press('m', { ...mod, alt: true });
        assert.ok(await page.waitFor(`!!${composerBox} && ${focused}`, 3000), 'the new comment did not take the focus');
        await page.type('First thought');
        await pickWord(page, 'review');
        await page.press('m', { ...mod, alt: true });
        assert.ok(await page.waitFor(`${card}?.getAttribute('aria-label') === 'Your unsent comment: First thought'`, 3000), 'the first comment was not set aside');
        assert.ok(await page.waitFor(`(${WORDS}?.body?.innerText || '').includes('Unsent comment')`, 2000));
        assert.equal(await page.evaluate(`${composerBox}?.value`), '');
        assert.match(await page.evaluate(`[...(${WORDS}?.querySelectorAll('[data-comment^="__aside:"]') ?? [])].map(el => el.textContent).join('')`), /Delivery/);
        assert.ok(await page.waitFor(focused, 3000), 'the second new comment did not take the focus');
        await page.type('Second thought');
        await settle('[data-aside-draft] button[aria-label^="Your unsent comment"]');
        await clickInEditor(page, `document.querySelector('[data-aside-draft] button[aria-label^="Your unsent comment"]')`);
        assert.ok(await page.waitFor(`${composerBox}?.value === 'First thought'`, 3000), 'the card did not open the comment again');
        assert.ok(await page.waitFor(focused, 3000), 'the comment opened again did not take the focus');
        assert.match((await ctx.cli.run(['read', root, (await tabs(root))[0].id, '--markdown'])).stdout, /Delivery date and review date are both open/);
        assert.equal(await page.evaluate(marked), 'Delivery');
        assert.ok(await page.waitFor(`${card}?.getAttribute('aria-label') === 'Your unsent comment: Second thought'`, 3000), 'the comment being written was not set aside in its turn');
        await settle('[data-aside-draft] button[aria-label="Discard"]');
        await clickInEditor(page, `document.querySelector('[data-aside-draft] button[aria-label="Discard"]')`);
        assert.ok(await page.waitFor(`!${card}`, 3000), 'Discard left the card');
        assert.deepEqual((await ctx.cli.json(['comments', root, '--json'])).threads, []);
        assert.deepEqual(page.problems, []);
      } finally {
        await browser.close();
      }
    });
  });

  it('exports from the shell and duplicates the live document under an independent identity', { ...T, skip: chromeSkip() }, async () => {
    const { putDocBlob } = await import('../packages/type-server/src/docs/blobs.ts');
    const picture = png();
    const ref = putDocBlob(ctx.root, picture);
    await call('update', ctx.root, { tab: ctx.tab, ops: [{ op: 'insert', target: { kind: 'root' }, source: { markdown: '![Review diagram](' + ref + ')' } }] });
    // Word and PDF ask which tabs only in a doc of several.
    if ((await tabs(ctx.root)).length < 2) await call('batch', ctx.root, { batch: [{ verb: 'create', object: 'file', payload: { name: 'Notes' } }] });
    const { url } = await ctx.cli.json(['open', ctx.root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('Intro words'), ignore: [/\/favicon\.ico$/] });
      await clickOn(page, buttonNamed('Artifact options'));
      await clickOn(page, buttonNamed('Export'));
      const rows = await page.evaluate("[...document.querySelectorAll('[data-export-row]')].map(b => b.dataset.exportRow)");
      assert.ok(rows.includes('PDF (.pdf) · US Letter'));
      assert.ok(rows.includes('PDF (.pdf) · A4'));
      assert.ok(!rows.some(row => /\btab\b|Whole document/.test(row)), `the rows still name a scope: ${rows.join(', ')}`);
      const exportRow = label => `[...document.querySelectorAll('[data-export-row]')].find(b => b.dataset.exportRow === ${JSON.stringify(label)})`;
      const dir = path.join(ctx.home, 'Downloads');
      const saved = ext => (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter(file => file.endsWith(ext));
      // In a doc of several tabs, Word asks in the page which to export; closing the question exports nothing.
      const question = `[...document.querySelectorAll('[role="dialog"]')].find(d => d.textContent.includes('What would you like to include in the export?'))`;
      await clickOn(page, exportRow('Word (.docx)'));
      assert.ok(await until(async () => (await page.evaluateAll(`!!(${question})?.contains(document.activeElement)`)).includes(true), 8000), 'Word did not ask which tabs, with the keyboard in the question');
      await page.press('Escape');
      assert.ok(await until(async () => !(await page.evaluateAll(`!!(${question})`)).includes(true), 5000), 'Escape did not close the question');
      await new Promise(resolve => setTimeout(resolve, 1000));
      assert.deepEqual(saved('.docx'), [], 'closing the question exported');
      await clickOn(page, buttonNamed('Artifact options'));
      await clickOn(page, buttonNamed('Export'));
      await clickOn(page, exportRow('Word (.docx)'));
      await clickInEditor(page, `[...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent.trim() === 'Export all tabs')`);
      assert.ok(await until(() => saved('.docx').length === 1), `no .docx in ${dir}: ${saved('')}`);
      // Markdown asks nothing: it is the open tab.
      await clickOn(page, buttonNamed('Artifact options'));
      await clickOn(page, buttonNamed('Export'));
      await clickOn(page, exportRow('Markdown (.md)'));
      assert.ok(await until(() => saved('.md').length > 0), `no .md in ${dir}: ${saved('')}`);
      const file = saved('.md')[0];
      assert.match(fs.readFileSync(path.join(dir, file), 'utf8'), /None yet, \*\*so far/);
      // Plain text is the open tab too, its words with no markup.
      await clickOn(page, buttonNamed('Artifact options'));
      await clickOn(page, buttonNamed('Export'));
      await clickOn(page, exportRow('Text (.txt)'));
      assert.ok(await until(() => saved('.txt').length > 0), `no .txt in ${dir}: ${saved('')}`);
      const text = fs.readFileSync(path.join(dir, saved('.txt')[0]), 'utf8');
      assert.match(text, /None yet, so far/);
      assert.doesNotMatch(text, /\*\*/);
      await clickOn(page, buttonNamed('Artifact options'));
      await clickOn(page, buttonNamed('Duplicate'));
      assert.ok(await page.waitFor("document.activeElement.getAttribute('aria-label') === 'Name of the copy'"));
      await page.type('Independent review');
      await page.press('Enter');
      assert.ok(await page.waitFor("document.querySelector('header')?.innerText.includes('Independent review')"));
      const copy = path.join(path.dirname(ctx.root), 'Independent review');
      const manifest = root => JSON.parse(fs.readFileSync(path.join(root, 'doc/doc.json')));
      assert.notEqual(manifest(copy).id, manifest(ctx.root).id);
      assert.deepEqual(await tabs(copy), await tabs(ctx.root));
      assert.deepEqual((await ctx.cli.json(['read', copy, ctx.tab, '--suggestions'])).suggestions,
        (await ctx.cli.json(['read', ctx.root, ctx.tab, '--suggestions'])).suggestions);
      assert.deepEqual((await ctx.cli.json(['comments', copy, '--json'])).threads, []);
      assert.equal(fs.existsSync(path.join(copy, 'doc/tabs/.deleted')), false);
      assert.deepEqual(fs.readFileSync(path.join(copy, '_blobs', ref.slice(5) + '.png')), picture);
      await call('update', copy, { tab: ctx.tab, ops: [{ op: 'insert', target: { kind: 'root' }, source: { markdown: 'Only in the copy' } }] });
      assert.doesNotMatch((await ctx.cli.run(['export', ctx.root])).stdout, /Only in the copy/);
      assert.deepEqual(page.problems, []);
    } finally { await browser.close(); }
  });

  it('Print under More prints the open tab from the browser\'s print dialog', { ...T, skip: chromeSkip() }, async () => {
    const { url } = await ctx.cli.json(['open', ctx.root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('Intro words'), ignore: [/\/favicon\.ico$/] });
      await clickInEditor(page, `document.querySelector('[data-testid="doc-foot-more"]')`);
      assert.ok(await page.waitFor(PRINT_ITEM, 10000), 'no Print item ready in More');
      // The print page goes into a frame of its own, which the browser's print dialog prints.
      await page.evaluateAll(`(() => {
        if (!document.querySelector('[data-testid="doc-foot-more"]')) return;
        window.__printed = [];
        const append = document.body.appendChild.bind(document.body);
        document.body.appendChild = node => {
          if (node instanceof HTMLIFrameElement) {
            node.addEventListener('load', () => {
              const shown = node.contentDocument?.body?.innerText ?? '';
              node.contentWindow.print = () => window.__printed.push(shown);
            }, { capture: true });
          }
          return append(node);
        };
      })()`);
      await clickInEditor(page, PRINT_ITEM);
      assert.ok(await until(async () => (await page.evaluateAll(`(window.__printed ?? []).some(words => words.includes('Intro words'))`)).includes(true), 10000), 'Print did not print the open tab');
      assert.equal(await page.evaluateAll(`document.body.innerText.includes('Couldn’t print')`).then(all => all.includes(true)), false, 'Print said it couldn’t print');
      assert.deepEqual(page.problems, []);
    } finally { await browser.close(); }
  });

  it('opens a linked tab through each guest role, and enforces its editing and commenting permissions', { ...T, skip: chromeSkip() }, async () => {
    const { createTypeServer } = await import('../packages/type-server/src/index.ts');
    const server = createTypeServer({
      secret: 'docs-roles', idleMs: 0, assetsDir: path.join(typePath('docs'), 'scripts'),
      lanAddresses: () => [], isLocal: req => !req.headers['x-test-guest'],
    });
    const browser = await launch();
    let threadId;
    try {
      const root = tmpDir('docs-guests');
      fs.cpSync(path.join(ctx.root, 'doc'), path.join(root, 'doc'), { recursive: true });
      await server.listen();
      const { url } = await server.open({ root, type: 'docs', title: 'Guest review' });
      const tab = (await tabs(ctx.root)).find(file => file.name === 'Extra');
      const owner = await browser.load(url + '#' + tab.id, { ready: "document.querySelector('.doc-text h1')?.textContent === 'Extra'" });
      assert.ok(await until(() => {
        try { return JSON.parse(fs.readFileSync(path.join(root, '_agent/view-context.json'))).context.tab === tab.id; } catch { return false; }
      }), 'active tab was not published to the agent');
      await clickOn(owner, buttonNamed('Share'));
      await owner.evaluate("Object.defineProperty(navigator.clipboard, 'writeText', {configurable:true,value:async text=>{window.invite=text}})");
      const guest = await browser.load('about:blank');
      await guest.cdp('Network.setExtraHTTPHeaders', { headers: { 'x-test-guest': '1' } });
      for (const role of ['commenter', 'viewer', 'editor']) {
        const link = `document.querySelector('[data-share-link=${role}]')`;
        assert.ok(await owner.waitFor(link));
        if (!(await owner.evaluate(link + '.title'))) {
          await owner.evaluate(link + ".querySelector('button').click()");
          assert.ok(await owner.waitFor(link + '.title'));
        }
        await owner.evaluate(link + ".querySelector('button').click()");
        assert.ok(await owner.waitFor(`window.invite?.startsWith(${link}.title) && document.querySelector('[data-share-security]')`));
        const invite = new URL(await owner.evaluate('window.invite'));
        invite.host = new URL(url).host;
        assert.equal(invite.hash, '#' + tab.id);
        if (role === 'viewer') {
          invite.hash = '';
          invite.searchParams.set('tab', tab.id);
          invite.searchParams.set('comment', threadId);
        }
        await guest.cdp('Page.navigate', { url: invite.href });
        assert.ok(await guest.waitFor("document.querySelector('input[name=name]')"));
        await guest.evaluate("document.querySelector('[name=name]').value = 'Guest'; document.querySelector('form').requestSubmit()");
        assert.ok(await guest.waitFor("document.querySelector('.doc-text h1')?.textContent === 'Extra'"), role + ' failed to open the linked tab');
        assert.equal(await guest.evaluate('window.__OPEN_ARTIFACTS_BOOT__.typeServer.role'), role);
        if (role === 'viewer') {
          const card = `document.querySelector('[data-comment-card="${threadId}"][data-open]')`;
          assert.ok(await guest.waitFor(card + "?.innerText.includes('Guest feedback on Extra')", 5000), 'linked comment did not open');
        }
        const editor = "document.querySelector('iframe').contentDocument.querySelector('.doc-text')";
        assert.equal(await guest.evaluate(editor + '.isContentEditable'), role === 'editor');
        await clickOn(guest, buttonNamed('Share'));
        assert.equal(await guest.evaluate(`!!(${buttonNamed('Export')})`), false);
        await clickOn(guest, buttonNamed('Close'));
        assert.ok(await until(() => guest.evaluate("document.querySelector('[role=dialog]') === null")));
        assert.equal(await guest.evaluate("fetch('_api/doc/export?format=markdown').then(r=>r.status)"), 403);
        assert.equal(await guest.evaluate("fetch('_api/frame/duplicate', {method:'POST'}).then(r=>r.status)"), 403);
        if (role === 'editor') {
          await clickInEditor(guest, "document.querySelector('.doc-text h1')");
          await guest.press('End');
          await guest.type(' reviewed');
          assert.ok(await until(() => fs.readFileSync(path.join(root, 'doc/tabs', tab.id + '.json'), 'utf8').includes('reviewed')));
        } else {
          assert.equal(await guest.evaluate("fetch('_api/doc/import', {method:'POST'}).then(r=>r.status)"), 403);
          const session = await guest.evaluate("fetch('_api/doc/session', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({client:'guest-permissions'})}).then(r=>r.json())");
          if (role === 'commenter') {
            const [x, y, end] = await guest.evaluate(`(() => {
              const frame = document.querySelector('iframe'), doc = frame.contentDocument;
              const heading = doc.querySelector('.doc-text h1');
              const range = doc.createRange();
              range.selectNodeContents([...heading.childNodes].find(n => n.nodeType === Node.TEXT_NODE));
              const r = range.getBoundingClientRect(), f = frame.getBoundingClientRect();
              return [f.x + r.left + 1, f.y + r.top + r.height / 2, f.x + r.right - 1];
            })()`);
            const point = { x: (x + end) / 2, y, button: 'left', clickCount: 2 };
            await guest.cdp('Input.dispatchMouseEvent', { ...point, type: 'mousePressed' });
            await guest.cdp('Input.dispatchMouseEvent', { ...point, type: 'mouseReleased' });
            assert.ok(await guest.waitFor("document.getSelection()?.toString().includes('Extra')", 3000));
            await clickInEditor(guest, buttonNamed('Comment'));
            assert.ok(await guest.waitFor("document.activeElement.matches('textarea')"));
            await guest.type('Guest feedback on Extra');
            await guest.press('Enter');
            assert.ok(await until(async () => {
              const { threads } = await (await fetch(new URL('_api/comments', url))).json();
              threadId = threads.find(t => t.messages.some(m => m.text === 'Guest feedback on Extra'))?.id;
              return threadId;
            }));
          } else {
            await clickOn(guest, buttonNamed('Comments'));
            assert.ok(await guest.waitFor("document.querySelector('aside')?.innerText.includes('Guest feedback on Extra')"));
          }
          assert.equal(session.commentable, role === 'commenter');
          assert.equal(session.writable, false);
        }
      }
    } finally { await browser.close(); await server.stop(); }
  });

  it('keeps the daemon library, editor title and tab links in sync when renaming and copying', { ...T, skip: chromeSkip() }, async () => {
    const overrides = {
      OPEN_ARTIFACTS_HOME: tmpDir('docs-daemon'), OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('docs-daemon-state'),
      OPEN_ARTIFACTS_USER_TYPES: tmpDir('docs-user-types'), OPEN_ARTIFACTS_BROWSER: 'none',
    };
    const previous = Object.fromEntries(Object.keys(overrides).map(key => [key, process.env[key]]));
    Object.assign(process.env, overrides);
    let daemon, browser;
    try {
      const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
      const { api, readDaemon } = await import('../packages/daemon/src/client.ts');
      daemon = await startDaemon({ port: 0, idleMs: 0, quiet: true, builtinTypesDir: path.dirname(typePath('docs')) });
      const state = await readDaemon();
      const made = await api(state, 'tools.call', {
        name: 'Artifact', arguments: { action: 'publish', type_url: 'open-artifacts://type/docs', title: 'Library review' },
        caller: { harness: 'e2e', session: 'docs-library', workspace: tmpDir('docs-workspace') },
      });
      assert.equal(made.error, undefined, JSON.stringify(made.error));
      const id = made.url.split('/').at(-1);
      const source = daemon.store.require(id).root;
      fs.cpSync(path.join(ctx.root, 'doc'), path.join(source, 'doc'), { recursive: true });
      const tab = (await tabs(ctx.root)).find(file => file.name === 'Extra');
      browser = await launch();
      const page = await browser.load(state.url + '/a/' + id + '#' + tab.id, { ready: "document.querySelector('.doc-text h1')?.textContent === 'Extra'" });
      await page.evaluate("location.hash = " + JSON.stringify('#' + ctx.tab));
      assert.ok(await page.waitFor("document.querySelector('.doc-text h1')?.textContent === 'Plan'"));
      const titleButton = `document.querySelector('header button[aria-label="Artifact options"]')`;
      // Another window saves the name through the library while this tab remains on the first page.
      await api(state, 'artifacts.update', { id, title: 'Renamed from the library' });
      const nameOnDisk = () => JSON.parse(fs.readFileSync(path.join(source, 'doc', 'doc.json'), 'utf8')).name;
      assert.equal(nameOnDisk(), 'Renamed from the library');
      assert.ok(await page.waitFor(titleButton + '?.textContent.includes("Renamed from the library")', 10000), 'the open document received its new name');
      assert.ok(await page.waitFor("document.querySelector('.doc-text h1')?.textContent === 'Plan'"));
      const titleX = await page.evaluate(titleButton + '.getBoundingClientRect().left');
      await clickOn(page, buttonNamed('Artifact options'));
      await clickOn(page, buttonNamed('Rename'));
      const focused = "document.activeElement.getAttribute('aria-label') === 'Document name'";
      assert.ok(await page.waitFor(focused));
      assert.ok(await page.evaluate(focused + ' && Math.abs(document.activeElement.getBoundingClientRect().left - ' + titleX + ') < 24'), 'the field replaces the title in the Shell');
      await page.type('Cancelled');
      await page.press('Escape');
      assert.ok(await page.waitFor(titleButton));
      assert.equal(daemon.store.require(id).title, 'Renamed from the library');
      await clickOn(page, buttonNamed('Artifact options'));
      await clickOn(page, buttonNamed('Rename'));
      assert.ok(await page.waitFor(focused));
      await page.type('Renamed review');
      // Safari's Enter that picks an input method candidate (key code 229, isComposing false) keeps the field open.
      const imeEnter = async () => {
        for (const type of ['rawKeyDown', 'keyUp']) await page.cdp('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
      };
      await imeEnter();
      await new Promise(resolve => setTimeout(resolve, 400));
      assert.equal(daemon.store.require(id).title, 'Renamed from the library', 'the input method Enter renamed the document');
      assert.ok(await page.evaluate(focused), 'the input method Enter closed the name field');
      await page.press('Enter');
      assert.ok(await until(() => daemon.store.require(id).title === 'Renamed review'));
      assert.equal(nameOnDisk(), 'Renamed review');
      await clickOn(page, buttonNamed('Version history'));
      assert.ok(await page.waitFor("document.querySelector('[data-testid=history-panel]')"));
      await clickOn(page, buttonNamed('Artifact options'));
      await clickOn(page, buttonNamed('Duplicate'));
      assert.ok(await page.waitFor("document.activeElement.getAttribute('aria-label') === 'Name of the copy'"));
      await page.type('Library copy');
      await imeEnter();
      await new Promise(resolve => setTimeout(resolve, 400));
      assert.ok((await page.evaluateAll("document.activeElement.getAttribute('aria-label') === 'Name of the copy'")).includes(true), 'the input method Enter made the copy');
      await page.press('Enter');
      assert.ok(await page.waitFor("document.querySelector('header')?.innerText.includes('Library copy')"));
      const copyId = new URL(await page.evaluate('location.href')).pathname.split('/').at(-1);
      assert.notEqual(copyId, id);
      assert.equal(daemon.store.require(copyId).title, 'Library copy');
      assert.ok(await page.waitFor("document.querySelector('.doc-text h1')?.textContent === 'Plan'"));
    } finally {
      await browser?.close();
      await daemon?.close();
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it('restoring a deleted tab says so in a toast marked as done, with a check mark', { ...T, skip: chromeSkip() }, async () => {
    const root = path.join(tmpDir('docs-restore'), 'plan');
    const source = path.join(tmpDir('docs-restore-src'), 'plan.md');
    fs.writeFileSync(source, SOURCE);
    await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan']);
    const made = await call('batch', root, { batch: [{ verb: 'create', object: 'file', payload: { birthName: 'Spare' } }] });
    await call('delete', root, { ref: { object: 'file', id: made.acks[0].minted } });
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const toast = `[...document.querySelector('iframe[name="open-artifacts-shell"]').contentDocument.querySelectorAll('[data-toast]')].find(toast => toast.textContent.includes('Tab restored'))`;
    try {
      const page = await browser.load(url, { ready: textIn('Intro words'), ignore: [/\/favicon\.ico$/] });
      await clickInEditor(page, `document.querySelector('button[title="Document tabs"]')`);
      await page.hover(...await pointInEditor(page, `document.querySelector('[data-tabs-list="menu"] [data-tab-row]')`));
      await clickInEditor(page, `document.querySelector('[data-tabs-list="menu"] [data-tab-menu]')`);
      await clickInEditor(page, `document.querySelector('[data-testid="tabs-deleted-row"]')`);
      await clickInEditor(page, `document.querySelector('[data-testid="deleted-tab-row"]')`);
      await clickInEditor(page, `document.querySelector('[data-testid="deleted-tab-restore"]:not([disabled])')`);
      assert.ok(await page.waitFor(`!!${toast}`, 10000), 'no toast said the tab was restored');
      assert.equal(await page.evaluate(`!!${toast}.querySelector('svg.lucide-circle-check')`), true, 'the toast has no check mark');
      assert.ok((await tabs(root)).some(file => file.name === 'Spare'), 'the tab did not come back');
      assert.deepEqual(page.problems, []);
    } finally { await browser.close(); }
  });

  it('switches between the pinned tabs, the edge outline and the compact picker as the page resizes', { ...T, skip: chromeSkip() }, async () => {
    const root = path.join(tmpDir('docs-tabs-nav'), 'book');
    const words = Array.from({ length: 10 }, (_, i) => 'Body paragraph ' + i + '.').join('\n\n');
    const born = await ctx.cli.json(['create', root, JSON.stringify({
      name: 'Book',
      doc: { markdown: ['# Title', words, '## Part two', words, '### Details', words].join('\n\n') },
      batch: [
        { $lid: 'notes', verb: 'create', object: 'file', payload: { name: 'Notes' } },
        { verb: 'create', object: 'node', payload: { parent: { object: 'file', id: '$lid:notes' }, markdown: 'Second tab text.' } },
        { verb: 'update', object: 'project', payload: { kind: 'patch', patch: [{ op: 'set', path: ['display', 'tabsLocation'], value: 'left' }] } },
      ],
    })]);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch({ width: 1280, height: 900 });
    try {
      const page = await browser.load(url + '#' + born.lids.f, { ready: textIn('Body paragraph'), ignore: [/\/favicon\.ico$/] });
      const size = width => page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
      const aside = `document.querySelector('[data-tabs-aside]')`;
      const trigger = `document.querySelector('[data-testid="tabs-trigger"]')`;
      const edge = `document.querySelector('[data-testid="edge-lines-door"]')`;
      const card = `document.querySelector('[data-testid="edge-lines-card"]')`;
      const panel = `document.querySelector('[aria-label="Tabs panel"]')`;
      const place = `document.querySelector('[role=switch][aria-label="Show on page"]')`;
      const current = `document.querySelector('[data-outline-row][aria-current=location]')`;
      assert.ok(await page.waitFor(`${aside}?.offsetWidth === 176 && ${trigger}?.textContent === 'Tabs'`));
      await clickInEditor(page, `${aside}.querySelector('[data-tab-toggle]')`);
      assert.ok(await page.waitFor(`${current}?.textContent === 'Title'`));
      await clickInEditor(page, `${aside}.querySelector('[role=separator]')`);
      await page.evaluateAll(`document.querySelector('[data-tabs-aside] [role=separator]')?.focus()`);
      await page.press('ArrowRight');
      assert.ok(await page.waitFor(`${aside}?.offsetWidth === 184`));
      await size(900);
      assert.ok(await page.waitFor(`!${aside} && ${edge}?.querySelectorAll('[data-edge-line]').length === 5 && ${trigger}?.querySelector('[data-tab-count]')?.textContent === '2'`));
      await page.hover(...await pointInEditor(page, edge));
      assert.ok(await page.waitFor(`${card}?.offsetWidth === 256 && ${current}?.textContent === 'Title'`));
      await clickInEditor(page, `${card}.querySelector('[data-outline-row][title="Part two"]')`);
      assert.ok(await page.waitFor(`!${card} && document.querySelector('[data-doc-scroll]')?.scrollTop > 75`));
      await clickInEditor(page, trigger);
      assert.ok(await page.waitFor(`${panel}?.offsetWidth === 256 && ${place}?.getAttribute('aria-checked') === 'true' && !${edge}`));
      assert.ok(await page.waitFor(`${panel}?.querySelector('[data-tab-row]')?.offsetHeight === 28 && !${current}`));
      await clickInEditor(page, `${panel}.querySelector('[data-tab-toggle]')`);
      assert.ok(await page.waitFor(`${current}?.textContent === 'Part two'`));
      await page.press('Escape');
      await size(1280);
      assert.ok(await page.waitFor(`${aside}?.offsetWidth === 184 && ${current}?.textContent === 'Part two'`));
      await page.evaluateAll(`document.querySelector('[data-doc-scroll]')?.scrollTo(0, 0)`);
      assert.ok(await page.waitFor(`${current}?.textContent === 'Title'`, 6000));
      await clickInEditor(page, trigger);
      await clickInEditor(page, place);
      assert.ok(await page.waitFor(`!${aside} && ${place}?.getAttribute('aria-checked') === 'false'`));
      await clickInEditor(page, `${panel}.querySelector('[data-tab-row="${born.lids.notes}"]')`);
      assert.ok(await page.waitFor(textIn('Second tab text.')));
      assert.ok(await page.waitFor(`${trigger}?.querySelector('[data-readout-name]')?.textContent === 'Notes' && !!${edge}`));
      assert.deepEqual(page.problems, []);
    } finally { await browser.close(); }
  });

  it('pins a second tab after the picker closes without interrupting rename', { ...T, skip: chromeSkip() }, async () => {
    const root = path.join(tmpDir('docs-tabs-second'), 'book');
    await ctx.cli.json(['create', root, JSON.stringify({ name: 'Notes', doc: { markdown: 'First tab.' } })]);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch({ width: 1280, height: 900 });
    try {
      const page = await browser.load(url, { ready: textIn('First tab.'), ignore: [/\/favicon\.ico$/] });
      await clickInEditor(page, `document.querySelector('[data-testid="tabs-trigger"]')`);
      await clickInEditor(page, `[...document.querySelectorAll('[aria-label="Tabs panel"] button')].find(button => button.textContent.trim() === 'New tab…')`);
      assert.ok(await page.waitFor(`document.activeElement?.getAttribute('aria-label') === 'Tab name'`));
      await page.cdp('Input.insertText', { text: 'Second' });
      await page.press('Enter');
      assert.ok(await page.waitFor(`document.querySelector('[data-tabs-list=menu] [aria-current=page]')?.textContent === 'Second'`));
      await page.press('Escape');
      assert.ok(await page.waitFor(`document.querySelector('[data-tabs-aside] [aria-current=page]')?.textContent === 'Second'`, 8000));
      assert.deepEqual(page.problems, []);
    } finally { await browser.close(); }
  });

  it('opens the tab picker from the phone toolbar and navigates without losing the public address', { ...T, skip: chromeSkip() }, async () => {
    const { url } = await ctx.cli.json(['open', ctx.root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('Intro words') });
      await page.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await page.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      assert.ok(await page.waitFor("document.querySelector('[data-doc-phone-bar]')"));
      await clickOn(page, buttonNamed('Document tabs'));
      assert.ok(await page.waitFor("document.querySelector('[role=tree]')?.offsetWidth > 0"));
      await clickInEditor(page, "[...document.querySelectorAll('[role=treeitem]')].find(row => row.innerText.trim() === 'Extra')");
      const tab = (await tabs(ctx.root)).find(file => file.name === 'Extra');
      assert.ok(await page.waitFor("document.querySelector('.doc-text h1')?.textContent === 'Extra'"));
      assert.equal(await page.evaluate('location.hash'), '#' + tab.id);
    } finally { await browser.close(); }
  });

  // GitHub issue #25: every tab's sync counted its calls from 1 under the page's one session, so the first writes in a
  // second tab went out under the opIds of the first tab's writes; the server answered them as replays, landed nothing,
  // and the page read the tab back over what was typed.
  it('edits typed in a second tab after edits in the first land on disk and stay in the editor', { ...T, skip: chromeSkip() }, async () => {
    const root = path.join(tmpDir('docs-two-tabs'), 'two-tabs');
    const born = await ctx.cli.json(['create', root, JSON.stringify({
      name: 'Two tabs',
      doc: { markdown: 'Alpha words' },
      batch: [
        { $lid: 'second', verb: 'create', object: 'file', payload: { name: 'Second' } },
        { verb: 'create', object: 'node', payload: { parent: { object: 'file', id: '$lid:second' }, markdown: 'Bravo words' } },
      ],
    })]);
    const { f: first, second } = born.lids;
    const onDisk = async tab => (await ctx.cli.run(['export', root, '--tab', tab])).stdout;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const editorHas = text => `document.querySelector('iframe[name="open-artifacts-shell"]').contentDocument.querySelector('.doc-text')?.innerText.includes(${JSON.stringify(text)})`;
    const typeAndLand = async (page, tab, line, key) => {
      await page.type(key);
      const want = line + key;
      assert.ok(await until(async () => (await onDisk(tab)).includes(want), 10000), `"${want}" reaches the disk: ${await onDisk(tab)}`);
      return want;
    };
    const browser = await launch();
    try {
      const page = await browser.load(url + '#' + first, { ready: textIn('Alpha words'), ignore: [/\/favicon\.ico$/] });
      await clickInEditor(page, "document.querySelector('.doc-text p')");
      await page.press('End');
      let line = 'Alpha words';
      for (const key of ['1', '2', '3']) line = await typeAndLand(page, first, line, key);

      await clickInEditor(page, `document.querySelector('button[title="Document tabs"]')`);
      await clickInEditor(page, `document.querySelector('[role=tree] [data-tab-row="${second}"]')`);
      assert.ok(await page.waitFor(textIn('Bravo words')));
      await clickInEditor(page, "document.querySelector('.doc-text p')");
      await page.press('End');
      line = 'Bravo words';
      for (const key of ['x', 'y', 'z', 'w']) {
        line = await typeAndLand(page, second, line, key);
        // The editor is not read back over what was typed (that came ~150 ms after a replayed answer).
        await new Promise(resolve => setTimeout(resolve, 400));
        assert.ok(await page.evaluate(editorHas(line)), `the editor still shows "${line}"`);
      }
      assert.match(await onDisk(first), /Alpha words123/);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });

  it('archive zips the folder beside it', T, async () => {
    const out = await ctx.cli.json(['archive', ctx.root, '--json']);
    assert.ok(fs.existsSync(out.file), JSON.stringify(out));
    const zip = fs.readFileSync(out.file);
    assert.equal(zip.subarray(0, 2).toString(), 'PK');
    for (const name of ['doc/.sessions.json', 'doc/.people.json', 'doc/tabs/.deleted/']) assert.ok(zip.includes(Buffer.from(name)), name);
  });

  it('open serves the doc, its calls go through the server, wait ends quietly with nothing sent, stop ends it', T, async () => {
    const opened = await ctx.cli.json(['open', ctx.root, '--json']);
    assert.equal(opened.type, TYPE);
    const page = await fetch(opened.url);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<div id="root">/);
    const viaServer = await call('update', ctx.root, { tab: ctx.tab, ops: [{ op: 'insert', target: { kind: 'root' }, source: { markdown: 'Written while open.' } }] });
    assert.ok(viaServer.rev > 0);
    assert.match((await ctx.cli.run(['export', ctx.root, '--tab', ctx.tab])).stdout, /Written while open\./);
    const wait = await ctx.cli.run(['wait', ctx.root, '--timeout', '1']);
    assert.equal(wait.code, 2, wait.stdout);
    const comments = await ctx.cli.run(['comments', ctx.root]);
    assert.equal(comments.code, 0, comments.stderr);
    const stop = await ctx.cli.run(['stop']);
    assert.equal(stop.code, 0, stop.stderr);
  });

  it('a tab the agent changed is marked in the tab list until it is opened, and a tab row counts its open comments', T, async () => {
    const root = path.join(tmpDir('docs-changed'), 'changed');
    const born = await ctx.cli.json(['create', root, JSON.stringify({
      name: 'Trip',
      doc: { markdown: '# Trip\n\nThe ferry leaves at nine.' },
      batch: [
        { $lid: 'notes', verb: 'create', object: 'file', payload: { name: 'Notes' } },
        { verb: 'create', object: 'node', payload: { parent: { object: 'file', id: '$lid:notes' }, markdown: 'Bring the tickets.' } },
      ],
    })]);
    const { notes } = born.lids;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const trigger = `document.querySelector('button[title="Document tabs"]')`;
    const row = `document.querySelector('[role=tree] [role=treeitem]:has([data-tab-row="${notes}"])')`;
    try {
      const page = await browser.load(url, { ready: textIn('The ferry leaves'), ignore: [/\/favicon\.ico$/] });
      assert.equal((await ctx.cli.run(['comment-add', root, 'Paper or phone?', '--tab', notes, '--on', 'tickets'])).code, 0);
      await ctx.cli.json(['update', root, JSON.stringify({ tab: notes, ops: [{ op: 'replace', target: { kind: 'find', text: 'tickets' }, source: { text: 'paper tickets' } }] })]);
      assert.ok(await page.waitFor(`${trigger}?.getAttribute('aria-description') === 'A tab has changed'`, 10000), 'the tabs button does not say a tab has changed');
      await clickInEditor(page, trigger);
      assert.ok(await page.waitFor(`${row}?.getAttribute('aria-label') === 'Notes, changed'`, 5000), 'the Notes row is not marked changed');
      assert.ok(await page.waitFor(`${row}?.querySelector('[data-testid="tab-comment-count"]')?.textContent === '1' && ${row}.textContent.includes('1 open comment')`, 5000), 'the Notes row does not count its open comment');
      await clickInEditor(page, `document.querySelector('[role=tree] [data-tab-row="${notes}"]')`);
      assert.ok(await page.waitFor(textIn('paper tickets'), 5000), 'Notes did not open');
      assert.ok(await page.waitFor(`!${trigger}?.hasAttribute('aria-description')`, 5000), 'the mark stays once the tab is opened');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('find counts dropdown chips here and in other tabs, Replace all leaves them, and a renamed option is found by its new name', { ...T, skip: chromeSkip() }, async () => {
    const root = path.join(tmpDir('docs-chips'), 'orchard');
    const born = await ctx.cli.json(['create', root, JSON.stringify({
      name: 'Orchard',
      doc: {
        markdown: '# Orchard\n\nPruning waits for a dry week. Stage: <?oa block stage?>',
        blocks: { stage: { type: 'dropdown', enum: '$lid:stages', index: 0 } },
      },
      batch: [
        { $lid: 'stages', verb: 'create', object: 'enum', payload: { name: 'Stage', options: [{ name: 'Pruning' }, { name: 'Picking' }] } },
        { $lid: 'rows', verb: 'create', object: 'file', payload: { name: 'Rows' } },
        { verb: 'create', object: 'node', payload: { parent: { object: 'file', id: '$lid:rows' }, markdown: 'East row: <?oa block east?>', blocks: { east: { type: 'dropdown', enum: '$lid:stages', index: 0 } } } },
      ],
    })]);
    const { f: tab, stages } = born.lids;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const bar = "document.querySelector('[aria-label=\"Find and replace\"]')";
    const shows = (status, others) =>
      `document.querySelector('#doc-find-query')?.nextElementSibling?.textContent === ${JSON.stringify(status)} && ${bar}.querySelector('[data-testid="find-in-other-tabs"]')?.textContent === ${JSON.stringify(others)}`;
    const nowhereElse = `${bar}?.innerText.includes('No matches in other tabs')`;
    const search = async text => {
      await clickInEditor(page, "document.querySelector('#doc-find-query')");
      await page.press('a', { ...mod, commands: ['selectAll'] });
      await page.type(text);
    };
    const browser = await launch();
    let page;
    try {
      page = await browser.load(url + '#' + tab, { ready: textIn('dry week'), ignore: [/\/favicon\.ico$/] });
      await clickInEditor(page, "document.querySelector('.doc-text p')");
      await page.press('h', { ...mod, shift: true });
      assert.ok(await page.waitFor(bar));
      await search('pruning');
      assert.ok(await page.waitFor(shows('1 of 2', '1 in another tab')), 'the chip here and the one in Rows are counted');
      assert.ok(await page.waitFor("document.querySelector('.doc-dropdown.doc-find-match')"));

      await clickInEditor(page, "document.querySelector('#doc-find-replacement')");
      await page.type('Thinning');
      await clickInEditor(page, buttonNamed('Replace all'));
      assert.ok(await page.waitFor(`${shows('1 of 1', '1 in another tab')} && (${buttonNamed('Replace all')})?.disabled`), 'only the chip is left, and it cannot be replaced');
      const text = (await ctx.cli.run(['export', root, '--tab', tab])).stdout;
      assert.match(text, /Thinning waits for a dry week/);
      assert.match(text, /Stage: Pruning/);

      await call('batch', root, { batch: [{ verb: 'update', ref: { object: 'enum', id: stages }, payload: { kind: 'value', value: { name: 'Stage', options: [{ name: 'Shaping' }, { name: 'Picking' }] } } }] });
      assert.ok(await page.waitFor(`document.querySelector('#doc-find-query')?.nextElementSibling?.textContent === 'No matches' && ${nowhereElse}`), 'the old name is gone here and in Rows');
      await search('shaping');
      assert.ok(await page.waitFor(shows('1 of 1', '1 in another tab')), 'the new name is found here and in Rows');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });

  // Last in this suite: it stops the server under the open page.
  it('options deleted together in Edit options are said in one note, and its Undo brings them all back', { ...T, skip: chromeSkip() }, async () => {
    const root = path.join(tmpDir('docs-delete-options'), 'tasks');
    const source = path.join(tmpDir('docs-delete-options-src'), 'tasks.md');
    fs.writeFileSync(source, '# Tasks\n\nShip the release.\n');
    const { lids } = await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Tasks']);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const picker = `document.querySelector('[role="dialog"][aria-label="Insert dropdown"]')`;
    const row = name => `[...(${picker}?.querySelectorAll('button') ?? [])].find(b => b.querySelector('span.truncate')?.textContent === ${JSON.stringify(name)})`;
    const button = words => `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(words)} || b.getAttribute('aria-label') === ${JSON.stringify(words)})`;
    const toastText = `[...document.querySelectorAll('[data-toast]')].map(toast => toast.textContent).join('|')`;
    // The agent's read names the options only; the manifest on disk says which are deleted.
    const disabled = async () => Object.values(JSON.parse(fs.readFileSync(path.join(root, 'doc', 'doc.json'), 'utf8')).enums ?? {}).flatMap(list => list.options).filter(option => option.disabled).length;
    const browser = await launch();
    try {
      const page = await browser.load(url + '#' + lids.f, { ready: textIn('Ship the release'), ignore: [/\/favicon\.ico$/] });
      await clickInEditor(page, "[...document.querySelectorAll('.doc-text p')].at(-1)");
      await page.press('End');
      await page.press('Enter');
      await page.type('/drop');
      assert.ok(await page.waitFor(`[...document.querySelectorAll('[role="option"]')].some(o => o.textContent.trim() === 'Dropdown')`), 'the slash menu offers Dropdown');
      await page.press('Enter');
      assert.ok(await page.waitFor(picker), 'Insert dropdown opens');
      await clickInEditor(page, row('Status'));
      assert.ok(await page.waitFor("document.querySelector('.doc-dropdown')"), 'the template became a chip');
      const before = await disabled();
      assert.ok(await page.waitFor(button('Edit options'), 5000), 'the chip’s menu offers Edit options');
      await clickInEditor(page, button('Edit options'));
      assert.ok(await page.waitFor(`${button('Delete option')}`, 5000), 'a saved option offers Delete option');
      assert.equal(await page.evaluate(`[...document.querySelectorAll('button')].some(b => /Hide from picker/.test(b.getAttribute('aria-label') ?? ''))`), false);
      const rows = Math.max(...(await page.evaluateAll(`document.querySelectorAll('button[aria-label="Delete option"]').length`)).map(Number));
      await clickInEditor(page, button('Delete option'));
      await clickInEditor(page, button('Delete option'));
      assert.ok(await page.waitFor(`document.querySelectorAll('button[aria-label="Delete option"]').length === ${rows - 2}`, 5000), 'deleted options leave the list');
      await clickInEditor(page, button('Done'));
      assert.ok(await page.waitFor(`(${toastText}).includes('Deleted 2 options') && (${toastText}).includes('Chips that have one of them are now crossed out.')`, 5000), 'one note says both were deleted');
      assert.ok(await until(async () => (await disabled()) === before + 2, 10000), 'both options are deleted in the doc');
      await clickInEditor(page, `[...document.querySelectorAll('[data-toast] button')].find(b => b.textContent.trim() === 'Undo')`);
      assert.ok(await until(async () => (await disabled()) === before, 10000), 'Undo brings both back');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('a dropdown template pressed in "Insert dropdown" becomes a chip; with the server gone, its row says the list was not made', { ...T, skip: chromeSkip() }, async () => {
    const root = path.join(tmpDir('docs-templates'), 'pantry');
    const source = path.join(tmpDir('docs-templates-src'), 'pantry.md');
    fs.writeFileSync(source, '# Pantry\n\nFlour is low.\n');
    const { lids } = await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Pantry']);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const picker = `document.querySelector('[role="dialog"][aria-label="Insert dropdown"]')`;
    const row = name => `[...(${picker}?.querySelectorAll('button') ?? [])].find(b => b.querySelector('span.truncate')?.textContent === ${JSON.stringify(name)})`;
    const openPicker = async () => {
      await clickInEditor(page, "[...document.querySelectorAll('.doc-text p')].at(-1)");
      await page.press('End');
      await page.press('Enter');
      await page.type('/drop');
      assert.ok(await page.waitFor(`[...document.querySelectorAll('[role="option"]')].some(o => o.textContent.trim() === 'Dropdown')`), 'the slash menu offers Dropdown');
      await page.press('Enter');
      assert.ok(await page.waitFor(picker), 'Insert dropdown opens');
    };
    const browser = await launch();
    let page;
    try {
      // The page keeps asking the server it lost: those requests fail, as they should.
      page = await browser.load(url + '#' + lids.f, { ready: textIn('Flour is low'), ignore: [/Failed to fetch|net::ERR_|ERR_CONNECTION_REFUSED|\/_api\/|\/api\//] });
      await openPicker();
      await clickInEditor(page, row('Status'));
      assert.ok(await page.waitFor("document.querySelector('.doc-dropdown')"), 'the template became a chip');
      assert.deepEqual((await ctx.cli.json(['read', root])).enums.map(list => list.name), ['Status'], 'the doc has a Status list');
      await page.press('Escape');

      assert.equal((await ctx.cli.run(['stop'])).code, 0);
      await openPicker();
      await clickInEditor(page, row('Priority'));
      assert.ok(await page.waitFor(`${row('Create failed — retry')} && !${row('Create failed — retry')}.disabled`), 'the row says the list was not made, and can be pressed again');
      assert.ok(await page.waitFor(picker), 'the menu stays open');
    } finally {
      await browser.close();
    }
  });
});

describe(`${TYPE} in Chrome: wide tables and folded sections`, { skip: skip() || chromeSkip() }, () => {
  const ctx = {};
  /** The first non-null answer of `expression` among the page's frames (the editor is in the Shell's frame). */
  const inEditor = async (page, expression) => (await page.evaluateAll(expression)).find(value => value !== null && value !== undefined) ?? null;
  /** Click `element` in the editor once it holds still: the page moves its lines while its fonts and cards come in. */
  const clickStill = async (page, element) => {
    const middle = `(() => {
      const frame = document.querySelector('iframe[name="open-artifacts-shell"]');
      const rect = (document => (${element})?.getBoundingClientRect())(frame.contentDocument);
      const outer = frame.getBoundingClientRect();
      return rect?.width ? [outer.x + rect.x + rect.width / 2, outer.y + rect.y + rect.height / 2] : null;
    })()`;
    let at = null;
    const still = async () => {
      const was = at;
      at = await page.evaluate(middle);
      return at && was && at[0] === was[0] && at[1] === was[1];
    };
    assert.ok(await until(still, 10000), `nothing to click: ${element}`);
    await page.click(...at);
  };

  before(() => {
    const { dir } = install(typePath(TYPE), TYPE);
    ctx.cli = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('docs-dock-state'), 'state'), HOME: tmpDir('docs-dock-home'), OPEN_ARTIFACTS_USER: 'E2E' });
  });

  after(async () => {
    await ctx.cli?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('a tall table too wide for the page keeps a scrollbar at the foot of the window, in step with the table', T, async () => {
    const root = path.join(tmpDir('docs-dock'), 'wide');
    const columns = Array.from({ length: 16 }, (_, i) => i + 1);
    const row = cells => `| ${cells.join(' | ')} |`;
    const markdown = ['# Wide', '', 'Above the table.', '', row(columns.map(c => `Heading ${c}`)), row(columns.map(() => '---')),
      ...Array.from({ length: 40 }, (_, r) => row(columns.map(c => `Cell ${r + 1}.${c}`))), '', 'After the table.', ''].join('\n');
    const source = path.join(tmpDir('docs-dock-src'), 'wide.md');
    fs.writeFileSync(source, markdown);
    await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Wide']);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const scrolls = `(() => {
      const bar = document.querySelector('[data-table-dock]');
      const wrapper = document.querySelector('.doc-text > .tableWrapper');
      return bar && wrapper ? { bar: bar.scrollLeft, table: wrapper.scrollLeft, clip: wrapper.dataset.clip ?? null } : null;
    })()`;
    try {
      const page = await browser.load(url, { ready: textIn('Above the table.'), ignore: [/\/favicon\.ico$/] });
      assert.ok(await page.waitFor("document.querySelector('[data-table-dock]')", 10000), 'no scrollbar docked under the wide table');
      const placed = await inEditor(page, `(() => {
        const bar = document.querySelector('[data-table-dock]').getBoundingClientRect();
        const scroller = document.querySelector('[data-doc-scroll]').getBoundingClientRect();
        const wrapper = document.querySelector('.doc-text > .tableWrapper').getBoundingClientRect();
        return { bottomGap: Math.round(scroller.bottom - bar.bottom), inside: bar.left >= wrapper.left - 1 && bar.right <= wrapper.right + 1, fromWrapperLeft: Math.abs(bar.left - wrapper.left) < 1.5 };
      })()`);
      // The bar lies under all the table may be scrolled across: from its wrapper's left edge, left of the text.
      assert.deepEqual(placed, { bottomGap: 0, inside: true, fromWrapperLeft: true });

      await inEditor(page, "(() => { document.querySelector('[data-table-dock]').scrollLeft = 150; return true; })()");
      assert.ok(await until(async () => {
        const now = await inEditor(page, scrolls);
        return now?.bar === 150 && now.table === 150;
      }, 5000), `the docked scrollbar did not move the table: ${JSON.stringify(await inEditor(page, scrolls))}`);

      // The table scrolled by itself (as the caret or a trackpad does) takes the docked bar along, and at its right end
      // nothing is cut off on the right any more.
      await inEditor(page, "(() => { const w = document.querySelector('.doc-text > .tableWrapper'); w.scrollLeft = w.scrollWidth; return true; })()");
      assert.ok(await until(async () => {
        const now = await inEditor(page, scrolls);
        return now && now.table > 150 && now.bar === now.table && !(now.clip ?? '').includes('right');
      }, 5000), `the docked scrollbar did not follow the table: ${JSON.stringify(await inEditor(page, scrolls))}`);

      await inEditor(page, "(() => { [...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'After the table.').scrollIntoView({ block: 'center' }); return true; })()");
      assert.ok(await until(async () => !(await inEditor(page, "document.querySelector('[data-table-dock]') ? true : null")), 5000),
        'the docked scrollbar stayed once the foot of the table was in sight');
      assert.deepEqual(page.problems, []);
    } finally {
      await Promise.all([browser.close(), ctx.cli.run(['stop', root])]);
    }
  });

  // GitHub issue #26: a table too wide for the room beside the text was cut off 48 px left of the text when scrolled, so
  // the space left of the centred text was never used. It starts at the text's left edge, and scrolls into that space.
  it('a picture in a centered table cell keeps its side handles under the pointer while it widens', T, async () => {
    // 2026-11-27: a centered picture grows on both sides, so its handles moved half as far as the pointer.
    const root = path.join(tmpDir('docs-picture'), 'pictures');
    const source = path.join(tmpDir('docs-picture-src'), 'pictures.md');
    fs.writeFileSync(source, '# Pictures\n\nAbove the table.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Pictures'])).lids.f;
    const picture = path.join(path.dirname(source), 'red.png');
    fs.writeFileSync(picture, png([200, 30, 30], { width: 120, height: 60 }));
    const blob = /\/_blob\/([0-9a-f]+)/.exec((await ctx.cli.run(['upload', root, picture])).stdout)?.[1];
    assert.ok(blob, 'the picture is uploaded');
    await ctx.cli.json(['update', root, JSON.stringify({ tab, ops: [{ op: 'insert', target: { kind: 'root' }, source: { markdown: `| Left | A centered column, wide enough to give the picture room to grow |\n| :--- | :---: |\n| a | ![Red](blob/${blob}) |` } }] })]);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    // Points on the page from boxes in the editor's frame.
    const onPage = selector => `(() => {
      const frame = document.querySelector('iframe[name="open-artifacts-shell"]');
      const box = frame?.contentDocument?.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
      const outer = frame?.getBoundingClientRect();
      return box?.width ? { x: outer.x + box.x + box.width / 2, y: outer.y + box.y + box.height / 2 } : null;
    })()`;
    const pointer = (page, type, x, y, buttons) => page.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 });
    try {
      const page = await browser.load(url, { ready: textIn('Above the table.'), ignore: [/\/favicon\.ico$/] });
      const image = 'td[data-align="center"] .doc-media';
      assert.ok(await page.waitFor(`!!${onPage(image)}`, 10000), 'the picture shows in the centered cell');
      const at = await page.evaluate(onPage(image));
      await page.click(at.x, at.y);
      for (const [side, step] of [['e', 12], ['w', -10], ['e', -8]]) {
        const handle = `.doc-image-handle-${side}`;
        assert.ok(await page.waitFor(`!!${onPage(handle)}`, 5000), `the ${side} handle shows`);
        const grab = await page.evaluate(onPage(handle));
        await pointer(page, 'mousePressed', grab.x, grab.y, 1);
        let x = grab.x;
        for (let i = 1; i <= 3; i++) {
          x = grab.x + step * i;
          await pointer(page, 'mouseMoved', x, grab.y, 1);
          assert.ok(await until(async () => Math.abs((await page.evaluate(onPage(handle)))?.x - x) <= 1.5, 3000),
            `the ${side} handle stays under the pointer: ${JSON.stringify({ pointer: x, handle: await page.evaluate(onPage(handle)) })}`);
        }
        await pointer(page, 'mouseReleased', x, grab.y, 0);
      }
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  // #156: opening a long document requested every picture, even those many screens away.
  it('defers distant pictures without moving the text or the picture scrolled to', T, async () => {
    const root = path.join(tmpDir('docs-pictures'), 'notes');
    const source = path.join(tmpDir('docs-pictures-src'), 'notes.md');
    const pictures = Array.from({ length: 18 }, (_, i) => png([i, 80, 160], { width: 480, height: 330 }).toString('base64'));
    fs.writeFileSync(source, '# Pictures\n\n' + pictures.map(data => '![Photo](data:image/png;base64,' + data + ')').join('\n\n'));
    assert.equal((await ctx.cli.json(['import', root, source])).images, pictures.length);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: "document.querySelector('.doc-media img')?.naturalWidth === 480" });
      const inspect = expression => page.evaluate(`(() => {
        const doc = document.querySelector('iframe[name="open-artifacts-shell"]').contentDocument;
        const images = [...doc.querySelectorAll('.doc-media img')];
        const last = images.at(-1);
        const box = last.getBoundingClientRect();
        return ${expression};
      })()`);
      const last = await inspect('({ count: images.length, src: last.src, w: box.width, h: box.height, y: box.y })');
      assert.equal(last.count, pictures.length);
      assert.ok(last.y > 5000, 'full space is reserved for pictures before they load');
      assert.deepEqual([last.w, last.h], [480, 330]);
      assert.ok(!page.urls.has(last.src), 'the last picture was requested on open');

      const html = path.join(path.dirname(source), 'notes.html');
      assert.equal((await ctx.cli.run(['export', root, '--format', 'html', '--out', html])).code, 0);
      const contents = fs.readFileSync(html, 'utf8');
      assert.ok(pictures.every(data => contents.includes(data)), 'export includes every original, even before scrolling');

      await inspect('last.scrollIntoView({ block: "center", behavior: "instant" })');
      assert.ok(await until(() => inspect('last.complete && last.naturalWidth === 480 && box.top >= 0 && box.bottom <= doc.defaultView.innerHeight')), 'the last picture loads in view');
      assert.equal(await inspect('box.height'), last.h);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('a picture on its own line aligns from its bar, takes a caption that the agent reads, and shows larger', T, async () => {
    const root = path.join(tmpDir('docs-caption'), 'caption');
    const source = path.join(tmpDir('docs-caption-src'), 'caption.md');
    fs.writeFileSync(source, '# Caption\n\nAbove the picture.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Caption'])).lids.f;
    const picture = path.join(path.dirname(source), 'blue.png');
    fs.writeFileSync(picture, png([30, 60, 200], { width: 160, height: 80 }));
    const blob = /\/_blob\/([0-9a-f]+)/.exec((await ctx.cli.run(['upload', root, picture])).stdout)?.[1];
    assert.ok(blob, 'the picture is uploaded');
    await ctx.cli.json(['update', root, JSON.stringify({ tab, ops: [{ op: 'insert', target: { kind: 'root' }, source: { markdown: `![Blue](blob/${blob})\n\nBelow the picture.` } }] })]);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const inFrame = body => `(document => ${body})(document.querySelector('iframe[name="open-artifacts-shell"]')?.contentDocument)`;
    const menuItem = words => `[...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent.trim() === ${JSON.stringify(words)})`;
    try {
      const page = await browser.load(url, { ready: textIn('Below the picture.'), ignore: [/\/favicon\.ico$/] });
      assert.ok(await page.waitFor(inFrame(`!!document.querySelector('.doc-media img')`), 10000), 'the picture shows');
      await clickInEditor(page, `document.querySelector('.doc-media')`);
      await clickInEditor(page, `document.querySelector('[data-testid="image-align"]')`);
      await clickInEditor(page, menuItem('Align center'));
      assert.ok(await page.waitFor(inFrame(`document.querySelector('.doc-media')?.dataset.align === 'center'`), 5000), 'the picture is centred');
      await clickInEditor(page, `document.querySelector('[data-testid="image-caption"][aria-label="Add caption"]')`);
      assert.ok(await page.waitFor(inFrame(`!!document.querySelector('.doc-figure .doc-caption-empty[data-placeholder="Write a caption"]')`), 5000), 'an empty caption waits under the picture');
      await page.type('Blue band');
      assert.ok(await until(async () => /<figure[^]*align='center'[^]*Blue band<\/t><\/paragraph><\/figure>/.test((await ctx.cli.run(['read', root, tab, '--view'])).stdout), 10000),
        'the agent reads the centred picture with its caption in one figure');
      await clickInEditor(page, `document.querySelector('.doc-media')`);
      assert.ok(await page.waitFor(inFrame(`!!document.querySelector('[data-testid="image-caption"][aria-label="Edit caption"]')`), 5000), 'a captioned picture offers Edit caption');
      // A double-click shows the picture larger; Escape puts it away. A right-click opens its menu.
      const center = async selector => {
        let point;
        assert.ok(await until(async () => (point = await page.evaluate(`(() => {
          const frame = document.querySelector('iframe[name="open-artifacts-shell"]');
          const rect = frame?.contentDocument?.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
          const outer = frame?.getBoundingClientRect();
          return rect?.width ? [outer.x + rect.x + rect.width / 2, outer.y + rect.y + rect.height / 2] : null;
        })()`))), 'Missing ' + selector);
        return point;
      };
      await page.clickTimes(...(await center('.doc-media img')), 2);
      assert.ok(await page.waitFor(inFrame(`!!document.querySelector('[data-testid="picture-view"] img')`), 5000), 'the picture shows larger');
      await page.press('Escape');
      assert.ok(await page.waitFor(inFrame(`!document.querySelector('[data-testid="picture-view"]')`), 5000), 'Escape closes the larger picture');
      await page.rightClick(...(await center('.doc-media img')));
      assert.ok(await page.waitFor(inFrame(`!!${menuItem('View larger')} && !!${menuItem('Remove caption')}`), 5000), 'a right-click opens the picture’s menu');
      await clickInEditor(page, menuItem('View larger'));
      assert.ok(await page.waitFor(inFrame(`!!document.querySelector('[data-testid="picture-view"] img')`), 5000), 'View larger shows the picture');
      await page.press('Escape');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('a right-click on a chip offers Copy, Duplicate and Delete chip; a chip only a suggestion adds is not duplicated; a chip gone while its menu was open is left alone', T, async () => {
    const root = path.join(tmpDir('docs-chip-menu'), 'chips');
    const source = path.join(tmpDir('docs-chip-menu-src'), 'chips.md');
    fs.writeFileSync(source, '# Chips\n\nDue  or later.\n\nThe last line.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Chips'])).lids.f;
    await ctx.cli.json(['update', root, JSON.stringify({ tab, ops: [{ op: 'insert', target: { kind: 'find', text: 'Due ' }, side: 'after', source: { markdown: '<?oa block d?>', blocks: { d: { type: 'date', value: '2026-12-01' } } } }] })]);
    await ctx.cli.json(['update', root, JSON.stringify({ tab, suggest: true, ops: [{ op: 'insert', target: { kind: 'find', text: 'The last line.' }, side: 'after', source: { markdown: ' Moved to <?oa block e?>.', blocks: { e: { type: 'date', value: '2026-12-24' } } } }] })]);
    const dates = async () => [...(await ctx.cli.run(['read', root, tab, '--view'])).stdout.matchAll(/<date [^>]*ts='([0-9-]+)'/g)].map(match => match[1]);
    assert.deepEqual(await dates(), ['2026-12-01', '2026-12-24']);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const inFrame = body => `(document => ${body})(document.querySelector('iframe[name="open-artifacts-shell"]')?.contentDocument)`;
    const menuItem = words => `[...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent.trim() === ${JSON.stringify(words)})`;
    const notice = inFrame(`document.querySelector('[data-suggest-notice]')?.textContent ?? ''`);
    const chip = value => `[...document.querySelectorAll('.doc-text .doc-date')].find(chip => chip.dataset.date === ${JSON.stringify(value)})`;
    try {
      const page = await browser.load(url, { ready: textIn('The last line.'), ignore: [/\/favicon\.ico$/] });
      const center = async element => {
        let point;
        assert.ok(await until(async () => (point = await page.evaluate(`(() => {
          const frame = document.querySelector('iframe[name="open-artifacts-shell"]');
          const rect = (document => (${element})?.getBoundingClientRect())(frame?.contentDocument);
          const outer = frame?.getBoundingClientRect();
          return rect?.width ? [outer.x + rect.x + rect.width / 2, outer.y + rect.y + rect.height / 2] : null;
        })()`))), 'Missing ' + element);
        return point;
      };
      const openMenu = async element => {
        await page.rightClick(...(await center(element)));
        assert.ok(await page.waitFor(inFrame(`!!${menuItem('Copy')} && !!${menuItem('Duplicate')} && !!${menuItem('Delete chip')}`), 5000), 'a right-click on the chip opens its menu');
      };

      await openMenu(chip('2026-12-01'));
      await clickInEditor(page, menuItem('Duplicate'));
      assert.ok(await until(async () => (await dates()).join() === '2026-12-01,2026-12-01,2026-12-24', 8000), `not duplicated: ${await dates()}`);

      // A chip only a suggestion adds: nothing is duplicated, and that is said.
      await openMenu(chip('2026-12-24'));
      await clickInEditor(page, menuItem('Duplicate'));
      assert.ok(await page.waitFor(`(${notice}).includes('That chip is part of a pending suggestion, so it wasn')`, 5000), `no sentence: ${await page.evaluate(notice)}`);
      await new Promise(resolve => setTimeout(resolve, 500));
      assert.deepEqual(await dates(), ['2026-12-01', '2026-12-01', '2026-12-24']);

      // Copy selects the chip; when the browser will not copy from the menu, that is said.
      await page.evaluate(inFrame(`(document.execCommand = () => false, true)`));
      await openMenu(chip('2026-12-01'));
      await clickInEditor(page, menuItem('Copy'));
      assert.ok(await page.waitFor(`(${notice}).includes('The browser would not copy from that menu')`, 5000), `no sentence: ${await page.evaluate(notice)}`);
      assert.ok(await page.waitFor(inFrame(`!!document.querySelector('.doc-text .doc-date.doc-selected')`), 5000), 'the chip is not selected');

      await openMenu(chip('2026-12-01'));
      await clickInEditor(page, menuItem('Delete chip'));
      assert.ok(await until(async () => (await dates()).join() === '2026-12-01,2026-12-24', 8000), `not deleted: ${await dates()}`);

      // The chip goes while its menu is open: the item does nothing and says so.
      await openMenu(chip('2026-12-01'));
      const line = /<paragraph id='([^']+)'[^>]*><t id='[^']+'>Due <\/t><date/.exec((await ctx.cli.run(['read', root, tab, '--view'])).stdout)?.[1];
      assert.ok(line, 'the line with the chip has no id');
      await ctx.cli.json(['update', root, JSON.stringify({ tab, ops: [{ op: 'replace', target: { kind: 'blocks', ids: [line] }, source: { markdown: 'By the end of the year.' }, force: true }] })]);
      assert.ok(await page.waitFor(inFrame(`[...document.querySelectorAll('.doc-text p')].some(p => p.textContent === 'By the end of the year.')`), 10000), 'the agent\u2019s edit did not show');
      await clickInEditor(page, menuItem('Delete chip'));
      assert.ok(await page.waitFor(`(${notice}).includes('That chip was removed or changed while the menu was open')`, 5000), `no sentence: ${await page.evaluate(notice)}`);
      assert.deepEqual(await dates(), ['2026-12-24']);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('a change to the text that no one typed is not saved and the text is drawn again, formatting added that way shows only here, typing still saves, and a tool that keeps rewriting a line is let through', T, async () => {
    const root = path.join(tmpDir('docs-outside'), 'outside');
    const source = path.join(tmpDir('docs-outside-src'), 'outside.md');
    fs.writeFileSync(source, '# Outside\n\nWe start here.\n\n## Goals\n\n- One\n- Two\n\nThe last line.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Outside'])).lids.f;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const onDisk = async () => (await ctx.cli.run(['export', root, '--tab', tab])).stdout;
    const browser = await launch();
    const inFrame = body => `(document => ${body})(document.querySelector('iframe[name="open-artifacts-shell"]')?.contentDocument)`;
    const notice = inFrame(`document.querySelector('[data-suggest-notice]')?.textContent ?? ''`);
    const toasts = `[...document.querySelectorAll('[data-toast]')].map(item => item.textContent).join(' | ')`;
    const quiet = () => new Promise(resolve => setTimeout(resolve, 1800));
    // Other software changing the text in the page: the text node of a block, as an extension would.
    const rewrite = (from, to) => page.evaluate(inFrame(`(() => {
      const block = [...document.querySelectorAll('.doc-text p, .doc-text h1, .doc-text h2')].find(node => node.textContent === ${JSON.stringify(from)});
      const text = block && [...block.childNodes].find(node => node.nodeType === 3);
      if (!text) return false;
      text.data = ${JSON.stringify(to)};
      return true;
    })()`));
    const shows = text => page.waitFor(inFrame(`[...document.querySelectorAll('.doc-text p, .doc-text h1, .doc-text h2')].some(node => node.textContent === ${JSON.stringify(text)})`), 5000);
    let page;
    try {
      page = await browser.load(url, { ready: textIn('The last line.'), ignore: [/\/favicon\.ico$/] });
      await quiet();
      assert.ok(await rewrite('One', 'Uno'), 'nothing to rewrite');
      assert.ok(await shows('One'), 'the text was not drawn again');
      assert.ok(await page.waitFor(`(${notice}).includes('Something on this page, such as a browser extension, changed this document. That change wasn')`, 5000), `no sentence: ${await page.evaluate(notice)}`);
      assert.ok(await page.waitFor(inFrame(`(${toasts}).includes('A change made by other software on this page was not kept')`), 5000), `no toast: ${await page.evaluate(inFrame(toasts))}`);
      assert.match(await onDisk(), /- One\n/);

      // Formatting added the same way: shown on this screen, not saved.
      await quiet();
      assert.ok(await page.evaluate(inFrame(`(() => {
        const block = [...document.querySelectorAll('.doc-text p')].find(node => node.textContent === 'Two');
        const text = block?.firstChild;
        if (!text || text.nodeType !== 3) return false;
        const bold = document.createElement('strong');
        text.replaceWith(bold);
        bold.append(text);
        return true;
      })()`)));
      assert.ok(await page.waitFor(`(${notice}).includes('Something on this page added formatting. It shows only on your screen')`, 5000), `no sentence: ${await page.evaluate(notice)}`);
      assert.ok(await page.waitFor(inFrame(`[...document.querySelectorAll('.doc-text p')].some(node => node.textContent === 'Two' && !!node.querySelector('strong'))`), 5000), 'the formatting is not shown');
      await new Promise(resolve => setTimeout(resolve, 800));
      assert.doesNotMatch(await onDisk(), /\*\*Two\*\*/);

      // The person's own typing, plain and through an input method, still saves.
      await clickInEditor(page, `[...document.querySelectorAll('.doc-text p')].find(node => node.textContent === 'We start here.')`);
      await page.press('End');
      await page.type(' Typed');
      await page.typeIme(' ime');
      assert.ok(await until(async () => (await onDisk()).includes('We start here. Typed ime'), 8000), `typing was not saved: ${await onDisk()}`);

      // A tool editing another line through the page's own editing commands (an input event with no typing behind it),
      // after the person has typed: two edits in a row are kept, the third waits, and the page says so.
      const scriptEdit = (from, to) => page.evaluate(inFrame(`(() => {
        const block = [...document.querySelectorAll('.doc-text h1')].find(node => node.textContent === ${JSON.stringify(from)});
        const text = block && [...block.childNodes].find(node => node.nodeType === 3);
        if (!text) return false;
        // As a writing helper does: select the words, put its own in, and give the person their cursor back.
        const selection = document.getSelection();
        const theirs = selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
        const range = document.createRange();
        range.selectNodeContents(text);
        selection.removeAllRanges();
        selection.addRange(range);
        const done = document.execCommand('insertText', false, ${JSON.stringify(to)});
        selection.removeAllRanges();
        if (theirs) selection.addRange(theirs);
        return done;
      })()`));
      const long = n => [
        'Rewritten once by a helper on this page, with far more than a word or two changed in it',
        'Another wording from the same helper, again long enough to be more than a small fix here!',
        'Yet a third version, which the page should hold back because the helper is going too fast?',
      ][n - 1];
      assert.ok(await scriptEdit('Outside', long(1)));
      await new Promise(resolve => setTimeout(resolve, 300));
      assert.ok(await scriptEdit(long(1), long(2)));
      await new Promise(resolve => setTimeout(resolve, 300));
      assert.ok(await scriptEdit(long(2), long(3)));
      assert.ok(await shows(long(2)), 'the third change was not drawn back');
      assert.ok(await page.waitFor(`(${notice}).includes('A browser extension made several changes to this document in quick succession')`, 5000), `no sentence: ${await page.evaluate(notice)}`);
      assert.ok(await until(async () => (await onDisk()).includes(long(2)), 8000), `the kept changes were not saved: ${await onDisk()}`);
      assert.ok(!(await onDisk()).includes(long(3)), 'the third change was saved');

      // Two more lines changed by it: the page says a tool keeps changing the document.
      await quiet();
      assert.ok(await rewrite('Goals', 'Aims'));
      assert.ok(await shows('Goals'));
      await quiet();
      assert.ok(await rewrite('The last line.', 'The final line.'));
      assert.ok(await shows('The last line.'));
      assert.ok(await page.waitFor(`(${notice}).includes('Those changes weren')`, 6000), `no sentence: ${await page.evaluate(notice)}`);

      // The same line rewritten again and again: the third time the page stops fighting, and the next change is kept.
      assert.ok(await rewrite('One', 'Uno'));
      assert.ok(await shows('One'));
      assert.ok(await rewrite('One', 'Uno'));
      assert.ok(await page.waitFor(`(${notice}).includes('is changing this document. Its changes may now be saved.')`, 5000), `no sentence: ${await page.evaluate(notice)}`);
      assert.ok(await shows('One'));
      assert.ok(await rewrite('One', 'Uno'));
      assert.ok(await until(async () => /- Uno\n/.test(await onDisk()), 8000), `the change let through was not saved: ${await onDisk()}`);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('a letter typed over a selection running into a suggested line replaces only the part outside it, and words typed into the agent’s suggestion that go when it is withdrawn are said to have gone', T, async () => {
    const root = path.join(tmpDir('docs-cross'), 'cross');
    const source = path.join(tmpDir('docs-cross-src'), 'cross.md');
    fs.writeFileSync(source, '# Plan\n\nWe meet on Monday.\n\nThe last line.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    const line = await ctx.cli.json(['update', root, JSON.stringify({ tab, suggest: true, ops: [{ op: 'insert', target: { kind: 'root' }, source: { markdown: 'A suggested line here.' } }] })]);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const onDisk = async () => (await ctx.cli.run(['read', root, tab])).stdout;
    const openIds = async () => {
      const listed = JSON.parse((await ctx.cli.run(['read', root, tab, '--suggestions'])).stdout);
      return (Array.isArray(listed) ? listed : listed.suggestions ?? []).map(one => one.id ?? one.suggestId);
    };
    const notice = `document.querySelector('[data-suggest-notice]')?.textContent ?? ''`;
    const notices = async () => (await page.evaluateAll(notice)).filter(Boolean).join(' ');
    const paragraphs = async () => (await page.evaluateAll(`[...document.querySelectorAll('.doc-text p')].map(p => p.textContent)`)).find(list => list?.length) ?? [];
    let page;
    try {
      page = await browser.load(url, { ready: `[...document.querySelectorAll('.doc-text p')].some(p => p.textContent.includes('suggested'))`, ignore: [/\/favicon\.ico$/] });
      assert.ok((await page.evaluateAll(`(() => {
        const ps = [...document.querySelectorAll('.doc-text p')];
        const find = word => { for (const p of ps) { const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { const at = n.data.indexOf(word); if (at >= 0) return [n, at]; } } return null; };
        const a = find('last'), b = find('suggested');
        if (!a || !b) return null;
        ps[0].closest('[contenteditable]').focus();
        getSelection().setBaseAndExtent(a[0], a[1] + 2, b[0], b[1] + 3);
        return true;
      })()`)).includes(true), 'no selection');
      await new Promise(resolve => setTimeout(resolve, 300));
      await page.type('X');
      assert.ok(await until(async () => (await paragraphs()).includes('The laX'), 5000), `not typed over the part outside: ${JSON.stringify(await paragraphs())}`);
      assert.ok((await paragraphs()).includes('A suggested line here.'), 'the suggested line changed');
      assert.ok(await until(async () => /The laX/.test(await onDisk()), 8000), `not saved: ${await onDisk()}`);
      assert.ok((await openIds()).includes(line.suggestId), 'the suggested line is no longer open');
      assert.equal(await notices(), '');

      // Letters typed into the agent's replacement go with it when the agent withdraws it, and the page says so.
      const made = await ctx.cli.json(['update', root, JSON.stringify({ tab, suggest: true, ops: [{ op: 'replace', target: { kind: 'find', text: 'Monday' }, source: { text: 'Friday' } }] })]);
      assert.ok(await page.waitFor(`[...document.querySelectorAll('.doc-text ins[data-suggest-id]')].some(n => n.textContent.includes('Friday'))`, 8000), 'the replacement is not shown');
      assert.ok((await page.evaluateAll(`(() => {
        const ins = [...document.querySelectorAll('.doc-text ins[data-suggest-id]')].find(n => n.textContent.includes('Friday'));
        const text = ins && document.createTreeWalker(ins, NodeFilter.SHOW_TEXT).nextNode();
        if (!text) return null;
        ins.closest('[contenteditable]').focus();
        getSelection().setBaseAndExtent(text, 3, text, 3);
        return true;
      })()`)).includes(true), 'no caret in the replacement');
      await new Promise(resolve => setTimeout(resolve, 300));
      await page.type('zz');
      assert.ok(await until(async () => /Frizzday/.test(await onDisk()), 8000), `the letters did not join the suggestion: ${await onDisk()}`);
      const listed = JSON.parse((await ctx.cli.run(['read', root, tab, '--suggestions'])).stdout);
      const asOf = (Array.isArray(listed) ? listed : listed.suggestions ?? []).find(one => (one.id ?? one.suggestId) === made.suggestId)?.asOf;
      await ctx.cli.json(['update', root, JSON.stringify({ tab, ops: [{ op: 'decide', suggestId: made.suggestId, verdict: 'withdraw', asOf }] })]);
      assert.ok(await until(async () => (await notices()).includes('Text you added to someone else’s suggestion was removed with it.'), 8000), `not said: ${await notices()}`);
      assert.doesNotMatch(await onDisk(), /zz/);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('a letter typed over a selection running across a table into a suggested line goes in at the cursor, and the page says so', T, async () => {
    const root = path.join(tmpDir('docs-cross-table'), 'cross');
    const source = path.join(tmpDir('docs-cross-table-src'), 'cross.md');
    fs.writeFileSync(source, '# Plan\n\nWe meet on Monday.\n\n| Day | Room |\n| --- | --- |\n| Mon | 4 |\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    const line = await ctx.cli.json(['update', root, JSON.stringify({ tab, suggest: true, ops: [{ op: 'insert', target: { kind: 'root' }, source: { markdown: 'A suggested line here.' } }] })]);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const onDisk = async () => (await ctx.cli.run(['read', root, tab])).stdout;
    const notice = `document.querySelector('[data-suggest-notice]')?.textContent ?? ''`;
    try {
      const page = await browser.load(url, { ready: `[...document.querySelectorAll('.doc-text p')].some(p => p.textContent.includes('suggested'))`, ignore: [/\/favicon\.ico$/] });
      const select = () => page.evaluateAll(`(() => {
        const ps = [...document.querySelectorAll('.doc-text p')];
        const find = word => { for (const p of ps) { const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { const at = n.data.indexOf(word); if (at >= 0) return [n, at]; } } return null; };
        const a = find('Monday'), b = find('suggested');
        if (!a || !b) return null;
        ps[0].closest('[contenteditable]').focus();
        getSelection().setBaseAndExtent(a[0], a[1] + 2, b[0], b[1] + 3);
        return true;
      })()`);
      assert.ok(
        await until(async () => {
          if (!(await select()).includes(true)) return false;
          await new Promise(resolve => setTimeout(resolve, 300));
          return (await page.evaluateAll(`String(document.getSelection())`)).some(text => text.includes('nday') && text.includes('sug'));
        }, 8000),
        'no selection',
      );
      await page.type('X');
      assert.ok(await until(async () => /We meet on MoXnday\./.test(await onDisk()), 8000), `not typed at the cursor: ${await onDisk()}`);
      assert.match(await onDisk(), /<table id=/);
      assert.ok(
        await until(async () => (await page.evaluateAll(notice)).some(text => text.startsWith('That selection crossed a pending suggestion, so it wasn’t replaced.')), 5000),
        `not said: ${await page.evaluateAll(notice)}`,
      );
      const listed = JSON.parse((await ctx.cli.run(['read', root, tab, '--suggestions'])).stdout);
      assert.ok((Array.isArray(listed) ? listed : listed.suggestions ?? []).some(one => (one.id ?? one.suggestId) === line.suggestId), 'the suggested line is no longer open');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('accepting the deletion of a struck line someone wrote in since keeps the line, and the page says so', T, async () => {
    const root = path.join(tmpDir('docs-struck-written'), 'struck');
    const source = path.join(tmpDir('docs-struck-written-src'), 'struck.md');
    fs.writeFileSync(source, '# Plan\n\nWe meet on Monday.\n\nThe room is booked.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    // Someone else suggested deleting the last line whole.
    const file = fs.readdirSync(path.join(root, 'doc/tabs')).map(name => path.join(root, 'doc/tabs', name)).find(name => name.endsWith('.json'));
    const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
    const line = disk.blocks[2];
    line.suggest = { id: 'sg_pat_del', op: 'del' };
    for (const item of line.inline) item.suggest = { id: 'sg_pat_del', op: 'del' };
    disk.suggestions = { sg_pat_del: { by: 'pat', at: new Date().toISOString() } };
    fs.writeFileSync(file, JSON.stringify(disk, null, 2));
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const notice = `document.querySelector('[data-suggest-notice]')?.textContent ?? ''`;
    const onDisk = async () => (await ctx.cli.run(['read', root, tab])).stdout;
    try {
      const page = await browser.load(url, { ready: `document.querySelectorAll('[data-suggest-card]').length === 1`, ignore: [/\/favicon\.ico$/] });
      // The person writes in the struck line, in Editing.
      const caret = () => page.evaluateAll(`(() => {
        const p = [...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('The room'));
        const text = p && document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode();
        if (!text) return null;
        p.closest('[contenteditable]').focus();
        getSelection().setBaseAndExtent(text, 8, text, 8);
        return true;
      })()`);
      assert.ok(
        await until(async () => {
          if (!(await caret()).includes(true)) return false;
          await new Promise(resolve => setTimeout(resolve, 300));
          return (await page.evaluateAll(`getSelection().anchorNode?.parentElement?.closest('p')?.textContent ?? ''`)).some(text => text.startsWith('The room'));
        }, 8000),
        'no caret in the struck line',
      );
      await page.type('-big');
      const listed = async () => {
        const read = JSON.parse((await ctx.cli.run(['read', root, tab, '--suggestions'])).stdout);
        return Array.isArray(read) ? read : read.suggestions ?? [];
      };
      assert.ok(await until(async () => JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8')).blocks[2]).includes('-big'), 8000), 'the words were not saved');
      await clickInEditor(page, `document.querySelector('[data-suggest-card] button[aria-label^="Accept suggestion:"]')`);
      assert.ok(
        await until(async () => (await page.evaluateAll(notice)).some(text => text.includes('Someone changed some crossed-out content, so it wasn’t removed. Compare it with what replaced it before you delete any.')), 8000),
        `not said: ${await page.evaluateAll(notice)}`,
      );
      assert.ok(await until(async () => (await listed()).length === 0, 8000), 'the deletion is still open');
      assert.match(await onDisk(), /The room-big is booked\./);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('a Reject that reaches the doc after the agent took its suggestion back says nothing changed, and the card goes', T, async () => {
    const root = path.join(tmpDir('docs-nothing-open'), 'nothing-open');
    const source = path.join(tmpDir('docs-nothing-open-src'), 'nothing-open.md');
    fs.writeFileSync(source, '# Plan\n\nWe meet on Monday.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    const made = await ctx.cli.json(['update', root, JSON.stringify({ tab, suggest: true, ops: [{ op: 'replace', target: { kind: 'find', text: 'Monday' }, source: { text: 'Tuesday' } }] })]);
    const id = made.suggestId;
    assert.ok(id, 'no suggestion was made');
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const notice = `document.querySelector('iframe[name="open-artifacts-shell"]')?.contentDocument.querySelector('[data-suggest-notice]')?.textContent ?? ''`;
    let page;
    try {
      page = await browser.load(url, { ready: `document.querySelector('[data-suggest-card]')`, ignore: [/\/favicon\.ico$/] });
      // The page's decision is held on its way to the doc.
      await page.evaluateAll(`(() => {
        if (window.__holdDecide) return true;
        const send = window.fetch.bind(window);
        const held = [];
        window.__holdDecide = { release: () => held.splice(0).forEach(go => go()), count: () => held.length };
        window.fetch = (input, init) => {
          if (init && typeof init.body === 'string' && init.body.includes('"decide"')) return new Promise(resolve => held.push(() => resolve(send(input, init))));
          return send(input, init);
        };
        return true;
      })()`);
      await clickInEditor(page, `document.querySelector('[data-suggest-card]')`);
      await clickInEditor(page, `document.querySelector('[data-suggest-card] button[aria-label^="Reject suggestion:"]')`);
      assert.ok(await until(async () => (await page.evaluateAll(`window.__holdDecide?.count() ?? 0`)).some(n => n > 0), 5000), 'the decision did not go out');
      // Meanwhile the agent takes its suggestion back.
      const listed = JSON.parse((await ctx.cli.run(['read', root, tab, '--suggestions'])).stdout);
      const asOf = (Array.isArray(listed) ? listed : listed.suggestions ?? []).find(one => one.id === id || one.suggestId === id)?.asOf;
      await ctx.cli.json(['update', root, JSON.stringify({ tab, ops: [{ op: 'decide', suggestId: id, verdict: 'withdraw', asOf }] })]);
      await page.evaluateAll(`window.__holdDecide?.release()`);
      assert.ok(await page.waitFor(`(${notice}) === 'Nothing changed — that suggestion had already been accepted, rejected, withdrawn or removed. The page is refreshing it.'`, 8000), `wrong words: ${await page.evaluate(notice)}`);
      assert.ok(await page.waitFor(`!document.querySelector('[data-suggest-card]')`, 5000), 'the card stays');
      assert.match((await ctx.cli.run(['export', root, '--tab', tab])).stdout, /We meet on Monday\./);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('bold over two of someone else’s format suggestions rejects them, says so, and Undo brings them back one at a time', T, async () => {
    const root = path.join(tmpDir('docs-their-format'), 'their-format');
    const source = path.join(tmpDir('docs-their-format-src'), 'their-format.md');
    fs.writeFileSync(source, '# Plan\n\nWe meet on Monday.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    // Someone else (not the person, not their agent) suggested italic on "meet" and code on "Monday".
    const file = fs.readdirSync(path.join(root, 'doc/tabs')).map(name => path.join(root, 'doc/tabs', name)).find(name => name.endsWith('.json'));
    const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
    const line = disk.blocks[1];
    const [sess, n] = line.inline[0].id.split('.');
    const at = k => `${sess}.${Number(n) + k}`;
    const when = new Date().toISOString();
    line.inline = [
      { id: at(0), text: 'We ' },
      { id: at(3), text: 'meet', suggest: { id: 'sg_pat_one', op: 'fmt:+italic' } },
      { id: at(7), text: ' on ' },
      { id: at(11), text: 'Monday', suggest: { id: 'sg_pat_two', op: 'fmt:+code' } },
      { id: at(17), text: '.' },
    ];
    disk.suggestions = { sg_pat_one: { by: 'pat', at: when }, sg_pat_two: { by: 'pat', at: when } };
    fs.writeFileSync(file, JSON.stringify(disk, null, 2));
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const item = word => `[...document.querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.trim().startsWith(${JSON.stringify(word)}))`;
    const notice = `document.querySelector('[data-suggest-notice]')?.textContent ?? ''`;
    const notices = async () => (await page.evaluateAll(notice)).filter(Boolean).join(' ');
    const openIds = async () => {
      const listed = JSON.parse((await ctx.cli.run(['read', root, tab, '--suggestions'])).stdout);
      return (Array.isArray(listed) ? listed : listed.suggestions ?? []).map(one => one.id ?? one.suggestId).sort();
    };
    let page;
    try {
      page = await browser.load(url, { ready: `document.querySelectorAll('[data-suggest-card]').length === 2`, ignore: [/\/favicon\.ico$/] });
      assert.deepEqual(await openIds(), ['sg_pat_one', 'sg_pat_two']);
      await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Editing"]')`);
      await clickInEditor(page, item('Suggesting'));
      // Selected again until the selection holds: a busy page can still move the caret to a card just after.
      const selectLine = () => page.evaluateAll(`(() => {
        const p = [...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('We meet'));
        if (!p) return null;
        p.closest('[contenteditable]').focus();
        const range = document.createRange();
        range.selectNodeContents(p);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        return true;
      })()`);
      assert.ok(
        await until(async () => {
          if (!(await selectLine()).includes(true)) return false;
          await new Promise(resolve => setTimeout(resolve, 300));
          return (await page.evaluateAll(`String(document.getSelection())`)).includes('We meet on Monday.');
        }, 8000),
        'no selection',
      );
      await page.press('b', mod);
      assert.ok(await until(async () => (await notices()).includes('Your formatting change rejected other people’s suggestions in the selection. Undo brings them back one at a time.'), 8000), `not said: ${await notices()}`);
      assert.ok(await until(async () => {
        const ids = await openIds();
        return ids.length === 1 && !ids.includes('sg_pat_one') && !ids.includes('sg_pat_two');
      }, 8000), `their suggestions are still open: ${await openIds()}`);
      // Undo takes back the bold, then brings their suggestions back one at a time.
      await page.press('z', mod);
      assert.ok(await until(async () => (await openIds()).length === 0, 8000), `the bold was not withdrawn: ${await openIds()}`);
      await page.press('z', mod);
      assert.ok(await until(async () => (await openIds()).length === 1, 8000), `one did not come back: ${await openIds()}`);
      await page.press('z', mod);
      assert.ok(await until(async () => (await openIds()).join() === 'sg_pat_one,sg_pat_two', 8000), `both did not come back: ${await openIds()}`);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  // #158: words typed into a paragraph someone else deleted were only quoted in a notice, a letter at a time and cut
  // short, and then were gone.
  it('words typed into a paragraph another page deleted are kept whole at the top of the page, with Copy and Delete text', T, async () => {
    const root = path.join(tmpDir('docs-kept-words'), 'kept');
    const source = path.join(tmpDir('docs-kept-words-src'), 'kept.md');
    fs.writeFileSync(source, '# Guide\n\nKeep this.\n\nDelete me later.\n\nAlso keep.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Guide'])).lids.f;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const onDisk = async () => (await ctx.cli.run(['read', root, tab, '--markdown'])).stdout;
    const select = (start, from, to) => `(() => {
      const p = [...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith(${JSON.stringify(start)}));
      const text = p && document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode();
      if (!text) return null;
      p.closest('[contenteditable]').focus();
      getSelection().setBaseAndExtent(text, ${from} ?? text.data.length, text, ${to} ?? text.data.length);
      return true;
    })()`;
    const kept = `[...document.querySelectorAll('[data-testid="kept-words"] [data-kept-text]')].map(box => box.textContent)`;
    const notice = `[...document.querySelectorAll('[data-toast]')].map(toast => toast.textContent).join(' | ')`;
    const typed = ' Bring a hat, and sunscreen for the afternoon walk by the river.';
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('Delete me'), ignore: [/\/favicon\.ico$/] });
      // This page's writes wait, as on a slow connection, while the other page deletes the paragraph they go into.
      await page.evaluateAll(`(() => {
        let open;
        window.__keptGate = new Promise(resolve => (open = resolve));
        window.__keptOpen = open;
        const real = window.fetch.bind(window);
        window.fetch = async (url, init) => {
          if (String(url).includes('_api/doc/call')) await window.__keptGate;
          return real(url, init);
        };
      })()`);
      assert.ok((await page.evaluateAll(select('Delete me', 'null', 'null'))).includes(true), 'no caret');
      await new Promise(resolve => setTimeout(resolve, 300));
      await page.type(typed);
      const other = await browser.load(url, { ready: textIn('Delete me'), ignore: [/\/favicon\.ico$/] });
      assert.ok((await other.evaluateAll(select('Delete me', 0, 'null'))).includes(true), 'no selection on the other page');
      await new Promise(resolve => setTimeout(resolve, 300));
      await other.press('Backspace');
      await other.press('Backspace');
      assert.ok(await until(async () => !/Delete me/.test(await onDisk()), 8000), `not deleted: ${await onDisk()}`);
      await page.evaluateAll('window.__keptOpen?.()');

      assert.ok(await until(async () => (await page.evaluateAll(kept)).some(list => list?.[0] === typed.trim()), 8000), `not kept: ${JSON.stringify(await page.evaluateAll(kept))}`);
      assert.ok((await page.evaluateAll(notice)).some(text => text.includes('“Bring a hat, and sunscreen') && text.endsWith('It’s kept at the top of the page.')), `notice: ${await page.evaluateAll(notice)}`);
      assert.doesNotMatch(await onDisk(), /Bring a hat/);
      assert.deepEqual((await other.evaluateAll(kept)).flat(), [], 'the other page keeps nothing');

      await clickInEditor(page, `document.querySelector('[data-testid="kept-words-delete"]')`);
      await clickInEditor(page, `[...document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')].find(button => button.textContent.trim() === 'Delete text')`);
      assert.ok(await until(async () => (await page.evaluateAll(kept)).every(list => !list?.length), 5000), 'still kept');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('when another page takes out part of the person’s suggested words, the page says the rest is still pending', T, async () => {
    const root = path.join(tmpDir('docs-own-part'), 'own-part');
    const source = path.join(tmpDir('docs-own-part-src'), 'own-part.md');
    fs.writeFileSync(source, '# Plan\n\nThe budget is $95k.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const item = word => `[...document.querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.trim().startsWith(${JSON.stringify(word)}))`;
    const notice = `document.querySelector('[data-suggest-notice]')?.textContent ?? ''`;
    const onDisk = async () => (await ctx.cli.run(['read', root, tab])).stdout;
    try {
      const page = await browser.load(url, { ready: textIn('The budget'), ignore: [/\/favicon\.ico$/] });
      await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Editing"]')`);
      await clickInEditor(page, item('Suggesting'));
      await clickInEditor(page, `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('The budget'))`);
      await page.press('End');
      await page.type(' Firm and final.');
      assert.ok(await until(async () => /Firm and final/.test(await onDisk()), 8000), `not suggested: ${await onDisk()}`);
      // Another page takes " and final" out of the words the person suggested.
      const other = await browser.load(url, { ready: `document.querySelector('.doc-text ins[data-suggest-id]')`, ignore: [/\/favicon\.ico$/] });
      assert.ok((await other.evaluateAll(`(() => {
        const ins = document.querySelector('.doc-text ins[data-suggest-id]');
        const text = ins && document.createTreeWalker(ins, NodeFilter.SHOW_TEXT).nextNode();
        if (!text) return null;
        const at = text.data.indexOf(' and final');
        if (at < 0) return null;
        ins.closest('[contenteditable]').focus();
        getSelection().setBaseAndExtent(text, at, text, at + ' and final'.length);
        return true;
      })()`)).includes(true), 'no selection on the other page');
      await new Promise(resolve => setTimeout(resolve, 300));
      await other.press('Backspace');
      assert.ok(await until(async () => !/and final/.test(await onDisk()) && /Firm/.test(await onDisk()), 8000), `not taken out: ${await onDisk()}`);
      assert.ok(await until(async () => (await page.evaluateAll(notice)).some(text => text === 'Part of the document was removed, along with some of your suggested text. The rest of your suggestion is still pending.'), 8000), `not said: ${await page.evaluateAll(notice)}`);
      assert.deepEqual((await other.evaluateAll(notice)).filter(text => text.startsWith('Part of the document')), []);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('in Suggesting, words typed inside a proposed deletion stay when another page rejects the deletion', T, async () => {
    const root = path.join(tmpDir('docs-rejected-deletion'), 'plan');
    const source = path.join(tmpDir('docs-rejected-deletion-src'), 'plan.md');
    fs.writeFileSync(source, '# Plan\n\nInstructions.\n\n```txt\nSample\n```\n\nAfter the example.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const item = word => `[...document.querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.trim().startsWith(${JSON.stringify(word)}))`;
    const mode = `document.querySelector('[data-doc-page-card="view"] button[aria-label$=", mode"]')`;
    const notice = `document.querySelector('[data-suggest-notice]')?.textContent ?? ''`;
    const saved = async () => (await ctx.cli.run(['export', root, '--tab', tab])).stdout;
    try {
      const page = await browser.load(url, { ready: textIn('Instructions.'), ignore: [/\/favicon\.ico$/] });
      await clickInEditor(page, mode);
      await clickInEditor(page, item('Suggesting'));
      // A separate suggestion makes Reject all available to the second page of the same person.
      await clickInEditor(page, `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'Instructions.')`);
      await page.press('End');
      await page.cdp('Input.insertText', { text: ' Draft.' });
      assert.ok(await page.waitFor(`document.querySelector('[data-suggest-card]')`, 5000), 'the first suggestion has no card');
      await clickInEditor(page, `document.querySelector('.code-block .code-block-bar button[aria-label="More actions"]')`);
      assert.ok(await page.waitFor(item('Delete code block'), 5000), 'the block menu did not open');
      await clickInEditor(page, item('Delete code block'));
      assert.ok(await page.waitFor(`document.querySelector('.code-block[data-suggest-op="del"]')`, 5000), 'the code block was not struck');
      await clickInEditor(page, `document.querySelector('.code-block pre code')`);
      await page.press('End');
      await page.cdp('Input.insertText', { text: ' revised' });
      assert.ok(await until(async () => (await ctx.cli.run(['read', root, tab])).stdout.includes('revised'), 8000), 'the new words were not proposed');
      assert.doesNotMatch(await saved(), /revised/);
      const other = await browser.load(url, { ready: `document.querySelector('.code-block pre code')?.textContent === 'Sample revised'`, ignore: [/\/favicon\.ico$/] });
      await clickInEditor(other, mode);
      assert.ok(await other.waitFor(item('Reject all 2'), 5000), 'the words should belong to the same deletion');
      const reject = item('Reject all 2');
      assert.ok(await other.waitFor(`(${reject})?.matches(':not([aria-disabled=true])')`, 20000), 'the last agent read still holds the menu');
      await clickInEditor(other, reject);
      assert.ok(await until(async () => (await saved()).includes('Sample revised'), 8000),
        `reject did not reach disk: ${await saved()} / ${await other.evaluateAll(notice)}`);
      assert.ok(await until(async () => (await page.evaluateAll(notice)).includes('Text you suggested is now part of the document, because the deletion around it is no longer pending. To remove it, suggest deleting it.'), 8000), `no notice: ${await page.evaluateAll(notice)}`);
      assert.doesNotMatch(await saved(), /Draft\./);
      assert.deepEqual(page.problems, []);
      assert.deepEqual(other.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('in Suggesting, Undo does not take back the person’s suggestion once another page has added to it, and says so', T, async () => {
    const root = path.join(tmpDir('docs-shared-undo'), 'shared');
    const source = path.join(tmpDir('docs-shared-undo-src'), 'shared.md');
    fs.writeFileSync(source, '# Plan\n\nThe budget is $95k.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const item = word => `[...document.querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.trim().startsWith(${JSON.stringify(word)}))`;
    const notice = `document.querySelector('[data-suggest-notice]')?.textContent ?? ''`;
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const onDisk = async () => (await ctx.cli.run(['read', root, tab])).stdout;
    const open = async () => {
      const listed = JSON.parse((await ctx.cli.run(['read', root, tab, '--suggestions'])).stdout);
      return Array.isArray(listed) ? listed : listed.suggestions ?? [];
    };
    try {
      const page = await browser.load(url, { ready: textIn('The budget'), ignore: [/\/favicon\.ico$/] });
      await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Editing"]')`);
      await clickInEditor(page, item('Suggesting'));
      await clickInEditor(page, `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('The budget'))`);
      await page.press('End');
      await page.type(' Firm.');
      assert.ok(await until(async () => /Firm/.test(await onDisk()), 8000), `not suggested: ${await onDisk()}`);
      // Another page adds to it, in Editing.
      const other = await browser.load(url, { ready: `document.querySelector('.doc-text ins[data-suggest-id]')`, ignore: [/\/favicon\.ico$/] });
      assert.ok((await other.evaluateAll(`(() => {
        const ins = document.querySelector('.doc-text ins[data-suggest-id]');
        const text = ins && document.createTreeWalker(ins, NodeFilter.SHOW_TEXT).nextNode();
        const at = text ? text.data.indexOf('Firm') : -1;
        if (at < 0) return null;
        ins.closest('[contenteditable]').focus();
        getSelection().setBaseAndExtent(text, at + 4, text, at + 4);
        return true;
      })()`)).includes(true), 'no caret on the other page');
      await new Promise(resolve => setTimeout(resolve, 300));
      await other.type('ly');
      assert.ok(await until(async () => /Firmly/.test(await onDisk()), 8000), `not added: ${await onDisk()}`);
      assert.ok(await page.waitFor(`[...document.querySelectorAll('.doc-text ins[data-suggest-id]')].some(n => n.textContent.includes('Firmly'))`, 8000), 'the first page did not read it in');
      await page.press('z', mod);
      assert.ok(
        await until(async () => (await page.evaluateAll(notice)).includes('Undo can’t take back that suggestion now: someone else has added to it. Accept or reject it on its card.'), 5000),
        `not said: ${await page.evaluateAll(notice)}`,
      );
      await new Promise(resolve => setTimeout(resolve, 500));
      assert.match(await onDisk(), /Firmly/);
      assert.equal((await open()).length, 1);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('Undo passes a rewrite by the agent, and Redo takes only the earlier typing back to disk', T, async () => {
    const root = path.join(tmpDir('docs-rewritten'), 'plan');
    const tab = (await ctx.cli.json(['create', root, JSON.stringify({ name: 'Plan', doc: { markdown: '# Plan\n\nFirst line.\n\nLast line.' } })])).lids.f;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const saved = async () => (await ctx.cli.run(['export', root, '--tab', tab])).stdout;
    try {
      const page = await browser.load(url, { ready: textIn('Last line.'), ignore: [/\/favicon\.ico$/] });
      const line = word => `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('${word}'))`;
      const append = async (where, text) => {
        await clickInEditor(page, line(where));
        await page.press('End');
        await page.cdp('Input.insertText', { text });
        assert.ok(await until(async () => (await saved()).includes(text), 8000), await saved());
      };
      await append('First', ' Prior.');
      await append('Last', ' Firm.');
      await ctx.cli.json(['update', root, JSON.stringify({ tab, ops: [{ op: 'replace', target: { kind: 'find', text: 'Firm' }, source: { text: 'Solid' } }] })]);
      assert.ok(await page.waitFor(`(${line('Last')})?.textContent.endsWith(' Solid.')`, 8000));
      await clickInEditor(page, line('Last'));
      await page.press('z', mod);
      assert.ok(await page.waitFor(`document.querySelector('[data-suggest-notice]')?.textContent.includes('Undo skipped')`, 5000), await saved());
      assert.ok(await until(async () => !(await saved()).includes('Prior'), 8000));
      assert.match(await saved(), /Last line\. Solid\./);
      await page.press('z', { ...mod, shift: true });
      assert.ok(await until(async () => (await saved()).includes('Prior.'), 8000));
      assert.match(await saved(), /Last line\. Solid\./);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('a suggested toggle waits for a decision and the card actions name the change', T, async () => {
    const root = path.join(tmpDir('docs-toggle-setting'), 'notes');
    const tab = (await ctx.cli.json(['create', root, JSON.stringify({ name: 'Notes', doc: { markdown: '# Notes\n\n- One\n- Two' } })])).lids.f;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('One'), ignore: [/\/favicon\.ico$/] });
      const menu = word => `[...document.querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.trim().startsWith('${word}'))`;
      await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label$=", mode"]')`);
      await clickInEditor(page, menu('Suggesting'));
      await clickInEditor(page, `[...document.querySelectorAll('.doc-text li p')].find(item => item.textContent === 'One')`);
      await clickInEditor(page, `document.querySelector('[data-testid="doc-foot-list"]')`);
      await clickInEditor(page, menu('Toggle list'));
      const button = `document.querySelector('[data-suggest-card] button[aria-label="Accept suggestion: format: Make toggle"]')`;
      assert.ok(await page.waitFor(button, 5000), JSON.stringify(await page.evaluateAll(`document.querySelector('[data-suggest-card]')?.innerText`)));
      assert.doesNotMatch((await ctx.cli.run(['export', root, '--tab', tab])).stdout, /<details>/);
      await page.evaluateAll(`${button}?.focus()`);
      await page.press('ArrowRight');
      assert.ok(await page.waitFor(`document.activeElement.getAttribute('aria-label') === 'Withdraw suggestion'`, 5000));
      await page.press('ArrowLeft');
      await page.press('Enter');
      assert.ok(await page.waitFor(`document.querySelector('.doc-toggle-face')`, 5000));
      assert.ok(await until(async () => (await ctx.cli.run(['export', root, '--tab', tab])).stdout.includes('<details>'), 8000));
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('a chart links its bars to rows, saves a title edit and reviews a proposed drawing before rendering it', T, async () => {
    const root = path.join(tmpDir('docs-drawing-page'), 'report');
    const widget = (id, tab, visual) => ({ verb: 'create', object: 'node', engine: 'widget', $lid: id, payload: { parent: { object: 'file', id: tab }, visual } });
    const embed = name => ({ type: 'embed', ref: 'node/$lid:' + name, caption: 'Review log' });
    const chart = {
      definition: { kind: 'chart', source: 'rows', title: 'Review hours', axes: { x: [{ type: 'band', column: 'team' }] }, marks: [{ type: 'bar', y: 'hours' }] },
      sources: { rows: { kind: 'data', data: [{ team: 'East', hours: 12 }, { team: 'West', hours: 8 }] } },
    };
    const birth = { name: 'Report', batch: [widget('hours', '$lid:f', chart)], doc: { markdown: '# Report\n\n<?oa block hours?>', blocks: { hours: embed('hours') } } };
    const { f: tab, hours } = (await ctx.cli.json(['create', root, JSON.stringify(birth)])).lids;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    // The first-visit width tip can cover the suggestion's Accept button while the chart is being edited.
    const browser = await launch({ initialStorage: { 'open-artifacts.docs.wide-tip-done': '1' } });
    const title = `document.querySelector('.doc-embed svg [data-text-id="title"]')`;
    try {
      const page = await browser.load(url, { ready: title, ignore: [/\/favicon\.ico$/] });
      assert.equal(await inEditor(page, `${title}?.textContent`), 'Review hours');
      await clickInEditor(page, `document.querySelector('.doc-embed rect[data-column="hours"][data-row="0"]')`);
      assert.ok(await page.waitFor(`document.querySelector('[data-visual-bar]')?.textContent.includes('Row 1 · hours · 12')`, 5000));
      await clickInEditor(page, title);
      await clickInEditor(page, `document.querySelector('[data-visual-bar] button[aria-label="Edit text"]')`);
      assert.ok(await page.waitFor(`document.activeElement?.matches('input[aria-label="Label text"]')`, 5000));
      await page.press('a', process.platform === 'darwin' ? { meta: true } : { ctrl: true });
      await page.cdp('Input.insertText', { text: 'Review hours by team' });
      await page.press('Enter');
      assert.ok(await page.waitFor(`${title}?.textContent === 'Review hours by team'`, 8000));
      const read = await ctx.cli.json(['read', root, JSON.stringify({ engine: 'widget', ref: { object: 'node', id: hours } }), '--json']);
      assert.equal(read.visual.definition.title, 'Review hours by team');
      const svg = '<svg viewBox="0 0 360 90" role="img" aria-label="Process"><text data-text-id="stage" x="20" y="35">Read it first</text></svg>';
      const request = [widget('process', tab, { svg }), {
        verb: 'update', ref: { object: 'node', id: tab }, payload: { suggest: true, ops: [
          { op: 'insert', target: { kind: 'root' }, side: 'end', source: { markdown: '<?oa block process?>', blocks: { process: embed('process') } } },
        ] },
      }];
      await ctx.cli.json(['batch', root, JSON.stringify(request)]);
      const accept = `document.querySelector('[data-suggest-card] button[aria-label^="Accept suggestion:"]')`;
      assert.ok(await page.waitFor(accept, 8000));
      await clickInEditor(page, accept);
      assert.ok(await page.waitFor(`document.querySelector('[data-visual-review] pre')?.textContent.includes('Read it first')`, 8000));
      assert.equal(await inEditor(page, `document.querySelector('.doc-text')?.querySelectorAll('.doc-embed svg').length`), 1);
      await clickInEditor(page, `[...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent === 'Accept')`);
      assert.ok(await page.waitFor(`document.querySelector('.doc-embed [data-text-id="stage"]')?.textContent === 'Read it first'`, 10000));
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('the undo keys take back an Accept and the redo keys make it again; once its line has changed since, the undo says it couldn’t be made', T, async () => {
    const root = path.join(tmpDir('docs-decision-keys'), 'keys');
    const source = path.join(tmpDir('docs-decision-keys-src'), 'keys.md');
    fs.writeFileSync(source, '# Plan\n\nWe meet on Monday.\n\nThe budget is $95k.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    await ctx.cli.json(['update', root, JSON.stringify({ tab, suggest: true, ops: [{ op: 'replace', target: { kind: 'find', text: 'Monday' }, source: { text: 'Tuesday' } }] })]);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const notice = `document.querySelector('[data-suggest-notice]')?.textContent ?? ''`;
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const meet = `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('We meet'))`;
    const open = async () => {
      const listed = JSON.parse((await ctx.cli.run(['read', root, tab, '--suggestions'])).stdout);
      return (Array.isArray(listed) ? listed : listed.suggestions ?? []).length;
    };
    const accept = async page => {
      assert.ok(await page.waitFor(`document.querySelector('[data-suggest-card] button[aria-label="Accept suggestion: replace “Monday” with “Tuesday”"]')`, 5000));
      await clickInEditor(page, `document.querySelector('[data-suggest-card] button[aria-label^="Accept suggestion:"]')`);
      assert.ok(await until(async () => (await open()) === 0, 8000), 'the Accept did not reach the disk');
      await clickInEditor(page, meet);
      await new Promise(resolve => setTimeout(resolve, 300));
    };
    try {
      const page = await browser.load(url, { ready: `document.querySelector('[data-suggest-card]')`, ignore: [/\/favicon\.ico$/] });
      await clickInEditor(page, meet);
      await accept(page);
      await page.press('z', mod);
      assert.ok(await until(async () => (await open()) === 1, 8000), 'the undo keys did not bring the suggestion back');
      await page.press('z', { ...mod, shift: true });
      assert.ok(await until(async () => (await open()) === 0, 8000), 'the redo keys did not accept it again');
      assert.match((await ctx.cli.run(['read', root, tab])).stdout, /We meet on Tuesday\./);
      // Written over since: the undo can't be made, and says why.
      await page.press('z', mod);
      assert.ok(await until(async () => (await open()) === 1, 8000), 'the undo keys did not bring it back a second time');
      await page.waitFor(`!!document.querySelector('[data-suggest-card]')`, 8000);
      await accept(page);
      await ctx.cli.json(['update', root, JSON.stringify({ tab, ops: [{ op: 'replace', target: { kind: 'find', text: 'Tuesday' }, source: { text: 'Friday' } }] })]);
      assert.ok(await page.waitFor(`(${meet})?.textContent.includes('Friday')`, 8000), 'the page did not read the change in');
      await clickInEditor(page, meet);
      await new Promise(resolve => setTimeout(resolve, 300));
      await page.press('z', mod);
      assert.ok(
        await until(async () => (await page.evaluateAll(notice)).includes('That undo couldn’t be made because that part has changed, so the page shows what’s saved.'), 8000),
        `not said: ${await page.evaluateAll(notice)}`,
      );
      assert.equal(await open(), 0);
      assert.match((await ctx.cli.run(['read', root, tab])).stdout, /We meet on Friday\./);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('in Suggesting, Undo says when the person’s suggestion was already decided elsewhere', T, async () => {
    const root = path.join(tmpDir('docs-closed-undo'), 'closed');
    const source = path.join(tmpDir('docs-closed-undo-src'), 'closed.md');
    fs.writeFileSync(source, '# Plan\n\nThe budget is $95k.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const item = word => `[...document.querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.trim().startsWith(${JSON.stringify(word)}))`;
    const notice = `document.querySelector('[data-suggest-notice]')?.textContent ?? ''`;
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const onDisk = async () => (await ctx.cli.run(['read', root, tab])).stdout;
    try {
      const page = await browser.load(url, { ready: textIn('The budget'), ignore: [/\/favicon\.ico$/] });
      await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Editing"]')`);
      await clickInEditor(page, item('Suggesting'));
      await clickInEditor(page, `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('The budget'))`);
      await page.press('End');
      await page.type(' Firm.');
      assert.ok(await until(async () => /<ins [^>]*>[^<]*Firm/.test(await onDisk()), 8000), `not suggested: ${await onDisk()}`);
      // Another page accepts it.
      const other = await browser.load(url, { ready: `document.querySelector('[data-suggest-card] button[aria-label^="Accept suggestion:"]')`, ignore: [/\/favicon\.ico$/] });
      await clickInEditor(other, `document.querySelector('[data-suggest-card] button[aria-label^="Accept suggestion:"]')`);
      assert.ok(await until(async () => !/<ins /.test(await onDisk()), 8000), `not accepted: ${await onDisk()}`);
      assert.ok(await page.waitFor(`!document.querySelector('.doc-text ins[data-suggest-id]')`, 8000), 'the first page did not read it in');
      await page.press('z', mod);
      assert.ok(
        await until(async () => (await page.evaluateAll(notice)).includes('That suggestion was already decided or removed, so there was nothing here to undo.'), 5000),
        `not said: ${await page.evaluateAll(notice)}`,
      );
      assert.match(await onDisk(), /\$95k\. Firm\./);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('a kept crop swaps the picture for a file of just the cropped part; cropping again starts from the whole picture', T, async () => {
    const root = path.join(tmpDir('docs-crop'), 'crop');
    const source = path.join(tmpDir('docs-crop-src'), 'crop.md');
    fs.writeFileSync(source, '# Crop\n\nAbove the picture.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Crop'])).lids.f;
    const picture = path.join(path.dirname(source), 'wide.png');
    fs.writeFileSync(picture, png([200, 80, 30], { width: 400, height: 200 }));
    const blob = /\/_blob\/([0-9a-f]+)/.exec((await ctx.cli.run(['upload', root, picture])).stdout)?.[1];
    assert.ok(blob, 'the picture is uploaded');
    await ctx.cli.json(['update', root, JSON.stringify({ tab, ops: [{ op: 'insert', target: { kind: 'root' }, source: { markdown: `![Wide](blob/${blob})\n\nBelow the picture.` } }] })]);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const inFrame = body => `(document => ${body})(document.querySelector('iframe[name="open-artifacts-shell"]')?.contentDocument)`;
    const onPage = selector => `(() => {
      const frame = document.querySelector('iframe[name="open-artifacts-shell"]');
      const box = frame?.contentDocument?.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
      const outer = frame?.getBoundingClientRect();
      return box?.width ? { x: outer.x + box.x + box.width / 2, y: outer.y + box.y + box.height / 2, width: box.width } : null;
    })()`;
    const pointer = (page, type, x, y, buttons) => page.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 });
    const mediaLine = async () => /<media [^>]*>/.exec((await ctx.cli.run(['read', root, tab, '--view'])).stdout)?.[0] ?? '';
    try {
      const page = await browser.load(url, { ready: textIn('Below the picture.'), ignore: [/\/favicon\.ico$/] });
      assert.ok(await page.waitFor(inFrame(`!!document.querySelector('.doc-media img')`), 10000), 'the picture shows');
      await clickInEditor(page, `document.querySelector('.doc-media')`);
      await clickInEditor(page, `document.querySelector('[data-image-bar] button[aria-label="Crop image"]')`);
      assert.ok(await page.waitFor(`!!${onPage('.doc-crop-handle-e')}`, 5000), 'crop mode shows its handles');
      const grab = await page.evaluate(onPage('.doc-crop-handle-e'));
      const frameWidth = (await page.evaluate(onPage('.doc-crop-window'))).width;
      await pointer(page, 'mousePressed', grab.x, grab.y, 1);
      for (let i = 1; i <= 4; i++) await pointer(page, 'mouseMoved', grab.x - (frameWidth / 8) * i, grab.y, 1);
      await pointer(page, 'mouseReleased', grab.x - frameWidth / 2, grab.y, 0);
      await page.press('Enter');
      let line = '';
      assert.ok(await until(async () => !(line = await mediaLine()).includes(`blob/${blob}`) && /blob='blob\/[0-9a-f]+'/.test(line), 15000), `the picture becomes a new file: ${line}`);
      assert.doesNotMatch(line, /crop=/, 'the new file is the cropped part, with no crop left on it');
      assert.match(line, /dims='\{&quot;w&quot;:200,&quot;h&quot;:200\}'/, 'the new file is the left half');
      // Undo brings back the whole picture; redo brings back the cut one.
      const mods = process.platform === 'darwin' ? 4 : 2;
      const chord = async (key, extra = 0) => {
        for (const type of ['rawKeyDown', 'keyUp']) await page.cdp('Input.dispatchKeyEvent', { type, key, code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: mods | extra });
      };
      const cutLine = line;
      await chord('z');
      assert.ok(await until(async () => (line = await mediaLine()).includes(`blob/${blob}`) && !/crop=/.test(line), 10000), `undo brings back the whole picture: ${line}`);
      await chord('Z', 8);
      assert.ok(await until(async () => (line = await mediaLine()) === cutLine, 10000), `redo brings back the cut picture: ${line}`);
      // Cropping again shows the whole picture, framed where it was cut.
      await clickInEditor(page, `document.querySelector('.doc-media')`);
      await clickInEditor(page, `document.querySelector('[data-image-bar] button[aria-label="Crop image"]')`);
      assert.ok(await page.waitFor(inFrame(`document.querySelector('.doc-crop img')?.getAttribute('src')?.endsWith(${JSON.stringify(blob)})`), 5000), 'crop mode starts from the whole picture');
      const west = await page.evaluate(onPage('.doc-crop-handle-w'));
      const whole = (await page.evaluate(onPage('.doc-crop-image'))).width;
      await pointer(page, 'mousePressed', west.x, west.y, 1);
      for (let i = 1; i <= 4; i++) await pointer(page, 'mouseMoved', west.x + (whole / 16) * i, west.y, 1);
      await pointer(page, 'mouseReleased', west.x + whole / 4, west.y, 0);
      await page.press('Enter');
      const first = /blob='(blob\/[0-9a-f]+)'/.exec(line)?.[1];
      assert.ok(await until(async () => !(line = await mediaLine()).includes(first) && !line.includes(`blob/${blob}`), 15000), `cropping again makes another file: ${line}`);
      assert.match(line, /dims='\{&quot;w&quot;:100,&quot;h&quot;:200\}'/, 'the new file is cut from the whole picture');
      assert.doesNotMatch(line, /crop=/);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('a crop that is only a frame over the whole picture is cut when crop mode is left unchanged', T, async () => {
    const root = path.join(tmpDir('docs-crop-frame'), 'frame');
    const source = path.join(tmpDir('docs-crop-frame-src'), 'frame.md');
    fs.writeFileSync(source, '# Frame\n\nAbove the picture.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Frame'])).lids.f;
    const picture = path.join(path.dirname(source), 'wide.png');
    fs.writeFileSync(picture, png([40, 160, 90], { width: 400, height: 200 }));
    const blob = /\/_blob\/([0-9a-f]+)/.exec((await ctx.cli.run(['upload', root, picture])).stdout)?.[1];
    await ctx.cli.json(['update', root, JSON.stringify({ tab, ops: [{ op: 'insert', target: { kind: 'root' }, source: { markdown: `![Wide](blob/${blob})\n\nBelow the picture.` } }] })]);
    // A doc saved before crops were cut keeps only the frame.
    const file = path.join(root, 'doc', 'tabs', `${tab}.json`);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const block of saved.blocks) for (const item of block.inline ?? []) if (item.atom === 'media') Object.assign(item.attrs, { crop: { x: 0.5, y: 0, w: 0.5, h: 1 }, dims: { w: 400, h: 200 } });
    fs.writeFileSync(file, JSON.stringify(saved, null, 2));
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const mediaLine = async () => /<media [^>]*>/.exec((await ctx.cli.run(['read', root, tab, '--view'])).stdout)?.[0] ?? '';
    try {
      const page = await browser.load(url, { ready: textIn('Below the picture.'), ignore: [/\/favicon\.ico$/] });
      assert.match(await mediaLine(), /crop=/, 'the picture starts as a frame');
      assert.ok(await page.waitFor(`!!document.querySelector('iframe[name="open-artifacts-shell"]')?.contentDocument?.querySelector('.doc-media img')`, 10000), 'the picture shows');
      await clickInEditor(page, `document.querySelector('.doc-media')`);
      await clickInEditor(page, `document.querySelector('[data-image-bar] button[aria-label="Crop image"]')`);
      assert.ok(await page.waitFor(`!!document.querySelector('iframe[name="open-artifacts-shell"]')?.contentDocument?.querySelector('.doc-crop')`, 5000), 'crop mode opens');
      await page.press('Enter');
      let line = '';
      assert.ok(await until(async () => !(line = await mediaLine()).includes(`blob/${blob}`) && !/crop=/.test(line), 15000), `leaving crop mode cuts the framed picture: ${line}`);
      assert.match(line, /dims='\{&quot;w&quot;:200,&quot;h&quot;:200\}'/, 'the new file is the right half');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('Accept all says how many were accepted, and Undo says how many are back', T, async () => {
    const root = path.join(tmpDir('docs-all'), 'all');
    const source = path.join(tmpDir('docs-all-src'), 'all.md');
    fs.writeFileSync(source, '# Plan\n\nThe budget is $95k.\n\nWe meet on Monday.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    for (const [from, to] of [['$95k', '$90k'], ['Monday', 'Tuesday']]) {
      await ctx.cli.json(['update', root, JSON.stringify({ tab, suggest: true, ops: [{ op: 'replace', target: { kind: 'find', text: from }, source: { text: to } }] })]);
    }
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const notice = `document.querySelector('[data-suggest-notice]')?.textContent ?? ''`;
    const noticeSays = text => page.waitFor(`(${notice}).includes(${JSON.stringify(text)})`, 10000);
    let page;
    try {
      page = await browser.load(url, { ready: textIn('We meet on'), ignore: [/\/favicon\.ico$/] });
      await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Editing"]')`);
      await clickInEditor(page, `[...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent.trim() === 'Accept all 2')`);
      assert.ok(await noticeSays('2 suggestions accepted'), 'the notice counts the accepted suggestions');
      await clickInEditor(page, `[...document.querySelectorAll('[data-suggest-notice] button')].find(button => button.textContent.trim() === 'Undo')`);
      assert.ok(await noticeSays('2 suggestions are back'), 'Undo counts the suggestions back');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('the card the keyboard is on says when the agent changes its suggestion, and when the agent takes it back', T, async () => {
    const root = path.join(tmpDir('docs-focused-card'), 'focused');
    const source = path.join(tmpDir('docs-focused-card-src'), 'focused.md');
    fs.writeFileSync(source, '# Plan\n\nWe meet on Monday.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    const made = await ctx.cli.json(['update', root, JSON.stringify({ tab, suggest: true, ops: [{ op: 'replace', target: { kind: 'find', text: 'Monday' }, source: { text: 'Tuesday' } }] })]);
    const id = made.suggestId;
    assert.ok(id, 'no suggestion was made');
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const said = async text => (await page.evaluateAll(`[...document.querySelectorAll('[aria-live]')].some(e => e.textContent.includes(${JSON.stringify(text)}))`)).includes(true);
    let page;
    try {
      page = await browser.load(url, { ready: `document.querySelector('[data-suggest-card]')`, ignore: [/\/favicon\.ico$/] });
      await page.evaluateAll(`document.querySelector('[data-suggest-card]')?.focus()`);
      assert.ok(await page.waitFor(`document.activeElement?.matches?.('[data-suggest-card]')`, 5000), 'the card did not take the keyboard');
      await ctx.cli.json(['update', root, JSON.stringify({ tab, suggest: id, ops: [{ op: 'insert', target: { kind: 'find', text: 'We meet' }, side: 'before', source: { text: 'Then ' } }] })]);
      assert.ok(await page.waitFor(`document.querySelector('[data-testid="suggestion-changed-line"]')?.textContent === 'This suggestion has changed'`, 10000), 'the card does not say its suggestion changed');
      assert.ok(await until(() => said('This suggestion has changed'), 5000), 'the change was not announced');
      const listed = JSON.parse((await ctx.cli.run(['read', root, tab, '--suggestions'])).stdout);
      const asOf = (Array.isArray(listed) ? listed : listed.suggestions ?? []).find(one => one.id === id || one.suggestId === id)?.asOf;
      assert.ok(asOf, 'the suggestion has no asOf');
      await ctx.cli.json(['update', root, JSON.stringify({ tab, ops: [{ op: 'decide', suggestId: id, verdict: 'withdraw', asOf }] })]);
      assert.ok(await page.waitFor(`!document.querySelector('[data-suggest-card]')`, 10000), 'the card stays after the agent took it back');
      assert.ok(await until(() => said('The suggestion you were on is no longer pending'), 5000), 'losing the suggestion was not announced');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('with no room beside the text, a mark at each line with suggestions says how many and opens their card', T, async () => {
    const root = path.join(tmpDir('docs-line-marks'), 'marks');
    const source = path.join(tmpDir('docs-line-marks-src'), 'marks.md');
    fs.writeFileSync(source, '# Plan\n\nWe meet on Monday at noon.\n\nBring the notes.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    for (const [from, to] of [['Monday', 'Tuesday'], ['noon', 'one'], ['notes', 'slides']])
      await ctx.cli.json(['update', root, JSON.stringify({ tab, suggest: true, ops: [{ op: 'replace', target: { kind: 'find', text: from }, source: { text: to } }] })]);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch({ width: 640, height: 800 });
    const railMark = label => `[...document.querySelectorAll('[data-margin-marker] button')].find(button => button.getAttribute('aria-label') === ${JSON.stringify(label)})`;
    const mark = label => `[...document.querySelectorAll('[data-suggest-marker]')].find(button => button.getAttribute('aria-label') === ${JSON.stringify(label)})`;
    try {
      const page = await browser.load(url, { ready: textIn('Bring the'), ignore: [/\/favicon\.ico$/] });
      // Beside the comments' markers, a line of suggestions alone says how many.
      assert.ok(await page.waitFor(`${railMark('2 suggestions here')} && ${railMark('1 suggestion on this line')}`, 10000), 'the margin markers do not count the suggestions of their line');
      // With the comments hidden there is no margin: the lines get marks of their own.
      await clickInEditor(page, `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('Bring'))`);
      await page.press('c', { alt: true, shift: true });
      assert.ok(await page.waitFor(`${mark('2 suggestions here')} && ${mark('1 suggestion on this line')}`, 10000), 'the lines are not marked with their counts');
      await clickInEditor(page, mark('2 suggestions here'));
      assert.ok(await page.waitFor(`document.querySelector('[data-suggest-float] [data-suggest-card]')?.textContent.includes('Tuesday')`, 5000), 'the first suggestion of the line did not open');
      await clickInEditor(page, mark('2 suggestions here'));
      assert.ok(await page.waitFor(`document.querySelector('[data-suggest-float] [data-suggest-card]')?.textContent.includes('one')`, 5000), 'a second press did not open the next one on the line');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('a decision’s Undo goes once the person writes something else, and that is said', T, async () => {
    const root = path.join(tmpDir('docs-undo-gone'), 'undo');
    const source = path.join(tmpDir('docs-undo-gone-src'), 'undo.md');
    fs.writeFileSync(source, '# Plan\n\nWe meet on Monday.\n\nBring the notes.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    await ctx.cli.json(['update', root, JSON.stringify({ tab, suggest: true, ops: [{ op: 'replace', target: { kind: 'find', text: 'Monday' }, source: { text: 'Tuesday' } }] })]);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const undoButton = `[...document.querySelectorAll('[data-suggest-notice] button')].find(button => button.textContent.trim() === 'Undo')`;
    let page;
    const said = async text => (await page.evaluateAll(`[...document.querySelectorAll('[aria-live]')].some(e => e.textContent.includes(${JSON.stringify(text)}))`)).includes(true);
    try {
      page = await browser.load(url, { ready: `document.querySelector('[data-suggest-card]')`, ignore: [/\/favicon\.ico$/] });
      await clickInEditor(page, `document.querySelector('[data-suggest-card] button[aria-label^="Accept suggestion:"]')`);
      assert.ok(await page.waitFor(undoButton, 5000), 'the notice offers no Undo');
      await clickInEditor(page, `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('Bring'))`);
      await page.press('End');
      await page.type('!');
      assert.ok(await page.waitFor(`!(${undoButton})`, 5000), 'Undo stays after the person wrote something else');
      assert.ok(await until(() => said('Undo button gone for the accepted suggestions.'), 5000), 'the Undo going was not said');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  // Undo of an edit that took a suggestion's words out put them back with their suggestion marks; the doc turned the
  // whole step down (an exception on the page) and the editor kept showing a suggestion the doc did not have.
  it('an edit that took a suggestion out says so, and its undo brings the suggestion back, same id and who made it', T, async () => {
    const root = path.join(tmpDir('docs-took'), 'took');
    const source = path.join(tmpDir('docs-took-src'), 'took.md');
    fs.writeFileSync(source, '# Plan\n\nThe budget is firm.\n\nWe meet on Monday.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    await ctx.cli.json(['update', root, JSON.stringify({ tab, suggest: true, ops: [{ op: 'replace', target: { kind: 'find', text: 'Monday' }, source: { text: 'Tuesday' } }] })]);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const notice = `document.querySelector('[data-suggest-notice]')?.textContent ?? ''`;
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const meet = `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('We meet'))`;
    const onDisk = async () => (await ctx.cli.run(['export', root, '--tab', tab])).stdout;
    const first = JSON.parse((await ctx.cli.run(['read', root, tab, '--suggestions'])).stdout).suggestions[0];
    try {
      const page = await browser.load(url, { ready: `document.querySelector('[data-suggest-card]')`, ignore: [/\/favicon\.ico$/] });
      await clickInEditor(page, meet);
      await page.press('End');
      await page.press('Home', { shift: true });
      await new Promise(resolve => setTimeout(resolve, 300));
      await page.press('Backspace');
      assert.ok(await page.waitFor(`!document.querySelector('[data-suggest-card]')`, 5000), 'the suggestion is still there');
      assert.ok(await page.waitFor(`(${notice}).includes('Your edit also removed a pending suggestion. Undoing that edit brings it back.')`, 5000), `the edit does not say it took the suggestion: ${await page.evaluateAll(notice)}`);
      assert.ok(await until(async () => !(await onDisk()).includes('We meet'), 8000), 'the edit did not reach the disk');
      const made = JSON.parse((await ctx.cli.run(['read', root, tab, '--suggestions'])).stdout).suggestions;
      assert.deepEqual(made, []);
      await page.press('z', mod);
      assert.ok(await page.waitFor(`!!document.querySelector('[data-suggest-card]')`, 8000), 'the suggestion\u2019s card is not back');
      assert.ok(await until(async () => JSON.parse((await ctx.cli.run(['read', root, tab, '--suggestions'])).stdout).suggestions.length === 1, 8000), 'the suggestion is not back on the server');
      const back = JSON.parse((await ctx.cli.run(['read', root, tab, '--suggestions'])).stdout).suggestions[0];
      assert.equal(back.id, first.id);
      assert.equal(back.via, 'agent');
      assert.equal(back.at, first.at);
      assert.doesNotMatch((await page.evaluateAll(notice)).join(' '), /Undo restored the saved text/);
      // Redo takes the words out again, as the edit did.
      await page.press('z', { ...mod, shift: true });
      assert.ok(await until(async () => !(await onDisk()).includes('We meet'), 8000), `redo did not take the words out: ${await onDisk()}`);
      // And undo again brings it back again.
      await page.press('z', mod);
      assert.ok(await until(async () => JSON.parse((await ctx.cli.run(['read', root, tab, '--suggestions'])).stdout).suggestions[0]?.id === first.id, 8000), 'the second undo did not bring the suggestion back');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('a copy leaves out words a suggestion adds and keeps the words it crosses out; a cut and a drag leave suggested words where they are; a paste of a copy is checked against its suggestions', T, async () => {
    const root = path.join(tmpDir('docs-copy-standing'), 'copy');
    const source = path.join(tmpDir('docs-copy-standing-src'), 'copy.md');
    fs.writeFileSync(source, '# Plan\n\nWe meet on Monday.\n\nThe last line.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    await ctx.cli.json(['update', root, JSON.stringify({ tab, suggest: true, ops: [{ op: 'replace', target: { kind: 'find', text: 'Monday' }, source: { text: 'Tuesday' } }] })]);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const notice = `document.querySelector('[data-suggest-notice]')?.textContent ?? ''`;
    const onDisk = async () => (await ctx.cli.run(['export', root, '--tab', tab])).stdout;
    // Selects `what` (a paragraph, or the words a suggestion adds) and copies it; gives what reached the clipboard.
    const copy = what => page.evaluateAll(`(() => {
      const target = ${what};
      if (!target) return null;
      target.closest('[contenteditable]').focus();
      const range = document.createRange();
      range.selectNodeContents(target);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      return new Promise(resolve => setTimeout(() => {
        const data = new DataTransfer();
        const event = new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true });
        document.querySelector('.doc-text').dispatchEvent(event);
        resolve({ refused: event.defaultPrevented, text: data.getData('text/plain'), html: data.getData('text/html') });
      }, 300));
    })()`).then(all => all.find(Boolean));
    let page;
    try {
      page = await browser.load(url, { ready: `document.querySelectorAll('[data-suggest-card]').length === 1`, ignore: [/\/favicon\.ico$/] });
      const line = `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('We meet'))`;
      const whole = await copy(line);
      assert.equal(whole.text, 'We meet on Monday.');
      assert.doesNotMatch(whole.html, /Tuesday|doc-suggest|<s>|<del/);
      assert.ok(await page.waitFor(`(${notice}).includes('Some suggested text in what you copied was left out.')`, 5000), `no sentence: ${await page.evaluateAll(notice)}`);

      const added = await copy(`document.querySelector('.doc-text ins.doc-suggest')`);
      assert.equal(added.refused, true);
      assert.equal(added.text, '');
      assert.ok(await page.waitFor(`(${notice}).includes('Nothing was copied: what you selected can\\u2019t be copied until the suggestion is accepted.')`, 5000), `no sentence: ${await page.evaluateAll(notice)}`);

      // What was copied pastes as plain words: no strike-through, no suggestion.
      assert.ok((await page.evaluateAll(`(() => {
        const p = [...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'The last line.');
        if (!p) return null;
        p.closest('[contenteditable]').focus();
        const range = document.createRange();
        range.selectNodeContents(p);
        range.collapse(false);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        return new Promise(resolve => setTimeout(() => {
          const data = new DataTransfer();
          data.setData('text/html', ${JSON.stringify(whole.html)});
          data.setData('text/plain', ${JSON.stringify(whole.text)});
          document.querySelector('.doc-text').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
          resolve(true);
        }, 300));
      })()`)).includes(true), 'no place to paste');
      assert.ok(await until(async () => (await onDisk()).includes('The last line.We meet on Monday.'), 8000), `not pasted as it stands: ${await onDisk()}`);
      assert.doesNotMatch(await onDisk(), /~~Monday~~|The last line\.We meet on ~~|Tuesday\.\n\nThe last/);

      const lineText = `(${line})?.textContent ?? null`;
      const select = (what, collapse = false) => page.evaluateAll(`(() => {
        const target = ${what};
        if (!target) return null;
        target.closest('[contenteditable]').focus();
        const range = document.createRange();
        range.selectNodeContents(target);
        if (${collapse}) range.collapse(false);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        return true;
      })()`).then(all => all.includes(true));
      const send = (type, html, plain) => page.evaluateAll(`new Promise(resolve => setTimeout(() => {
        if (!document.querySelector('.doc-text')) return resolve(null);
        const data = new DataTransfer();
        if (${JSON.stringify(html)}) data.setData('text/html', ${JSON.stringify(html)});
        if (${JSON.stringify(plain)}) data.setData('text/plain', ${JSON.stringify(plain)});
        const event = new ClipboardEvent(${JSON.stringify(type)}, { clipboardData: data, bubbles: true, cancelable: true });
        document.querySelector('.doc-text')?.dispatchEvent(event);
        resolve({ text: data.getData('text/plain') });
      }, 300))`).then(all => all.find(Boolean));

      // Pasting the copy back over the suggestion it held: refused.
      assert.ok(await select(line));
      await send('paste', whole.html, whole.text);
      assert.ok(await page.waitFor(`(${notice}).includes('the place you pasted into holds a pending suggestion')`, 5000), `no sentence: ${await page.evaluateAll(notice)}`);
      assert.equal(await inEditor(page, lineText), 'We meet on MondayTuesday.');

      // Dragging the line to the end of the last one: the unsuggested words move, the suggested ones stay.
      const last = `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('The last line.'))`;
      assert.ok(await select(line));
      await new Promise(resolve => setTimeout(resolve, 300));
      // The editor's own drag and drop, from the selected line to the end of the last one.
      assert.ok((await page.evaluateAll(`new Promise(resolve => setTimeout(() => {
        const from = ${line};
        const to = ${last};
        if (!from || !to) return resolve(null);
        const box = to.getBoundingClientRect();
        const data = new DataTransfer();
        const at = { bubbles: true, cancelable: true, dataTransfer: data };
        from.firstChild.parentNode.dispatchEvent(new DragEvent('dragstart', { ...at, clientX: from.getBoundingClientRect().x + 5, clientY: from.getBoundingClientRect().y + 5 }));
        setTimeout(() => {
          to.dispatchEvent(new DragEvent('dragover', { ...at, clientX: box.right - 2, clientY: box.y + box.height / 2 }));
          to.dispatchEvent(new DragEvent('drop', { ...at, clientX: box.right - 2, clientY: box.y + box.height / 2 }));
          resolve(true);
        }, 100);
      }, 300))`)).includes(true), 'nothing to drag');
      assert.ok(await page.waitFor(`(${notice}).includes('Some suggested text in what you dragged stayed where it was; the rest moved.')`, 5000), `no sentence: ${await page.evaluateAll(notice)}`);
      assert.equal(await inEditor(page, `[...document.querySelectorAll('.doc-text p')].map(p => p.textContent).find(t => t.includes('Tuesday')) ?? null`), 'MondayTuesday');
      assert.ok(await until(async () => (await onDisk()).includes('The last line.We meet on Monday.We meet on .'), 8000), `the words did not move: ${await onDisk()}`);

      // Cutting from the suggested words to the end: the clipboard gets what a copy would, and only the words outside
      // the suggestion go from the page.
      assert.ok((await page.evaluateAll(`(() => {
        const held = [...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'MondayTuesday');
        const end = ${last};
        if (!held || !end) return null;
        held.closest('[contenteditable]').focus();
        const range = document.createRange();
        range.setStart(held, 0);
        range.setEnd(end, end.childNodes.length);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        return true;
      })()`)).includes(true));
      const cut = await send('cut', '', '');
      assert.match(cut.text, /^Monday\s+The last line\.We meet on Monday\.We meet on \.$/);
      assert.ok(await page.waitFor(`(${notice}).includes('Some suggested text in what you cut stayed where it was.')`, 5000), `no sentence: ${await page.evaluateAll(notice)}`);
      assert.ok(await page.waitFor(`[...document.querySelectorAll('.doc-text p')].some(p => p.textContent === 'MondayTuesday')`, 5000), 'the suggested words did not stay');
      assert.ok(await until(async () => !(await onDisk()).includes('The last line'), 8000), `the cut words are still saved: ${await onDisk()}`);

      // A copy of the suggested line: the crossed-out word, on its own.
      assert.ok(await select(`[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'MondayTuesday')`));
      assert.equal((await send('copy', '', '')).text, 'Monday');

      // Once the suggestion the cut words were part of is taken back, pasting them is refused.
      const listed = JSON.parse((await ctx.cli.run(['read', root, tab, '--suggestions'])).stdout);
      const open = (Array.isArray(listed) ? listed : listed.suggestions ?? [])[0];
      await ctx.cli.json(['update', root, JSON.stringify({ tab, ops: [{ op: 'decide', suggestId: open.id ?? open.suggestId, verdict: 'withdraw', asOf: open.asOf }] })]);
      assert.ok(await page.waitFor(`!document.querySelector('.doc-text ins.doc-suggest')`, 10000), 'the suggestion is still on the page');
      assert.ok(await page.waitFor(`[...document.querySelectorAll('.doc-text p')].some(p => p.textContent === 'Monday')`, 10000), 'the crossed-out word did not come back');
      assert.ok(await select(`[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'Monday')`, true));
      await send('paste', '', cut.text);
      assert.ok(await page.waitFor(`(${notice}).includes('a suggestion in what you copied has changed since you copied it')`, 5000), `no sentence: ${await page.evaluateAll(notice)}`);
      // The word copied while it was crossed out is refused too; copied again now, it pastes.
      const shown = `[...document.querySelectorAll('.doc-text p')].map(p => p.textContent)`;
      assert.ok(await select(`[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'Monday')`, true));
      await send('paste', '', 'Monday');
      await new Promise(resolve => setTimeout(resolve, 500));
      assert.ok(!(await inEditor(page, shown)).includes('MondayMonday'), 'the word copied while crossed out was pasted');
      assert.ok(await select(`[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'Monday')`));
      assert.equal((await send('copy', '', '')).text, 'Monday');
      assert.ok(await select(`[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'Monday')`, true));
      await send('paste', '', 'Monday');
      assert.ok(await page.waitFor(`[...document.querySelectorAll('.doc-text p')].some(p => p.textContent === 'MondayMonday')`, 5000), `the copy made again did not paste: ${JSON.stringify(await inEditor(page, shown))}`);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('a paste over a suggestion says so and its undo brings the suggestion back; an undo that can\u2019t bring one back says it left it out', T, async () => {
    const root = path.join(tmpDir('docs-paste-took'), 'took');
    const source = path.join(tmpDir('docs-paste-took-src'), 'took.md');
    fs.writeFileSync(source, '# Plan\n\nThe budget is firm.\n\nWe meet on Monday.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    await ctx.cli.json(['update', root, JSON.stringify({ tab, suggest: true, ops: [{ op: 'replace', target: { kind: 'find', text: 'Monday' }, source: { text: 'Tuesday' } }] })]);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const notice = `document.querySelector('[data-suggest-notice]')?.textContent ?? ''`;
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const line = start => `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('${start}'))`;
    const onDisk = async () => (await ctx.cli.run(['export', root, '--tab', tab])).stdout;
    const suggestions = async () => JSON.parse((await ctx.cli.run(['read', root, tab, '--suggestions'])).stdout).suggestions;
    const first = (await suggestions())[0];
    const cards = `document.querySelectorAll('[data-suggest-card]').length`;
    try {
      const page = await browser.load(url, { ready: `document.querySelectorAll('[data-suggest-card]').length === 1`, ignore: [/\/favicon\.ico$/] });
      // A suggested format, made in Suggesting: an edit that takes it out isn't one its undo can bring back.
      const item = word => `[...document.querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.trim().startsWith(${JSON.stringify(word)}))`;
      await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Editing"]')`);
      await clickInEditor(page, item('Suggesting'));
      assert.ok((await page.evaluateAll(`(() => {
        const p = ${line('The budget')};
        const text = p && document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode();
        if (!text) return null;
        p.closest('[contenteditable]').focus();
        getSelection().setBaseAndExtent(text, text.data.indexOf('firm'), text, text.data.indexOf('firm') + 4);
        return true;
      })()`)).includes(true), 'could not select firm');
      await new Promise(resolve => setTimeout(resolve, 300));
      await page.press('b', mod);
      assert.ok(await page.waitFor(`${cards} === 2`, 8000), 'the bold did not become a suggestion');
      await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Suggesting"]')`);
      await clickInEditor(page, item('Editing'));
      await clickInEditor(page, line('We meet'));
      await page.press('End');
      await page.press('Home', { shift: true });
      await new Promise(resolve => setTimeout(resolve, 300));
      assert.ok((await page.evaluateAll(`(() => {
        const editor = document.querySelector('.doc-text');
        if (!editor) return null;
        const data = new DataTransfer();
        data.setData('text/plain', 'Later.');
        editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
        return true;
      })()`)).includes(true), 'no editor to paste into');
      assert.ok(await page.waitFor(`(${notice}).includes('Your paste replaced a pending suggestion. Undo to bring it back.')`, 5000), 'the paste does not say it took the suggestion');
      assert.ok(await until(async () => (await onDisk()).includes('Later.') && !(await onDisk()).includes('We meet'), 8000), `the paste did not reach the disk: ${await onDisk()}`);
      await page.press('z', mod);
      assert.ok(await until(async () => (await suggestions()).some(each => each.id === first.id), 8000), 'the undo did not bring the suggestion back');
      const back = (await suggestions()).find(each => each.id === first.id);
      assert.equal(back.via, 'agent');
      assert.equal(back.at, first.at);
      assert.ok(await page.waitFor(`${cards} === 2`, 8000), 'the card is not back');
      assert.ok(await until(async () => (await suggestions()).length === 2, 8000), 'the format suggestion did not reach the server');
      // Taking out the suggested bold with its words: the edit promises nothing, and its undo says what it left out.
      assert.ok((await page.evaluateAll(`(() => {
        const p = ${line('The budget')};
        if (!p) return null;
        p.closest('[contenteditable]').focus();
        getSelection().setBaseAndExtent(p, 0, p, p.childNodes.length);
        return true;
      })()`)).includes(true), 'could not select the line');
      await new Promise(resolve => setTimeout(resolve, 300));
      await page.press('Backspace');
      assert.ok(await until(async () => (await suggestions()).length === 1 && !(await onDisk()).includes('budget'), 8000), 'the edit did not take the format suggestion out');
      await page.press('z', mod);
      assert.ok(await page.waitFor(`(${notice}).includes('Undo restored the saved text, but not the suggested text.')`, 5000), `the undo does not say it left the suggestion out: ${await page.evaluateAll(notice)}`);
      assert.ok(await until(async () => (await onDisk()).includes('The budget is firm.'), 8000), `the saved words are not back: ${await onDisk()}`);
      assert.equal((await suggestions()).length, 1);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('undo and redo in Editing keep a suggestion that is still open: words typed into it, words cut from it, a word cut beside a joined line', T, async () => {
    const root = path.join(tmpDir('docs-keep'), 'keep');
    const source = path.join(tmpDir('docs-keep-src'), 'keep.md');
    fs.writeFileSync(source, '# Plan\n\nThe budget is firm.\n\nWe meet on Monday.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    await ctx.cli.json(['update', root, JSON.stringify({ tab, suggest: true, ops: [{ op: 'replace', target: { kind: 'find', text: 'Monday' }, source: { text: 'Tuesday' } }] })]);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const onDisk = async () => (await ctx.cli.run(['export', root, '--tab', tab])).stdout;
    // What the agent reads: the suggestion's words are inside its tags.
    const suggested = async () => (await ctx.cli.run(['read', root, tab])).stdout;
    const added = `document.querySelector('.doc-text ins[data-suggest-id]')`;
    /** Puts the caret `at` characters into the words the suggestion adds, and selects `length` of them. */
    const caretInAdded = (at, length = 0) => page.evaluateAll(`(() => {
      const ins = ${added};
      const text = ins && document.createTreeWalker(ins, NodeFilter.SHOW_TEXT).nextNode();
      if (!text) return null;
      ins.closest('[contenteditable]').focus();
      const range = document.createRange();
      range.setStart(text, ${at});
      range.setEnd(text, ${at} + ${length});
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      return true;
    })()`);
    let page;
    try {
      page = await browser.load(url, { ready: `document.querySelector('[data-suggest-card]')`, ignore: [/\/favicon\.ico$/] });
      // A letter typed into the added words joins the suggestion; undo and redo take it out and put it back.
      assert.ok((await caretInAdded(4)).includes(true), 'no caret in the added words');
      await new Promise(resolve => setTimeout(resolve, 300));
      await page.type('x');
      assert.ok(await until(async () => (await suggested()).includes('Tuesxday'), 8000), `the letter did not join the suggestion: ${await suggested()}`);
      await page.press('z', mod);
      assert.ok(await until(async () => (await suggested()).includes('Tuesday') && !(await suggested()).includes('Tuesxday'), 8000), `undo did not take the letter out: ${await suggested()}`);
      await page.press('z', { ...mod, shift: true });
      assert.ok(await until(async () => (await suggested()).includes('Tuesxday'), 8000), `redo did not put the letter back: ${await suggested()}`);
      // Some of the added words cut and put back by undo: the suggestion is still open, so they join it again.
      assert.ok((await caretInAdded(5, 3)).includes(true), 'could not select some added words');
      await new Promise(resolve => setTimeout(resolve, 300));
      await page.press('Backspace');
      assert.ok(await until(async () => (await suggested()).includes('Tuesx') && !(await suggested()).includes('Tuesxday'), 8000), `the cut did not land: ${await suggested()}`);
      await page.press('z', mod);
      assert.ok(await until(async () => (await suggested()).includes('Tuesxday'), 8000), `undo did not put the cut words back into the suggestion: ${await suggested()}`);
      assert.ok(await page.waitFor(`!!document.querySelector('[data-suggest-card]')`, 3000), 'the card went');
      assert.match(await onDisk(), /We meet on/);

      // A line break suggested in Suggesting; back in Editing, a word cut from the new line and put back by undo
      // leaves the suggested break as it was.
      const item = word => `[...document.querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.trim().startsWith(${JSON.stringify(word)}))`;
      await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Editing"]')`);
      await clickInEditor(page, item('Suggesting'));
      assert.ok((await page.evaluateAll(`(() => {
        const p = [...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('The budget'));
        const text = p && document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode();
        if (!text) return null;
        p.closest('[contenteditable]').focus();
        getSelection().collapse(text, 'The budget'.length);
        return true;
      })()`)).includes(true), 'no caret after The budget');
      await new Promise(resolve => setTimeout(resolve, 300));
      await page.press('Enter');
      assert.ok(await page.waitFor(`document.querySelectorAll('[data-suggest-card]').length === 2`, 8000), 'the break did not become a suggestion');
      await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Suggesting"]')`);
      await clickInEditor(page, item('Editing'));
      assert.ok((await page.evaluateAll(`(() => {
        const p = [...document.querySelectorAll('.doc-text p')].find(p => p.textContent.includes('is firm'));
        const walker = p && document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        for (let node = walker?.nextNode(); node; node = walker.nextNode()) {
          const at = node.data.indexOf('firm');
          if (at < 0) continue;
          p.closest('[contenteditable]').focus();
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + 4);
          getSelection().removeAllRanges();
          getSelection().addRange(range);
          return true;
        }
        return null;
      })()`)).includes(true), 'could not select firm');
      await new Promise(resolve => setTimeout(resolve, 300));
      await page.press('Backspace');
      assert.ok(await until(async () => !(await onDisk()).includes('firm'), 8000), 'the cut did not land');
      await page.press('z', mod);
      assert.ok(await until(async () => (await onDisk()).includes('firm'), 8000), 'undo did not put the word back');
      await new Promise(resolve => setTimeout(resolve, 1000));
      assert.equal(await page.evaluateAll(`document.querySelectorAll('[data-suggest-card]').length`).then(all => Math.max(...all.filter(n => typeof n === 'number'))), 2, 'the suggested break went from the page');
      assert.equal(JSON.parse((await ctx.cli.run(['read', root, tab, '--suggestions'])).stdout).suggestions.length, 2, 'the suggested break went from the doc');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('with suggestions of different people, Accept suggestions asks whose: yours, or everyone’s', T, async () => {
    const root = path.join(tmpDir('docs-whose'), 'whose');
    const source = path.join(tmpDir('docs-whose-src'), 'whose.md');
    fs.writeFileSync(source, '# Plan\n\nThe budget is $95k.\n\nWe meet on Monday.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    await ctx.cli.json(['update', root, JSON.stringify({ tab, suggest: true, ops: [{ op: 'replace', target: { kind: 'find', text: 'Monday' }, source: { text: 'Tuesday' } }] })]);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const item = word => `[...document.querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.trim().startsWith(${JSON.stringify(word)}))`;
    try {
      const page = await browser.load(url, { ready: textIn('We meet on'), ignore: [/\/favicon\.ico$/] });
      await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Editing"]')`);
      await clickInEditor(page, item('Suggesting'));
      await clickInEditor(page, `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('The budget'))`);
      await page.press('End');
      await page.type(' Firm.');
      assert.ok(await page.waitFor(`document.querySelectorAll('[data-suggest-card]').length === 2`, 10000), 'the typed words did not become a second suggestion');
      // The words of one of the two selected: the menu offers them on their own. A busy page can still move the
      // caret just after (a card coming into view), so the words are selected again until the selection holds.
      const selectFirm = () => page.evaluateAll(`(() => {
        const p = [...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('The budget'));
        const walker = p && document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        for (let node = walker?.nextNode(); node; node = walker.nextNode()) {
          const at = node.data.indexOf('Firm');
          if (at < 0) continue;
          p.closest('[contenteditable]').focus();
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + 4);
          getSelection().removeAllRanges();
          getSelection().addRange(range);
          return true;
        }
        return null;
      })()`);
      assert.ok(
        await until(async () => {
          if (!(await selectFirm()).includes(true)) return false;
          await new Promise(resolve => setTimeout(resolve, 300));
          return (await page.evaluateAll(`String(document.getSelection())`)).includes('Firm');
        }, 8000),
        'could not select the typed words',
      );
      await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Suggesting"]')`);
      assert.ok(await page.waitFor(item('Accept suggestions'), 5000), 'the menu does not ask whose');
      await clickInEditor(page, item('Accept suggestions'));
      assert.ok(await page.waitFor(`${item('In your selection')}?.textContent.includes('1')`, 5000), 'the selection is not offered');
      await page.press('Escape');
      await page.press('Escape');
      await clickInEditor(page, `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('We meet'))`);
      await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Suggesting"]')`);
      assert.ok(await page.waitFor(item('Accept suggestions'), 5000), 'the menu does not ask whose');
      await clickInEditor(page, item('Accept suggestions'));
      assert.ok(await page.waitFor(`${item('Yours')}?.textContent.includes('1') && ${item('Everyone’s')}?.textContent.includes('2')`, 5000), 'the choices are not Yours 1 and Everyone’s 2');
      // The choice the menu is on lights up its suggestions in the text.
      await page.evaluateAll(`${item('Yours')}?.focus()`);
      assert.ok(await page.waitFor(`[...document.querySelectorAll('.doc-text .doc-suggest-focused')].map(node => node.textContent).join('').includes('Firm') && ![...document.querySelectorAll('.doc-text .doc-suggest-focused')].some(node => node.textContent.includes('Tuesday'))`, 5000), 'Yours does not light up only your suggestion');
      // Closed with the choice still under the keyboard, the menu leaves nothing lit.
      await page.press('Escape');
      await page.press('Escape');
      assert.ok(await page.waitFor(`![...document.querySelectorAll('.doc-text .doc-suggest-focused')].some(node => node.textContent.includes('Firm'))`, 5000), 'closing the menu leaves your suggestion lit');
      await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Suggesting"]')`);
      assert.ok(await page.waitFor(item('Accept suggestions'), 5000), 'the menu does not ask whose');
      await clickInEditor(page, item('Accept suggestions'));
      assert.ok(await page.waitFor(item('Yours'), 5000), 'the choices are not offered again');
      await clickInEditor(page, item('Yours'));
      assert.ok(await page.waitFor(`document.querySelectorAll('[data-suggest-card]').length === 1 && document.querySelector('.doc-text')?.textContent.includes('Firm.')`, 10000), 'your suggestion was not accepted alone');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('in Suggesting, Quote on a line suggests the quote: its card says Make quote, and accepting it puts the line in a quote', T, async () => {
    const root = path.join(tmpDir('docs-shape'), 'shape');
    const source = path.join(tmpDir('docs-shape-src'), 'shape.md');
    fs.writeFileSync(source, '# Plan\n\nThe budget is firm.\n\nWe meet on Monday.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const item = word => `[...document.querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.trim().startsWith(${JSON.stringify(word)}))`;
    const onDisk = async () => (await ctx.cli.run(['export', root, '--tab', tab])).stdout;
    try {
      const page = await browser.load(url, { ready: textIn('We meet on'), ignore: [/\/favicon\.ico$/] });
      await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Editing"]')`);
      await clickInEditor(page, item('Suggesting'));
      assert.ok((await page.evaluateAll(`(() => {
        const p = [...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('The budget'));
        const text = p && document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode();
        if (!text) return null;
        p.closest('[contenteditable]').focus();
        getSelection().collapse(text, 3);
        return true;
      })()`)).includes(true), 'no caret in The budget');
      await new Promise(resolve => setTimeout(resolve, 300));
      await page.press('b', { ...mod, shift: true });
      assert.ok(await page.waitFor(`document.querySelector('[data-suggest-card]')?.textContent.includes('Make quote')`, 10000), 'the quote did not become a suggestion');
      assert.ok(await page.waitFor(`document.querySelector('.doc-text blockquote[data-suggest-op="wrap"]')?.textContent === 'The budget is firm.'`, 3000), `the page does not show the suggested quote round the line: ${await page.evaluateAll(`document.querySelector('.doc-text blockquote')?.outerHTML`)}`);
      // Until it is accepted, the export keeps the line as it was.
      assert.doesNotMatch(await onDisk(), /> The budget/);
      await clickInEditor(page, `document.querySelector('[data-suggest-card] button[aria-label^="Accept suggestion:"]')`);
      assert.ok(await until(async () => /> The budget is firm\./.test(await onDisk()), 8000), `the accepted quote is not on disk: ${await onDisk()}`);
      assert.ok(await page.waitFor(`!document.querySelector('[data-suggest-card]') && !!document.querySelector('.doc-text blockquote') && !document.querySelector('.doc-text [data-suggest-op]')`, 5000), 'the page does not show a plain quote');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('in Suggesting, a picture chosen from Media goes in as your suggestion, with no upload box left behind', T, async () => {
    const root = path.join(tmpDir('docs-upload-suggest'), 'upload');
    const source = path.join(tmpDir('docs-upload-suggest-src'), 'upload.md');
    fs.writeFileSync(source, '# Plan\n\nThe budget is firm.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const item = word => `[...document.querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.trim().startsWith(${JSON.stringify(word)}))`;
    const onDisk = async () => (await ctx.cli.run(['export', root, '--tab', tab])).stdout;
    const bytes = png([30, 30, 200], { width: 40, height: 20 }).toString('base64');
    try {
      const page = await browser.load(url, { ready: textIn('The budget'), ignore: [/\/favicon\.ico$/] });
      await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Editing"]')`);
      await clickInEditor(page, item('Suggesting'));
      assert.ok((await page.evaluateAll(`(() => {
        const p = [...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('The budget'));
        const text = p && document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode();
        if (!text) return null;
        p.closest('[contenteditable]').focus();
        getSelection().collapse(text, text.length);
        return true;
      })()`)).includes(true), 'no caret after The budget');
      // The system's file picker answers with one picture.
      await page.evaluateAll(`(() => {
        HTMLInputElement.prototype.click = function () {
          if (this.type !== 'file') return;
          const files = new DataTransfer();
          files.items.add(new File([Uint8Array.from(atob(${JSON.stringify(bytes)}), c => c.charCodeAt(0))], 'blue.png', { type: 'image/png' }));
          this.files = files.files;
          this.dispatchEvent(new Event('change'));
        };
        return true;
      })()`);
      await new Promise(resolve => setTimeout(resolve, 300));
      await clickInEditor(page, `document.querySelector('[data-testid="doc-foot-media"]')`);
      assert.ok(await page.waitFor(item('Image'), 5000), 'Media offers no Image row');
      await clickInEditor(page, item('Image'));
      assert.ok(await page.waitFor(`document.querySelector('[data-suggest-card]')?.textContent.includes('Add an image')`, 15000), `the picture did not become a suggestion: ${await page.evaluateAll(`document.querySelector('[data-suggest-card]')?.textContent ?? document.querySelector('[role="status"]')?.textContent`)}`);
      assert.ok(await page.waitFor(`!document.querySelector('.doc-image-pending') && !!document.querySelector('.doc-text .doc-media')`, 5000), 'the upload box stays on the page');
      // Until it is accepted, the export has no picture.
      assert.doesNotMatch(await onDisk(), /!\[/);
      await clickInEditor(page, `document.querySelector('[data-suggest-card] button[aria-label^="Accept suggestion:"]')`);
      assert.ok(await until(async () => /!\[[^\]]*\]\(/.test(await onDisk()), 8000), `the accepted picture is not on disk: ${await onDisk()}`);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('in Suggesting, Heading 2 waits on a card as a setting, and Delete code block in the block\u2019s menu proposes the block goes', T, async () => {
    const root = path.join(tmpDir('docs-suggest-blocks'), 'blocks');
    const source = path.join(tmpDir('docs-suggest-blocks-src'), 'blocks.md');
    fs.writeFileSync(source, '# Plan\n\nThe budget is firm.\n\n```js\nconst total = 1;\n```\n\nAfter the code.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const item = word => `[...document.querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.trim().startsWith(${JSON.stringify(word)}))`;
    const card = `document.querySelector('[data-suggest-card]')`;
    const onDisk = async () => (await ctx.cli.run(['export', root, '--tab', tab])).stdout;
    try {
      const page = await browser.load(url, { ready: textIn('The budget'), ignore: [/\/favicon\.ico$/] });
      await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Editing"]')`);
      await clickInEditor(page, item('Suggesting'));
      assert.ok((await page.evaluateAll(`(() => {
        const p = [...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('The budget'));
        const text = p && document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode();
        if (!text) return null;
        p.closest('[contenteditable]').focus();
        getSelection().setBaseAndExtent(text, 4, text, 10);
        return true;
      })()`)).includes(true), 'could not select budget');
      // The selection toolbar's text style menu.
      assert.ok(await page.waitFor(`document.querySelector('[data-testid="selbar-style"]')`, 5000), 'no style button on the selection toolbar');
      await clickInEditor(page, `document.querySelector('[data-testid="selbar-style"]')`);
      assert.ok(await page.waitFor(item('Heading 2'), 5000), 'the style menu has no Heading 2');
      await clickInEditor(page, item('Heading 2'));
      assert.ok(await page.waitFor(`${card}?.textContent.includes('Normal text') && ${card}?.textContent.includes('Heading 2')`, 8000), `no setting card: ${await page.evaluateAll(`${card}?.textContent ?? document.querySelector('[role="status"]')?.textContent`)}`);
      assert.ok(await page.evaluateAll(`!![...document.querySelectorAll('.doc-text p[data-suggest-op^="set:"]')].find(p => p.textContent.startsWith('The budget'))`), 'the line is not marked as holding a setting');
      assert.doesNotMatch(await onDisk(), /## The budget/);
      await clickInEditor(page, `${card}.querySelector('button[aria-label^="Accept suggestion:"]')`);
      assert.ok(await until(async () => /## The budget is firm\./.test(await onDisk()), 8000), `the heading is not on disk: ${await onDisk()}`);
      // The code block's More actions menu: in Suggesting, Delete code block strikes it until accepted.
      await page.evaluateAll(`(() => { document.querySelector('.code-block')?.scrollIntoView({ block: 'center' }); return true; })()`);
      await clickInEditor(page, `document.querySelector('.code-block .code-block-bar button[aria-label="More actions"]')`);
      assert.ok(await page.waitFor(item('Delete code block'), 5000), 'More actions offers no Delete code block');
      await clickInEditor(page, item('Delete code block'));
      assert.ok(await page.waitFor(`document.querySelector('.code-block')?.getAttribute('data-suggest-op') === 'del'`, 8000), `the code block is not struck: ${await page.evaluateAll(`document.querySelector('[role="status"]')?.textContent ?? ''`)}`);
      assert.match(await onDisk(), /const total = 1;/);
      await clickInEditor(page, `${card}.querySelector('button[aria-label^="Accept suggestion:"]')`);
      assert.ok(await until(async () => !/const total/.test(await onDisk()), 8000), `the code block is still on disk: ${await onDisk()}`);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('in Suggesting, Insert row below and Delete column from the grips wait on cards as Add row and Delete column', T, async () => {
    const root = path.join(tmpDir('docs-suggest-rows'), 'rows');
    const source = path.join(tmpDir('docs-suggest-rows-src'), 'rows.md');
    fs.writeFileSync(source, '# Plan\n\nAbove the table.\n\n| Item | Cost |\n| --- | --- |\n| Pens | 4 |\n| Ink | 9 |\n\nBelow the table.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const item = word => `[...document.querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.trim().startsWith(${JSON.stringify(word)}))`;
    const cell = text => `[...document.querySelectorAll('.doc-text td p, .doc-text th p')].find(p => p.textContent === ${JSON.stringify(text)})`;
    const grip = kind => `document.querySelector('[data-table-grip][data-kind=${kind}]')`;
    const card = `document.querySelector('[data-suggest-card]')`;
    const onDisk = async () => (await ctx.cli.run(['export', root, '--tab', tab])).stdout;
    try {
      const page = await browser.load(url, { ready: textIn('Above the table.'), settle: 1500, ignore: [/\/favicon\.ico$/] });
      await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Editing"]')`);
      await clickInEditor(page, item('Suggesting'));
      await clickInEditor(page, cell('Pens'));
      await page.hover(...await page.evaluate(placeOf(cell('Pens'))));
      assert.ok(await page.waitFor(grip('row'), 5000), 'no row grip');
      await clickInEditor(page, grip('row'));
      assert.ok(await page.waitFor(item('Insert row below'), 5000), 'the row menu has no Insert row below');
      await clickInEditor(page, item('Insert row below'));
      assert.ok(await page.waitFor(`${card}?.textContent.includes('Add row')`, 8000), `no Add row card: ${await page.evaluateAll(`${card}?.textContent ?? document.querySelector('[data-suggest-notice]')?.textContent`)}`);
      assert.equal((await onDisk()).match(/^\|/gm)?.length, 4, 'the row is on disk before it is accepted');
      await clickInEditor(page, `${card}.querySelector('button[aria-label^="Accept suggestion:"]')`);
      assert.ok(await until(async () => (await onDisk()).match(/^\|/gm)?.length === 5, 8000), `the accepted row is not on disk: ${await onDisk()}`);
      await page.hover(...await page.evaluate(placeOf(cell('9'))));
      assert.ok(await page.waitFor(grip('col'), 5000), 'no column grip');
      await clickInEditor(page, grip('col'));
      assert.ok(await page.waitFor(item('Delete column'), 5000), 'the column menu has no Delete column');
      await clickInEditor(page, item('Delete column'));
      assert.ok(await page.waitFor(`${card}?.textContent.includes('Delete column')`, 8000), `no Delete column card: ${await page.evaluateAll(`${card}?.textContent ?? document.querySelector('[data-suggest-notice]')?.textContent`)}`);
      assert.match(await onDisk(), /Cost/);
      await clickInEditor(page, `${card}.querySelector('button[aria-label^="Accept suggestion:"]')`);
      assert.ok(await until(async () => !/Cost/.test(await onDisk()), 8000), `the column is still on disk: ${await onDisk()}`);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('undo of an inserted column the agent then wrote in leaves the column and says why', T, async () => {
    const root = path.join(tmpDir('docs-undo-col'), 'undo-col');
    const source = path.join(tmpDir('docs-undo-col-src'), 'undo-col.md');
    fs.writeFileSync(source, '# Plan\n\nAbove the table.\n\n| Item | Cost |\n| --- | --- |\n| Pens | 4 |\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const item = word => `[...document.querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.trim().startsWith(${JSON.stringify(word)}))`;
    const cell = text => `[...document.querySelectorAll('.doc-text td p, .doc-text th p')].find(p => p.textContent === ${JSON.stringify(text)})`;
    const grip = kind => `document.querySelector('[data-table-grip][data-kind=${kind}]')`;
    const onDisk = async () => (await ctx.cli.run(['export', root, '--tab', tab])).stdout;
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    try {
      const page = await browser.load(url, { ready: textIn('Above the table.'), settle: 1500, ignore: [/\/favicon\.ico$/] });
      await clickInEditor(page, cell('Pens'));
      await page.hover(...await page.evaluate(placeOf(cell('Pens'))));
      assert.ok(await page.waitFor(grip('col'), 5000), 'no column grip');
      await clickInEditor(page, grip('col'));
      assert.ok(await page.waitFor(item('Insert column right'), 5000), 'the column menu has no Insert column right');
      await clickInEditor(page, item('Insert column right'));
      assert.ok(await until(async () => (await onDisk()).includes('| Pens |  | 4 |'), 8000), `the new column is not on disk: ${await onDisk()}`);
      const empty = [...(await ctx.cli.run(['read', root, tab, '--view'])).stdout.matchAll(/<paragraph id='([^']+)'[^>]*(?:\/>|><\/paragraph>)/g)].map(match => match[1]);
      assert.ok(empty.length, 'no empty cell in the new column');
      await ctx.cli.json(['update', root, JSON.stringify({ tab, ops: [{ op: 'insert', target: { kind: 'blocks', ids: [empty.at(-1)] }, side: 'end', source: { text: 'theirs' } }] })]);
      assert.ok(await page.waitFor(`!!${cell('theirs')}`, 8000), 'the agent\u2019s words did not reach the page');
      await clickInEditor(page, cell('Pens'));
      await page.press('z', mod);
      assert.ok(await page.waitFor(`document.querySelector('[data-suggest-notice]')?.textContent.includes('Your undo left the new table column in place')`, 8000), `no sentence: ${await page.evaluateAll(`document.querySelector('[data-suggest-notice]')?.textContent`)}`);
      await sleep(1500);
      assert.match(await onDisk(), /\| Pens \| theirs \| 4 \|/);
      // Redo after it adds no second column.
      await page.press('z', { ...mod, shift: true });
      await sleep(1500);
      assert.match(await onDisk(), /^\| Pens \| theirs \| 4 \|$/m);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  describe('table suggestions and the table menus', () => {
    const ROW = (a, b) => ({ type: 'tableRow', content: [a, b].map(text => ({ type: 'cell', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })) });
    const item = word => `[...document.querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.trim().startsWith(${JSON.stringify(word)}))`;
    const cell = text => `[...document.querySelectorAll('.doc-text td p, .doc-text th p')].find(p => p.textContent === ${JSON.stringify(text)})`;
    const notice = `document.querySelector('[data-suggest-notice]')?.textContent ?? ''`;
    const clickCellItem = async (page, label) => {
      assert.ok(await page.waitFor(`!!${item(label)}`, 5000), `the cell menu has no ${label}`);
      // For a selection further down the page, the bottom of the cell menu scrolls.
      await page.evaluateAll(`${item(label)}?.scrollIntoView({ block: 'nearest' })`);
      await clickInEditor(page, item(label));
    };
    const start = async (name, markdown) => {
      const root = path.join(tmpDir(`docs-${name}`), name);
      const source = path.join(tmpDir(`docs-${name}-src`), `${name}.md`);
      fs.writeFileSync(source, markdown);
      const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
      const { url } = await ctx.cli.json(['open', root, '--json']);
      const view = async () => (await ctx.cli.run(['read', root, tab, '--view'])).stdout;
      const ids = async tag => [...(await view()).matchAll(new RegExp(`<${tag} id='([^']+)'`, 'g'))].map(match => match[1]);
      return { root, tab, url, view, ids, onDisk: async () => (await ctx.cli.run(['export', root, '--tab', tab])).stdout };
    };
    const TABLE = '# Plan\n\nAbove the table.\n\n| Item | Cost |\n| --- | --- |\n| Pens | 4 |\n| Ink | 9 |\n| Tape | 2 |\n';

    it('dragging a divider at 150% sets just that column in document pixels and undoes in one step', T, async () => {
      const doc = await start('drag-divider', TABLE);
      const browser = await launch();
      const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
      const first = "document.querySelector('.doc-text tr:first-child > :first-child')";
      const widths = "Array.from(document.querySelectorAll('.doc-text tr'), row => Array.from(row.cells, c => Number(c.dataset.colwidth) || null))";
      try {
        const page = await browser.load(doc.url, { ready: textIn('Above the table.'), settle: 1500, ignore: [/\/favicon\.ico$/] });
        await page.click(...await page.evaluate(placeOf(cell('Pens'))));
        await page.press('=', mod);
        assert.ok(await page.waitFor(`document.querySelector('[data-doc-zoom]')?.style.zoom === '1.25'`, 5000), 'did not zoom to 125%');
        await page.press('=', mod);
        assert.ok(await page.waitFor(`document.querySelector('[data-doc-zoom]')?.style.zoom === '1.5'`, 5000), 'did not zoom to 150%');
        const original = await inEditor(page, `${first}?.getBoundingClientRect().width`);
        const edge = await page.evaluate(placeOf(first, 'rect.width - 2'));
        await page.hover(...edge);
        assert.ok(await page.waitFor("document.querySelector('.doc-text.resize-cursor')", 5000), 'no divider');
        await page.dragMouse(edge, [edge[0] + 60, edge[1]], { steps: 6 });
        assert.ok(await page.waitFor(`${first}?.dataset.colwidth`, 5000), 'the divider did not move');
        const set = await inEditor(page, `${first} && ${widths}`);
        assert.ok(Math.abs(set[0][0] - (original + 60) / 1.5) <= 1, `the first column went from ${original} screen pixels to ${set[0][0]} document pixels`);
        assert.deepEqual(set, Array(4).fill([set[0][0], null]));
        await page.click(...await page.evaluate(placeOf(cell('Pens'))));
        await page.press('z', mod);
        assert.ok(await page.waitFor(`${first} && !document.querySelector('.doc-text [data-colwidth]')`, 5000), 'undo left a set width');
        assert.deepEqual(page.problems, []);
      } finally {
        await Promise.all([browser.close(), ctx.cli.run(['stop', doc.root])]);
      }
    });

    it('the grips follow the hovered cell and dragging the column grip moves the heading and every value', T, async () => {
      const doc = await start('drag-column', TABLE);
      const browser = await launch();
      const grip = kind => `document.querySelector('[data-table-grip][data-kind=${kind}]')`;
      const over = text => `(() => {
        const col = ${grip('col')}?.getBoundingClientRect(), row = ${grip('row')}?.getBoundingClientRect();
        const cell = ${cell(text)}?.closest('td, th')?.getBoundingClientRect();
        return col && row && cell && Math.abs(col.x + col.width / 2 - cell.x - cell.width / 2) <= 1
          && Math.abs(row.y + row.height / 2 - cell.y - cell.height / 2) <= 1;
      })()`;
      try {
        const page = await browser.load(doc.url, { ready: textIn('Above the table.'), settle: 1500, ignore: [/\/favicon\.ico$/] });
        for (const text of ['Pens', '9']) {
          await page.hover(...await page.evaluate(placeOf(cell(text))));
          assert.ok(await page.waitFor(over(text), 5000), `the grips did not follow the pointer to ${text}`);
        }
        const startAt = await page.evaluate(placeOf(grip('col')));
        const [left] = await page.evaluate(placeOf(cell('Item'), 0));
        await page.dragMouse(startAt, [left, startAt[1]]);
        const saved = async () => (await doc.onDisk()).split('\n').filter(line => line.startsWith('| ') && !line.startsWith('| ---'));
        assert.ok(await until(async () => (await saved())[0] === '| Cost | Item |', 8000), `the column did not move: ${await saved()}`);
        assert.deepEqual(await saved(), ['| Cost | Item |', '| 4 | Pens |', '| 9 | Ink |', '| 2 | Tape |']);
        assert.deepEqual(page.problems, []);
      } finally {
        await Promise.all([browser.close(), ctx.cli.run(['stop', doc.root])]);
      }
    });

    it('a row grip drags several selected rows together; too few rows apart from merged cells, or a suggestion over them, keeps them where they are', T, async () => {
      const doc = await start('rows-together', '# Plan\n\nAbove the table.\n\n| Item | Cost |\n| --- | --- |\n| A | 1 |\n| B | 2 |\n| C | 3 |\n| D | 4 |\n| E | 5 |\n| F | 6 |\n');
      const browser = await launch();
      const grip = "document.querySelector('[data-table-grip][data-kind=row]')";
      const order = async () => (await doc.onDisk()).split('\n').filter(line => line.startsWith('| ') && !line.startsWith('| ---') && !line.startsWith('| Item')).map(line => line.split('|')[1].trim());
      try {
        const page = await browser.load(doc.url, { ready: textIn('Above the table.'), settle: 1500, ignore: [/\/favicon\.ico$/] });
        const selectRows = async (from, to) => {
          await page.dragMouse(await page.evaluate(placeOf(cell(from))), await page.evaluate(placeOf(cell(to))));
          await sleep(200);
        };
        const dragRowsFrom = async (name, to) => {
          await page.hover(...await page.evaluate(placeOf(cell(name))));
          assert.ok(await page.waitFor(grip, 5000), 'no row grip');
          const [x, y] = await page.evaluate(placeOf(grip));
          await page.dragMouse([x, y], [x, to], { steps: 8 });
          await sleep(300);
        };
        const rowEdge = (name, below) => page.evaluate(`(() => {
          const frame = document.querySelector('iframe[name="open-artifacts-shell"]');
          const row = (document => (${cell(name)})?.closest('tr')?.getBoundingClientRect())(frame.contentDocument);
          return row ? frame.getBoundingClientRect().y + (${below} ? row.bottom + 4 : row.top - 4) : null;
        })()`);
        const bottomOf = name => rowEdge(name, true);
        const topOf = name => rowEdge(name, false);

        // A and B selected whole, dragged by A's grip below F: both go there, in order, and stay selected.
        await selectRows('A', '2');
        await dragRowsFrom('A', await bottomOf('F'));
        assert.ok(await until(async () => JSON.stringify(await order()) === JSON.stringify(['C', 'D', 'E', 'F', 'A', 'B']), 8000), `the rows did not move together: ${await order()}`);

        // D and E merged in the first column: rows dragged past them, and rows with them, stay where they are.
        await selectRows('D', 'E');
        await page.rightClick(...await page.evaluate(placeOf(cell('E'))));
        await clickCellItem(page, 'Merge cells');
        assert.ok(await page.waitFor(`!!document.querySelector('.doc-text td[rowspan="2"]')`, 8000), 'the cells were not merged');
        await sleep(1000);
        const merged = await order();
        await selectRows('A', '2');
        await dragRowsFrom('A', await topOf('C'));
        assert.ok(await page.waitFor(`(${notice}).includes('These rows can\u2019t move together past cells merged across rows')`, 5000), `no sentence: ${await page.evaluateAll(notice)}`);
        assert.deepEqual(await order(), merged);
        await selectRows('C', '4');
        await dragRowsFrom('C', await bottomOf('B'));
        assert.ok(await page.waitFor(`(${notice}).includes('Some cells in these rows are merged across rows')`, 5000), `no sentence: ${await page.evaluateAll(notice)}`);
        assert.deepEqual(await order(), merged);

        // In Suggesting, rows don't move together.
        const mode = words => `[...document.querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.trim().startsWith(${JSON.stringify(words)}))`;
        await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Editing"]')`);
        await clickInEditor(page, mode('Suggesting'));
        assert.ok(await page.waitFor(`document.querySelector('button[aria-label="Suggesting, mode"]')`, 5000), 'Suggesting did not come on');
        await selectRows('A', '2');
        await dragRowsFrom('A', await topOf('F'));
        assert.ok(await page.waitFor(`(${notice}).includes('That change can\u2019t be made to the table as it is now')`, 5000), `no sentence: ${await page.evaluateAll(notice)}`);
        assert.deepEqual(await order(), merged);
        await clickInEditor(page, `document.querySelector('button[aria-label="Suggesting, mode"]')`);
        await clickInEditor(page, mode('Editing'));
        assert.ok(await page.waitFor(`document.querySelector('button[aria-label="Editing, mode"]')`, 5000), 'Editing did not come back');

        // A row the agent suggested among them: they stay, and the sentence says why.
        const rows = await doc.ids('tableRow');
        await ctx.cli.json(['update', doc.root, JSON.stringify({ tab: doc.tab, suggest: true, ops: [{ op: 'insert', target: { kind: 'blocks', ids: [rows.at(-1)] }, side: 'after', source: { as: 'blocks', from: { kind: 'blocks', content: [ROW('New', '7')] } } }] })]);
        assert.ok(await page.waitFor(`!!${cell('New')}`, 8000), 'the suggested row is not on the page');
        await selectRows('A', '7');
        await dragRowsFrom('A', await topOf('F'));
        assert.ok(await page.waitFor(`(${notice}).includes('A suggestion that covers these rows is still waiting for an answer')`, 5000), `no sentence: ${await page.evaluateAll(notice)}`);
        assert.deepEqual(page.problems, []);
      } finally {
        await browser.close();
        await ctx.cli.run(['stop', doc.root]);
      }
    });

    it('Merge cells over a row the agent suggested moves that row below the merged cell, still the agent\u2019s suggestion', T, async () => {
      const doc = await start('merge-around', TABLE);
      const rows = await doc.ids('tableRow');
      const made = await ctx.cli.json(['update', doc.root, JSON.stringify({ tab: doc.tab, suggest: true, ops: [{ op: 'insert', target: { kind: 'blocks', ids: [rows[1]] }, side: 'after', source: { as: 'blocks', from: { kind: 'blocks', content: [ROW('New', '1')] } } }] })]);
      const browser = await launch();
      try {
        const page = await browser.load(doc.url, { ready: textIn('Above the table.'), settle: 1500, ignore: [/\/favicon\.ico$/] });
        assert.ok(await page.waitFor(`!!${cell('New')}`, 8000), 'the suggested row is not on the page');
        // Pens down to Ink, across the suggested row.
        await page.dragMouse(await page.evaluate(placeOf(cell('Pens'))), await page.evaluate(placeOf(cell('Ink'))));
        await page.rightClick(...await page.evaluate(placeOf(cell('Ink'))));
        await clickCellItem(page, 'Merge cells');
        const cellsNow = `(() => [...document.querySelector('iframe[name="open-artifacts-shell"]').contentDocument.querySelectorAll('.doc-text tr')].map(row => [...row.children].map(td => td.textContent + (td.rowSpan > 1 ? '^' + td.rowSpan : '')).join('|')).join(' / '))()`;
        assert.ok(await page.waitFor(`(${notice}).includes('A suggested row was moved below the merged cell')`, 8000), `no sentence: ${await page.evaluateAll(notice)} ${await page.evaluate(cellsNow)}`);
        // On the server the row is still the agent\u2019s suggestion, below the merged rows.
        assert.ok(
          await until(async () => {
            const order = (await doc.view()).match(/<tableRow id='[^']+'[^>]*>/g) ?? [];
            return order.length === 5 && order[3].includes(`s='${made.suggestId}'`) && order[3].includes("suggest='ins'");
          }, 8000),
          `the row is not the suggestion below the merged cell: ${await doc.view()}`,
        );
        assert.match(await doc.view(), new RegExp(`<suggestion id='${made.suggestId}'[^>]*via='agent'`));
        assert.deepEqual(page.problems, []);
      } finally {
        await browser.close();
        await ctx.cli.run(['stop', doc.root]);
      }
    });

    it('in Editing, Move row down waits while a column is suggested for deletion', T, async () => {
      const doc = await start('move-waits', TABLE);
      const cells = await doc.ids('cell');
      await ctx.cli.json(['update', doc.root, JSON.stringify({ tab: doc.tab, suggest: true, ops: [{ op: 'delete', target: { kind: 'blocks', ids: cells.filter((_, at) => at % 2 === 1) } }] })]);
      const before = await doc.onDisk();
      const browser = await launch();
      try {
        const page = await browser.load(doc.url, { ready: textIn('Above the table.'), settle: 1500, ignore: [/\/favicon\.ico$/] });
        await clickInEditor(page, cell('Pens'));
        await page.rightClick(...await page.evaluate(placeOf(cell('Pens'))));
        assert.ok(await page.waitFor(`!!${item('Move row or column')}`, 5000), 'the cell menu has no Move row or column');
        await clickInEditor(page, item('Move row or column'));
        assert.ok(await page.waitFor(`!!${item('Move row down')}`, 5000), 'the menu has no Move row down');
        await clickInEditor(page, item('Move row down'));
        assert.ok(await page.waitFor(`(${notice}).includes('Rows can\u2019t be moved or sorted until this table\u2019s suggestions to add or delete columns')`, 8000), `no sentence: ${await page.evaluateAll(notice)}`);
        await sleep(1500);
        assert.equal(await doc.onDisk(), before);
        assert.equal(await page.evaluate(`(() => [...document.querySelector('iframe[name="open-artifacts-shell"]').contentDocument.querySelectorAll('.doc-text td p')].map(p => p.textContent).join(','))()`), 'Pens,4,Ink,9,Tape,2');
        assert.deepEqual(page.problems, []);
      } finally {
        await browser.close();
        await ctx.cli.run(['stop', doc.root]);
      }
    });

    it('in Suggesting, Align center from the cell menu waits on a Format card', T, async () => {
      const doc = await start('cell-align', TABLE);
      const browser = await launch();
      try {
        const page = await browser.load(doc.url, { ready: textIn('Above the table.'), settle: 1500, ignore: [/\/favicon\.ico$/] });
        await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Editing"]')`);
        await clickInEditor(page, item('Suggesting'));
        await clickInEditor(page, cell('Ink'));
        await page.rightClick(...await page.evaluate(placeOf(cell('Ink'))));
        await clickCellItem(page, 'Align center');
        const card = `document.querySelector('[data-suggest-card]')`;
        assert.ok(await page.waitFor(`${card}?.textContent.includes('Format: Align: none \u2192 center')`, 8000), `no Format card: ${await page.evaluateAll(`${card}?.textContent ?? ''`)}`);
        assert.doesNotMatch(await doc.view(), /<cell id='[^']+' h='[^']+' align='center'>/);
        await clickInEditor(page, `${card}.querySelector('button[aria-label^="Accept suggestion:"]')`);
        assert.ok(await until(async () => /<cell id='[^']+' h='[^']+' align='center'>/.test(await doc.view()), 8000), `the alignment is not saved: ${await doc.view()}`);
        assert.deepEqual(page.problems, []);
      } finally {
        await browser.close();
        await ctx.cli.run(['stop', doc.root]);
      }
    });
  });

  it('Accept on a suggestion that strikes a list item\u2019s first line while the item holds more says why and leaves it open', T, async () => {
    const root = path.join(tmpDir('docs-item-lead'), 'lead');
    const source = path.join(tmpDir('docs-item-lead-src'), 'lead.md');
    fs.writeFileSync(source, '# Plan\n\n- First line\n\n  More below\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    const lead = (await ctx.cli.run(['read', root, tab, '--view'])).stdout.match(/<paragraph id='([^']+)'[^>]*>(?:<[^>]+>)*F/)?.[1];
    assert.ok(lead, 'no id for the first line');
    await ctx.cli.json(['update', root, JSON.stringify({ tab, suggest: true, ops: [{ op: 'delete', target: { kind: 'blocks', ids: [lead] } }] })]);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const card = `document.querySelector('[data-suggest-card]')`;
    try {
      const page = await browser.load(url, { ready: textIn('More below'), ignore: [/\/favicon\.ico$/] });
      assert.ok(await page.waitFor(card, 8000), 'no card');
      await clickInEditor(page, `${card}.querySelector('button[aria-label^="Accept suggestion:"]')`);
      assert.ok(await page.waitFor(`document.querySelector('[data-suggest-notice]')?.textContent.includes('remove the list item\u2019s first line')`, 8000), `no reason given: ${await page.evaluateAll(`[...document.querySelectorAll('[role="status"]')].map(node => node.textContent).join(' | ')`)}`);
      assert.ok(await page.evaluateAll(`!!${card}`), 'the card went');
      assert.match((await ctx.cli.run(['export', root, '--tab', tab])).stdout, /First line/);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('Show suggestion cards hides the cards; Viewing shows the text without its suggestions or comments, read-only, and Editing brings the editor back', T, async () => {
    const root = path.join(tmpDir('docs-viewing'), 'viewing');
    const source = path.join(tmpDir('docs-viewing-src'), 'viewing.md');
    fs.writeFileSync(source, '# Plan\n\nThe budget is $95k.\n\nWe meet on Monday.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    await ctx.cli.json(['update', root, JSON.stringify({ tab, suggest: true, ops: [{ op: 'replace', target: { kind: 'find', text: 'Monday' }, source: { text: 'Tuesday' } }] })]);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const pane = `document.querySelector('[data-testid="viewing-pane"]')`;
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    const pick = word => `[...document.querySelectorAll('[role="menuitemradio"], [role="menuitemcheckbox"], [role="menuitem"]')].find(item => item.textContent.trim().startsWith(${JSON.stringify(word)}))`;
    try {
      const page = await browser.load(url, { ready: textIn('We meet on'), ignore: [/\/favicon\.ico$/] });
      assert.ok(await page.waitFor(`document.querySelector('.doc-text')?.textContent.includes('Tuesday')`, 5000), 'the suggestion shows while editing');
      // Show suggestion cards, in the comment list's filter menu, takes the cards away and brings them back.
      assert.ok(await page.waitFor(`document.querySelector('[data-suggest-card]')`, 5000), 'no suggestion card beside the text');
      const toggle = `[...document.querySelectorAll('[role="menuitemcheckbox"]')].find(item => item.textContent.trim() === 'Show suggestion cards')`;
      const flip = async on => {
        await commentsList(page);
        assert.ok(await page.waitFor(`document.querySelector('aside[aria-label="Comments"]')`, 5000), 'the list did not open');
        await clickInEditor(page, `document.querySelector('[data-testid="comments-filter"]')`);
        assert.ok(await page.waitFor(`${toggle}?.getAttribute('aria-checked') === ${JSON.stringify(String(!on))}`, 5000), 'the filter menu has no Show suggestion cards');
        await clickInEditor(page, toggle);
        assert.ok(await page.waitFor(`${toggle}?.getAttribute('aria-checked') === ${JSON.stringify(String(on))}`, 5000), 'the toggle did not change');
        await page.press('Escape');
        await commentsList(page, false);
        assert.ok(await page.waitFor(`!document.querySelector('aside[aria-label="Comments"]')`, 5000), 'the list did not close');
      };
      await flip(false);
      await new Promise(resolve => setTimeout(resolve, 500));
      assert.ok(await page.waitFor(`!document.querySelector('[data-suggest-card]') && document.querySelector('.doc-text')?.textContent.includes('Tuesday')`, 5000), 'the cards stay, or the suggested words went');
      await flip(true);
      assert.ok(await page.waitFor(`document.querySelector('[data-suggest-card]')`, 5000), 'the cards did not come back');
      await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Editing"]')`);
      await clickInEditor(page, pick('Viewing'));
      assert.ok(await page.waitFor(`${pane}?.textContent.includes('We meet on Monday.')`, 5000), 'Viewing does not show the text');
      assert.ok((await page.evaluateAll(`${pane} ? !${pane}.textContent.includes('Tuesday') && !document.querySelector('[contenteditable="true"]') : null`)).includes(true), 'Viewing shows the suggestion, or the editor is still there');
      assert.ok(await page.waitFor(`document.querySelector('[data-doc-page-card="view"] button[aria-label^="Viewing"]')`, 5000), 'the mode button does not say Viewing');
      // The page's own controls and keys do nothing to a text that isn't there, and throw nothing.
      await page.press('b', mod);
      for (const label of await page.evaluateAll(`[...document.querySelectorAll('[data-doc-foot] button:not([disabled])')].map(button => button.getAttribute('aria-label')).filter(Boolean).slice(0, 3)`).then(all => all.find(Array.isArray) ?? [])) {
        await clickInEditor(page, `document.querySelector('[data-doc-foot] button[aria-label=${JSON.stringify(label)}]')`);
        await page.press('Escape');
      }
      assert.ok(await page.waitFor(`${pane}?.textContent.includes('We meet on Monday.')`, 5000), 'Viewing went away');
      // A write while Viewing shows at once.
      await ctx.cli.json(['update', root, JSON.stringify({ tab, ops: [{ op: 'replace', target: { kind: 'find', text: '$95k' }, source: { text: '$80k' } }] })]);
      assert.ok(await page.waitFor(`${pane}?.textContent.includes('$80k')`, 10000), 'Viewing does not follow a new write');
      await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Viewing"]')`);
      await clickInEditor(page, pick('Editing'));
      assert.ok(await page.waitFor(`!${pane} && document.querySelector('.doc-text')?.textContent.includes('Tuesday')`, 5000), 'Editing does not bring the editor back');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('an agent’s rewrite that drops words the person just typed offers them back, and Restore your text puts them in place', T, async () => {
    const root = path.join(tmpDir('docs-kept'), 'kept');
    const source = path.join(tmpDir('docs-kept-src'), 'kept.md');
    fs.writeFileSync(source, '# Plan\n\nThe plan is set.\n\nAnother line.\n');
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Plan'])).lids.f;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const view = async () => (await ctx.cli.run(['read', root, tab, '--view'])).stdout;
    const browser = await launch();
    const toastText = `[...document.querySelector('iframe[name="open-artifacts-shell"]').contentDocument.querySelectorAll('[data-toast]')].map(toast => toast.textContent).join('|')`;
    try {
      const page = await browser.load(url, { ready: textIn('Another line.'), ignore: [/\/favicon\.ico$/] });
      await clickInEditor(page, `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'The plan is set.')`);
      await page.press('End');
      await page.type(' We start Monday.');
      assert.ok(await until(async () => (await view()).includes('We start Monday.'), 10000), 'the typed words are saved');
      // The agent reads the words, then rewrites the paragraph without them: it saw them, so nothing is offered.
      const read = await view();
      const seen = /<paragraph id='([^']+)' h='([^']+)'[^>]*>(?:(?!<\/paragraph>).)*The plan is set/s.exec(read);
      assert.ok(seen, 'the paragraph is found');
      const rev = Number(/<doc rev='(\d+)'/.exec(read)?.[1]);
      await ctx.cli.json(['update', root, JSON.stringify({ tab, ifRev: rev, ops: [{ op: 'replace', target: { kind: 'blocks', ids: [seen[1]] }, ifHash: seen[2], with: { as: 'markdown', from: { kind: 'blocks', content: 'The plan is set.' } } }] })]);
      assert.ok(await until(async () => !(await view()).includes('We start Monday.'), 10000), 'the agent took the words out');
      await new Promise(resolve => setTimeout(resolve, 1500));
      assert.doesNotMatch(await page.evaluate(toastText), /Agent’s edit removed text you added/, 'words the agent read are not offered back');
      // Typed again, then rewritten without a read: those words went unseen.
      await clickInEditor(page, `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'The plan is set.')`);
      await page.press('End');
      await page.type(' We start Monday.');
      assert.ok(await until(async () => (await view()).includes('We start Monday.'), 10000), 'the typed words are saved again');
      const id = /<paragraph id='([^']+)'[^>]*>(?:(?!<\/paragraph>).)*The plan is set/s.exec(await view())?.[1];
      await ctx.cli.json(['update', root, JSON.stringify({ tab, ifRev: rev, ops: [{ op: 'replace', target: { kind: 'blocks', ids: [id] }, force: true, with: { as: 'markdown', from: { kind: 'blocks', content: 'The plan is set.' } } }] })]);
      assert.ok(await page.waitFor(`(${toastText}).includes('Agent’s edit removed text you added')`, 10000), 'the page offers the words back');
      assert.match(await page.evaluate(toastText), /“\u2068We start Monday\.\u2069”/);
      await clickInEditor(page, `[...document.querySelectorAll('[data-toast] button')].find(button => button.textContent.trim() === 'Restore your text')`);
      assert.ok(await page.waitFor(`(${toastText}).includes('Your text is restored')`, 5000), 'the page says the words are back');
      assert.ok(await until(async () => /The plan is set\. We start Monday\./.test((await ctx.cli.run(['export', root, '--tab', tab])).stdout), 10000), 'the words are back after the agent’s sentence');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('a pasted MP4 plays in the page and stays a video after a reload; a QuickTime movie is refused by name', T, async () => {
    const root = path.join(tmpDir('docs-video'), 'video');
    const source = path.join(tmpDir('docs-video-src'), 'video.md');
    fs.writeFileSync(source, '# Video\n\nThe clip goes here.\n');
    await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Video']);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    // Puts the caret after the line's words, then pastes files made in the page from `files` ([name, type, base64]).
    const paste = files => `(async () => {
      const p = [...document.querySelectorAll('.doc-text p')].find(each => each.textContent === 'The clip goes here.');
      if (!p) return null;
      p.closest('[contenteditable]').focus();
      getSelection().collapse(p.firstChild, p.firstChild.data.length);
      const data = new DataTransfer();
      for (const [name, type, base64] of ${JSON.stringify(files)}) data.items.add(new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], name, { type }));
      p.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      return true;
    })()`;
    const video = fs.readFileSync(new URL('./fixtures/docs/clip.mp4', import.meta.url)).toString('base64');
    try {
      const page = await browser.load(url, { ready: textIn('The clip goes here.'), ignore: [/\/favicon\.ico$/] });
      // The foot bar's Media menu opens a picker for each kind.
      await clickInEditor(page, `document.querySelector('[data-testid="doc-foot-media"]')`);
      assert.ok(await page.waitFor(`[...document.querySelectorAll('[role="menuitem"]')].map(item => item.textContent.trim()).join('|') === 'Image…|Video…'`, 5000), 'the Media menu does not offer Image… and Video…');
      await page.press('Escape');
      assert.ok((await page.evaluateAll(paste([['talk.mov', 'video/quicktime', 'AAAA']]))).includes(true), 'could not paste');
      assert.ok(await page.waitFor(`document.body.textContent.includes('“talk.mov” isn’t a supported file type. Use a PNG, JPEG, GIF, or WebP image, or an MP4 or WebM video.')`, 5000), 'the movie was not refused by name');
      assert.ok((await page.evaluateAll(paste([['clip.mp4', 'video/mp4', video]]))).includes(true), 'could not paste');
      assert.ok(await page.waitFor(`document.querySelector('.doc-media[data-kind="video"] video')?.videoWidth === 320`, 15000), 'the video did not load in the page');
      // At rest a round Play shows over the first frame; it starts the video and gives the bar the keyboard.
      await clickInEditor(page, `document.querySelector('.doc-video[data-state="rest"] .doc-video-start[aria-label="Play video: clip.mp4"]')`);
      assert.ok(await page.waitFor(`document.querySelector('.doc-video')?.dataset.state === 'playing' && document.querySelector('.doc-media video').currentTime > 0.2`, 5000), 'Play did not start the video');
      assert.ok(await page.waitFor(`document.activeElement?.closest?.('.doc-video-bar') && document.activeElement.getAttribute('aria-label') === 'Pause'`, 3000), 'the bar did not take the keyboard');
      await page.press('k');
      assert.ok(await page.waitFor(`document.querySelector('.doc-video')?.dataset.state === 'paused' && document.querySelector('.doc-media video').paused`, 3000), 'k did not pause the video');
      assert.ok(await page.waitFor(`/^0:0\\d \\/ 0:03$/.test(document.querySelector('.doc-video-time')?.textContent ?? '')`, 3000), 'the bar does not show the time');
      // Escape gives the keyboard back to the page with the video selected; Enter goes back into its controls.
      await page.press('Escape');
      assert.ok(await page.waitFor(`document.querySelector('.doc-media')?.classList.contains('doc-selected') && !document.activeElement?.closest?.('.doc-video-bar')`, 3000), 'Escape did not leave the controls');
      await page.press('Enter');
      assert.ok(await page.waitFor(`!!document.activeElement?.closest?.('.doc-video-bar')`, 3000), 'Enter did not move into the controls');
      await page.press('Escape');
      // The bar names the video's own actions and leaves out what only a picture has.
      await clickInEditor(page, `document.querySelector('.doc-media video')`);
      assert.ok(await page.waitFor(`!!document.querySelector('[data-image-bar] button[aria-label="Replace video"]') && !document.querySelector('[data-image-bar] button[aria-label="Crop image"]')`, 5000), 'the bar does not fit a video');
      await page.close?.();
      const again = await browser.load(url, { ready: textIn('The clip goes here.'), ignore: [/\/favicon\.ico$/] });
      assert.ok(await again.waitFor(`document.querySelector('.doc-media video')?.videoWidth === 320`, 15000), 'the video is not a video after a reload');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('a table wider than the page scrolls sideways while a slightly wider table uses both text margins', T, async () => {
    const root = path.join(tmpDir('docs-lead'), 'lead');
    const row = cells => `| ${cells.join(' | ')} |`;
    const letters = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i));
    const fits = ['Owner', 'Area', 'Status', 'Due date', 'Budget', 'Risk level', 'Next review', 'Notes'];
    const markdown = ['# Lead', '', 'Above the tables.', '',
      row(fits), row(fits.map(() => '---')), row(['Ana', 'Platform work', 'In progress', '2026-12-01', '$12,000', 'Medium', 'Weekly sync', 'Watch closely']), '',
      row(letters.map(l => `Column ${l}`)), row(letters.map(() => '---')), ...[1, 2, 3].map(r => row(letters.map(l => `Value ${r}${l}`))), '',
      'After the tables.', ''].join('\n');
    const source = path.join(tmpDir('docs-lead-src'), 'lead.md');
    fs.writeFileSync(source, markdown);
    await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Lead']);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    // Where table `i` is, against the text's left edge and the left edge of the page's scrolling box.
    const where = i => `(() => {
      const wrapper = document.querySelectorAll('.doc-text > .tableWrapper')[${i}];
      const text = document.querySelector('.doc-text');
      const scroller = document.querySelector('[data-doc-scroll]');
      if (!wrapper || !text || !scroller) return null;
      const table = wrapper.querySelector(':scope > table').getBoundingClientRect();
      const box = wrapper.getBoundingClientRect();
      const textLeft = text.getBoundingClientRect().left + text.clientLeft;
      const pageLeft = scroller.getBoundingClientRect().left + scroller.clientLeft;
      const style = getComputedStyle(wrapper);
      const hit = document.elementFromPoint(pageLeft + 40, table.top + table.height / 2);
      return {
        fromText: Math.round(table.left - textLeft),
        pastText: Math.round(table.right - textLeft - text.clientWidth),
        wrapperFromPage: Math.round(box.left - pageLeft),
        rightGap: Math.round(box.left + wrapper.clientLeft + wrapper.clientWidth - table.right),
        textLeftOfPage: Math.round(textLeft - pageLeft),
        overflow: wrapper.scrollWidth - wrapper.clientWidth,
        scrollLeft: Math.round(wrapper.scrollLeft),
        clip: wrapper.dataset.clip ?? null,
        leftEdge: style.borderLeftWidth === '1px' && style.backgroundImage.includes('gradient'),
        cellAtLeft: !!hit?.closest('td, th') && wrapper.contains(hit),
      };
    })()`;
    const scrollTo = (i, x) => inEditor(page, `(() => { const w = document.querySelectorAll('.doc-text > .tableWrapper')[${i}]; w.scrollIntoView({ block: 'center' }); w.scrollLeft = ${x}; return true; })()`);
    let page;
    try {
      page = await browser.load(url, { ready: "document.querySelectorAll('.doc-text > .tableWrapper').length === 2", settle: 1500, ignore: [/\/favicon\.ico$/] });
      await scrollTo(1, 0);
      assert.ok(await until(async () => (await inEditor(page, where(1)))?.clip === 'right', 5000), `the wide table is not cut off on the right: ${JSON.stringify(await inEditor(page, where(1)))}`);
      const start = await inEditor(page, where(1));
      // Unscrolled, it starts at the text's left edge, while its wrapper reaches to 24 px (rounded up to a whole pixel of
      // the text's left edge) from the page's left edge.
      assert.ok(start.textLeftOfPage > 200, `the window is too narrow to leave room left of the text: ${JSON.stringify(start)}`);
      assert.deepEqual([start.fromText, start.leftEdge, start.cellAtLeft], [0, false, false], JSON.stringify(start));
      assert.ok(start.wrapperFromPage >= 24 && start.wrapperFromPage <= 25, `the wrapper does not reach the page's gutter: ${JSON.stringify(start)}`);

      // Part way: it is drawn left of the text, out to the page's gutter, and cut off on both sides.
      await scrollTo(1, start.textLeftOfPage);
      assert.ok(await until(async () => (await inEditor(page, where(1)))?.clip === 'left right', 5000), `not cut off on both sides: ${JSON.stringify(await inEditor(page, where(1)))}`);
      const middle = await inEditor(page, where(1));
      assert.ok(middle.fromText < -48, `the table did not move past 48 px left of the text: ${JSON.stringify(middle)}`);
      assert.deepEqual([middle.leftEdge, middle.cellAtLeft], [true, true], `nothing drawn in the space left of the text: ${JSON.stringify(middle)}`);

      // At its right end its last column meets the wrapper's right edge, and only its left side is cut off.
      await scrollTo(1, 100000);
      assert.ok(await until(async () => (await inEditor(page, where(1)))?.clip === 'left', 5000), `not cut off on the left only: ${JSON.stringify(await inEditor(page, where(1)))}`);
      const end = await inEditor(page, where(1));
      assert.equal(end.scrollLeft, end.overflow);
      assert.ok(end.rightGap >= 0 && end.rightGap <= 3, JSON.stringify(end));

      // When the table is only a little wider than the text, it can extend equally into both margins without scrolling.
      const fitting = await inEditor(page, where(0));
      assert.ok(fitting.fromText < 0 && Math.abs(fitting.fromText + fitting.pastText) <= 1, JSON.stringify(fitting));
      assert.deepEqual([fitting.overflow, fitting.clip], [0, null], JSON.stringify(fitting));
      assert.deepEqual(page.problems, []);
    } finally {
      await Promise.all([browser.close(), ctx.cli.run(['stop', root])]);
    }
  });

  const sectionButton = (title, action) => `[...document.querySelectorAll('.doc-heading')].find(node => node.textContent === ${JSON.stringify(title)})?.querySelector('button[aria-label="${action} section"]')`;

  it('suggestions in a folded section gather at its heading, and choosing them unfolds it', T, async () => {
    const root = path.join(tmpDir('docs-fold'), 'notes');
    const source = path.join(tmpDir('docs-fold-src'), 'notes.md');
    fs.writeFileSync(source, ['# Notes', '', 'An opening line.', '', '## Plan', '', 'Save the draft every hour.', '', 'Comment on the open questions.', '', '## Later', '', 'Words after the plan.', ''].join('\n'));
    const made = await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Notes']);
    const tab = made.lids.f;
    for (const [text, by] of [['Save', 'Store'], ['Comment', 'Review']])
      await ctx.cli.json(['update', root, JSON.stringify({ tab, suggest: true, ops: [{ op: 'replace', target: { kind: 'find', text }, source: { text: by } }] })]);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const folded = sectionButton('Plan', 'Expand');
    const group = '[data-folded-suggestions]';
    const atHeading = selector => `(() => {
      const item = document.querySelector(${JSON.stringify(selector)});
      const heading = document.querySelector('.doc-heading-folded');
      if (!item || !heading) return null;
      return { ids: item.dataset.foldedSuggestions ?? item.dataset.marginMarker, gap: Math.round(Math.abs(item.getBoundingClientRect().top - heading.getBoundingClientRect().top)) };
    })()`;
    try {
      const page = await browser.load(url, { ready: textIn('An opening line.'), settle: 1500, ignore: [/\/favicon\.ico$/] });
      // The heading's own button folds it (folding is not what's tested here).
      const fold = name => inEditor(page, `(() => { const button = ${sectionButton(name, 'Collapse')}; button?.click(); return button ? true : null; })()`);
      assert.ok(await page.waitFor("document.querySelectorAll('[data-suggest-card]').length === 2", 10000), 'no cards for the two suggestions');

      // Wide: the column holds one card for the folded section, level with its heading.
      assert.ok(await until(() => fold('Plan'), 5000), 'no button folds Plan');
      assert.ok(await page.waitFor(folded, 5000), 'the section did not fold');
      assert.ok(await until(async () => (await inEditor(page, atHeading(group)))?.gap <= 24, 5000),
        `the folded section's suggestions are not at its heading: ${JSON.stringify(await inEditor(page, atHeading(group)))}`);
      assert.equal((await inEditor(page, atHeading(group))).ids.split(' ').length, 2);
      assert.equal(await inEditor(page, "document.querySelectorAll('[data-suggest-card]').length"), 0);
      assert.equal(await inEditor(page, `document.querySelector('${group}').getAttribute('aria-label')`), '2 suggestions in the section “Plan”: show them');
      await clickStill(page, `document.querySelector('${group}')`);
      assert.ok(await page.waitFor(`!${folded} && ${sectionButton('Plan', 'Collapse')}`, 5000), 'the card did not unfold the section');
      assert.ok(await page.waitFor("document.querySelectorAll('[data-suggest-card]').length === 2", 5000), 'the two cards did not come back');

      // Narrow (no room for the column's cards): one marker by the heading counts both and unfolds the section.
      await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1050, height: 800, deviceScaleFactor: 1, mobile: false });
      assert.ok(await until(() => fold('Plan'), 5000), 'no button folds Plan');
      assert.ok(await page.waitFor(folded, 5000), 'the section did not fold in the narrow window');
      const marker = '[data-margin-marker^="folded:"]';
      assert.ok(await until(async () => (await inEditor(page, atHeading(marker)))?.gap <= 24, 5000),
        `no marker by the folded heading: ${JSON.stringify(await inEditor(page, "[...document.querySelectorAll('[data-margin-marker]')].map(m => m.outerHTML)"))}`);
      assert.deepEqual(await inEditor(page, `(button => button && [button.getAttribute('aria-label'), button.textContent.trim()])(document.querySelector('${marker} button'))`), ['2 suggestions in the section “Plan”', '2']);
      await clickStill(page, `document.querySelector('${marker} button')`);
      assert.ok(await page.waitFor(`!${folded} && ${sectionButton('Plan', 'Collapse')}`, 5000), 'the marker did not unfold the section');
      await page.cdp('Emulation.clearDeviceMetricsOverride', {});
      assert.deepEqual(page.problems, []);
      const { suggestions } = await ctx.cli.json(['read', root, tab, '--suggestions']);
      assert.equal(suggestions.length, 2, 'folding and unfolding changed the suggestions in the file');
    } finally {
      await Promise.all([browser.close(), ctx.cli.run(['stop', root])]);
    }
  });

  it('a suggestion only partly in a folded section keeps its own card, by its words still in sight', T, async () => {
    const root = path.join(tmpDir('docs-part'), 'part');
    const source = path.join(tmpDir('docs-part-src'), 'part.md');
    fs.writeFileSync(source, ['# Notes', '', 'An opening line.', '', '## Plan', '', 'Save the draft every hour.', '', '## Later', '', 'Save the notes at the end.', ''].join('\n'));
    const made = await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Part']);
    const tab = made.lids.f;
    const ops = ['Save the draft', 'Save the notes'].map(text => ({ op: 'replace', target: { kind: 'find', text }, source: { text: text.replace('Save', 'Store') } }));
    await ctx.cli.json(['update', root, JSON.stringify({ tab, suggest: true, ops })]);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const placed = `(() => {
      const card = document.querySelector('[data-suggest-card]');
      const line = [...document.querySelectorAll('.doc-text p')].find(p => p.textContent.includes('at the end'));
      return card && line ? { cards: document.querySelectorAll('[data-suggest-card]').length, gap: Math.round(Math.abs(card.getBoundingClientRect().top - line.getBoundingClientRect().top)) } : null;
    })()`;
    try {
      const page = await browser.load(url, { ready: textIn('An opening line.'), settle: 1500, ignore: [/\/favicon\.ico$/] });
      assert.ok(await page.waitFor("document.querySelectorAll('[data-suggest-card]').length === 1", 10000), 'no card for the suggestion');
      assert.ok(await inEditor(page, `(() => { const button = ${sectionButton('Plan', 'Collapse')}; button?.click(); return button ? true : null; })()`));
      assert.ok(await page.waitFor(sectionButton('Plan', 'Expand'), 5000), 'the section did not fold');
      assert.ok(await until(async () => (await inEditor(page, placed))?.gap <= 24, 5000), `the card is not by the words in sight: ${JSON.stringify(await inEditor(page, placed))}`);
      assert.equal((await inEditor(page, placed)).cards, 1);
      assert.equal(await inEditor(page, "document.querySelector('[data-folded-suggestions]') ? true : null"), null);
      assert.deepEqual(page.problems, []);
    } finally {
      await Promise.all([browser.close(), ctx.cli.run(['stop', root])]);
    }
  });

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  /** Where `element` (in the editor's frame) is in the top page: its left edge plus `dx` (its middle when null), and its middle. */
  const placeOf = (element, dx = null) => `(() => {
    const frame = document.querySelector('iframe[name="open-artifacts-shell"]');
    const rect = (document => (${element})?.getBoundingClientRect())(frame.contentDocument);
    const outer = frame.getBoundingClientRect();
    return rect?.width ? [outer.x + rect.x + ${dx ?? 'rect.width / 2'}, outer.y + rect.y + rect.height / 2] : null;
  })()`;

  it("a heading has no block handle and its fold chevron is in the middle of its first line; a check item's box is level with its first line", T, async () => {
    // 2026-12-03: every block had a handle, which covered a heading's fold button; the fold chevron sat on the text's
    // baseline; and a check item's text sat a paragraph margin below its box.
    const root = path.join(tmpDir('docs-gutter'), 'gutter');
    const source = path.join(tmpDir('docs-gutter-src'), 'gutter.md');
    fs.writeFileSync(source, ['# Meeting notes', '', 'An opening line.', '', '## Action items', '',
      '- [ ] Check the roast date with the roastery before the launch, and tell support what to say when people ask about it', '- [x] Book the room', ''].join('\n'));
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Gutter'])).lids.f;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const heading = "[...document.querySelectorAll('.doc-text h2')].find(h => h.textContent === 'Action items')";
    try {
      const page = await browser.load(url, { ready: textIn('An opening line.'), settle: 1500, ignore: [/\/favicon\.ico$/] });
      assert.ok(await page.waitFor(`document.querySelectorAll('.doc-check-item').length === 2`, 10000), 'no check items');

      // Each box is in the middle of its item's first line, and the item's text starts at the item's top.
      const level = await inEditor(page, `(items => items.length ? items.map(item => {
        const box = item.querySelector('.doc-check').getBoundingClientRect();
        const text = item.querySelector('.doc-check-body > p');
        const top = text.getBoundingClientRect().top;
        return { middles: Math.abs(box.top + box.height / 2 - (top + parseFloat(getComputedStyle(text).lineHeight) / 2)) < 1, textAtTop: Math.abs(top - item.getBoundingClientRect().top) < 1 };
      }) : null)([...document.querySelectorAll('.doc-check-item')])`);
      assert.deepEqual(level, [{ middles: true, textAtTop: true }, { middles: true, textAtTop: true }]);

      // Over the heading and over the list: no handle (only tables have one). The heading's fold button shows, one
      // line high, in the middle of the heading's first line.
      for (const over of [placeOf(heading, '20'), placeOf("document.querySelector('.doc-check-item')", '40')]) {
        await page.hover(...await page.evaluate(over));
        await sleep(300);
        assert.equal(await inEditor(page, "document.querySelector('[data-table-handle], [data-block-handle]') ? true : null"), null, 'a handle beside a block that is not a table');
      }
      await page.hover(...await page.evaluate(placeOf(heading, '20')));
      const fold = await inEditor(page, `(() => {
        const button = (${heading})?.querySelector('.doc-fold-button');
        if (!button) return null;
        const box = button.getBoundingClientRect();
        const head = (${heading}).getBoundingClientRect();
        const line = parseFloat(getComputedStyle(${heading}).lineHeight);
        return { onFirstLine: Math.abs(box.top + box.height / 2 - (head.top + line / 2)) < 1 && Math.abs(box.height - line) < 1, besideText: Math.abs(box.right - head.left) < 1 };
      })()`);
      assert.deepEqual(fold, { onFirstLine: true, besideText: true });
      // The chevron as drawn: the rows it inks are centered in the button (before, it sat on the text's baseline).
      const clip = await page.evaluate(`(() => {
        const frame = document.querySelector('iframe[name="open-artifacts-shell"]');
        const rect = (${heading.replaceAll('document', 'frame.contentDocument')}).querySelector('.doc-fold-button').getBoundingClientRect();
        const outer = frame.getBoundingClientRect();
        return { x: outer.x + rect.x, y: outer.y + rect.y, width: rect.width, height: rect.height, scale: 1 };
      })()`);
      const { data } = await page.cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, clip });
      const rows = await page.evaluate(`(async () => {
        const image = new Image();
        image.src = 'data:image/png;base64,${data}';
        await image.decode();
        const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
        ctx.drawImage(image, 0, 0);
        const { data: rgba } = ctx.getImageData(0, 0, image.width, image.height);
        const inked = [];
        for (let y = 0; y < image.height; y++)
          for (let x = 0; x < image.width; x++) {
            const i = (y * image.width + x) * 4;
            if (rgba[i] + rgba[i + 1] + rgba[i + 2] < 600) { inked.push(y); break; }
          }
        return { height: image.height, top: inked[0] ?? null, bottom: inked.at(-1) ?? null };
      })()`);
      assert.ok(rows.top !== null, 'the fold button draws no chevron');
      assert.ok(Math.abs((rows.top + rows.bottom) / 2 - (rows.height - 1) / 2) <= 1.5, `the chevron is not in the middle of its line: ${JSON.stringify(rows)}`);

      // Hovered, the heading shows a button 8 px after its last word, level with its line, that copies a link to it.
      const link = "document.querySelector('[data-heading-link]')";
      await page.hover(...await page.evaluate(placeOf(heading, '20')));
      assert.ok(await page.waitFor(link, 5000), 'no link button beside the heading');
      const linked = await inEditor(page, `(() => {
        const button = ${link}?.getBoundingClientRect();
        if (!button) return null;
        const range = document.createRange();
        range.selectNodeContents(${heading});
        const words = [...range.getClientRects()].at(-1);
        return { label: ${link}.getAttribute('aria-label'), gap: Math.round(button.left - words.right), level: Math.abs(button.top + button.height / 2 - (words.top + words.height / 2)) <= 1, size: button.width };
      })()`);
      assert.deepEqual(linked, { label: 'Copy link to heading, Action items', gap: 8, level: true, size: 24 });
      await page.cdp('Browser.grantPermissions', { origin: new URL(url).origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
      await page.click(...await page.evaluate(placeOf(link)));
      assert.ok(await page.waitFor(textIn('Link copied'), 5000), 'the heading link was not copied');
      const copied = (await page.evaluateAll(`document.querySelector('.doc-text') ? navigator.clipboard.readText() : null`)).find(text => typeof text === 'string');
      assert.match(copied, new RegExp(`#${tab}\\.\\S+~[^~]*action`, 'i'), copied);
      // Away from a heading, no button.
      await page.hover(...await page.evaluate(placeOf("document.querySelector('.doc-check-item')", '40')));
      assert.ok(await until(async () => (await inEditor(page, `${link} ? true : null`)) === null, 5000), 'the link button stayed beside a list item');

      // The real mouse on the fold button folds the section, and no menu opens.
      await page.click(...await page.evaluate(placeOf(`(${heading})?.querySelector('.doc-fold-button')`)));
      assert.ok(await page.waitFor(sectionButton('Action items', 'Expand'), 5000), 'the fold button did not fold the section');
      assert.equal(await inEditor(page, "document.querySelector('[role=menu]') ? true : null"), null, 'a menu opened');
      const control = `(${heading})?.querySelector('.doc-fold-button')`;
      assert.match(await inEditor(page, `${control}?.getAttribute('aria-keyshortcuts')`), /^(Meta|Control)\+Alt\+Enter$/);
      await page.evaluateAll(`${control}?.focus()`);
      await page.press('Enter');
      assert.ok(await page.waitFor(`document.activeElement === ${sectionButton('Action items', 'Collapse')}`, 5000));
      await page.press(' ');
      assert.ok(await page.waitFor(`document.activeElement === ${sectionButton('Action items', 'Expand')}`, 5000));
      await page.press('Tab');
      assert.ok(await page.waitFor(`document.activeElement.matches('.doc-text') && getSelection().focusNode.parentElement.closest('h2') === ${heading}`, 5000));
      assert.deepEqual(page.problems, []);
    } finally {
      await Promise.all([browser.close(), ctx.cli.run(['stop', root])]);
    }
  });

  it("a table's handle, left of its top edge, opens the table's menu when clicked and moves it when dragged, never into a table", T, async () => {
    // 2026-12-03: every block had a handle that opened a menu (copy, duplicate, delete) and did not drag. Now only a
    // table has one: a drag moves it. 2026-12-11: a click selected its cells; now it opens the table's own menu
    // (comment, react, full page width, alignment, borders, delete), which Suggesting shows but refuses.
    const root = path.join(tmpDir('docs-handle'), 'handle');
    const source = path.join(tmpDir('docs-handle-src'), 'handle.md');
    fs.writeFileSync(source, ['# Tables', '', 'Above the table.', '', '| Layer | From |', '| --- | --- |', '| Rules | The prompt |', '| Types | The list |', '',
      'Below the table.', '', 'The last line of the doc.', ''].join('\n'));
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Handle'])).lids.f;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const handle = "document.querySelector('[data-table-handle] button')";
    const paragraph = text => `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === ${JSON.stringify(text)})`;
    const cell = text => `[...document.querySelectorAll('.doc-text td p, .doc-text th p')].find(p => p.textContent === ${JSON.stringify(text)})`;
    const order = `(blocks => blocks.length ? blocks.map(block => block.querySelector('table') || block.matches('table') ? 'table' : block.textContent) : null)([...document.querySelectorAll('.doc-text > *')].filter(block => block.offsetHeight))`;
    try {
      const page = await browser.load(url, { ready: textIn('Above the table.'), settle: 1500, ignore: [/\/favicon\.ico$/] });
      const before = ['Tables', 'Above the table.', 'table', 'Below the table.', 'The last line of the doc.'];
      assert.deepEqual(await inEditor(page, order), before);

      // Over a paragraph: no handle. Near the table's left edge the dots sit beside the first row.
      await page.hover(...await page.evaluate(placeOf(paragraph('Above the table.'))));
      await sleep(300);
      assert.equal(await inEditor(page, `${handle} ? true : null`), null, 'a handle beside a paragraph');
      await page.hover(...await page.evaluate(placeOf(cell('The prompt'))));
      assert.ok(await page.waitFor(handle, 5000), 'no handle beside the table');
      await page.hover(...await page.evaluate(placeOf(handle)));
      const placed = await inEditor(page, `(() => {
        const grip = ${handle}?.getBoundingClientRect();
        const table = document.querySelector('.doc-text table').getBoundingClientRect();
        const first = document.querySelector('.doc-text tr').getBoundingClientRect();
        const page = document.querySelector('.doc-page').getBoundingClientRect();
        return grip ? { label: ${handle}.getAttribute('aria-label'), gap: Math.round(table.left - grip.right),
          level: Math.abs(grip.top + grip.height / 2 - first.top - first.height / 2) <= 1, inPage: grip.left >= page.left } : null;
      })()`);
      assert.deepEqual(placed, { label: 'More actions', gap: 6, level: true, inPage: true });

      // A click opens the table's menu: what can be done to the whole table, how it looks, and deleting it.
      const tableMenu = `[...document.querySelectorAll('[role="menu"]')].find(menu => menu.textContent.includes('Delete table'))`;
      const rows = `(list => list.length ? list : null)([...(${tableMenu})?.querySelectorAll('[role^="menuitem"]') ?? []].map(item => item.textContent.trim() + (item.querySelector('svg.lucide-check') ? ' ✓' : '') + (item.getAttribute('aria-describedby') ? ' — ' + document.getElementById(item.getAttribute('aria-describedby'))?.textContent : '')))`;
      const row = words => `[...(${tableMenu})?.querySelectorAll('[role^="menuitem"]') ?? []].find(item => item.textContent.trim() === ${JSON.stringify(words)})`;
      const said = async text => (await page.evaluateAll(`[...document.querySelectorAll('[aria-live]')].some(e => e.textContent.includes(${JSON.stringify(text)}))`)).includes(true);
      const openMenu = async () => {
        await page.hover(...await page.evaluate(placeOf(cell('The prompt'))));
        assert.ok(await page.waitFor(handle, 5000), 'no handle beside the table');
        await page.click(...await page.evaluate(placeOf(handle)));
        assert.ok(await page.waitFor(`!!${row('Delete table')}`, 5000), 'the click did not open the table menu');
      };
      const saved = async () => (await ctx.cli.run(['read', root, tab])).stdout;
      await page.click(...await page.evaluate(placeOf(handle)));
      assert.ok(await page.waitFor(`!!${row('Delete table')}`, 5000), 'the click did not open the table menu');
      assert.deepEqual(await inEditor(page, rows), ['Comment', 'Add a reaction', 'Full page width', 'Table left ✓', 'Table center', 'Table right',
        'All borders ✓', 'Row lines only', 'No borders', 'Delete table']);
      assert.match(await inEditor(page, `(${tableMenu})?.textContent`), /Full page width\s*Table alignment\s*Table left.*Table right\s*Table borders\s*All borders/);

      // Each row sets the table, saves it and says so; a row that is already so says nothing.
      await clickInEditor(page, row('Table center'));
      assert.ok(await until(async () => /<table[^>]* align='center'/.test(await saved()), 10000), `the alignment was not saved: ${await saved()}`);
      assert.ok(await said('Table aligned center'), 'the alignment was not said');
      await openMenu();
      await clickInEditor(page, row('Row lines only'));
      assert.ok(await until(async () => /<table[^>]* borders='horizontal'/.test(await saved()), 10000), `the borders were not saved: ${await saved()}`);
      await openMenu();
      await clickInEditor(page, row('Full page width'));
      assert.ok(await until(async () => /<table[^>]* align='full'/.test(await saved()), 10000), `full page width was not saved: ${await saved()}`);
      assert.ok(await said('Table set to full page width'), 'full page width was not said');
      // Across the page: at least the text's width, and no alignment to choose.
      assert.ok(await inEditor(page, `document.querySelector('.doc-text table').getBoundingClientRect().width >= document.querySelector('.doc-text > p').getBoundingClientRect().width - 1`), 'a full width table narrower than the text');
      // Its inner edge trades width between the two columns, the table as wide as before; its last edge has no handle.
      const edgeAt = right => `(cell => { const frame = document.querySelector('iframe[name="open-artifacts-shell"]').getBoundingClientRect(); const box = cell.getBoundingClientRect(); return [frame.x + box.right - 2, frame.y + box.top + box.height / 2]; })(document.querySelector('iframe[name="open-artifacts-shell"]').contentDocument.querySelectorAll('.doc-text tr:first-child > *')[${right ? 1 : 0}])`;
      const tableWidth = `Math.round(document.querySelector('.doc-text table')?.getBoundingClientRect().width ?? 0) || null`;
      const wide = await inEditor(page, tableWidth);
      const inner = await page.evaluate(edgeAt(false));
      await page.hover(...inner);
      assert.ok(await page.waitFor(`!!document.querySelector('iframe[name="open-artifacts-shell"]').contentDocument.querySelector('.doc-text .column-resize-handle')`, 5000), 'no handle on the inner edge');
      await page.dragMouse(inner, [inner[0] + 60, inner[1]]);
      const cells = async () => (await ctx.cli.run(['read', root, tab, '--parent', (await saved()).match(/<table id='([^']+)'/)[1]])).stdout;
      assert.ok(await until(async () => /colwidth='\d+'[\s\S]*colwidth='\d+'/.test(await cells()), 10000), `the widths were not saved: ${await cells()}`);
      const kept = [...(await cells()).matchAll(/colwidth='(\d+)'/g)].slice(0, 2).map(match => Number(match[1]));
      assert.ok(Math.abs(kept[0] + kept[1] - wide) <= 2, `the columns ${kept} do not add up to the table's ${wide}`);
      assert.ok(kept[0] > kept[1], `the first column did not take width from the second: ${kept}`);
      assert.ok(Math.abs((await inEditor(page, tableWidth)) - wide) <= 1, 'the table changed width');
      await page.hover(...await page.evaluate(edgeAt(true)));
      await sleep(300);
      assert.equal(await inEditor(page, `document.querySelector('.doc-text .column-resize-handle') ? true : null`), null, 'the last edge has a handle');
      await openMenu();
      assert.deepEqual(await inEditor(page, rows), ['Comment', 'Add a reaction', 'Full page width ✓', 'All borders', 'Row lines only ✓', 'No borders', 'Delete table']);
      await clickInEditor(page, row('Full page width'));
      assert.ok(await until(async () => !/align='full'/.test(await saved()), 10000), `full page width was not taken off: ${await saved()}`);
      assert.ok(await said('Full page width removed'), 'taking full page width off was not said');
      await openMenu();
      await clickInEditor(page, row('Row lines only'));
      await sleep(400);
      assert.match(await saved(), /<table[^>]* borders='horizontal'/);
      await page.press('Escape');

      // In Suggesting the rows show, but each says why it can't be used, and changes nothing.
      await clickInEditor(page, `document.querySelector('button[aria-label="Editing, mode"]')`);
      await clickInEditor(page, `[...document.querySelectorAll('[role^=menuitem]')].find(item => item.textContent.includes('Suggesting'))`);
      assert.ok(await page.waitFor(`document.querySelector('button[aria-label="Suggesting, mode"]')`, 5000), 'Suggesting did not come on');
      await openMenu();
      // Its columns now fill the text, so there is no alignment to choose.
      assert.deepEqual((await inEditor(page, rows)).slice(2), ['Full page width — Switch to Editing to change table width.',
        'All borders — Switch to Editing to change table borders.', 'Row lines only ✓ — Switch to Editing to change table borders.', 'No borders — Switch to Editing to change table borders.', 'Delete table']);
      await page.press('Escape');
      await clickInEditor(page, `document.querySelector('button[aria-label="Suggesting, mode"]')`);
      await clickInEditor(page, `[...document.querySelectorAll('[role^=menuitem]')].find(item => item.textContent.includes('Editing'))`);
      assert.ok(await page.waitFor(`document.querySelector('button[aria-label="Editing, mode"]')`, 5000), 'Editing did not come back');

      // Dropped into the table: refused, nothing moves.
      await page.hover(...await page.evaluate(placeOf(cell('The prompt'))));
      assert.ok(await page.waitFor(handle, 5000), 'no handle beside the table');
      await page.dragDrop(await page.evaluate(placeOf(handle)), await page.evaluate(placeOf(cell('The list'))));
      await sleep(300);
      assert.deepEqual(await inEditor(page, order), before);

      // Dropped at the end of the last line: the table moves there, once.
      await page.hover(...await page.evaluate(placeOf(cell('The prompt'))));
      assert.ok(await page.waitFor(handle, 5000), 'no handle beside the table');
      const end = await page.evaluate(placeOf(paragraph('The last line of the doc.')));
      // Over the drop point, before the drop: a 4 px rounded bar, the accent at half strength, marks where it lands.
      let bar = null;
      await page.dragDrop(await page.evaluate(placeOf(handle)), [end[0] + 150, end[1]], {
        over: async () => {
          await sleep(100);
          bar = await inEditor(page, `(bar => bar ? (style => ({ height: bar.getBoundingClientRect().height, radius: parseFloat(style.borderTopLeftRadius) >= 2,
            color: style.backgroundColor, below: bar.getBoundingClientRect().top >= ${paragraph('The last line of the doc.')}.getBoundingClientRect().bottom - 4 }))(getComputedStyle(bar)) : null)(document.querySelector('.prosemirror-dropcursor-block'))`);
        },
      });
      assert.ok(bar, 'no bar where the table would land');
      assert.equal(bar.height, 4);
      assert.ok(bar.radius, 'the bar has square ends');
      assert.ok(bar.below, 'the bar is not after the last line');
      assert.match(bar.color, /^(color\(srgb 0\.14\d* 0\.49\d* 0\.87\d* \/ 0\.5\)|rgba\(37, 125, 224, 0\.5\))$/);
      const after = ['Tables', 'Above the table.', 'Below the table.', 'The last line of the doc.', 'table'];
      assert.ok(await until(async () => JSON.stringify(await inEditor(page, order)) === JSON.stringify(after), 5000),
        `the table did not move to the end: ${JSON.stringify(await inEditor(page, order))}`);
      assert.equal(await inEditor(page, "document.querySelectorAll('.doc-text table').length || null"), 1);
      // Saved so: the file has the table once, after the last line.
      const markdown = async () => (await ctx.cli.run(['read', root, tab, '--markdown'])).stdout;
      assert.ok(await until(async () => /The last line of the doc\.\s*\n\s*\| Layer \| From \|/.test(await markdown()), 10000), `the move was not saved: ${await markdown()}`);
      assert.equal((await markdown()).match(/\| Layer \|/g).length, 1);

      // Dragged up beside the text, where the pointer is when the table hangs from its handle: the bar shows between
      // the blocks level with it, and the table lands there.
      await page.hover(...await page.evaluate(placeOf(cell('The prompt'))));
      assert.ok(await page.waitFor(handle, 5000), 'no handle beside the moved table');
      const [gutter] = await page.evaluate(placeOf(handle));
      const above = await page.evaluate(placeOf(paragraph('Above the table.'), '2'));
      let between = null;
      await page.dragDrop(await page.evaluate(placeOf(handle)), [gutter, above[1]], {
        over: async () => {
          await sleep(100);
          between = await inEditor(page, `(bar => bar ? Math.abs(bar.getBoundingClientRect().top + 2 - (${paragraph('Tables')} ?? document.querySelector('.doc-text h1')).getBoundingClientRect().bottom) < 40 : null)(document.querySelector('.prosemirror-dropcursor-block'))`);
        },
      });
      assert.equal(between, true, 'no bar between the heading and the paragraph beside the text');
      const back = ['Tables', 'table', 'Above the table.', 'Below the table.', 'The last line of the doc.'];
      assert.ok(await until(async () => JSON.stringify(await inEditor(page, order)) === JSON.stringify(back), 5000),
        `the table did not move up: ${JSON.stringify(await inEditor(page, order))}`);
      assert.equal(await inEditor(page, "document.querySelectorAll('.doc-text table').length || null"), 1);
      assert.deepEqual(page.problems, []);
    } finally {
      await Promise.all([browser.close(), ctx.cli.run(['stop', root])]);
    }
  });

  it('dots beside a picture, a code block and a panel open its menu when clicked and move it when dragged', T, async () => {
    const root = path.join(tmpDir('docs-dots'), 'dots');
    const source = path.join(tmpDir('docs-dots-src'), 'dots.md');
    fs.writeFileSync(source, ['# Dots', '', 'The first line.', '', '```js', 'const answer = 42;', '```', '', '> \u2139\ufe0f A note to keep.', '', '> \u26a0\ufe0f A warning to weigh.', '', 'The last line.', ''].join('\n'));
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Dots'])).lids.f;
    const picture = path.join(path.dirname(source), 'blue.png');
    fs.writeFileSync(picture, png([30, 60, 200], { width: 160, height: 80 }));
    const blob = /\/_blob\/([0-9a-f]+)/.exec((await ctx.cli.run(['upload', root, picture])).stdout)?.[1];
    assert.ok(blob, 'the picture is uploaded');
    await ctx.cli.json(['update', root, JSON.stringify({ tab, ops: [{ op: 'insert', target: { kind: 'root' }, source: { markdown: `![Blue](blob/${blob})` } }] })]);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const dots = "document.querySelector('[data-block-dots] button')";
    const paragraph = text => `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === ${JSON.stringify(text)})`;
    const code = "document.querySelector('.doc-text .code-block pre')";
    const panel = "document.querySelector('.doc-text blockquote.doc-callout')";
    const media = "document.querySelector('.doc-text .doc-media img')";
    const menuWith = words => `[...document.querySelectorAll('[role="menu"]')].find(menu => [...menu.querySelectorAll('[role^="menuitem"]')].some(item => item.textContent.trim() === ${JSON.stringify(words)}))`;
    const rowsOf = menu => `(list => list.length ? list : null)([...(${menu})?.querySelectorAll('[role^="menuitem"]') ?? []].map(item => item.textContent.trim()))`;
    const order = `(blocks => blocks.length ? blocks.map(block => block.matches('.code-block') ? 'code' : block.matches('blockquote') ? 'panel' : block.querySelector('.doc-media') ? 'picture' : block.textContent) : null)([...document.querySelectorAll('.doc-text > *')].filter(block => block.offsetHeight))`;
    const markdown = async () => (await ctx.cli.run(['read', root, tab, '--markdown'])).stdout;
    const said = async text => (await page.evaluateAll(`[...document.querySelectorAll('[aria-live]')].some(e => e.textContent.includes(${JSON.stringify(text)}))`)).includes(true);
    let page;
    const dotsBeside = async (over, kind) => {
      await page.hover(...await page.evaluate(placeOf(over)));
      assert.ok(await page.waitFor(`${dots}?.dataset.kind === ${JSON.stringify(kind)}`, 5000), `no dots beside the ${kind}`);
    };
    try {
      page = await browser.load(url, { ready: textIn('The last line.'), settle: 1500, ignore: [/\/favicon\.ico$/] });
      assert.ok(await page.waitFor(`!!(${media})`, 10000), 'the picture shows');
      assert.deepEqual(await inEditor(page, order), ['Dots', 'The first line.', 'code', 'panel', 'panel', 'The last line.', 'picture']);

      // Over a paragraph: none. Over the picture: dots 6 px left of it, inside the page, saying More actions.
      await page.hover(...await page.evaluate(placeOf(paragraph('The first line.'))));
      await sleep(400);
      assert.equal(await inEditor(page, `${dots} ? true : null`), null, 'dots beside a paragraph');
      await dotsBeside(media, 'picture');
      const placed = await inEditor(page, `(() => {
        const box = ${dots}?.getBoundingClientRect();
        const picture = document.querySelector('.doc-text .doc-media').getBoundingClientRect();
        const pane = document.querySelector('[data-doc-scroll]').getBoundingClientRect();
        return box ? { label: ${dots}.getAttribute('aria-label'), gap: Math.round(picture.left - box.right), size: Math.round(box.width), inPane: box.left >= pane.left } : null;
      })()`);
      assert.deepEqual(placed, { label: 'More actions', gap: 6, size: 26, inPane: true });

      // Clicked: the picture's own menu.
      await page.click(...await page.evaluate(placeOf(dots)));
      assert.ok(await page.waitFor(`!!${menuWith('View larger')}`, 5000), 'the dots did not open the picture menu');
      await page.press('Escape');
      await sleep(300);

      // The code block's dots open its More actions.
      await dotsBeside(code, 'code');
      await page.click(...await page.evaluate(placeOf(dots)));
      assert.ok(await page.waitFor(`!!${menuWith('Delete code block')}`, 5000), 'the dots did not open the code block menu');
      await page.press('Escape');
      await sleep(300);

      // The panel's dots open its actions.
      await dotsBeside(panel, 'panel');
      await page.click(...await page.evaluate(placeOf(dots)));
      assert.ok(await page.waitFor(`!!${menuWith('Delete')}`, 5000), 'the dots did not open the panel menu');
      assert.deepEqual(await inEditor(page, rowsOf(menuWith('Delete'))), ['Comment', 'Add a reaction', 'Delete']);
      assert.equal(await inEditor(page, `(${menuWith('Delete')})?.getAttribute('aria-label')`), 'Panel actions');
      await page.press('Escape');
      assert.ok(await page.waitFor(`!${menuWith('Delete')}`, 5000), 'the panel menu did not close');
      // The dots left the panel selected whole: Shift+F10 opens the same menu.
      await page.press('F10', { shift: true });
      assert.ok(await page.waitFor(`!!${menuWith('Delete')}`, 5000), 'Shift+F10 did not open the panel menu');
      await page.press('Escape');
      await sleep(300);

      // Dragged by its dots to the end of the last line, the code block moves there, once, and is saved so.
      await dotsBeside(code, 'code');
      const end = await page.evaluate(placeOf(paragraph('The last line.')));
      await page.dragDrop(await page.evaluate(placeOf(dots)), [end[0] + 150, end[1] + 4]);
      const moved = ['Dots', 'The first line.', 'panel', 'panel', 'The last line.', 'code', 'picture'];
      assert.ok(await until(async () => JSON.stringify(await inEditor(page, order)) === JSON.stringify(moved), 5000), `the code block did not move: ${JSON.stringify(await inEditor(page, order))}`);
      assert.ok(await until(async () => /The last line\.\s*\n\s*```js\nconst answer = 42;\n```/.test(await markdown()), 10000), `the move was not saved: ${await markdown()}`);
      assert.equal((await markdown()).match(/const answer/g).length, 1);

      // The picture dragged by its dots to the end of the first line goes there, once.
      await dotsBeside(media, 'picture');
      const first = await page.evaluate(placeOf(paragraph('The first line.')));
      await page.dragDrop(await page.evaluate(placeOf(dots)), [first[0] + 150, first[1]]);
      assert.ok(await until(async () => /The first line\.\s*!\[Blue\]/.test(await markdown()), 10000), `the picture did not move: ${await markdown()}`);
      assert.equal((await markdown()).match(/!\[Blue\]/g).length, 1);

      // Delete from the panel's menu: it goes, and that is said.
      await dotsBeside(panel, 'panel');
      await page.click(...await page.evaluate(placeOf(dots)));
      assert.ok(await page.waitFor(`!!${menuWith('Delete')}`, 5000), 'the panel menu did not open');
      await clickInEditor(page, `[...(${menuWith('Delete')}).querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.trim() === 'Delete')`);
      assert.ok(await until(async () => !(await markdown()).includes('A note to keep'), 10000), 'the panel was not deleted');
      assert.ok(await said('Panel deleted'), 'the deletion was not said');

      // In Suggesting, Delete from a panel's menu suggests deleting it (the panel stays until the suggestion is
      // taken), and a drag by the dots moves nothing, as a drag by a table's handle doesn't.
      const item = word => `[...document.querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.trim().startsWith(${JSON.stringify(word)}))`;
      await clickInEditor(page, `document.querySelector('[data-doc-page-card="view"] button[aria-label^="Editing"]')`);
      await clickInEditor(page, item('Suggesting'));
      assert.ok(await page.waitFor(`document.querySelector('button[aria-label="Suggesting, mode"]')`, 5000), 'Suggesting did not come on');
      await dotsBeside(panel, 'panel');
      await page.click(...await page.evaluate(placeOf(dots)));
      assert.ok(await page.waitFor(`!!${menuWith('Delete')}`, 5000), 'the panel menu did not open in Suggesting');
      await clickInEditor(page, `[...(${menuWith('Delete')}).querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.trim() === 'Delete')`);
      const open = async () => (await ctx.cli.json(['read', root, tab, '--suggestions'])).suggestions;
      assert.ok(await until(async () => (await open()).length === 1, 10000), 'deleting the panel in Suggesting made no suggestion');
      assert.ok((await markdown()).includes('A warning to weigh'), 'the panel went at once in Suggesting');
      await dotsBeside(code, 'code');
      const top = await page.evaluate(placeOf(paragraph('The first line.')));
      await page.dragDrop(await page.evaluate(placeOf(dots)), [top[0] + 150, top[1]]);
      await sleep(1000);
      assert.ok(/The last line\.\s*\n\s*```js/.test(await markdown()), `a drag in Suggesting moved the code block: ${await markdown()}`);
      assert.equal((await open()).length, 1);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('a table cut off beside room to spare offers, once, to stretch across the page, and the notice can put it back', T, async () => {
    // A cut-off table used only to scroll: nothing said it could be stretched across the room beside the text.
    const root = path.join(tmpDir('docs-table-tip'), 'tip');
    const source = path.join(tmpDir('docs-table-tip-src'), 'tip.md');
    // Twenty columns of long words: more than the page can fit, so the table stays cut off.
    const columns = Array.from({ length: 20 }, (_, index) => `Measurement ${index + 1}`);
    fs.writeFileSync(source, ['# Wide', '', 'First line.', '', 'Second line.', '', 'Third line.', '', `| ${columns.join(' | ')} |`, `| ${columns.map(() => '---').join(' | ')} |`,
      `| ${columns.map((_, index) => `Quarterly ${index + 1}`).join(' | ')} |`, '', 'After the table.', ''].join('\n'));
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Tip'])).lids.f;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const saved = async () => (await ctx.cli.run(['read', root, tab])).stdout;
    try {
      const page = await browser.load(url, { ready: textIn('After the table.'), settle: 500, ignore: [/\/favicon\.ico$/] });
      assert.ok(await page.waitFor(`document.querySelector('[data-testid="table-tip"]')`, 8000), 'no tip beside the cut-off table');
      assert.match(await inEditor(page, `document.querySelector('[data-testid="table-tip"]')?.textContent`), /See the whole table\s*Stretch it across the page\. The text stays in the center\./);
      assert.equal(await inEditor(page, `document.querySelector('[data-testid="wide-tip"]') ? true : null`), null, 'both tips at once');

      await clickInEditor(page, `document.querySelector('[data-testid="table-tip-action"]')`);
      assert.ok(await until(async () => /<table[^>]* align='full'/.test(await saved()), 10000), `the table was not stretched: ${await saved()}`);
      // Across the room beside the text, no longer cut off.
      const across = `(wrap => wrap ? wrap.scrollWidth - wrap.clientWidth < 2 && wrap.querySelector('table').getBoundingClientRect().width > document.querySelector('.doc-text > p').getBoundingClientRect().width + 400 : null)(document.querySelector('.doc-text > .tableWrapper'))`;
      assert.ok(await until(async () => (await inEditor(page, across)) === true, 5000), 'the table was not stretched across the page');
      assert.ok(await page.waitFor(`[...document.querySelectorAll('[data-testid="table-tip"]')].length === 0`, 5000), 'the tip stayed');
      const undo = `[...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Undo' && button.closest('[role=dialog], [role=alert], [role=status], [data-toast], li'))`;
      assert.ok(await page.waitFor(`!!${undo}`, 5000), 'no notice to put it back');
      assert.match(await inEditor(page, `${undo}?.closest('[role=dialog], [role=alert], [role=status], [data-toast], li')?.textContent ?? null`), /Table set to full page width/);
      await clickInEditor(page, undo);
      assert.ok(await until(async () => !/align='full'/.test(await saved()), 10000), `Undo did not put it back: ${await saved()}`);

      // Once in this browser: opened again, no tip.
      const again = await browser.load(url, { ready: textIn('After the table.'), settle: 3000, ignore: [/\/favicon\.ico$/] });
      assert.equal(await inEditor(again, `document.querySelector('[data-testid="table-tip"]') ? true : null`), null, 'the tip showed again');
      assert.deepEqual(page.problems, []);
    } finally {
      await Promise.all([browser.close(), ctx.cli.run(['stop', root])]);
    }
  });

  it("a table's grips respond independently, its right edge scales the columns, and its plus buttons add a row and a column", T, async () => {
    const root = path.join(tmpDir('docs-resize'), 'resize');
    const source = path.join(tmpDir('docs-resize-src'), 'resize.md');
    fs.writeFileSync(source, ['# Widths', '', 'Above the table.', '', '| Layer | Where it comes from | Decides |', '| --- | --- | --- |',
      '| Rules | The system prompt and the tool guide | Whether to make an artifact |', '| Types | The list the tool gives back | Which type fits |', '',
      'Below the table.', ''].join('\n'));
    const tab = (await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Resize'])).lids.f;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const grip = kind => `document.querySelector('[data-table-grip][data-kind=${kind}]')`;
    const append = kind => `document.querySelector('[data-table-append=${kind}]')`;
    const resize = "document.querySelector('[data-table-resize]')";
    const cell = text => `[...document.querySelectorAll('.doc-text td p, .doc-text th p')].find(p => p.textContent === ${JSON.stringify(text)})`;
    const paragraph = text => `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === ${JSON.stringify(text)})`;
    const pill = element => `(el => el ? (style => [style.width, style.height])(getComputedStyle(el, '::before')) : null)(${element})`;
    // The table's width, the room beside the text, and the width each column is set to (none: null).
    const sizes = `(table => table ? (wrapper => (style => ({
      width: Math.round(table.getBoundingClientRect().width),
      room: Math.min(1200, wrapper.clientWidth - parseFloat(style.paddingRight)),
      set: [...table.rows[0].cells].map(c => c.getAttribute('data-colwidth') && Number(c.getAttribute('data-colwidth'))),
      drawn: [...table.rows[0].cells].map(c => Math.round(c.getBoundingClientRect().width)),
    }))(getComputedStyle(wrapper)))(table.parentElement) : null)(document.querySelector('.doc-text table'))`;
    const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
    try {
      const page = await browser.load(url, { ready: textIn('Above the table.'), settle: 1500, ignore: [/\/favicon\.ico$/] });

      // A cell away from the last row and column still offers both plus buttons. Moving onto a grip keeps them.
      const pluses = `${append('col')} && ${append('row')}`;
      await page.hover(...await page.evaluate(placeOf(cell('Rules'))));
      assert.ok(await page.waitFor(`${grip('col')} && ${grip('row')} && ${resize} && ${pluses}`, 5000), 'missing table controls');
      assert.deepEqual(await inEditor(page, pill(grip('col'))), ['18px', '12px']);
      assert.deepEqual(await inEditor(page, pill(grip('row'))), ['12px', '18px']);
      const ink = kind => inEditor(page, `(el => el && [getComputedStyle(el).color, getComputedStyle(el, '::before').borderColor,
        getComputedStyle(el, '::before').backgroundColor, getComputedStyle(el, '::after').backgroundColor].join(' '))(${grip(kind)})`);
      const resting = { col: await ink('col'), row: await ink('row') };
      for (const kind of ['col', 'row']) {
        const other = kind === 'col' ? 'row' : 'col';
        await page.hover(...await page.evaluate(placeOf(grip(kind))));
        const tip = `Click for ${kind === 'col' ? 'column' : 'row'} options · drag to move`;
        assert.ok(await page.waitFor(textIn(tip), 5000), `missing tooltip: ${tip}`);
        assert.ok(await until(async () => (await ink(kind)) !== resting[kind] && (await ink(other)) === resting[other]),
          `only the hovered ${kind} grip should change colour`);
        assert.ok(await page.waitFor(`document.querySelectorAll('.table-tint-${kind}').length === 3 && !document.querySelector('.table-tint-${other}')`, 5000),
          `the hovered ${kind} grip should highlight just its cells`);
        assert.ok(await page.waitFor(pluses, 5000), 'the plus buttons disappeared over a grip');
      }

      // The resize handle straddles the right border, halfway down the table.
      await page.hover(...await page.evaluate(placeOf(cell('Which type fits'))));
      assert.ok(await page.waitFor(resize, 5000), 'no resize handle');
      const placed = await inEditor(page, `(() => {
        const handle = ${resize}?.getBoundingClientRect();
        const table = document.querySelector('.doc-text table').getBoundingClientRect();
        return handle ? { label: ${resize}.getAttribute('aria-label'), dx: Math.round(handle.left + handle.width / 2 - table.right),
          dy: Math.round(handle.top + handle.height / 2 - table.top - table.height / 2) } : null;
      })()`);
      assert.deepEqual(placed, { label: 'Resize table', dx: 0, dy: 0 });
      assert.deepEqual(await inEditor(page, pill(resize)), ['8px', '36px']);

      // Dragged 150 px left: the table is 150 px narrower, each column set, in the order of their widths before, and
      // drawn at the widths set.
      const before = await inEditor(page, sizes);
      assert.deepEqual(before.set, [null, null, null]);
      const [x, y] = await page.evaluate(placeOf(resize));
      await page.dragMouse([x, y], [x - 150, y], { steps: 8 });
      assert.ok(await until(async () => (await inEditor(page, sizes)).set.every(Boolean), 5000), `no width set: ${JSON.stringify(await inEditor(page, sizes))}`);
      const narrower = await inEditor(page, sizes);
      assert.ok(Math.abs(narrower.width - (before.width - 150)) <= 2, `${before.width} → ${narrower.width}, not 150 px narrower`);
      assert.ok(Math.abs(narrower.set.reduce((all, w) => all + w, 0) - narrower.width) <= 1, `set ${narrower.set}, drawn ${narrower.width} wide`);
      const rank = widths => widths.map((w, i) => i).sort((a, b) => widths[a] - widths[b]).join();
      assert.equal(rank(narrower.set), rank(before.drawn), `${before.drawn} scaled to ${narrower.set}`);
      narrower.set.forEach((w, i) => assert.ok(Math.abs(narrower.drawn[i] - w) <= 1, `column ${i} set to ${w} but drawn ${narrower.drawn[i]} wide`));
      assert.equal(await inEditor(page, "document.querySelector('.doc-text table[data-resizing]') ? true : null"), null, 'still drawn as dragged');

      // One undo takes it back.
      await page.click(...await page.evaluate(placeOf(paragraph('Below the table.'))));
      await page.press('z', mod);
      assert.ok(await until(async () => (await inEditor(page, sizes)).set.every(w => w === null), 5000), `the undo left ${JSON.stringify(await inEditor(page, sizes))}`);
      assert.ok(Math.abs((await inEditor(page, sizes)).width - before.width) <= 1);

      // Dragged far right: no wider than the room beside the text.
      await page.hover(...await page.evaluate(placeOf(cell('Which type fits'))));
      assert.ok(await page.waitFor(resize, 5000), 'no resize handle');
      const [x2, y2] = await page.evaluate(placeOf(resize));
      await page.dragMouse([x2, y2], [x2 + 2000, y2], { steps: 8 });
      assert.ok(await until(async () => (await inEditor(page, sizes)).set.every(Boolean), 5000), 'no width set');
      const widest = await inEditor(page, sizes);
      assert.ok(Math.abs(widest.width - widest.room) <= 1, `${widest.width} px wide, the room is ${widest.room}`);
      // Saved: the file's cells have the widths.
      const html = path.join(tmpDir('docs-resize-out'), 'out.html');
      const exported = async () => (await ctx.cli.run(['export', root, '--tab', tab, '--format', 'html', '--out', html]), fs.readFileSync(html, 'utf8'));
      const share = widest.set.map(w => (w / widest.set.reduce((all, each) => all + each, 0)) * 100);
      const savedShares = async () => [...((await exported()).match(/<colgroup>([\s\S]*?)<\/colgroup>/)?.[1] ?? '').matchAll(/width:([\d.]+)%/g)].map(m => Number(m[1]));
      assert.ok(await until(async () => (shares => shares.length === 3 && shares.every((pct, i) => Math.abs(pct - share[i]) < 0.1))(await savedShares()), 10000),
        `saved ${await savedShares()}, set ${share}`);

      // Once the table stretches past the text, the plus buttons still sit by the first row and under the first column.
      await page.hover(...await page.evaluate(placeOf(cell('Layer'))));
      assert.ok(await page.waitFor(pluses, 5000), 'no plus buttons over the first cell');
      const buttons = await inEditor(page, `(() => {
        const table = document.querySelector('.doc-text table').getBoundingClientRect();
        const first = document.querySelector('.doc-text tr').getBoundingClientRect();
        const col = ${append('col')}.getBoundingClientRect(), row = ${append('row')}.getBoundingClientRect();
        return {
          labels: [${append('col')}.getAttribute('aria-label'), ${append('row')}.getAttribute('aria-label')],
          col: col.left >= table.right - 1 && col.left - table.right <= 8 && col.width <= 32 && col.height === 24 && Math.abs(col.top + col.height / 2 - first.top - first.height / 2) <= 1,
          row: row.top >= table.bottom - 1 && row.top - table.bottom <= 6 && row.width === 24 && row.height <= 30 && Math.abs(row.left - table.left) <= 1,
        };
      })()`);
      assert.deepEqual(buttons, { labels: ['Add column', 'Add row'], col: true, row: true });

      // Click the actual icons. Each adds one line and puts the caret in its first cell.
      const shape = `(t => t ? { rows: t.rows.length, cols: t.rows[0].cells.length, caret: (cell => cell ? [cell.parentElement.rowIndex, cell.cellIndex] : null)(getSelection().anchorNode?.parentElement?.closest('td, th')) } : null)(document.querySelector('.doc-text table'))`;
      await clickInEditor(page, append('col'));
      assert.ok(await until(async () => (await inEditor(page, shape))?.cols === 4, 5000), `no column added: ${JSON.stringify(await inEditor(page, shape))}`);
      assert.deepEqual(await inEditor(page, shape), { rows: 3, cols: 4, caret: [0, 3] });
      await page.hover(...await page.evaluate(placeOf(cell('Types'))));
      assert.ok(await page.waitFor(append('row'), 5000), 'no button to add a row');
      await clickInEditor(page, append('row'));
      assert.ok(await until(async () => (await inEditor(page, shape))?.rows === 4, 5000), `no row added: ${JSON.stringify(await inEditor(page, shape))}`);
      assert.deepEqual(await inEditor(page, shape), { rows: 4, cols: 4, caret: [3, 0] });
      assert.deepEqual(page.problems, []);
    } finally {
      await Promise.all([browser.close(), ctx.cli.run(['stop', root])]);
    }
  });
});

describe(`${TYPE}: long links and refused comments`, { skip: skip() }, () => {
  const ctx = {};
  const LONG = `https://atlas.example.org/trip?legs=${'n12e7-'.repeat(900)}#day-four`;
  const mod = process.platform === 'darwin' ? { meta: true } : { ctrl: true };

  /** Clicks `element` of the editor's frame at `dy` px from its top (its middle when null), once it holds still. */
  async function clickSteady(page, element, dy = null) {
    const where = () =>
      page.evaluate(`(() => {
        const frame = document.querySelector('iframe[name="open-artifacts-shell"]');
        const el = (document => (${element}))(frame.contentDocument);
        el?.scrollIntoView({ block: 'nearest' });
        const rect = el?.getBoundingClientRect();
        if (!rect?.width) return null;
        const x = rect.x + rect.width / 2, y = rect.y + (${dy} ?? rect.height / 2);
        const hit = frame.contentDocument.elementFromPoint(x, y);
        if (!hit || !(hit === el || el.contains(hit))) return null;
        const outer = frame.getBoundingClientRect();
        return [outer.x + x, outer.y + y];
      })()`);
    let last = null;
    let at = null;
    assert.ok(await until(async () => {
      [last, at] = [at, await where()];
      return at && last && at[0] === last[0] && at[1] === last[1];
    }, 10000), `nothing steady to click: ${element}`);
    await page.click(...at);
  }

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    ctx.cli = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('docs-links-state'), 'state'), HOME: tmpDir('docs-links-home'), OPEN_ARTIFACTS_USER: 'E2E' });
    ctx.root = path.join(tmpDir('docs-links-root'), 'route');
    const source = path.join(tmpDir('docs-links-src'), 'route.md');
    fs.writeFileSync(source, '# Route\n\nwhole route\n\nThe ferry leaves at nine.\n');
    const created = await ctx.cli.json(['create', ctx.root, '--markdown', source, '--name', 'Route']);
    ctx.tab = created.lids.f;
  });

  after(async () => {
    await ctx.cli?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('offers Add link and Copy link to selection beside the toolbar’s Link', { ...T, skip: chromeSkip() }, async () => {
    const { url } = await ctx.cli.json(['open', ctx.root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('whole route'), ignore: [/\/favicon\.ico$/] });
      const words = "[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'whole route')";
      await clickSteady(page, words);
      await page.press('Home');
      await page.press('End', { shift: true });
      assert.ok(await page.waitFor(`getSelection().toString() === 'whole route'`, 3000), 'the words are not selected');
      // Mod-k puts the focus in the box once it shows.
      await new Promise(resolve => setTimeout(resolve, 300));
      await page.press('k', mod);
      assert.ok(await page.waitFor(`document.activeElement?.matches('input[aria-label^="Link"]')`, 3000), 'the link box has no focus after Mod-k');
      await page.press('Escape');
      await clickSteady(page, words);
      await page.press('Home');
      await page.press('End', { shift: true });
      const options = `document.querySelector('[data-testid="selbar-link-options"]')`;
      assert.ok(await page.waitFor(`${options}?.getAttribute('aria-label') === 'Link options'`, 5000), 'no Link options beside Link');
      await clickInEditor(page, options);
      const items = `[...document.querySelectorAll('[role="menuitem"]')].map(item => item.textContent.trim())`;
      assert.ok(await page.waitFor(`${items}.some(text => text.startsWith('Add link')) && ${items}.some(text => text.startsWith('Copy link to selection'))`, 5000), 'the options name no Add link and Copy link to selection');
      await clickInEditor(page, `[...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent.trim().startsWith('Add link'))`);
      assert.ok(await page.waitFor(`document.querySelector('input[aria-label="Link text"]')?.value === 'whole route'`, 5000), 'Add link opened no link box on the words');
      // The menu closing does not take the focus back to a toolbar that is gone.
      assert.ok(await page.waitFor(`document.activeElement?.matches('input[aria-label^="Link"]')`, 3000), 'the link box has no focus after Add link');
      await page.press('Escape');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });

  it('keeps the full address of a long web link from the link box to disk and the exports', { ...T, skip: chromeSkip() }, async () => {
    assert.ok(Buffer.byteLength(LONG) > 5000);
    const { url } = await ctx.cli.json(['open', ctx.root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('whole route'), ignore: [/\/favicon\.ico$/] });
      const words = "[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'whole route')";
      await clickSteady(page, words);
      await page.press('Home');
      await page.press('End', { shift: true });
      assert.ok(await page.waitFor(`getSelection().toString() === 'whole route'`, 3000), 'the words are not selected');
      // The editor takes the selection from the page a moment after the keys.
      await new Promise(resolve => setTimeout(resolve, 300));
      await page.press('k', mod);
      const field = `document.querySelector('input[aria-label="Link URL"]')`;
      assert.ok(await page.waitFor(`document.querySelector('input[aria-label="Link text"]')?.value === 'whole route'`, 5000), 'Mod-k opened no link box on the words');
      await clickSteady(page, field);
      assert.ok(await page.waitFor(`document.activeElement === ${field}`, 3000), 'the address field has no focus');

      await page.cdp('Input.insertText', { text: `https://atlas.example.org/trip?legs=${'x'.repeat(8200)}` });
      await page.press('Enter');
      assert.ok(await page.waitFor(`document.querySelector('[data-testid="link-url-problem"]')?.textContent === 'Web addresses can be at most 8,192 bytes long'`, 5000), 'no limit named for a web address over 8,192 bytes');

      await page.evaluateAll(`document.activeElement?.select?.()`);
      await page.cdp('Input.insertText', { text: LONG });
      await page.press('Enter');
      assert.ok(await page.waitFor(`document.querySelector('.doc-text a')?.getAttribute('href') === ${JSON.stringify(LONG)} && document.querySelector('.doc-text a').textContent === 'whole route'`, 5000), 'the link was not set whole on the words');

      const exported = async format => (await ctx.cli.run(['export', ctx.root, '--tab', ctx.tab, '--format', format, '--out', path.join(tmpDir(`docs-links-${format}`), `route.${format === 'markdown' ? 'md' : format}`)])).json;
      let markdown = '';
      assert.ok(await until(async () => {
        const out = await exported('markdown');
        markdown = out?.out ? fs.readFileSync(out.out, 'utf8') : '';
        return markdown.includes(`[whole route](${LONG})`);
      }, 15000), `the markdown export lacks the whole address: ${markdown.slice(0, 200)}`);
      const html = fs.readFileSync((await exported('html')).out, 'utf8');
      assert.ok(html.includes(`href="${LONG}"`), 'the print page lacks the whole address');
      assert.ok(html.includes('#day-four"'), 'the print page lost the fragment');

      await clickInEditor(page, `document.querySelector('.doc-text a')`);
      const card = `document.querySelector('[aria-label="Open link"]')`;
      assert.ok(await page.waitFor(card, 5000), 'no link card');
      const shown = (await page.evaluateAll(`${card} && ${card}.closest('[role="dialog"], [data-link-card], div')?.parentElement?.innerText`)).find(Boolean) ?? '';
      assert.match(shown, /atlas\.example\.org.*…day-four/s, `the card shows a short address: ${shown.slice(0, 120)}`);
      await page.evaluateAll(`window.__opened = []; window.open = (href) => { window.__opened.push(href); return null; }`);
      await clickInEditor(page, card);
      assert.ok(await page.waitFor(`window.__opened?.[0] === ${JSON.stringify(LONG)}`, 5000), 'Open link did not open the whole address');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });

  it('draws a written link to javascript: as words, and a web link as a link', { ...T, skip: chromeSkip() }, async () => {
    const root = path.join(tmpDir('docs-unsafe-link'), 'links');
    const source = path.join(tmpDir('docs-unsafe-link-src'), 'links.md');
    fs.writeFileSync(source, '# Links\n\nAn opening line.\n');
    const born = await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Links']);
    // An agent's update keeps the address it was given in the doc; the page must not make it a link.
    await ctx.cli.json(['update', root, JSON.stringify({ tab: born.lids.f, ops: [{ op: 'insert', target: { kind: 'root' }, source: { markdown: 'See [the bad one](javascript:window.__ran=1) and [the good one](https://example.com/a).' } }] })]);
    assert.match((await ctx.cli.run(['read', root, born.lids.f, '--markdown'])).stdout, /javascript:/, 'the stored doc lost the address, so this test shows nothing');
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('the good one'), ignore: [/\/favicon\.ico$/] });
      const links = `[...document.querySelectorAll('.doc-text a')].map(a => [a.textContent, a.getAttribute('href')])`;
      assert.ok(await page.waitFor(`${links}.length === 2`, 10000), 'the two links are not drawn');
      const drawn = (await page.evaluateAll(`${links}.length === 2 ? ${links} : null`)).find(Boolean);
      assert.deepEqual(drawn, [['the bad one', null], ['the good one', 'https://example.com/a']]);
      assert.deepEqual((await page.evaluateAll(`document.querySelectorAll('a[href^="javascript" i]').length`)).filter(n => n !== 0), []);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });

  it('copies a refused comment draft, and the same text goes through when sent again', { ...T, skip: chromeSkip() }, async () => {
    const added = await ctx.cli.run(['comment-add', ctx.root, 'Is nine still right?', '--on', 'ferry']);
    assert.equal(added.code, 0, added.stderr);
    const { url } = await ctx.cli.json(['open', ctx.root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('The ferry leaves'), ignore: [/\/favicon\.ico$/, /^HTTP 404: .*\/_api\/comments\/reply$/] });
      await clickSteady(page, `document.querySelector('[data-comment-card]')`, 12);
      const box = `document.querySelector('[data-comment-card] [data-comment-composer] textarea')`;
      assert.ok(await page.waitFor(box, 5000), 'no reply box');
      await clickSteady(page, box);
      assert.ok(await page.waitFor(`document.activeElement === ${box}`, 3000), 'the reply box has no focus');
      // One reply goes out naming a thread the server has no record of: it answers 404, a refusal, not a lost connection.
      await page.evaluateAll(`(() => {
        if (window.__refuseNext) return;
        const send = window.fetch;
        window.__refuseNext = true;
        window.fetch = function (input, init) {
          const where = typeof input === 'string' ? input : input?.url ?? String(input);
          if (window.__refuseNext && where.includes('_api/comments/reply') && typeof init?.body === 'string') {
            window.__refuseNext = false;
            init = { ...init, body: JSON.stringify({ ...JSON.parse(init.body), threadId: 'no-such-thread' }) };
            return send.call(this, input, init).then(answer => ((window.__refusedWith = answer.status), answer));
          }
          return send.call(this, input, init);
        };
      })()`);
      const draft = `Moved to ten: the harbour posted a new timetable. ${'Bring the printed tickets, the app ones failed last week. '.repeat(4)}Check again on Friday.`;
      await page.cdp('Input.insertText', { text: draft });
      await page.press('Enter');
      const note = `document.querySelector('[data-testid="refused-draft"]')`;
      assert.ok(await page.waitFor(`${note}?.innerText.includes('The reply could not be saved')`, 8000), 'no note for the refused reply');
      assert.deepEqual((await page.evaluateAll('window.__refusedWith')).filter(Boolean), [404]);
      assert.ok(await page.waitFor(`${note}.innerText.includes('deleted')`, 1000), 'the note gives no advice for a missing thread');
      assert.ok(await page.waitFor(`${box}?.value === ${JSON.stringify(draft)}`, 1000), 'the reply box lost the draft');

      await page.cdp('Browser.grantPermissions', { origin: new URL(url).origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
      const copyDraft = `[...document.querySelectorAll('[data-testid="refused-draft"] button')].find(b => b.textContent.trim() === 'Copy draft')`;
      await clickSteady(page, copyDraft);
      assert.ok(await page.waitFor(`${note}?.dataset.copy === 'copied' && ${note}.innerText.includes('Copied the whole draft')`, 5000), 'Copy draft did not say it copied');
      const held = (await page.evaluateAll(`${note} ? navigator.clipboard.readText() : null`)).find(text => typeof text === 'string');
      assert.equal(held, draft);

      // Where the page has no clipboard, the whole draft is shown, selected, to copy by hand.
      await page.evaluateAll(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })`);
      await clickSteady(page, copyDraft);
      const manual = `${note}?.querySelector('textarea')`;
      assert.ok(await page.waitFor(`${note}?.dataset.copy === 'manual' && ${manual}?.value === ${JSON.stringify(draft)}`, 5000), 'the draft is not shown to copy by hand');
      assert.ok(await page.waitFor(`${manual}.selectionEnd - ${manual}.selectionStart === ${draft.length}`, 2000), 'the shown draft is not selected');

      await clickSteady(page, box);
      await page.press('Enter');
      assert.ok(await until(async () => {
        const { threads } = await ctx.cli.json(['comments', ctx.root, '--json']);
        return threads.some(thread => thread.messages.some(message => message.text === draft));
      }, 10000), 'the same text was not saved when sent again');
      assert.ok(await page.waitFor(`!${box}?.value`, 5000), 'the reply box kept the sent text');
      await clickInEditor(page, `document.querySelector('[data-testid="refused-draft"] button[aria-label="Close"]')`);
      assert.ok(await page.waitFor(`!${note}`, 3000), 'the note did not close');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });
});

describe(`${TYPE} in Chrome: Ask Agent as a comment on an agent chip`, { skip: skip() || chromeSkip() }, () => {
  const ctx = {};
  const AGENT_CHIP = `.doc-text [data-mention="agent"]`;
  const PROMPT = `document.querySelector('[data-testid="ask-prompt"] input')`;
  const firstOption = `document.querySelector('[role="listbox"] [role="option"]')?.textContent`;
  const chips = async page => Math.max(0, ...(await page.evaluateAll(`document.querySelectorAll('${AGENT_CHIP}').length`)));

  async function make(name, markdown) {
    const root = path.join(tmpDir(`docs-ask-${name}`), name);
    const source = path.join(tmpDir(`docs-ask-${name}-src`), `${name}.md`);
    fs.writeFileSync(source, markdown);
    const created = await ctx.cli.json(['create', root, '--markdown', source, '--name', name]);
    return { root, tab: created.lids.f };
  }

  async function opened(root, ready) {
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    const page = await browser.load(url, { ready: textIn(ready), ignore: [/\/favicon\.ico$/, /^HTTP 400: .*\/_api\/comments\/create$/] });
    return { browser, page };
  }

  /** Puts the caret at the end of the paragraph starting with `line` and types ` @` until the menu offers Ask Agent. */
  async function atMenu(page, line, offered = true) {
    await clickInEditor(page, `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith(${JSON.stringify(line)}))`);
    await page.press('End');
    for (let tries = 0; tries < 15; tries++) {
      await page.type(' @');
      const shown = await page.waitFor(`${firstOption}`, 2000);
      if (shown && (!offered || (await page.waitFor(`${firstOption}?.startsWith('Ask Agent')`, 500)))) return;
      await page.press('Backspace');
      await page.press('Backspace');
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    assert.fail(offered ? 'the @ menu never offered Ask Agent first' : 'the @ menu did not open');
  }

  async function prompt(page, line) {
    await atMenu(page, line);
    await page.press('Enter');
    assert.ok(await page.waitFor(`document.activeElement === ${PROMPT}`, 5000), 'Ask Agent opened no prompt');
  }

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    ctx.cli = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('docs-ask-state'), 'state'), HOME: tmpDir('docs-ask-home'), OPEN_ARTIFACTS_USER: 'E2E' });
    Object.assign(ctx, await make('harbour', '# Harbour\n\nThe ferry leaves at nine.\n\nTickets are sold on board.\n\nBikes ride free.\n'));
  });

  after(async () => {
    await ctx.cli?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('puts Ask Agent first in the @ menu while an agent waits; Enter puts the agent chip in and wait gets an @agent thread on it', T, async () => {
    const w = await startWait(ctx, ctx.root, 60);
    const { browser, page } = await opened(ctx.root, 'The ferry leaves');
    try {
      await prompt(page, 'The ferry');
      await page.cdp('Input.insertText', { text: 'Say when the last ferry leaves' });
      await page.press('Enter');
      const got = await w.done;
      assert.equal(got.code, 0, got.stderr);
      // The thread as lines: its number, where it is (the chip's paragraph, by its id), then the person's words.
      assert.match(got.stdout, /^Comment: #1 \(thread c_/m);
      assert.match(got.stdout, /^Where: @Agent \(tab [^;]+; paragraph "The ferry leaves at nine\." \([\w.]+\)\)$/m);
      assert.match(got.stdout, /\n\nSay when the last ferry leaves\n/);
      assert.ok(await page.waitFor(`document.querySelector('${AGENT_CHIP}')?.closest('p')?.textContent.startsWith('The ferry leaves at nine.')`, 5000), 'no agent chip in the line');
      assert.ok(await page.waitFor(`!${PROMPT}`, 3000), 'the prompt stayed open');

      const { threads } = await ctx.cli.json(['comments', ctx.root, '--json']);
      assert.equal(threads.length, 1);
      const [thread] = threads;
      assert.equal(thread.where, '@Agent');
      assert.equal(thread.detail, 'On “@Agent” in: The ferry leaves at nine. @Agent');
      const view = await ctx.cli.run(['read', ctx.root, ctx.tab, '--parent', thread.location.block]);
      const chip = /<mention id='([^']+)' principal='agent'/.exec(view.stdout)?.[1];
      assert.ok(chip, `no agent chip in the block: ${view.stdout}`);
      const stored = JSON.parse(fs.readFileSync(path.join(ctx.root, 'comments.json'), 'utf8'));
      const anchor = JSON.parse((stored.threads ?? stored).find(t => t.id === thread.id).anchor);
      assert.deepEqual(anchor.range, [chip, chip]);

      // What an app shows (wake.request.parts): the words typed, first in what the agent reads, and the chip's line.
      const takenDir = path.join(ctx.root, '_agent', 'taken');
      const sent = fs
        .readdirSync(takenDir)
        .map(name => JSON.parse(fs.readFileSync(path.join(takenDir, name), 'utf8')))
        .find(request => request.context?.comment?.id === thread.id);
      assert.ok(sent, 'no request in _agent/taken');
      assert.equal(sent.userText, 'Say when the last ferry leaves');
      assert.ok(sent.text.startsWith('Say when the last ferry leaves\n\n(The person wrote this in the comment thread on "@Agent"'), sent.text);
      assert.deepEqual(sent.selectionSnapshot, {
        kind: 'line',
        label: 'The ferry leaves at nine.',
        count: 1,
        items: [{ id: thread.location.block, kind: 'block' }],
        text: 'The ferry leaves at nine.',
      });
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });

  it('an Ask whose @agent comment is over 4096 UTF-8 bytes is refused as a comment is: the draft stays, no chip, no thread', T, async () => {
    const w = await startWait(ctx, ctx.root, 60);
    const { browser, page } = await opened(ctx.root, 'Bikes ride free');
    try {
      const before = await chips(page);
      const threads = (await ctx.cli.json(['comments', ctx.root, '--json'])).threads.length;
      await prompt(page, 'Bikes');
      // "@Agent " and 1,364 CJK characters are 4,099 bytes, though far under 4000 characters.
      const wide = '蓝'.repeat(1364);
      await page.cdp('Input.insertText', { text: wide });
      await page.press('Enter');
      assert.ok(await page.waitFor("document.body.innerText.includes('That comment is too long.')", 10000), 'the page does not say the comment is too long');
      assert.equal((await page.evaluateAll(`${PROMPT}?.value`)).find(Boolean), wide, 'the draft stays in the prompt');
      await new Promise(resolve => setTimeout(resolve, 500));
      assert.equal(await chips(page), before, 'no agent chip went in');
      assert.equal((await ctx.cli.json(['comments', ctx.root, '--json'])).threads.length, threads, 'no thread was saved');
      await page.press('Escape');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      w.child.kill();
      await w.exited;
    }
  });

  it('Escape closes the prompt and leaves no chip and no thread', T, async () => {
    const w = await startWait(ctx, ctx.root, 60);
    const { browser, page } = await opened(ctx.root, 'Tickets are sold');
    try {
      const before = await chips(page);
      await prompt(page, 'Tickets');
      await page.cdp('Input.insertText', { text: 'Add the prices' });
      await page.press('Escape');
      assert.ok(await page.waitFor(`!${PROMPT}`, 3000), 'Escape left the prompt open');
      await new Promise(resolve => setTimeout(resolve, 500));
      assert.equal(await chips(page), before);
      assert.equal((await page.evaluateAll(`[...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('Tickets'))?.textContent`)).find(Boolean), 'Tickets are sold on board. ');
      assert.equal((await ctx.cli.json(['comments', ctx.root, '--json'])).threads.length, 1);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      w.child.kill();
      await w.exited;
    }
  });

  it('a refused ask takes its chip out again and keeps the words in the prompt', T, async () => {
    const w = await startWait(ctx, ctx.root, 60);
    const { browser, page } = await opened(ctx.root, 'Tickets are sold');
    try {
      const before = await chips(page);
      // The comment goes out without an anchor: the server answers 400, a refusal, not a lost connection.
      await page.evaluateAll(`(() => {
        if (window.__refuseCreate !== undefined) return;
        const send = window.fetch;
        window.__refuseCreate = true;
        window.fetch = function (input, init) {
          const where = typeof input === 'string' ? input : input?.url ?? String(input);
          if (window.__refuseCreate && where.includes('_api/comments/create') && typeof init?.body === 'string') {
            window.__refuseCreate = false;
            const body = JSON.parse(init.body);
            init = { ...init, body: JSON.stringify({ ...body, input: { ...body.input, anchor: 42 } }) };
            return send.call(this, input, init).then(answer => ((window.__refusedWith = answer.status), answer));
          }
          return send.call(this, input, init);
        };
      })()`);
      await prompt(page, 'Tickets');
      await page.cdp('Input.insertText', { text: 'Add the prices' });
      await page.press('Enter');
      assert.ok(await page.waitFor(`document.querySelector('[data-testid="refused-draft"]')?.innerText.includes('The comment could not be saved')`, 8000), 'no note for the refused ask');
      assert.deepEqual((await page.evaluateAll('window.__refusedWith')).filter(Boolean), [400]);
      assert.ok(await page.waitFor(`document.querySelectorAll('${AGENT_CHIP}').length === ${before}`, 5000), 'the chip stayed in the text');
      assert.ok(await page.waitFor(`${PROMPT}?.value === 'Add the prices'`, 2000), 'the prompt lost the words');
      await page.press('Escape');
      assert.equal((await ctx.cli.json(['comments', ctx.root, '--json'])).threads.length, 1);
      const outline = (await ctx.cli.run(['read', ctx.root, ctx.tab])).stdout;
      assert.equal(outline.match(/<mention user='agent'/g)?.length ?? 0, before, outline);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      w.child.kill();
      await w.exited;
    }
  });

  // #109: the reply box checked "Send to agent" on a follow-up, but the Shell never received a send.
  it('sends a checked follow-up in an agent thread without a typed mention', T, async () => {
    const { root } = await make('follow-up', '# Crossing\n\nTickets are sold on board.\n');
    const { created: id } = await ctx.cli.json(['comment-add', root, 'Tickets cover one crossing.', '--on', 'Tickets']);
    const waiter = await startWait(ctx, root, 30);
    const { browser, page } = await opened(root, 'Tickets are sold');
    try {
      const card = `document.querySelector('[data-comment-card="${id}"]')`;
      await clickInEditor(page, `${card}?.querySelector('[data-comment-message]')`);
      const field = `${card}?.querySelector('textarea')`;
      await clickInEditor(page, field);
      const words = 'Does the return trip need another ticket?';
      await page.cdp('Input.insertText', { text: words });
      assert.ok(await page.waitFor(`${card}?.querySelector('[data-send-to-agent] input:checked:enabled')`, 10000), 'the follow-up should start checked');
      await page.press('Enter');
      assert.ok(await page.waitFor(`${field} && !${field}.value`), 'the reply was not saved');
      const [thread] = (await ctx.cli.json(['comments', root, '--json'])).threads;
      assert.deepEqual(thread.messages.at(-1).to, ['agent']);
      assert.equal((await waiter.done).code, 0, 'the listening session did not receive the reply');
      const taken = path.join(root, '_agent', 'taken');
      const requests = fs.readdirSync(taken).map(name => JSON.parse(fs.readFileSync(path.join(taken, name), 'utf8')));
      assert.deepEqual(requests.map(request => [request.context?.comment?.id, request.userText]), [[id, words]]);
    } finally {
      await browser.close();
      waiter.child.kill();
      await waiter.exited;
    }
  });

  it('an ask made while the server cannot be reached is kept to send later, with its chip in the text', T, async () => {
    const { root } = await make('offline', '# Bikes\n\nBikes ride free.\n');
    let w = await startWait(ctx, root, 60);
    const { browser, page } = await opened(root, 'Bikes ride free');
    const sentRequests = () => fs.readdirSync(path.join(root, '_agent/taken'))
      .map(file => JSON.parse(fs.readFileSync(path.join(root, '_agent/taken', file), 'utf8')));
    try {
      const before = await chips(page);
      await page.evaluateAll(`(() => {
        if (window.__offline !== undefined) return;
        const send = window.fetch;
        window.__offline = true;
        window.fetch = function (input, init) {
          const where = typeof input === 'string' ? input : input?.url ?? String(input);
          if (window.__offline && (where.includes('_api/comments/create') || where.includes('_api/comments/reply'))) return Promise.reject(new TypeError('Failed to fetch'));
          return send.call(this, input, init);
        };
      })()`);
      await prompt(page, 'Bikes');
      await page.cdp('Input.insertText', { text: 'Say where bikes go' });
      await page.press('Enter');
      assert.ok(await page.waitFor(`(document.body?.innerText || '').includes('Couldn’t reach the server')`, 15000), 'no word that the ask was kept');
      assert.ok(await page.waitFor(`!${PROMPT}`, 3000), 'the prompt stayed open');
      assert.equal(await chips(page), before + 1);
      assert.ok(await page.waitFor(`[...document.querySelectorAll('${AGENT_CHIP}')].some(chip => chip.closest('p')?.textContent.startsWith('Bikes ride free.'))`, 2000), 'the chip is not in the line');
      assert.equal((await ctx.cli.json(['comments', root, '--json'])).threads.length, 0);
      await page.evaluateAll(`window.__offline = false; window.dispatchEvent(new Event('online'))`);
      assert.equal((await w.done).code, 0);
      const [thread] = (await ctx.cli.json(['comments', root, '--json'])).threads;
      const sent = sentRequests().find(request => request.context?.comment?.id === thread.id);
      assert.equal(sent?.userText, 'Say where bikes go');
      assert.deepEqual(sent.selectionSnapshot, {
        kind: 'line', label: 'Bikes ride free.', count: 1,
        items: [{ id: thread.location.block, kind: 'block' }], text: 'Bikes ride free.',
      });

      w = await startWait(ctx, root, 60);
      const card = `document.querySelector('[data-comment-card="${thread.id}"]')`;
      await clickInEditor(page, card);
      const box = `${card}.querySelector('[data-comment-composer] textarea')`;
      assert.ok(await page.waitFor(box));
      await clickInEditor(page, box);
      await page.evaluateAll('window.__offline = true');
      const reply = '@Agent Is there a bike rack?';
      await page.cdp('Input.insertText', { text: reply });
      // The second waiter's heartbeat reaches the editor asynchronously. Send once it recognizes the mention.
      assert.ok(await page.waitFor(`${card}?.querySelector('[data-send-to-agent] input:checked:disabled')`, 10000), 'the reply did not recognize the waiting agent');
      await page.press('Enter');
      assert.ok(await page.waitFor(`${card} && !${box}?.value`));
      assert.equal((await ctx.cli.json(['comments', root, '--json'])).threads[0].messages.length, 1);
      await page.evaluateAll(`window.__offline = false; window.dispatchEvent(new Event('online'))`);
      assert.equal((await w.done).code, 0);
      const resent = sentRequests().find(request => request.context?.comment?.messages.at(-1)?.text === reply);
      assert.equal(resent?.userText, reply);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      w.child.kill();
      await w.exited;
    }
  });

  it('offers no Ask Agent without an agent waiting, then shows it without a reload once an agent starts waiting', T, async () => {
    const quiet = await make('quiet', '# Quiet\n\nNobody is listening here.\n');
    const { browser, page } = await opened(quiet.root, 'Nobody is listening');
    let w;
    try {
      await new Promise(resolve => setTimeout(resolve, 2000));
      await atMenu(page, 'Nobody', false);
      const shown = (await page.evaluateAll(`[...document.querySelectorAll('[role="listbox"] [role="option"]')].map(option => option.textContent)`)).find(list => list.length) ?? [];
      assert.ok(shown.includes('Agent'), `no plain Agent mention: ${shown}`);
      assert.ok(!shown.some(label => label.startsWith('Ask Agent')), `Ask Agent offered with no agent: ${shown}`);
      assert.ok(!(await page.waitFor(`document.querySelector('[data-testid="ask-dock"]')`, 500)));
      await page.press('Escape');
      await page.press('Backspace');
      await page.press('Backspace');

      w = await startWait(ctx, quiet.root, 60);
      await atMenu(page, 'Nobody', true);
      await page.press('Escape');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      if (w) {
        w.child.kill();
        await w.exited;
      }
    }
  });

  it('an empty doc docks a prompt with ways to start; a suggestion fills it and Enter sends it on a chip under the title', T, async () => {
    const empty = await make('blank', '# Timetable\n');
    const w = await startWait(ctx, empty.root, 60);
    const { browser, page } = await opened(empty.root, 'Timetable');
    try {
      const dock = `document.querySelector('[data-testid="ask-dock"]')`;
      assert.ok(await page.waitFor(dock, 10000), 'no prompt under the empty doc');
      await clickInEditor(page, `[...document.querySelectorAll('[data-testid="ask-dock"] button')].find(b => b.textContent.trim() === 'Write a first draft')`);
      const field = `${dock}?.querySelector('input')`;
      assert.ok(await page.waitFor(`${field}?.value === 'Write a first draft of a doc about ' && document.activeElement === ${field}`, 3000), 'the suggestion did not fill the prompt');
      await page.cdp('Input.insertText', { text: 'the winter timetable' });
      await page.press('Enter');
      const got = await w.done;
      assert.equal(got.code, 0, got.stderr);
      assert.match(got.stdout, /^Where: @Agent \(tab [^;]+; paragraph [\w.]+\)$/m);
      assert.match(got.stdout, /\n\nWrite a first draft of a doc about the winter timetable\n/);
      assert.ok(await page.waitFor(`!${dock}`, 5000), 'the empty-doc prompt stayed');
      const outline = (await ctx.cli.run(['read', empty.root, empty.tab])).stdout;
      assert.match(outline, /heading='1'>Timetable<\/paragraph>\n<paragraph id='[^']+' h='[^']+'><mention user='agent' label='Agent'\/><\/paragraph>/);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });

  it('the selection toolbar has no Edit with Agent while an agent waits', T, async () => {
    const w = await startWait(ctx, ctx.root, 60);
    const { browser, page } = await opened(ctx.root, 'Tickets are sold');
    try {
      // The page hears that an agent listens within its next status check (every 3 s).
      await new Promise(resolve => setTimeout(resolve, 4000));
      await clickInEditor(page, `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('Tickets'))`);
      await page.press('Home');
      await page.press('End', { shift: true });
      assert.ok(await page.waitFor(`document.querySelector('[role="toolbar"][aria-label="Formatting"]') && ${buttonNamed('Comment')}`, 5000), 'no selection toolbar');
      await new Promise(resolve => setTimeout(resolve, 1000));
      const names = (await page.evaluateAll(`[...(document.querySelector('[role="toolbar"][aria-label="Formatting"]')?.querySelectorAll('button') ?? [])].map(b => b.getAttribute('aria-label') || b.textContent.trim())`)).find(list => list.length) ?? [];
      assert.ok(names.includes('Comment'), `toolbar: ${names}`);
      assert.ok(!names.includes('Edit with Agent'), `toolbar: ${names}`);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      w.child.kill();
      await w.exited;
    }
  });

  it('Ask Agent at the end of the foot toolbar shows while an agent waits and opens the same prompt at the caret', T, async () => {
    const foot = await make('foot', '# Foot\n\nThe pier opens at dawn.\n\nBoats leave hourly.\n');
    const { browser, page } = await opened(foot.root, 'The pier opens');
    const ASK = `document.querySelector('[data-doc-foot] [data-testid="doc-foot-ask"]')`;
    let w;
    try {
      await new Promise(resolve => setTimeout(resolve, 2000));
      assert.ok(!(await page.waitFor(ASK, 500)), 'Ask Agent showed with no agent waiting');
      w = await startWait(ctx, foot.root, 60);
      assert.ok(await page.waitFor(`${ASK}?.textContent === 'Ask Agent'`, 10000), 'Ask Agent did not show once an agent waited');
      await clickInEditor(page, `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('Boats leave'))`);
      await page.press('End');
      await clickInEditor(page, ASK);
      assert.ok(await page.waitFor(`document.activeElement === ${PROMPT} && ${ASK}?.getAttribute('aria-pressed') === 'true'`, 5000), 'Ask Agent opened no prompt');
      await page.cdp('Input.insertText', { text: 'Say when the last boat leaves' });
      await page.press('Enter');
      const got = await w.done;
      assert.equal(got.code, 0, got.stderr);
      assert.match(got.stdout, /^Where: @Agent \(tab [^;]+; paragraph "Boats leave hourly\." \([\w.]+\)\)$/m);
      assert.match(got.stdout, /\n\nSay when the last boat leaves\n/);
      assert.ok(await page.waitFor(`document.querySelector('${AGENT_CHIP}')?.closest('p')?.textContent.startsWith('Boats leave hourly.')`, 5000), 'the agent chip is not at the end of the line');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      if (w) {
        w.child.kill();
        await w.exited;
      }
    }
  });
});

describe(`${TYPE} in Chrome: unread comments, comments involving you, links to a selection`, { skip: skip() || chromeSkip() }, () => {
  const ctx = {};
  const card = id => `document.querySelector('[data-comment-card="${id}"]')`;
  const threadOn = async words => (await ctx.cli.json(['comments', ctx.root, '--json'])).threads.find(thread => thread.where?.includes(words));
  const readClipboard = async page => (await page.evaluateAll(`document.querySelector('.doc-text') ? navigator.clipboard.readText() : null`)).find(text => typeof text === 'string');
  /** Selects `words` of the paragraph starting with `start` (a caret before them when `caret`), as a mouse would. */
  const select = (page, start, words, caret = false) =>
    page.evaluateAll(`(() => {
      const p = [...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith(${JSON.stringify(start)}));
      if (!p) return null;
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.data.indexOf(${JSON.stringify(words)});
        if (at < 0) continue;
        p.closest('[contenteditable]')?.focus();
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, ${caret} ? at : at + ${words.length});
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        return true;
      }
      return null;
    })()`);

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    ctx.cli = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('docs-unread-state'), 'state'), HOME: tmpDir('docs-unread-home'), OPEN_ARTIFACTS_USER: 'E2E' });
    ctx.root = path.join(tmpDir('docs-unread-root'), 'trips');
    const source = path.join(tmpDir('docs-unread-src'), 'trips.md');
    fs.writeFileSync(source, '# Trips\n\nThe ferry leaves at nine.\n\nThe bus leaves at ten.\n\nThe train leaves at noon.\n');
    const created = await ctx.cli.json(['create', ctx.root, '--markdown', source, '--name', 'Trips']);
    ctx.tab = created.lids.f;
  });

  after(async () => {
    await ctx.cli?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('marks what the agent writes after the page opened as unread, until it is opened or seen; lists what involves the viewer', T, async () => {
    assert.equal((await ctx.cli.run(['comment-add', ctx.root, 'Is nine still right?', '--on', 'ferry'])).code, 0);
    const ferry = await threadOn('ferry');
    const { url } = await ctx.cli.json(['open', ctx.root, '--json']);
    const browser = await launch();
    try {
      let page = await browser.load(url, { ready: textIn('The ferry leaves'), settle: 1000, ignore: [/\/favicon\.ico$/] });
      assert.ok(await page.waitFor(card(ferry.id), 10000), 'no card for the first thread');
      assert.ok(!(await page.evaluateAll('document.querySelector("[data-unread]")')).some(Boolean), 'a thread there before the first opening is unread');

      // A reply, then a new thread naming the viewer, from the agent while the page is open.
      assert.equal((await ctx.cli.run(['comment-reply', ctx.root, ferry.id, 'The timetable says ten now.'])).code, 0);
      assert.ok(await page.waitFor(`${card(ferry.id)}?.matches('[data-unread]') && ${card(ferry.id)}.getAttribute('aria-label').endsWith('Has an unread reply.')`, 10000), 'the reply is not marked unread');
      assert.equal((await ctx.cli.run(['comment-add', ctx.root, 'Can you book this, @E2E?', '--on', 'bus'])).code, 0);
      const bus = await threadOn('bus');
      assert.ok(await page.waitFor(`${card(bus.id)}?.matches('[data-unread]') && ${card(bus.id)}.getAttribute('aria-label').endsWith('Unread.')`, 10000), 'the new thread is not marked unread');

      // Opening a card reads it; one only seen keeps its dot while the page is open.
      await clickInEditor(page, `${card(bus.id)}.querySelector('p, [data-message], div')`);
      assert.ok(await page.waitFor(`${card(bus.id)}?.matches('[data-open]:not([data-unread])')`, 5000), 'opening the thread did not read it');
      assert.ok(await page.waitFor(`${card(ferry.id)}?.matches('[data-unread]')`, 1000), 'the thread only seen lost its dot');

      // The list: "Involving you" holds the thread naming the viewer; each filter says when it is empty.
      await commentsList(page);
      const list = `document.querySelector('aside[aria-label="Comments"]')`;
      const filterItem = text => `[...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent.trim() === ${JSON.stringify(text)})`;
      assert.ok(await page.waitFor(`${list} && ${buttonNamed('Filter comments')}`, 5000), 'no Filter menu');
      await clickInEditor(page, buttonNamed('Filter comments'));
      assert.ok(await page.waitFor(filterItem('Involving you'), 5000), 'no Involving you filter');
      await clickInEditor(page, filterItem('Involving you'));
      assert.ok(await page.waitFor(`${list}.querySelectorAll('[data-comment-card]').length === 1 && ${list}.querySelector('[data-comment-card="${bus.id}"]')`, 5000), 'Involving you does not show just the thread naming the viewer');
      assert.ok(await page.waitFor(`${buttonNamed('Filter comments')}.getAttribute('aria-pressed') === 'true'`, 5000), 'a filter other than Open does not mark the Filter button');
      await clickInEditor(page, buttonNamed('Filter comments'));
      assert.ok(await page.waitFor(filterItem('Resolved'), 5000), 'no Resolved filter');
      await clickInEditor(page, filterItem('Resolved'));
      assert.ok(await page.waitFor(`${list}.innerText.includes('No resolved comments')`, 5000), 'no empty note for Resolved');
      assert.deepEqual(page.problems, []);
      await page.close();

      // Opened again: what was read or seen is no longer news.
      page = await browser.load(url, { ready: textIn('The ferry leaves'), settle: 1500, ignore: [/\/favicon\.ico$/] });
      assert.ok(await page.waitFor(`${card(ferry.id)} || document.querySelector('aside[aria-label="Comments"]')`, 10000));
      assert.ok(!(await page.evaluateAll('document.querySelector("[data-unread]")')).some(Boolean), 'a thread read or seen is unread again');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });

  it('copies a link to the selected words or the paragraph, and the link washes the words when opened', T, async () => {
    const { url } = await ctx.cli.json(['open', ctx.root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('The train leaves'), settle: 1000, ignore: [/\/favicon\.ico$/] });
      await page.cdp('Browser.grantPermissions', { origin: new URL(url).origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
      assert.ok(await until(() => select(page, 'The bus', 'leaves at ten'), 5000), 'could not select the words');
      await clickInEditor(page, `document.querySelector('[data-testid="selbar-link-options"]')`);
      await clickInEditor(page, `[...document.querySelectorAll('[role=menuitem]')].find(item => item.textContent.startsWith('Copy link to selection'))`);
      assert.ok(await page.waitFor(textIn('Link copied'), 5000), 'the link was not copied');
      const words = await readClipboard(page);
      assert.match(words, new RegExp(`#${ctx.tab}\\.[A-Za-z0-9]+\\.\\d+~[A-Za-z0-9]+\\.\\d+-[A-Za-z0-9]+\\.\\d+$`), words);

      // With only a caret, the key copies a link to its paragraph.
      assert.ok(await until(() => select(page, 'The train', 'noon', true), 5000), 'could not put the caret in');
      await new Promise(resolve => setTimeout(resolve, 300));
      const mods = 1 | (process.platform === 'darwin' ? 4 : 2);
      for (const type of ['rawKeyDown', 'keyUp']) await page.cdp('Input.dispatchKeyEvent', { type, key: 'l', code: 'KeyL', windowsVirtualKeyCode: 76, modifiers: mods });
      assert.ok(await until(async () => { const text = await readClipboard(page); return text !== words && text; }, 5000), 'the key copied nothing new');
      const paragraph = await readClipboard(page);
      assert.match(paragraph, new RegExp(`#${ctx.tab}\\.[A-Za-z0-9]+\\.\\d+$`), paragraph);
      assert.deepEqual(page.problems, []);
      await page.close();

      // The link to the words: the page opens on them, washed for a moment.
      const linked = await browser.load(words, { ready: textIn('The train leaves'), ignore: [/\/favicon\.ico$/] });
      assert.ok(await linked.waitFor(`[...document.querySelectorAll('.doc-place-wash')].map(e => e.textContent).join('') === 'leaves at ten' && document.querySelector('.doc-place-block')?.textContent.startsWith('The bus')`, 10000), 'the linked words were not washed');
      assert.ok(await linked.waitFor(`!document.querySelector('.doc-place-wash')`, 5000), 'the wash did not fade');
      assert.deepEqual(linked.problems, []);
    } finally {
      await browser.close();
    }
  });
});

describe(`${TYPE} in Chrome: the oldest version, copies of versions, a page reloaded before its edits were saved`, { skip: skip() || chromeSkip() }, () => {
  const ctx = {};
  const insert = (tab, markdown) => ({ tab, ops: [{ op: 'insert', target: { kind: 'root' }, source: { markdown } }] });
  const pageSays = words => `document.body?.innerText.includes(${JSON.stringify(words)})`;

  /** A doc made blank by `open`, then written twice by the agent. */
  async function blankThenWritten(name) {
    const root = path.join(tmpDir(`docs-v-${name}`), name);
    fs.mkdirSync(root, { recursive: true });
    const { url } = await ctx.cli.json(['open', root, '--type', TYPE, '--json']);
    const [file] = (await ctx.cli.json(['read', root])).files;
    await ctx.cli.json(['update', root, JSON.stringify(insert(file.id, 'First words from the agent.'))]);
    await ctx.cli.json(['update', root, JSON.stringify(insert(file.id, 'Second words from the agent.'))]);
    return { root, url, tab: file.id };
  }

  async function opened(url, ready) {
    const browser = await launch();
    const page = await browser.load(url, { ready: textIn(ready), ignore: [/\/favicon\.ico$/] });
    return { browser, page };
  }

  /** Opens Version history and picks its oldest row. */
  async function pickOldest(page) {
    await clickOn(page, buttonNamed('Version history'));
    assert.ok(await page.waitFor(`document.querySelectorAll('[data-testid="history-version"]').length === 2`, 10000), 'the history does not list two versions');
    await clickInEditor(page, `[...document.querySelectorAll('[data-testid="history-version"] button[aria-pressed]')].at(-1)`);
    assert.ok(await page.waitFor(`document.querySelector('[data-testid="version-preview"]')`, 5000), 'no version preview');
  }

  /** The More actions button of the version being shown. */
  const pickedMenu = `document.querySelector('[data-testid="history-version"]:has(> div > button[aria-pressed="true"]) [data-testid="history-row-menu"]')`;
  const menuItem = words => `[...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent.trim() === ${JSON.stringify(words)})`;

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    ctx.cli = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('docs-v-state'), 'state'), HOME: tmpDir('docs-v-home'), OPEN_ARTIFACTS_USER: 'E2E' });
  });

  after(async () => {
    await ctx.cli?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('the oldest version of a tab that started blank shows its changes against the tab as first saved', T, async () => {
    const { url } = await blankThenWritten('blank');
    const { browser, page } = await opened(url, 'Second words');
    try {
      await pickOldest(page);
      const status = `document.querySelector('[data-testid="version-status"]')?.textContent ?? ''`;
      assert.ok(await page.waitFor(`(${status}).includes('Compared with the tab as first saved')`, 10000), `status: ${await page.evaluateAll(status)}`);
      assert.ok(await page.waitFor(`document.querySelector('[data-testid="version-compare-menu"]')?.textContent.includes('vs first saved version')`, 3000), 'the compare menu does not say first saved');
      assert.ok(await page.waitFor(`/in this version/.test(document.querySelector('[data-testid="version-changes"]')?.textContent ?? '')`, 3000), 'no changes counted');
      assert.ok(await page.waitFor(`document.querySelector('[data-testid="version-preview"]')?.textContent.includes('First words from the agent.')`, 3000));
      // Nothing is commented on in an earlier version: the comments button says so.
      assert.ok(await page.waitFor(`(b => b?.disabled && b.getAttribute('aria-description') === 'You can’t comment on an earlier version')(document.querySelector('[data-comments-button] button[aria-label="Comments"]'))`, 5000), 'the comments button does not say why it is off');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });

  it('Escape in a past version\'s suggestions sheet closes only the sheet', T, async () => {
    const root = path.join(tmpDir('docs-v-suggested'), 'suggested');
    fs.mkdirSync(root, { recursive: true });
    const { url } = await ctx.cli.json(['open', root, '--type', TYPE, '--json']);
    const [file] = (await ctx.cli.json(['read', root])).files;
    await ctx.cli.json(['update', root, JSON.stringify({ ...insert(file.id, 'A suggested line.'), suggest: true })]);
    await ctx.cli.json(['update', root, JSON.stringify(insert(file.id, 'Plain words after it.'))]);
    const { browser, page } = await opened(url, 'Plain words after it.');
    try {
      // Too narrow for the cards beside the text: they open from a count button in a sheet.
      await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1000, height: 800, deviceScaleFactor: 1, mobile: false });
      await pickOldest(page);
      const count = `document.querySelector('[data-testid="version-suggestions-count"]')`;
      assert.ok(await page.waitFor(`${count}?.textContent === '1 suggestion in this version'`, 10000), 'no count button for the version\'s suggestion');
      await clickInEditor(page, count);
      const sheet = `document.querySelector('[data-testid="version-suggestions-sheet"]')`;
      assert.ok(await page.waitFor(`${sheet}?.textContent.includes('A suggested line.')`, 5000), 'the sheet does not show the suggestion');
      await page.press('Escape');
      assert.ok(await page.waitFor(`!${sheet}`, 5000), 'Escape did not close the sheet');
      assert.ok(await page.waitFor(`document.querySelector('[data-testid="version-preview"]')`, 1000), 'Escape also closed the version preview');
      await page.press('Escape');
      assert.ok(await page.waitFor(`!document.querySelector('[data-testid="version-preview"]')`, 5000), 'a second Escape did not close the preview');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });

  it("a past version's suggestion cards move with the arrow keys, Home and End, show their change with Space, and Escape leaves them", T, async () => {
    const root = path.join(tmpDir('docs-v-cards'), 'cards');
    fs.mkdirSync(root, { recursive: true });
    const { url } = await ctx.cli.json(['open', root, '--type', TYPE, '--json']);
    const [file] = (await ctx.cli.json(['read', root])).files;
    for (const line of ['First suggested line.', 'Second suggested line.', 'Third suggested line.'])
      await ctx.cli.json(['update', root, JSON.stringify({ ...insert(file.id, line), suggest: true })]);
    await ctx.cli.json(['update', root, JSON.stringify(insert(file.id, 'Plain words after it.'))]);
    const { browser, page } = await opened(url, 'Plain words after it.');
    try {
      // Wide enough for the cards beside the text.
      await page.cdp('Emulation.setDeviceMetricsOverride', { width: 2400, height: 1000, deviceScaleFactor: 1, mobile: false });
      // The version just before the plain words: it holds all three suggestions.
      await clickOn(page, buttonNamed('Version history'));
      const rows = `[...document.querySelectorAll('[data-testid="history-version"] button[aria-pressed]')]`;
      assert.ok(await page.waitFor(`${rows}.length >= 2`, 10000), 'the history lists no earlier version');
      await clickInEditor(page, `${rows}[1]`);
      const cards = `[...document.querySelectorAll('[data-version-suggestion]')]`;
      assert.ok(await page.waitFor(`${cards}.length === 3`, 10000), 'the version does not show three suggestion cards');
      const focused = `(document.activeElement?.closest('[data-version-suggestion]') ? ${cards}.indexOf(document.activeElement) : -1)`;
      await clickInEditor(page, `${cards}[0]`);
      assert.ok(await page.waitFor(`${focused} === 0`, 5000), 'the first card did not take the focus');
      await page.press('End');
      assert.ok(await page.waitFor(`${focused} === 2`, 5000), 'End did not go to the last card');
      await page.press('ArrowUp');
      assert.ok(await page.waitFor(`${focused} === 1`, 5000), 'ArrowUp did not go to the card above');
      await page.press('Home');
      assert.ok(await page.waitFor(`${focused} === 0`, 5000), 'Home did not go to the first card');
      await page.press(' ');
      assert.ok(await page.waitFor(`${cards}[0]?.getAttribute('aria-current') === 'true'`, 5000), 'Space did not show the card');
      await page.press('Escape');
      assert.ok(await page.waitFor(`document.activeElement?.matches('[data-testid="history-list"] button[aria-pressed="true"]')`, 5000), 'Escape did not leave the cards for the version in the list');
      assert.ok(await page.waitFor(`document.querySelector('[data-testid="version-preview"]')`, 1000), 'Escape closed the version preview');
    } finally {
      await browser.close();
    }
  });

  it('a copy made while its version is still shown opens in a new tab and says so', T, async () => {
    const { root, url, tab } = await blankThenWritten('copied');
    const { browser, page } = await opened(url, 'Second words');
    try {
      await pickOldest(page);
      await clickInEditor(page, pickedMenu);
      await clickInEditor(page, menuItem('Make a copy'));
      assert.ok(await page.waitFor(pageSays('Copy opened in a new tab'), 10000), 'no word that the copy opened');
      assert.ok(await page.waitFor(`!document.querySelector('[data-testid="version-preview"]')`, 5000), 'the preview stayed');
      const files = (await ctx.cli.json(['read', root])).files;
      assert.equal(files.length, 2);
      const copy = files.find(file => file.id !== tab);
      assert.match(copy.name, /\(version of /);
      assert.ok(await page.waitFor(`[...document.querySelectorAll('.doc-text p')].some(p => p.textContent === 'First words from the agent.') && ![...document.querySelectorAll('.doc-text p')].some(p => p.textContent.startsWith('Second'))`, 5000), 'the copy is not the open tab');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });

  it('a copy made after the person moved on to another version is only announced, with a way to open it', T, async () => {
    const { root, url, tab } = await blankThenWritten('moved-on');
    const { browser, page } = await opened(url, 'Second words');
    try {
      await pickOldest(page);
      // Copy the oldest version, then pick the newest before the copy is done.
      await clickInEditor(page, pickedMenu);
      assert.ok(await page.waitFor(menuItem('Make a copy'), 3000), 'no More actions menu');
      await page.evaluate(`(document => {
        (${menuItem('Make a copy')}).click();
        document.querySelector('[data-testid="history-version"] button[aria-pressed]').click();
      })(document.querySelector('iframe[name="open-artifacts-shell"]').contentDocument)`);
      assert.ok(await page.waitFor(pageSays('Copy created'), 10000), 'no word that the copy was made');
      assert.equal(await page.waitFor(pageSays('Copy opened in a new tab'), 500), false, 'the copy opened over the version picked since');
      assert.ok(await page.waitFor(`document.querySelector('[data-testid="version-preview"]')`, 3000), 'the preview of the version picked since closed');
      await clickInEditor(page, `[...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Open')`);
      assert.ok(await page.waitFor(`!document.querySelector('[data-testid="version-preview"]')`, 5000), 'the preview stayed');
      assert.ok(await page.waitFor(`[...document.querySelectorAll('.doc-text p')].some(p => p.textContent === 'First words from the agent.') && ![...document.querySelectorAll('.doc-text p')].some(p => p.textContent.startsWith('Second'))`, 5000), 'the copy is not the open tab');
      const files = (await ctx.cli.json(['read', root])).files;
      assert.equal(files.length, 2);
      assert.ok(files.some(file => file.id !== tab && /\(version of /.test(file.name)));
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });

  it('the version list titles rows by their time, folds one author\'s run under a caret, and its Files list the doc\'s pictures', T, async () => {
    const { root, url, tab } = await blankThenWritten('folded');
    await ctx.cli.json(['update', root, JSON.stringify(insert(tab, 'Third words from the agent.'))]);
    const { browser, page } = await opened(url, 'Third words');
    try {
      await clickOn(page, buttonNamed('Version history'));
      const rows = `[...document.querySelectorAll('[data-testid="history-version"]')]`;
      assert.ok(await page.waitFor(`${rows}.length === 2`, 10000), 'not the current version and one folded row');
      assert.ok(await page.waitFor(`/^Today at .+Current/.test(${rows}[0].querySelector('button[aria-pressed]').textContent)`, 3000), 'the current row is not titled by its time');
      assert.ok(await page.waitFor(`document.querySelector('[data-testid="history-group-count"]')?.textContent.includes('2 versions')`, 3000), 'the folded row does not count its versions');
      assert.equal(await page.waitFor(`document.querySelector('[data-testid="history-restore"], [data-testid="history-copy"]')`, 300), false, 'buttons under a row');
      const toggle = `document.querySelector('[data-testid="history-group-toggle"]')`;
      assert.ok(await page.waitFor(`${toggle}?.getAttribute('aria-label') === 'Show 2 versions'`, 3000), 'the caret does not say what it shows');
      await clickInEditor(page, toggle);
      assert.ok(await page.waitFor(`${rows}.length === 4 && ${toggle}.getAttribute('aria-label') === 'Hide 2 versions'`, 3000), 'the folded row did not open');
      // Restore from the folded row's More actions: it is picked, and the restore asks first.
      await clickInEditor(page, `${rows}[1].querySelector('[data-testid="history-row-menu"]')`);
      await clickInEditor(page, menuItem('Restore this version'));
      assert.ok(await page.waitFor(`document.querySelector('[data-testid="version-preview"]') && [...document.querySelectorAll('[role="alertdialog"], [role="dialog"]')].some(dialog => dialog.textContent.includes('Restore this version'))`, 5000), 'the restore did not ask first');
      await page.press('Escape');
      assert.ok(await page.waitFor(`![...document.querySelectorAll('[role="alertdialog"], [role="dialog"]')].some(dialog => dialog.textContent.includes('Restore this version'))`, 3000), 'Escape did not cancel the restore');
      // Files: none yet, then the picture the agent adds. (The dialog's backdrop fades out over the panel first.)
      const filesTab = `document.querySelector('[data-testid="rail-tab-files"]')`;
      assert.ok(await page.waitFor(`(t => { const r = t?.getBoundingClientRect(); return !!r && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === t; })(${filesTab})`, 3000), 'the Files tab is covered');
      await clickInEditor(page, filesTab);
      const files = `document.querySelector('[data-testid="files-list"]')?.textContent`;
      assert.ok(await page.waitFor(`${files}?.includes('Images, videos, and other files added to this document will appear here.')`, 5000), `no empty Files: ${(await page.evaluateAll(`${files} ?? null`)).filter(Boolean)}`);
      assert.ok(await page.waitFor(`!document.querySelector('[data-testid="version-preview"]')`, 3000), 'the preview stayed over Files');
      const picture = path.join(tmpDir('docs-v-files'), 'red.png');
      fs.writeFileSync(picture, png([200, 30, 30], { width: 40, height: 30 }));
      const blob = /\/_blob\/([0-9a-f]+)/.exec((await ctx.cli.run(['upload', root, picture])).stdout)?.[1];
      assert.ok(blob, 'the picture is uploaded');
      await ctx.cli.json(['update', root, JSON.stringify(insert(tab, `![Red square](blob/${blob})`))]);
      assert.ok(await page.waitFor(`(rows => rows.length === 1 && rows[0].textContent.startsWith('Image · '))(document.querySelectorAll('[data-testid="files-row"]'))`, 10000), 'Files does not list the picture');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });

  it('Files puts what no tab shows first, deletes it for everyone after a confirm, and holds back one just added', T, async () => {
    const { root, url, tab } = await blankThenWritten('files-delete');
    const call = (verb, at, body) => ctx.cli.json([verb, at, JSON.stringify(body)]);
    const dir = tmpDir('docs-v-files-delete');
    const upload = async (name, color) => {
      const picture = path.join(dir, name);
      fs.writeFileSync(picture, png(color, { width: 20, height: 20 }));
      const id = /\/_blob\/([0-9a-f]+)/.exec((await ctx.cli.run(['upload', root, picture])).stdout)?.[1];
      assert.ok(id, `${name} is not uploaded`);
      return id;
    };
    const shown = await upload('shown.png', [200, 30, 30]);
    const spare = await upload('spare.png', [30, 200, 30]);
    const fresh = await upload('fresh.png', [30, 30, 200]);
    const old = await upload('old.png', [90, 90, 90]);
    await ctx.cli.json(['update', root, JSON.stringify(insert(tab, `![Shown](blob/${shown})`))]);
    // One in a tab that was deleted since.
    const made = await call('batch', root, { batch: [{ verb: 'create', object: 'file', payload: { birthName: 'Spare' } }] });
    const spareTab = made.acks[0].minted;
    await ctx.cli.json(['update', root, JSON.stringify(insert(spareTab, 'Spare words.'))]);
    await ctx.cli.json(['update', root, JSON.stringify(insert(spareTab, `![Old](blob/${old})`))]);
    await call('delete', root, { ref: { object: 'file', id: spareTab } });
    // The agent's uploads count as the owner's, from when they arrived.
    const records = path.join(root, 'doc', '.uploads.json');
    const kept = JSON.parse(fs.readFileSync(records, 'utf8'));
    assert.deepEqual([shown, spare, fresh, old].map(id => kept[id]?.by), ['owner', 'owner', 'owner', 'owner'], 'the uploads are not recorded as the owner’s');
    // Aged past their first minutes, but one added just now by someone else (held back for those minutes).
    const aged = new Date(Date.now() - 11 * 60_000).toISOString();
    fs.writeFileSync(records, JSON.stringify({ [shown]: { by: 'owner', at: aged }, [spare]: { by: 'owner', at: aged }, [old]: { by: 'owner', at: aged }, [fresh]: { by: 'someone', at: new Date().toISOString() } }));
    let fresh2 = null;
    const { browser, page } = await opened(url, 'Second words');
    const row = id => `document.querySelector('[data-testid="files-row"][data-file="${id}"]')`;
    try {
      await clickOn(page, buttonNamed('Version history'));
      await clickInEditor(page, `document.querySelector('[data-testid="rail-tab-files"]')`);
      const sections = `[...document.querySelectorAll('[data-testid="files-list"] h3')].map(h => h.textContent).join('|')`;
      assert.ok(await page.waitFor(`${sections} === 'Not in this document|In this document'`, 10000), `sections: ${(await page.evaluateAll(sections)).filter(Boolean)}`);
      assert.ok(await page.waitFor(`document.querySelector('[data-testid="files-not-in"]')?.textContent.includes('Anyone who can edit can still open these files.')`, 3000), 'no note under Not in this document');
      assert.ok(await page.waitFor(`${row(shown)}?.closest('[data-testid="files-in"]') && !${row(shown)}.querySelector('[data-testid="files-row-delete"]')`, 3000), 'a picture a tab shows is deletable');
      assert.ok(await page.waitFor(`${row(old)}?.textContent.includes('Used in a deleted tab') && ${row(old)}.querySelector('[data-files-bin="ready"]')`, 3000), 'the deleted tab’s picture is not marked or not deletable');
      const later = `${row(fresh)}?.querySelector('[data-files-bin="later"]')`;
      assert.ok(await page.waitFor(`${later}?.getAttribute('aria-description') === 'Files added in the last 10 minutes can’t be deleted yet.'`, 3000), 'a file just added is not held back');
      assert.ok(await page.waitFor(`document.querySelector('[data-testid="files-delete-all"]')?.textContent === 'Delete 2 files'`, 3000), 'Delete all does not count the ready ones');
      // One at a time: the confirm, then gone for everyone.
      await clickInEditor(page, `${row(spare)}.querySelector('[data-testid="files-row-delete"]')`);
      const dialog = `[...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].find(d => d.textContent.includes('Delete file?'))`;
      assert.ok(await page.waitFor(`${dialog}?.textContent.includes('Earlier versions and deleted tabs that used it will show a placeholder.')`, 3000), 'no confirm');
      await clickInEditor(page, `document.querySelector('[data-testid="files-confirm-delete"]')`);
      assert.ok(await page.waitFor(`!${row(spare)}`, 10000), `the file was not deleted: ${(await page.evaluateAll(`document.querySelector('[data-testid="files-list"]')?.textContent ?? null`)).filter(Boolean)}`);
      assert.ok(await page.waitFor(`document.body.textContent.includes('File deleted')`, 5000), `no toast: ${await page.evaluateAll('document.body.innerText.slice(-400)')}`);
      assert.ok(!fs.readdirSync(path.join(root, '_blobs')).some(name => name.startsWith(spare)), 'the file is still stored');
      // The picture the agent takes out of the text moves up.
      const block = (await ctx.cli.run(['read', root, tab])).stdout.match(new RegExp(`<paragraph id='([^']+)'[^>]*>(?:(?!</paragraph>)[\\s\\S])*${shown}`))?.[1];
      assert.ok(block, 'no id for the picture’s line');
      await call('update', root, { tab, ops: [{ op: 'delete', target: { kind: 'blocks', ids: [block] }, force: true }] });
      assert.ok(await page.waitFor(`${row(shown)}?.closest('[data-testid="files-not-in"]') && ${row(shown)}.querySelector('[data-files-bin="ready"]')`, 10000), 'the picture taken out did not move to Not in this document');
      // Delete all the ready ones: the list asked about, then each in turn.
      await clickInEditor(page, `document.querySelector('[data-testid="files-delete-all"]')`);
      assert.ok(await page.waitFor(`document.querySelector('[data-testid="files-asking"]')?.getAttribute('aria-label') === 'Files to delete' && document.querySelectorAll('[data-testid="files-asking"] [data-testid="files-row"]').length === 2`, 3000), 'Delete all does not list what it deletes');
      await clickInEditor(page, `document.querySelector('[data-testid="files-confirm-delete"]')`);
      assert.ok(await page.waitFor(`document.body.textContent.includes('2 files deleted')`, 10000), 'no "2 files deleted"');
      assert.ok(await page.waitFor(`!${row(shown)} && !${row(old)} && !!${row(fresh)}`, 5000), 'Delete all took the wrong files');
      // Pasted in the page: added by its person, by name.
      await clickInEditor(page, `document.querySelector('[data-testid="rail-tab-files"]')`);
      const pasted = png([250, 200, 0], { width: 12, height: 12 }).toString('base64');
      assert.ok((await page.evaluateAll(`(async () => {
        const p = [...document.querySelectorAll('.doc-text p')].find(each => each.textContent === 'Second words from the agent.');
        if (!p) return null;
        p.closest('[contenteditable]').focus();
        getSelection().collapse(p.firstChild, p.firstChild.data.length);
        const data = new DataTransfer();
        data.items.add(new File([Uint8Array.from(atob(${JSON.stringify(pasted)}), c => c.charCodeAt(0))], 'yellow.png', { type: 'image/png' }));
        p.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
        return true;
      })()`)).includes(true), 'could not paste');
      const yours = `[...document.querySelectorAll('[data-testid="files-in"] [data-testid="files-row"]')].find(r => /Added .+ by \\S/.test(r.textContent))`;
      assert.ok(await page.waitFor(`!!${yours}`, 15000), `the pasted picture is not listed with who added it: ${(await page.evaluateAll(`document.querySelector('[data-testid="files-list"]')?.textContent ?? null`)).filter(Boolean)}`);
      const pastedId = (await page.evaluateAll(`${yours}?.dataset.file ?? null`)).find(Boolean);
      assert.equal(JSON.parse(fs.readFileSync(records, 'utf8'))[pastedId]?.by, 'owner', 'the page’s upload is not recorded as its person’s');
      // The deleted tab brought back: its picture, gone for everyone, is a placeholder, not an error.
      await call('batch', root, { batch: [{ verb: 'create', object: 'file', payload: { undelete: spareTab } }] });
      // In a browser of its own: this one keeps the pictures the list showed.
      fresh2 = await launch();
      // (The picture's own request is the 404 it should be.)
      const back = await fresh2.load(`${url}#${spareTab}`, { ready: textIn('Spare words'), ignore: [/\/favicon\.ico$/, new RegExp(`/_blob/${old}$`)] });
      assert.ok(await back.waitFor(`!!document.querySelector('.doc-text img, .doc-text figure')`, 10000), `no picture in the tab brought back: ${(await back.evaluateAll('document.querySelector(".doc-text")?.innerHTML.slice(0, 400) ?? null')).filter(Boolean)}`);
      // Its version, previewed, says so in the picture's place too.
      await clickOn(back, buttonNamed('Version history'));
      assert.ok(await back.waitFor(`!!document.querySelector('[data-testid="history-version"] button[aria-pressed]')`, 10000), 'no versions');
      const toggle = `document.querySelector('[data-testid="history-group-toggle"][aria-label^="Show"]')`;
      if (await back.waitFor(`!!${toggle}`, 1500)) await clickInEditor(back, toggle);
      const rows = Math.max(0, ...(await back.evaluateAll(`document.querySelectorAll('[data-testid="history-version"]').length`)).filter(n => typeof n === 'number'));
      let missed = false;
      for (let at = 0; at < rows && !missed; at++) {
        await clickInEditor(back, `document.querySelectorAll('[data-testid="history-version"]')[${at}].querySelector('button[aria-pressed]')`);
        missed = await back.waitFor(`document.querySelector('[data-testid="version-image-miss"]')?.textContent === 'Image isn’t available for this version'`, 2000);
      }
      assert.ok(missed, `no version preview says the picture is gone (${rows} rows): ${(await back.evaluateAll(`document.querySelector('[data-version-preview]')?.innerHTML.slice(0, 600) ?? null`)).filter(Boolean)}`);
      await new Promise(resolve => setTimeout(resolve, 800));
      assert.deepEqual(back.problems, [], 'a picture deleted for everyone errors where it was used');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
      await fresh2?.close();
    }
  });

  it('a page reloaded after its saving stopped warns once to check that nothing is missing', T, async () => {
    const { root, url, tab } = await blankThenWritten('reloaded');
    const doc = JSON.parse(fs.readFileSync(path.join(root, 'doc', 'doc.json'), 'utf8')).id;
    assert.ok(doc, 'no doc id');
    const { browser, page } = await opened(url, 'Second words');
    const notice = `document.querySelector('[data-testid="reload-notice"]')`;
    try {
      assert.equal(await page.waitFor(notice, 1000), false);
      // What a page whose saving stopped leaves behind for the next load of the same tab.
      await page.evaluate(`sessionStorage.setItem(${JSON.stringify(`open-artifacts.docs.left-unsaved.${doc}.${tab}`)}, String(Date.now()))`);
      await page.evaluate('setTimeout(() => location.reload(), 0)');
      assert.ok(await page.waitFor(`${notice}?.textContent.includes('If anything is missing, Version history may have it')`, 8000), 'no warning after the reload');
      await clickInEditor(page, `document.querySelector('[data-testid="reload-notice"] button[aria-label="Dismiss"]')`);
      assert.ok(await page.waitFor(`!${notice}`, 3000), 'the warning did not close');
      await page.evaluate('setTimeout(() => location.reload(), 0)');
      assert.ok(await page.waitFor(textIn('Second words'), 15000));
      assert.equal(await page.waitFor(notice, 3000), false, 'the warning came back');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });
});

describe(`${TYPE} in Chrome: tables of contents`, { skip: skip() || chromeSkip() }, () => {
  const ctx = {};
  const LINES = `[...document.querySelectorAll('.doc-text .contents-block .contents-line')].map(line => [line.textContent, line.dataset.step, 'group' in line.dataset])`;
  const linesOf = async page => (await page.evaluateAll(LINES)).find(list => list?.length) ?? [];

  before(() => {
    const { dir } = install(typePath(TYPE), TYPE);
    ctx.cli = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('docs-toc-state'), 'state'), HOME: tmpDir('docs-toc-home'), OPEN_ARTIFACTS_USER: 'E2E' });
  });

  after(async () => {
    await ctx.cli?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('the slash menu puts in a table of contents that lists the headings, follows them as they change, and links to them', T, async () => {
    const root = path.join(tmpDir('docs-toc'), 'guide');
    const source = path.join(tmpDir('docs-toc-src'), 'guide.md');
    fs.writeFileSync(source, ['# Guide', '', 'Intro words.', '', '## Setup', '', '### Install', '', '## Usage', '', 'Closing words.', ''].join('\n'));
    const created = await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Guide']);
    const tab = created.lids.f;
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('Intro words.'), settle: 1000, ignore: [/\/favicon\.ico$/] });
      // The page still moves its lines while it settles, and the click that focuses the text can leave the editor's
      // caret where it was: click twice, until the caret is in the paragraph.
      const caretIn = `getSelection().anchorNode?.parentElement?.closest('.doc-text p')?.textContent ?? null`;
      const twice = async element => {
        await clickInEditor(page, element);
        // Far enough apart not to make a double click.
        await new Promise(resolve => setTimeout(resolve, 800));
        await clickInEditor(page, element);
      };
      assert.ok(await until(async () => {
        await twice(`[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'Intro words.')`);
        return (await page.evaluateAll(caretIn)).includes('Intro words.');
      }, 10000), 'the caret did not land in the intro');
      await page.press('End');
      await page.press('Enter');
      await page.type('/toc');
      assert.ok(await page.waitFor(`document.querySelector('[role="listbox"] [role="option"]')?.textContent.includes('Table of contents')`, 5000), 'the slash menu did not offer a table of contents');
      await page.press('Enter');
      assert.ok(await until(async () => (await linesOf(page)).length === 3, 5000), `no table of contents: ${JSON.stringify(await linesOf(page))}`);
      // The tab's own title stays out; Install sits under Setup, and the top lines read as groups.
      assert.deepEqual(await linesOf(page), [['Setup', '0', true], ['Install', '1', false], ['Usage', '0', true]]);
      assert.ok(await until(async () => /```toc\n+```/.test((await ctx.cli.run(['read', root, tab, '--markdown'])).stdout), 10000), 'the table of contents was not saved as a toc block');

      await ctx.cli.json(['update', root, JSON.stringify({ tab, ops: [{ op: 'insert', target: { kind: 'root' }, source: { markdown: '## Appendix' } }] })]);
      assert.ok(await until(async () => (await linesOf(page)).at(-1)?.[0] === 'Appendix', 10000), `a new heading did not show: ${JSON.stringify(await linesOf(page))}`);

      await clickInEditor(page, `[...document.querySelectorAll('.doc-text .contents-line')].find(a => a.textContent === 'Usage')`);
      assert.ok(await until(async () => (await page.evaluateAll(`getSelection().anchorNode?.parentElement?.closest('h2')?.textContent ?? null`)).includes('Usage'), 5000),
        'the link did not take the caret to its heading');

      const html = path.join(tmpDir('docs-toc-out'), 'guide.html');
      const out = await ctx.cli.run(['export', root, '--tab', tab, '--format', 'html', '--out', html]);
      assert.equal(out.code, 0, out.stderr);
      const printed = fs.readFileSync(html, 'utf8');
      assert.match(printed, /<nav(?: id="[^"]*")? class="contents" aria-label="Table of contents">/);
      assert.match(printed, /<a href="#usage">Usage<\/a>/);

      // By keyboard: an arrow from the line below selects it whole, Enter reaches its links, the arrows move
      // between them, Escape goes back to the block, and Backspace takes it out, saying so.
      const said = async text => (await page.evaluateAll(`[...document.querySelectorAll('[aria-live]')].some(e => e.textContent.includes(${JSON.stringify(text)}))`)).includes(true);
      const focused = async () => (await page.evaluateAll(`document.activeElement?.matches('.contents-line') ? document.activeElement.textContent : null`)).find(Boolean) ?? null;
      const selected = `document.querySelector('.doc-text .contents-block.ProseMirror-selectednode') !== null`;
      // The empty line the slash menu left under it: an arrow up from there selects it.
      const below = `document.querySelector('.doc-text .contents-block')?.nextElementSibling`;
      assert.ok(await until(async () => {
        // The link above scrolled it out of sight.
        await page.evaluateAll(`${below}?.scrollIntoView({ block: 'center' })`);
        await twice(below);
        // selectionchange reaches the editor after the native caret moves. Let it catch up before the arrow.
        await page.evaluateAll('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
        return (await page.evaluateAll(`getSelection().isCollapsed && document.activeElement?.matches('.doc-text') && (getSelection().anchorNode === ${below} || getSelection().anchorNode?.parentElement === ${below})`)).includes(true);
      }, 10000), 'the caret did not land under the table of contents');
      await page.press('ArrowUp');
      assert.ok(await page.waitFor(selected, 5000), `the arrow did not select the table of contents: ${JSON.stringify(await page.evaluateAll(`({ active: document.activeElement?.outerHTML.slice(0, 150), anchor: getSelection().anchorNode?.parentElement?.outerHTML.slice(0, 150), collapsed: getSelection().isCollapsed, below: ${below}?.outerHTML })`))}`);
      assert.ok(await until(() => said('Table of contents selected'), 5000), 'selecting it was not announced');
      await page.press('Enter');
      assert.ok(await until(async () => (await focused()) === 'Setup', 5000), 'Enter did not reach the first link');
      await page.press('ArrowDown');
      assert.ok(await until(async () => (await focused()) === 'Install', 5000), 'the arrow did not move to the next link');
      await page.press('Escape');
      assert.ok(await page.waitFor(selected, 5000), 'Escape did not go back to the block');
      await page.press('Backspace');
      assert.ok(await until(async () => (await linesOf(page)).length === 0, 5000), 'Backspace did not take it out');
      assert.ok(await until(() => said('Table of contents deleted'), 5000), 'taking it out was not announced');
      assert.deepEqual(page.problems, []);
    } finally {
      await Promise.all([browser.close(), ctx.cli.run(['stop', root])]);
    }
  });

  it('in Suggesting mode a table of contents is not taken out by a key, and the text around it still takes suggestions', T, async () => {
    const root = path.join(tmpDir('docs-toc-suggest'), 'notes');
    const source = path.join(tmpDir('docs-toc-suggest-src'), 'notes.md');
    fs.writeFileSync(source, ['# Notes', '', 'Intro words.', '', '```toc', '```', '', '## Setup', '', 'Setup words.', '', '## Usage', '', 'Closing words.', ''].join('\n'));
    await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Notes']);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('Setup words.'), settle: 1000, ignore: [/\/favicon\.ico$/] });
      const said = async text => (await page.evaluateAll(`[...document.querySelectorAll('[aria-live]')].some(e => e.textContent.includes(${JSON.stringify(text)}))`)).includes(true);
      const selected = `document.querySelector('.doc-text .contents-block.ProseMirror-selectednode') !== null`;
      await clickInEditor(page, `document.querySelector('button[aria-label="Editing, mode"]')`);
      await clickInEditor(page, `[...document.querySelectorAll('[role^=menuitem]')].find(item => item.textContent.includes('Suggesting'))`);
      assert.ok(await page.waitFor(`document.querySelector('button[aria-label="Suggesting, mode"] [data-suggest-glyph]')`, 5000), 'Suggesting did not come on with its own icon');

      // A press beside its links selects it; Enter reaches them and Escape comes back.
      const blank = await page.evaluate(`(() => {
        const frame = document.querySelector('iframe[name="open-artifacts-shell"]');
        const rect = frame.contentDocument.querySelector('.doc-text .contents-list').getBoundingClientRect();
        const outer = frame.getBoundingClientRect();
        return [outer.x + rect.right - 24, outer.y + rect.y + rect.height / 2];
      })()`);
      await page.click(...blank);
      assert.ok(await page.waitFor(selected, 5000), 'a press did not select the table of contents');
      await page.press('Enter');
      assert.ok(await page.waitFor(`document.activeElement?.matches('.contents-line')`, 5000), 'Enter did not reach the links');
      await page.press('Escape');
      assert.ok(await page.waitFor(selected, 5000), 'Escape did not go back to the block');

      // Backspace makes no suggestion of it here: the block stays, and nothing says it went.
      await page.press('Backspace');
      await new Promise(resolve => setTimeout(resolve, 1000));
      assert.equal((await page.evaluateAll(`document.querySelectorAll('.doc-text .contents-block').length`)).find(n => n > 0), 1, 'the table of contents went');
      assert.equal(await said('Table of contents deleted'), false, 'it was said to be deleted');

      // The text after it still takes a suggestion where the caret is.
      const words = `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'Setup words.')`;
      const caretIn = `getSelection().anchorNode?.parentElement?.closest('.doc-text p')?.textContent ?? null`;
      assert.ok(await until(async () => {
        await clickInEditor(page, words);
        await new Promise(resolve => setTimeout(resolve, 800));
        await clickInEditor(page, words);
        return (await page.evaluateAll(caretIn)).includes('Setup words.');
      }, 10000), 'the caret did not land in the paragraph');
      await page.press('End');
      await page.press('Enter');
      assert.ok(await page.waitFor(`${words}?.nextElementSibling?.dataset.suggestOp === 'ins'`, 5000), 'Enter did not suggest a paragraph after the one with the caret');

      // The slash menu does with a table of contents what it does with a code block (here: offers it, and the page
      // does not put a whole block in as a suggestion).
      const blocks = async () => (await page.evaluateAll(`document.querySelectorAll('.doc-text .code-block').length`)).find(n => n > 0) ?? 0;
      const tryInsert = async (typed, label) => {
        const before = await blocks();
        await page.type(typed);
        const offered = await page.waitFor(`[...document.querySelectorAll('[role="listbox"] [role="option"]')].some(o => o.textContent.includes(${JSON.stringify(label)}))`, 2000);
        if (offered) await page.press('Enter');
        await new Promise(resolve => setTimeout(resolve, 1000));
        const after = await blocks();
        if (!offered) for (let i = 0; i < typed.length; i++) await page.press('Backspace');
        return { offered, added: after - before };
      };
      const code = await tryInsert('/code', 'Code block');
      const contents = await tryInsert('/toc', 'Table of contents');
      assert.deepEqual(contents, code);
      assert.deepEqual(page.problems, []);
    } finally {
      await Promise.all([browser.close(), ctx.cli.run(['stop', root])]);
    }
  });
});

describe(`${TYPE} in Chrome: a table of contents' bar, and what inserting says`, { skip: skip() || chromeSkip() }, () => {
  const ctx = {};

  before(() => {
    const { dir } = install(typePath(TYPE), TYPE);
    ctx.cli = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('docs-toc-bar-state'), 'state'), HOME: tmpDir('docs-toc-bar-home'), OPEN_ARTIFACTS_USER: 'E2E' });
  });

  after(async () => {
    await ctx.cli?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('a selected table of contents says how to reach its links and its bar, F6 reaches the bar, and its menu takes it out', T, async () => {
    const root = path.join(tmpDir('docs-toc-bar'), 'handbook');
    const source = path.join(tmpDir('docs-toc-bar-src'), 'handbook.md');
    fs.writeFileSync(source, ['# Handbook', '', 'Opening words.', '', '```toc', '```', '', '## Arrival', '', 'Arrival words.', '', '```toc', '```', '', '## Leaving', '', 'Leaving words.', ''].join('\n'));
    await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Handbook']);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('Leaving words.'), settle: 1000, ignore: [/\/favicon\.ico$/] });
      const said = async text => (await page.evaluateAll(`[...document.querySelectorAll('[aria-live]')].some(e => e.textContent.includes(${JSON.stringify(text)}))`)).includes(true);
      const count = async expression => (await page.evaluateAll(expression)).find(n => n > 0) ?? 0;
      const second = `document.querySelectorAll('.doc-text .contents-block')[1]`;
      assert.equal(await count(`document.querySelectorAll('.doc-text .contents-block').length`), 2);
      // No bar until one is selected.
      assert.equal(await count(`document.querySelectorAll('[data-contents-bar]').length`), 0);

      // A press beside the second one's links selects it: its bar shows, and the selection says both ways on.
      const blank = await page.evaluate(`(() => {
        const frame = document.querySelector('iframe[name="open-artifacts-shell"]');
        const rect = frame.contentDocument.querySelectorAll('.doc-text .contents-list')[1].getBoundingClientRect();
        const outer = frame.getBoundingClientRect();
        return [outer.x + rect.right - 24, outer.y + rect.y + rect.height - 6];
      })()`);
      await page.click(...blank);
      assert.ok(await page.waitFor(`${second}?.classList.contains('ProseMirror-selectednode')`, 5000), 'a press did not select the second table of contents');
      assert.ok(await page.waitFor(`${second}?.querySelector('[role="toolbar"][aria-label="Table of contents actions"]')`, 5000), 'its bar did not show');
      assert.ok(await until(() => said('Table of contents selected, press Enter to reach its links, or '), 5000), 'the selection did not say how to reach the links and the bar');
      assert.ok(await said('F6 to reach its actions'), 'the selection did not name the key to the bar');

      // F6 reaches this one's bar; its menu takes it out, says so, and gives the text its keyboard back.
      await page.press('F6');
      assert.ok(await page.waitFor(`document.activeElement?.closest('[data-contents-bar]') && ${second}?.contains(document.activeElement)`, 5000), 'F6 did not reach the bar of the selected table of contents');
      await page.press('Enter');
      assert.ok(await page.waitFor(`[...document.querySelectorAll('[role^=menuitem]')].some(item => item.textContent.includes('Delete table of contents'))`, 5000), 'the menu did not offer to delete it');
      await clickInEditor(page, `[...document.querySelectorAll('[role^=menuitem]')].find(item => item.textContent.includes('Delete table of contents'))`);
      assert.ok(await until(async () => (await count(`document.querySelectorAll('.doc-text .contents-block').length`)) === 1, 5000), 'the menu did not take it out');
      assert.ok(await until(() => said('Table of contents deleted'), 5000), 'taking it out was not announced');
      assert.ok(await page.waitFor(`document.activeElement?.classList.contains('ProseMirror')`, 5000), 'the text did not get the keyboard back');

      // The bar has been reached, and the links were named a moment ago: selecting the other one names neither again.
      const firstContents = `document.querySelector('.doc-text .contents-block')`;
      const selectFirst = async () => {
        const at = await page.evaluate(`(() => {
          const frame = document.querySelector('iframe[name="open-artifacts-shell"]');
          const rect = frame.contentDocument.querySelectorAll('.doc-text .contents-list')[0].getBoundingClientRect();
          const outer = frame.getBoundingClientRect();
          return [outer.x + rect.right - 24, outer.y + rect.y + rect.height - 6];
        })()`);
        await page.click(...at);
        assert.ok(await page.waitFor(`${firstContents}?.classList.contains('ProseMirror-selectednode')`, 5000), 'a press did not select the other table of contents');
      };
      const saidExactly = async text => (await page.evaluateAll(`[...document.querySelectorAll('[aria-live]')].some(e => e.textContent.trim() === ${JSON.stringify(text)})`)).includes(true);
      const awhile = () => page.evaluateAll(`(() => { const was = Date.now; Date.now = () => was() + 3 * 60 * 1000; return true; })()`);
      const leave = async () => {
        await clickInEditor(page, `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'Arrival words.')`);
        assert.ok(await page.waitFor(`${firstContents} && !${firstContents}.classList.contains('ProseMirror-selectednode')`, 5000), 'a press in the text did not leave the table of contents');
      };
      await selectFirst();
      assert.ok(await until(() => saidExactly('Table of contents selected'), 5000), 'a way on the reader has used or just heard was named again');
      // Three minutes later the links, not yet used, are named again; the bar, reached by F6, isn't.
      await leave();
      await awhile();
      await selectFirst();
      assert.ok(await until(() => saidExactly('Table of contents selected, press Enter to reach its links'), 5000), 'after a while away, the links were not named again, or the bar was');
      // Enter reaches the links: from then on, neither is named.
      await page.press('Enter');
      assert.ok(await page.waitFor(`document.activeElement?.matches('a.contents-line') && ${firstContents}?.contains(document.activeElement)`, 5000), 'Enter did not reach the links');
      await page.press('Escape');
      await leave();
      await awhile();
      await selectFirst();
      assert.ok(await until(() => saidExactly('Table of contents selected'), 5000), 'a way on the reader has used was named again');
      // Its bar sits beside it, not over the text: Escape still goes to the page's bar.
      await page.press('Escape');
      assert.ok(await page.waitFor(`document.activeElement?.closest('[role="toolbar"][aria-label="Page"]')`, 5000), 'Escape on a selected table of contents did not reach the page bar');

      // The slash menu says what it put in.
      const words = `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'Leaving words.')`;
      const caretIn = `getSelection().anchorNode?.parentElement?.closest('.doc-text p')?.textContent ?? null`;
      assert.ok(await until(async () => {
        await clickInEditor(page, words);
        await new Promise(resolve => setTimeout(resolve, 800));
        await clickInEditor(page, words);
        return (await page.evaluateAll(caretIn)).includes('Leaving words.');
      }, 10000), 'the caret did not land in the last paragraph');
      await page.press('End');
      await page.press('Enter');
      await page.type('/toc');
      assert.ok(await page.waitFor(`[...document.querySelectorAll('[role="listbox"] [role="option"]')].some(o => o.textContent.includes('Table of contents'))`, 5000), 'the slash menu did not offer a table of contents');
      await page.press('Enter');
      assert.ok(await until(async () => (await count(`document.querySelectorAll('.doc-text .contents-block').length`)) === 2, 5000), 'no table of contents went in');
      assert.ok(await until(() => said('Inserted Table of contents'), 5000), 'inserting it was not announced');
      assert.deepEqual(page.problems, []);
    } finally {
      await Promise.all([browser.close(), ctx.cli.run(['stop', root])]);
    }
  });
});

describe(`${TYPE} in Chrome: the comments button's news, refused replies on suggestions, assigning a comment`, { skip: skip() || chromeSkip() }, () => {
  const ctx = {};
  const card = id => `document.querySelector('[data-comment-card="${id}"]')`;
  const threadOn = async words => (await ctx.cli.json(['comments', ctx.root, '--json'])).threads.find(thread => thread.where?.includes(words));
  const menuItem = text => `[...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent.trim() === ${JSON.stringify(text)})`;
  /** The comments button's dot for news no one has looked at (its tip says "New activity"). */
  const unreadButton = `document.querySelector('[data-comments-button] button[aria-pressed] [data-comments-unread]')`;
  /** Clicks `element` of the editor's frame once it holds still and nothing covers it. */
  async function clickOnTop(page, element) {
    const where = () =>
      page.evaluate(`(() => {
        const frame = document.querySelector('iframe[name="open-artifacts-shell"]');
        const el = (document => (${element}))(frame.contentDocument);
        const rect = el?.getBoundingClientRect();
        if (!rect?.width) return null;
        const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
        const hit = frame.contentDocument.elementFromPoint(x, y);
        if (!hit || !(hit === el || el.contains(hit))) return null;
        const outer = frame.getBoundingClientRect();
        return [outer.x + x, outer.y + y];
      })()`);
    let last = null;
    let at = null;
    assert.ok(await until(async () => {
      [last, at] = [at, await where()];
      return at && last && at[0] === last[0] && at[1] === last[1];
    }, 10000), `nothing steady to click: ${element}`);
    await page.click(...at);
  }

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    ctx.cli = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('docs-g2-state'), 'state'), HOME: tmpDir('docs-g2-home'), OPEN_ARTIFACTS_USER: 'E2E' });
    ctx.root = path.join(tmpDir('docs-g2-root'), 'trips');
    const source = path.join(tmpDir('docs-g2-src'), 'trips.md');
    fs.writeFileSync(source, '# Trips\n\nThe ferry leaves at nine.\n\nThe bus leaves at ten.\n');
    const created = await ctx.cli.json(['create', ctx.root, '--markdown', source, '--name', 'Trips']);
    ctx.tab = created.lids.f;
  });

  after(async () => {
    await ctx.cli?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('marks the comments button while there is news no one has looked at, until the list is opened', T, async () => {
    assert.equal((await ctx.cli.run(['comment-add', ctx.root, 'Is nine still right?', '--on', 'ferry'])).code, 0);
    const ferry = await threadOn('ferry');
    const { url } = await ctx.cli.json(['open', ctx.root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('The ferry leaves'), settle: 1000, ignore: [/\/favicon\.ico$/] });
      assert.ok(await page.waitFor(card(ferry.id), 10000), 'no card for the thread');
      assert.ok(await page.waitFor(`document.querySelector('[data-comments-button]')`, 5000), 'no comments button');
      assert.equal(await page.evaluate(unreadButton), null, 'the button is marked with nothing new');

      assert.equal((await ctx.cli.run(['comment-reply', ctx.root, ferry.id, 'The timetable says ten now.'])).code, 0);
      assert.ok(await page.waitFor(`${unreadButton} && document.querySelector('[data-comments-button] [data-comments-unread]')`, 10000), 'the button does not mark the new reply');

      await commentsList(page);
      assert.ok(await page.waitFor(`document.querySelector('aside[aria-label="Comments"]')`, 5000), 'the list did not open');
      assert.ok(await page.waitFor(`!${unreadButton} && !document.querySelector('[data-comments-unread]')`, 5000), 'the button stays marked after the list was opened');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });

  it('the bar\'s comments button turns comment mode on and off, its menu shows and hides the list, and the comments then show as they did before it opened', T, async () => {
    const ferry = await threadOn('ferry');
    const { url } = await ctx.cli.json(['open', ctx.root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('The ferry leaves'), settle: 1000, ignore: [/\/favicon\.ico$/] });
      const list = `document.querySelector('aside[aria-label="Comments"]')`;
      const margin = `document.querySelector('[data-margin] [data-comment-card="${ferry.id}"]')`;
      const tools = `document.querySelector('[data-annotate-toolbar]')`;
      // The button is in the Shell's bar, the list and the cards in the page's frame.
      const nowhere = async expression => !(await page.evaluateAll(`Boolean(${expression})`)).includes(true);
      const pressed = value => page.waitFor(`${COMMENTS_BUTTON}?.getAttribute('aria-pressed') === '${value}'`, 5000);
      assert.ok(await page.waitFor(margin, 10000), 'no card in the margin');
      assert.ok(await pressed(false), 'the button is pressed with comment mode off');
      assert.match(await page.evaluate(`${COMMENTS_BUTTON}.getAttribute('aria-label')`), /^Comment or mark/);

      // The button: comment mode, with the annotation tools in place of the toolbar at the foot of the page.
      await clickOn(page, COMMENTS_BUTTON);
      assert.ok((await pressed(true)) && (await page.waitFor(`${tools} && !document.querySelector('[data-doc-foot]')`, 5000)), 'the button did not turn comment mode on');
      await clickOn(page, COMMENTS_BUTTON);
      assert.ok((await pressed(false)) && (await until(() => nowhere(tools), 5000)), 'the button did not turn comment mode off');

      // A card beside the text, a flat row in the list.
      assert.ok(await page.waitFor(`getComputedStyle(${margin}).boxShadow !== 'none'`, 3000), 'the margin card is not a card');
      await commentsList(page);
      assert.ok(await page.waitFor(list, 5000), 'the menu did not open the list');
      const row = `${list}.querySelector('[data-comment-card="${ferry.id}"]')`;
      assert.ok(await page.waitFor(`getComputedStyle(${row}).boxShadow === 'none' && getComputedStyle(${row}).borderTopLeftRadius === '0px'`, 3000), 'a thread in the list is drawn as a card');
      await commentsList(page, false);
      assert.ok(await until(() => nowhere(list), 5000), 'the menu did not close the list');
      assert.ok(await page.waitFor(margin, 5000), 'the list did not close back to the margin');

      // Escape in the list, with no thread open in it, closes it.
      await commentsList(page);
      assert.ok(await page.waitFor(list, 5000), 'the list did not open again');
      await page.evaluate(`document.querySelector('iframe[name="open-artifacts-shell"]').contentDocument.querySelector('aside[aria-label="Comments"] button[aria-label="Close comments"]').focus()`);
      await page.press('Escape');
      assert.ok(await until(() => nowhere(list), 5000), 'Escape did not close the list');

      // Opened over hidden comments, the list closes back to hidden.
      await clickInEditor(page, `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('The bus'))`);
      await page.press('c', { alt: true, shift: true });
      assert.ok(await until(() => nowhere(margin), 5000), 'Alt-Shift-C did not hide the comments');
      await commentsList(page);
      assert.ok(await page.waitFor(`${list}?.querySelector('[data-comment-card="${ferry.id}"]')`, 5000), 'the list did not open over hidden comments');
      await commentsList(page, false);
      assert.ok(await until(() => nowhere(list), 5000), 'the list did not close');
      await new Promise(resolve => setTimeout(resolve, 300));
      assert.ok(await nowhere(margin), 'the comments came back to the margin');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });

  it('a refused reply on a suggestion says where its words are, and Reply on the card brings them back', T, async () => {
    const suggested = await ctx.cli.json(['update', ctx.root, JSON.stringify({ tab: ctx.tab, suggest: true, ops: [{ op: 'replace', target: { kind: 'find', text: 'ten' }, source: { text: 'eleven' } }] })]);
    const suggestion = `document.querySelector('[data-suggest-card="${suggested.suggestId}"]')`;
    const reply = `[...(${suggestion})?.querySelectorAll('button') ?? []].find(b => b.textContent.trim() === 'Reply')`;
    const box = `document.querySelector('[data-comment-card="new"] textarea')`;
    const note = `document.querySelector('[data-testid="refused-draft"]')`;
    const { url } = await ctx.cli.json(['open', ctx.root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('The bus leaves'), settle: 1000, ignore: [/\/favicon\.ico$/] });
      assert.ok(await page.waitFor(suggestion, 10000), 'no card for the suggestion');
      // The server turns new comments down (a conflict: neither a lost connection nor a known reason); `__hold` keeps
      // the answer back until `__answer()` is called. In every frame: the calls may go out from the Shell's page.
      await page.evaluateAll(`(() => {
        if (window.__refusing) return;
        const send = window.fetch;
        window.__refusing = true;
        window.fetch = function (input, init) {
          const where = typeof input === 'string' ? input : input?.url ?? String(input);
          if (where.includes('_api/comments/create')) {
            const no = () => new Response(JSON.stringify({ code: 'conflict', message: 'Try again later.' }), { status: 409, headers: { 'content-type': 'application/json' } });
            if (!window.__hold) return Promise.resolve(no());
            return new Promise(done => (window.__answer = () => done(no())));
          }
          return send.call(this, input, init);
        };
      })()`);

      // Refused with the box still open: the words stay in it. Reply shows on the card once it is picked.
      await clickInEditor(page, `${suggestion}.querySelector('p, div')`);
      await clickInEditor(page, reply);
      assert.ok(await page.waitFor(box, 5000), 'Reply opened no box');
      // The card slides to its place under the words: click it once it is there, clear of the cards over the page.
      await clickOnTop(page, box);
      assert.ok(await page.waitFor(`document.activeElement === ${box}`, 3000), 'the box has no focus');
      await page.cdp('Input.insertText', { text: 'Eleven is too late.' });
      await page.press('Enter');
      assert.ok(await page.waitFor(`${note}?.innerText.includes('The reply could not be saved') && ${note}.innerText.includes('Your words are back in the reply box')`, 8000), 'no note for the refused reply in its box');
      assert.ok(await page.waitFor(`${box}?.value === 'Eleven is too late.'`, 2000), 'the box lost the words');
      await clickInEditor(page, `document.querySelector('[data-testid="refused-draft"] button[aria-label="Close"]')`);
      assert.ok(await page.waitFor(`!${note}`, 3000), 'the note did not close');

      // Refused after the box was closed: kept for the card, and Reply on it puts them back.
      await page.evaluateAll(`window.__hold = true`);
      await clickOnTop(page, box);
      await page.press('Enter');
      assert.ok(await page.waitFor(`typeof window.__answer === 'function'`, 5000), 'the reply was not sent');
      // The box is busy while it sends; its Cancel still closes it.
      await clickInEditor(page, `[...document.querySelectorAll('[data-comment-card="new"] button')].find(b => b.textContent.trim() === 'Cancel')`);
      await clickInEditor(page, buttonNamed('Discard'));
      assert.ok(await page.waitFor(`document.querySelector('.doc-text') && !${box}`, 5000), 'the box did not close');
      await page.evaluateAll(`window.__answer?.()`);
      assert.ok(await page.waitFor(`${note}?.innerText.includes('Your words are kept until you reload or leave this page')`, 8000), 'no note for the reply refused after its box closed');
      await clickInEditor(page, `${suggestion}.querySelector('p, div')`);
      await clickInEditor(page, reply);
      assert.ok(await page.waitFor(`${box}?.value === 'Eleven is too late.'`, 5000), 'Reply on the card did not bring the words back');
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });

  it('a talk on a suggestion says who accepted it, and Undo takes that back', T, async () => {
    const suggested = await ctx.cli.json(['update', ctx.root, JSON.stringify({ tab: ctx.tab, suggest: true, ops: [{ op: 'replace', target: { kind: 'find', text: 'nine' }, source: { text: 'eight' } }] })]);
    const suggestion = `document.querySelector('[data-suggest-card="${suggested.suggestId}"]')`;
    const reply = `[...(${suggestion})?.querySelectorAll('button') ?? []].find(b => b.textContent.trim() === 'Reply')`;
    const box = `document.querySelector('[data-comment-card="new"] textarea')`;
    const { url } = await ctx.cli.json(['open', ctx.root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('The ferry leaves'), settle: 1000, ignore: [/\/favicon\.ico$/] });
      assert.ok(await page.waitFor(suggestion, 10000), 'no card for the suggestion');
      // Another suggestion's card sits next to this one: click what is on top.
      await clickOnTop(page, `${suggestion}.querySelector('p, div')`);
      await clickOnTop(page, reply);
      assert.ok(await page.waitFor(box, 5000), 'Reply opened no box');
      await clickOnTop(page, box);
      assert.ok(await page.waitFor(`document.activeElement === ${box}`, 3000), 'the box has no focus');
      await page.cdp('Input.insertText', { text: 'Eight is earlier.' });
      await page.press('Enter');
      const threads = () => JSON.parse(fs.readFileSync(path.join(ctx.root, 'comments.json'), 'utf8')).threads;
      const talkOf = thread => JSON.parse(thread.anchor).talk;
      let talk;
      assert.ok(await until(() => (talk = threads().find(thread => talkOf(thread)?.suggestion === suggested.suggestId)) !== undefined, 10000), 'the reply made no thread that keeps which suggestion it talks about');
      const saved = () => talkOf(threads().find(thread => thread.id === talk.id));
      const line = `${card(talk.id)}?.querySelector('[data-testid="closed-talk"]')`;
      assert.ok(await page.waitFor(card(talk.id), 5000), 'no card for the talk');
      assert.ok(await page.evaluateAll(`!${line}`).then(all => all.every(Boolean)), 'a pending suggestion’s talk says it is closed');

      await clickInEditor(page, `${suggestion}.querySelector('button[aria-label^="Accept suggestion:"]')`);
      assert.ok(await page.waitFor(`${line}?.textContent.trim() === 'Accepted by E2E'`, 10000), 'the talk does not say who accepted it');
      assert.ok(await until(() => saved().closed?.gone === 'accepted', 5000), 'the thread does not keep how it went');

      const undo = `[...document.querySelectorAll('[data-suggest-notice] button')].find(button => button.textContent.trim() === 'Undo')`;
      await clickInEditor(page, undo);
      assert.ok(await page.waitFor(`${suggestion} && !${line}`, 10000), 'Undo left the talk closed');
      assert.ok(await until(() => saved().closed === undefined, 5000), 'the thread still keeps the taken-back decision');
      // The agent withdraws its suggestion from the command line: the talk says so. This leaves the words as they were,
      // and no open thread on them, for what comes next.
      const open = JSON.parse((await ctx.cli.run(['read', ctx.root, ctx.tab, '--suggestions'])).stdout).suggestions.find(row => row.id === suggested.suggestId);
      await ctx.cli.json(['update', ctx.root, JSON.stringify({ tab: ctx.tab, ops: [{ op: 'decide', suggestId: suggested.suggestId, verdict: 'withdraw', asOf: open.asOf }] })]);
      assert.ok(await page.waitFor(`${line}?.textContent.trim() === 'Withdrawn by Agent'`, 10000), `the talk does not say the agent withdrew it: ${await page.evaluateAll(`${line}?.textContent`)}`);
      assert.ok(await until(() => saved().closed?.gone === 'withdrawn', 5000), 'the thread does not keep the withdrawal');
      assert.equal((await ctx.cli.run(['comment-resolve', ctx.root, talk.id])).code, 0);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });

  it('assigns a thread from its menu or from a reply naming one person: a mark on the card, a note in the thread, the reply the agent reads; and unassigns it', T, async () => {
    assert.equal((await ctx.cli.run(['comment-add', ctx.root, 'Who books the bus?', '--on', 'bus'])).code, 0);
    let bus = await threadOn('bus');
    // Someone else, Ana, answered in the thread.
    const file = path.join(ctx.root, 'comments.json');
    const saved0 = JSON.parse(fs.readFileSync(file, 'utf8'));
    saved0.threads.find(thread => thread.id === bus.id).messages.push({ id: 'm_ana', author: { kind: 'user', name: 'Ana' }, text: 'I can look at it this week.', at: new Date().toISOString() });
    fs.writeFileSync(file, JSON.stringify(saved0, null, 2));
    assert.ok(await until(async () => (bus = await threadOn('bus')).messages.length === 2, 10000), 'the server did not take Ana’s reply');
    const { url } = await ctx.cli.json(['open', ctx.root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('The bus leaves'), settle: 1000, ignore: [/\/favicon\.ico$/] });
      assert.ok(await page.waitFor(card(bus.id), 10000), 'no card for the thread');
      await clickInEditor(page, `${card(bus.id)}.querySelector('[data-comment-message]')`);
      assert.ok(await page.waitFor(`${card(bus.id)}?.matches('[data-open]')`, 5000), 'the card did not open');
      const more = `${card(bus.id)}.querySelector('[data-comment-message] button[aria-label="More options"]')`;

      await clickInEditor(page, more);
      await clickInEditor(page, menuItem('Assign to'));
      await clickInEditor(page, menuItem('E2E (you)'));
      assert.ok(await page.waitFor(`${card(bus.id)}?.querySelector('[data-assigned="E2E"]')?.textContent.trim() === 'Assigned to you'`, 8000), 'no mark on the card');
      assert.ok(await page.waitFor(`${card(bus.id)}.getAttribute('aria-label').includes('. Assigned to you.')`, 2000), 'the card does not say it is assigned');
      assert.ok(await page.waitFor(`${card(bus.id)}.querySelector('[data-assign-note]')?.textContent.startsWith('You took this on')`, 2000), 'no note in the thread');
      let saved = await threadOn('bus');
      assert.deepEqual(saved.messages.at(-1), { ...saved.messages.at(-1), text: 'Assigned to @E2E', to: ['E2E'], from: 'user', name: 'E2E' });
      assert.deepEqual(saved.agent, bus.agent, 'assigning handed the thread to the agent');

      // The menu checks who has it, and offers Unassign.
      await clickInEditor(page, more);
      await clickInEditor(page, menuItem('Assign to'));
      assert.ok(await page.waitFor(`${menuItem('E2E (you)')}?.querySelector('svg') && ${menuItem('Unassign')}`, 3000), 'the menu does not check the assignee or offer Unassign');
      await clickInEditor(page, menuItem('Unassign'));
      assert.ok(await page.waitFor(`!${card(bus.id)}?.querySelector('[data-assigned]') && [...${card(bus.id)}.querySelectorAll('[data-assign-note]')].at(-1)?.textContent.startsWith('You are no longer assigned')`, 8000), 'unassigning left the mark, or wrote no note');
      saved = await threadOn('bus');
      assert.equal(saved.messages.at(-1).text, 'This comment is no longer assigned.');

      // A reply that @mentions one person offers to assign them in the checkbox's place.
      const reply = `${card(bus.id)}.querySelector('[data-comment-composer] textarea')`;
      const assignBox = `${card(bus.id)}.querySelector('[data-assign-box]')`;
      await clickInEditor(page, reply);
      assert.ok(await page.waitFor(`document.activeElement === ${reply}`, 3000), 'the reply box has no focus');
      await page.cdp('Input.insertText', { text: 'Please book it, @Ana ' });
      assert.ok(await page.waitFor(`${assignBox}?.textContent.trim() === 'Assign to Ana' && !${assignBox}.querySelector('input').checked`, 5000), 'no Assign to Ana box');
      assert.equal((await page.evaluateAll(`[...${card(bus.id)}.querySelectorAll('[data-comment-composer] label')].map(label => label.textContent.trim()).join('|')`)).find(Boolean), 'Assign to Ana', 'Send to agent did not give way to Assign to Ana');
      // The @ list may still offer Ana, over the box: Escape puts it away (and Enter then sends).
      const list = `document.querySelector('[data-comment-composer] [role="listbox"]')`;
      if ((await page.evaluateAll(`!!${list}`)).some(Boolean)) await page.press('Escape');
      assert.ok(await page.waitFor(`document.querySelector('.doc-text') && !${list}`, 2000), 'the @ list stays open');
      await clickOnTop(page, `${assignBox}.querySelector('input')`);
      assert.ok(await page.waitFor(`${assignBox}?.querySelector('input').checked`, 2000), 'the box did not check');
      // The box keeps the focus in the text, its caret at the end (a click there could land in the mention).
      assert.ok(await page.waitFor(`document.activeElement === ${reply} && ${reply}.selectionStart === ${reply}.value.length`, 2000), 'the reply box lost the focus');
      await page.press('Enter');
      // The reply itself assigns her: one message, drawn as a message, not a note.
      assert.ok(await page.waitFor(`${card(bus.id)}?.querySelector('[data-assigned="Ana"]')?.textContent.trim() === 'Assigned to Ana'`, 8000), 'the reply did not assign Ana');
      assert.ok(await page.waitFor(`[...${card(bus.id)}.querySelectorAll('[data-assign-note]')].at(-1)?.textContent.startsWith('You are no longer assigned') && ${card(bus.id)}.textContent.includes('Please book it, @Ana')`, 2000), 'the reply was drawn as a note, or a note was added');
      saved = await threadOn('bus');
      assert.deepEqual(saved.messages.slice(-2).map(message => [message.text, message.to, message.assignee]), [['This comment is no longer assigned.', undefined, null], ['Please book it, @Ana', ['Ana'], 'Ana']]);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });

  it('a reply in Chinese names someone with no space before the @ and a full-width comma after the name', T, async () => {
    assert.equal((await ctx.cli.run(['comment-add', ctx.root, '谁来订渡轮票？', '--on', 'nine'])).code, 0);
    let nine = await threadOn('nine');
    const file = path.join(ctx.root, 'comments.json');
    const saved0 = JSON.parse(fs.readFileSync(file, 'utf8'));
    saved0.threads.find(thread => thread.id === nine.id).messages.push({ id: 'm_ana_zh', author: { kind: 'user', name: 'Ana' }, text: '我这周看看。', at: new Date().toISOString() });
    fs.writeFileSync(file, JSON.stringify(saved0, null, 2));
    assert.ok(await until(async () => (nine = await threadOn('nine')).messages.length === 2, 10000), 'the server did not take Ana’s reply');
    const { url } = await ctx.cli.json(['open', ctx.root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('The ferry leaves'), settle: 1000, ignore: [/\/favicon\.ico$/] });
      assert.ok(await page.waitFor(card(nine.id), 10000), 'no card for the thread');
      await clickInEditor(page, `${card(nine.id)}.querySelector('[data-comment-message]')`);
      assert.ok(await page.waitFor(`${card(nine.id)}?.matches('[data-open]')`, 5000), 'the card did not open');
      const reply = `${card(nine.id)}.querySelector('[data-comment-composer] textarea')`;
      const assignBox = `${card(nine.id)}.querySelector('[data-assign-box]')`;
      const list = `document.querySelector('[data-comment-composer] [role="listbox"]')`;
      await clickInEditor(page, reply);
      assert.ok(await page.waitFor(`document.activeElement === ${reply}`, 3000), 'the reply box has no focus');
      // An @ right after a Han letter opens the list of people, as one after a space does.
      await page.cdp('Input.insertText', { text: '麻烦@A' });
      assert.ok(await page.waitFor(`[...(${list})?.querySelectorAll('[role="option"]') ?? []].some(option => option.textContent.includes('Ana'))`, 5000), 'no list of people after 麻烦@');
      await page.press('Escape');
      await page.cdp('Input.insertText', { text: 'na，订一下票' });
      assert.ok(await page.waitFor(`${assignBox}?.textContent.trim() === 'Assign to Ana'`, 5000), 'a Chinese reply naming @Ana offers no Assign to Ana');
      await clickOnTop(page, `${assignBox}.querySelector('input')`);
      assert.ok(await page.waitFor(`${assignBox}?.querySelector('input').checked`, 2000), 'the box did not check');
      await page.press('Enter');
      assert.ok(await page.waitFor(`${card(nine.id)}?.querySelector('[data-assigned="Ana"]')`, 8000), 'the reply did not assign Ana');
      assert.ok(await page.waitFor(`[...${card(nine.id)}.querySelectorAll('[data-mention]')].some(chip => chip.textContent === '@Ana')`, 2000), '@Ana is not drawn as a mention');
      const saved = await threadOn('nine');
      assert.deepEqual([saved.messages.at(-1).text, saved.messages.at(-1).to, saved.messages.at(-1).assignee], ['麻烦@Ana，订一下票', ['Ana'], 'Ana']);
      assert.deepEqual(page.problems, []);
    } finally {
      await browser.close();
    }
  });
});

describe(`${TYPE} in Chrome: word count in the More menu`, { skip: skip() || chromeSkip() }, () => {
  const ctx = {};

  before(() => {
    const { dir } = install(typePath(TYPE), TYPE);
    ctx.cli = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('docs-count-state'), 'state'), HOME: tmpDir('docs-count-home'), OPEN_ARTIFACTS_USER: 'E2E' });
  });

  after(async () => {
    await ctx.cli?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('More tells the words and characters of the tab, and of the selection when there is one, and says them aloud', T, async () => {
    const root = path.join(tmpDir('docs-count'), 'count');
    const source = path.join(tmpDir('docs-count-src'), 'count.md');
    fs.writeFileSync(source, ['# Count', '', 'Alpha beta gamma delta.', '', 'Closing words here.', ''].join('\n'));
    await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Count']);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('Alpha beta gamma delta.'), settle: 1000, ignore: [/\/favicon\.ico$/] });
      const lines = async () => (await page.evaluateAll(`[...(document.querySelector('[data-doc-word-count]')?.children ?? [])].map(line => line.textContent)`)).find(list => list?.length) ?? [];
      const said = async text => (await page.evaluateAll(`[...document.querySelectorAll('[aria-live]')].some(e => e.textContent.includes(${JSON.stringify(text)}))`)).includes(true);
      const openMore = async () => {
        await clickInEditor(page, `document.querySelector('[data-testid="doc-foot-more"]')`);
        assert.ok(await until(async () => (await lines()).length === 2, 5000), 'More did not show the count');
        return lines();
      };

      // "Count", four words, three words.
      assert.deepEqual(await openMore(), ['8 words in this tab', '47 characters']);
      assert.ok(await until(() => said('8 words in this tab, 47 characters'), 5000), 'the count was not said');
      await page.press('Escape');
      assert.ok(await until(async () => (await lines()).length === 0, 5000), 'Escape did not close the menu');

      const words = `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'Alpha beta gamma delta.')`;
      const selectedText = `getSelection().toString() === 'Alpha beta gamma delta.'`;
      // The page still moves while it settles, and a click can leave the caret where it was: try until the keys
      // select the paragraph.
      assert.ok(await until(async () => {
        await clickInEditor(page, words);
        // Far enough apart not to make a double click.
        await new Promise(resolve => setTimeout(resolve, 800));
        await clickInEditor(page, words);
        await page.press('Home');
        await page.press('End', { shift: true });
        return (await page.evaluateAll(selectedText)).includes(true);
      }, 15000), 'the keys did not select the paragraph');
      // The editor takes the selection from the page a moment after the keys.
      await new Promise(resolve => setTimeout(resolve, 300));
      assert.deepEqual(await openMore(), ['4 of 8 words selected', '23 of 47 characters']);

      // The owner locks the doc from the Shell's title menu. A locked doc can't be edited: no toolbar, so no count.
      await page.press('Escape');
      assert.ok(await until(async () => (await lines()).length === 0, 5000), 'Escape did not close More');
      await clickOn(page, buttonNamed('Artifact options'));
      await clickOn(page, buttonNamed('Lock document'));
      assert.ok(await page.waitFor(`document.querySelector('.doc-text[contenteditable="false"]')`, 10000), 'locking did not stop editing');
      assert.ok(await page.waitFor(`!document.querySelector('[data-testid="doc-foot-more"]')`, 5000), 'the locked doc still offers More');
      await clickInEditor(page, `document.querySelector('[data-testid="doc-zoom"]')`);
      assert.ok(await page.waitFor(PRINT_ITEM, 5000), 'the owner lost Print when locking the doc');
      await page.press('Escape');
      await clickOn(page, buttonNamed('Artifact options'));
      assert.ok(await page.waitFor(`[...document.querySelectorAll('[role^=menuitem]')].some(item => item.textContent.trim() === 'Unlock document')`, 5000), 'the title menu does not offer Unlock document');
      await page.press('Escape');
      assert.deepEqual(page.problems, []);
    } finally {
      await Promise.all([browser.close(), ctx.cli.run(['stop', root])]);
    }
  });
});

describe(`${TYPE} in Chrome: the cards over the page and the toolbar at its foot`, { skip: skip() || chromeSkip() }, () => {
  const ctx = {};

  before(() => {
    const { dir } = install(typePath(TYPE), TYPE);
    ctx.cli = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('docs-layout-state'), 'state'), HOME: tmpDir('docs-layout-home'), OPEN_ARTIFACTS_USER: 'E2E' });
  });

  after(async () => {
    await ctx.cli?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('pinching the document, cards and Marks zooms only the text unless browser zoom is chosen', T, async () => {
    const root = path.join(tmpDir('docs-pinch'), 'doc');
    const source = path.join(tmpDir('docs-pinch-source'), 'doc.md');
    fs.writeFileSync(source, SOURCE);
    await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Pinch']);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('Intro words'), ignore: [/\/favicon\.ico$/] });
      const doc = `document.querySelector('iframe[name="open-artifacts-shell"]').contentDocument`;
      const camera = () => page.evaluate(`({ zoom: Number(${doc}.querySelector('[data-doc-zoom]').style.zoom) })`);
      const zoom = `${doc}.querySelector('[data-testid="doc-zoom"]')`;
      await pinchOver(page, "document.querySelector('header')");
      assert.equal(await page.evaluate('visualViewport.scale'), 1);
      for (const selector of ['[data-doc-scroll]', '[data-testid="tabs-trigger"]', '[data-testid="doc-zoom"]', '[data-doc-foot] button']) {
        await checkCanvasPinch(page, `${doc}.querySelector('${selector}')`, camera);
      }
      await clickOn(page, COMMENTS_BUTTON);
      const pen = `${doc}.querySelector('[data-annotate-toolbar]')?.shadowRoot?.querySelector('button[aria-label="Pen"]')`;
      assert.ok(await page.waitFor(pen));
      await page.evaluate(`${pen}.click()`);
      await checkCanvasPinch(page, pen, camera);
      await clickInEditor(page, 'document.querySelector(\'[data-testid="doc-zoom"]\')');
      await clickInEditor(page, `[...document.querySelectorAll('[role^=menuitem]')].find(el => el.textContent.includes('Zoom shortcuts enlarge everything'))`);
      await page.press('Escape');
      await pinchOver(page, zoom);
      assert.ok(await page.waitFor('visualViewport.scale > 1.1'));
      assert.ok(Math.abs((await camera()).zoom - 1) < 0.002);
      assert.deepEqual(page.problems, []);
    } finally { await browser.close(); }
  });

  it('puts the tools at the foot with More holding the rest and the page width, and zooms the text from the top right card', T, async () => {
    const root = path.join(tmpDir('docs-layout'), 'layout');
    const source = path.join(tmpDir('docs-layout-src'), 'layout.md');
    fs.writeFileSync(source, ['# Layout', '', 'First words here.', '', '## Part', '', 'More words.', '', '| Owner | Status |', '| --- | --- |', '| Ana | Ready |', ''].join('\n'));
    await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Layout']);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('First words here.'), settle: 1000, ignore: [/\/favicon\.ico$/] });
      const FOOT = `document.querySelector('[role="toolbar"][aria-label="Page"][data-doc-foot]')`;
      const items = async () => (await page.evaluateAll(`[...document.querySelectorAll('[role^=menuitem]')].map(item => item.textContent.trim())`)).find(list => list?.length) ?? [];
      const named = text => `[...document.querySelectorAll('[role^=menuitem]')].find(item => item.textContent.trim().startsWith(${JSON.stringify(text)}))`;

      // No bar under the top bar: the tabs card at the top left, the mode and the zoom at the top right.
      assert.ok(await page.waitFor(`${FOOT} && document.querySelector('[data-doc-page-card="tabs"] button[aria-label$=", tabs"]') && document.querySelector('[data-doc-page-card="view"] [data-testid="doc-zoom"]')?.textContent === '100%'`, 10000), 'the cards or the foot toolbar did not show');
      // The top right card holds the mode and zoom. The Shell shows the viewer.
      const viewCard = (await page.evaluateAll(`[...(document.querySelector('[data-doc-page-card="view"]')?.querySelectorAll('button') ?? [])].map(b => b.getAttribute('aria-label'))`)).find(list => list?.length) ?? [];
      assert.deepEqual(viewCard, ['Editing, mode', 'Zoom, 100%']);
      assert.ok(await page.waitFor(`document.querySelector('[data-peers] [data-peer-self]')`, 10000), 'the Shell does not show the viewer');
      // A lone tab shows its name without a count badge.
      assert.equal((await page.evaluateAll(`document.querySelector('[data-testid="tabs-trigger"]')?.textContent`)).find(Boolean), 'Tab 1');
      const tools = (await page.evaluateAll(`[...(${FOOT}?.querySelectorAll('button') ?? [])].map(b => b.getAttribute('aria-label') || b.textContent.trim())`)).find(list => list?.length) ?? [];
      assert.deepEqual(tools.filter(name => name !== 'Media'), ['Table', 'List', 'Insert', 'More']);

      // List and Insert: the slash menu's blocks that fit at the caret, lists with their keys, a line between groups.
      const rows = async () => (await page.evaluateAll(`[...document.querySelectorAll('[role=menu] [role^=menuitem], [role=menu] [role=separator]')].map(row => row.getAttribute('role') === 'separator' ? '—' : row.textContent.trim())`)).find(list => list?.length) ?? [];
      await clickInEditor(page, `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'First words here.')`);
      await clickInEditor(page, `document.querySelector('[data-testid="doc-foot-list"]')`);
      assert.ok(await until(async () => (await items()).length > 0, 5000), 'List did not open');
      assert.deepEqual((await items()).map(item => item.replace(/[⌘⇧⌥].*$|Ctrl\+.*$/, '').trim()), ['Bulleted list', 'Numbered list', 'Checklist', 'Toggle list']);
      await page.press('Escape');
      assert.ok(await until(async () => (await items()).length === 0, 5000), 'List did not close');
      await clickInEditor(page, `document.querySelector('[data-testid="doc-foot-insert"]')`);
      assert.ok(await until(async () => (await items()).length > 0, 5000), 'Insert did not open');
      assert.deepEqual(await rows(), ['Quote', 'Code block', 'Divider', 'Table of contents', '—', 'Dropdown', 'Date', 'Footnote']);
      await page.press('Escape');
      assert.ok(await until(async () => (await items()).length === 0, 5000), 'Insert did not close');

      // More: the count, the doc's fonts, the page's width and Print.
      await clickInEditor(page, `document.querySelector('[data-testid="doc-foot-more"]')`);
      assert.ok(await until(async () => (await items()).length > 0, 5000), 'More did not open');
      assert.ok(await page.waitFor(`document.querySelector('[data-doc-word-count]')`, 3000), 'More has no word count');
      assert.deepEqual(await rows(), ['—', 'Font stylesSerif, Sans', 'Make page wide', 'Print']);
      await clickInEditor(page, named('Make page wide'));
      assert.ok(await page.waitFor(`document.querySelector('.doc-page')?.dataset.width === 'wide'`, 5000), 'Make page wide did not widen the page');
      assert.ok(await until(async () => (await items()).length === 0, 5000), 'More did not close');

      // The zoom: − and + beside it, Fit to width and 100%, the zoom keys, the page width, Undo and Redo, Find and
      // replace, the shortcuts; + draws the text bigger and the menu stays open, and ⌘= zooms on.
      await clickInEditor(page, `document.querySelector('[data-testid="doc-zoom"]')`);
      assert.ok(await until(async () => (await items()).length > 0, 5000), 'the zoom menu did not open');
      const zoomItems = (await items()).filter(Boolean).map(item => item.replace(/[⌘⇧⌥].*$|Ctrl\+.*$/, '').trim());
      assert.deepEqual(zoomItems, ['Fit to width', '100%', 'Zoom shortcuts enlarge everything', 'Make page wideChanges it for everyone', 'Undo', 'Redo', 'Find and replace', 'Keyboard shortcuts']);
      await clickInEditor(page, `document.querySelector('[data-testid="doc-zoom-in"]')`);
      assert.ok(await page.waitFor(`document.querySelector('[data-testid="doc-zoom-now"]')?.textContent === '125%'`, 5000), '+ did not zoom in');
      await clickInEditor(page, `document.querySelector('[data-testid="doc-zoom-in"]')`);
      assert.ok(await page.waitFor(`document.querySelector('[data-doc-zoom]')?.style.zoom === '1.5' && document.querySelector('[data-testid="doc-zoom"]')?.textContent.startsWith('150%')`, 5000), 'the zoom did not change');
      await page.press('Escape');
      assert.ok(await until(async () => (await items()).length === 0, 5000), 'the zoom menu did not close');
      await page.press('=', process.platform === 'darwin' ? { meta: true } : { ctrl: true });
      assert.ok(await page.waitFor(`document.querySelector('[data-testid="doc-zoom"]')?.textContent.startsWith('200%')`, 5000), '⌘= did not zoom in');
      await page.press('0', process.platform === 'darwin' ? { meta: true } : { ctrl: true });
      assert.ok(await page.waitFor(`document.querySelector('[data-testid="doc-zoom"]')?.textContent.startsWith('100%')`, 5000), '⌘0 did not reset the zoom');
      await clickInEditor(page, `document.querySelector('[data-testid="doc-zoom"]')`);
      await clickInEditor(page, `document.querySelector('[data-testid="doc-zoom-in"]')`);
      await clickInEditor(page, `document.querySelector('[data-testid="doc-zoom-in"]')`);
      assert.ok(await page.waitFor(`document.querySelector('[data-doc-zoom]')?.style.zoom === '1.5'`, 5000), 'the zoom is not back at 150%');
      await page.press('Escape');
      // A table's room is set in the text's own pixels: the page does not scroll sideways.
      assert.ok(await page.waitFor(`(m => m.scrollWidth <= m.clientWidth)(document.querySelector('[data-doc-scroll]'))`, 5000), 'the zoomed page scrolls sideways');
      assert.ok(await until(async () => (await items()).length === 0, 5000), 'the zoom menu did not close');

      // The version list and the comments list take each other's place, and the margin keeps left of the list.
      await clickOn(page, buttonNamed('Version history'));
      assert.ok(await page.waitFor(`document.querySelector('[data-testid=history-panel]')`, 5000), 'Version history did not open');
      await commentsList(page);
      assert.ok(await page.waitFor(`document.querySelector('aside[aria-label="Comments"]') && !document.querySelector('[data-testid=history-panel]')`, 5000), 'the comments list did not take the version list’s place');
      await clickOn(page, buttonNamed('Version history'));
      assert.ok(await page.waitFor(`document.querySelector('[data-testid=history-panel]') && !document.querySelector('aside[aria-label="Comments"]')`, 5000), 'the version list did not take the comments list’s place');
      assert.ok(await page.waitFor(`(m => !m || m.getBoundingClientRect().right <= document.querySelector('[data-testid=history-panel]').getBoundingClientRect().left + 1)(document.querySelector('[data-margin]'))`, 5000), 'the margin lies over the version list');
      await clickOn(page, buttonNamed('Version history'));
      assert.ok(await page.waitFor(`!document.querySelector('[data-testid=history-panel]')`, 5000), 'Version history did not close');

      // Escape in the text goes to the toolbar at the foot.
      await clickInEditor(page, `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'More words.')`);
      await page.press('Escape');
      assert.ok(await page.waitFor(`document.activeElement?.closest('[data-doc-foot]')`, 5000), 'Escape did not reach the foot toolbar');
      assert.deepEqual(page.problems, []);
    } finally {
      await Promise.all([browser.close(), ctx.cli.run(['stop', root])]);
    }
  });

  it('the separate text and fill menus show the selection colours, announce changes and save them', T, async () => {
    const root = path.join(tmpDir('docs-colors'), 'colors');
    const source = path.join(tmpDir('docs-colors-src'), 'colors.md');
    fs.writeFileSync(source, ['# Colors', '', 'Warm words here.', '', '| a | b |', '| --- | --- |', '| one | two |', ''].join('\n'));
    await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Colors']);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const tab = (await ctx.cli.json(['read', root])).files[0].id;
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('Warm words here.'), settle: 1000, ignore: [/\/favicon\.ico$/] });
      const select = async (block, words) =>
        (await page.evaluateAll(`(() => {
          const p = [...document.querySelectorAll(${JSON.stringify(block)})].find(el => el.textContent.includes(${JSON.stringify(words)}));
          if (!p) return null;
          const texts = [];
          for (const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); walker.nextNode(); ) texts.push(walker.currentNode);
          const node = texts.find(text => text.data.includes(${JSON.stringify(words)}));
          const at = node ? node.data.indexOf(${JSON.stringify(words)}) : -1;
          if (at < 0) return null;
          p.closest('[contenteditable]')?.focus();
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + ${JSON.stringify(words)}.length);
          getSelection().removeAllRanges();
          getSelection().addRange(range);
          return true;
        })()`)).includes(true);
      // The rows under a heading of the open menu, by their words.
      const under = heading => `(() => {
        const menu = document.querySelector('[role=menu]:not([data-ending-style])');
        if (!menu) return null;
        const all = [...menu.querySelectorAll('*')];
        const at = all.findIndex(el => !el.children.length && el.textContent.trim() === ${JSON.stringify(heading)} && !el.closest('[role^=menuitem]'));
        if (at < 0) return null;
        const rows = [];
        for (const el of all.slice(at + 1)) {
          if (el.getAttribute('role') === 'separator') break;
          if (el.getAttribute('role')?.startsWith('menuitem')) rows.push(el);
        }
        return rows;
      })()`;
      // A row's words without its swatch, which is hidden from readers.
      const plain = `(el => { const copy = el.cloneNode(true); copy.querySelectorAll('[aria-hidden="true"]').forEach(n => n.remove()); return copy.textContent.trim(); })`;
      const row = (heading, words) => `(${under(heading)})?.find(el => ${plain}(el) === ${JSON.stringify(words)})`;
      const said = async text => (await page.evaluateAll(`[...document.querySelectorAll('[aria-live]')].some(e => e.textContent.includes(${JSON.stringify(text)}))`)).includes(true);
      const trigger = label => `document.querySelector('[data-selbar] button[aria-label=${JSON.stringify(label)}]')`;

      assert.ok(await until(() => select('.doc-text p', 'Warm'), 5000), 'could not select the words');
      assert.ok(await page.waitFor(trigger('Text color'), 5000), 'no text colour menu on the selection toolbar');
      await clickInEditor(page, trigger('Text color'));
      assert.ok(await page.waitFor(`(${under('Text')})?.length === 9`, 5000), 'the Text group is not Default and eight colours');
      const words = async heading => (await page.evaluateAll(`(${under(heading)})?.map(${plain}) ?? null`)).find(Array.isArray);
      assert.deepEqual(await words('Text'), ['Default', 'Gray', 'Red', 'Orange', 'Yellow', 'Green', 'Teal', 'Purple', 'Pink']);
      assert.equal(await words('Highlight'), undefined);
      await clickInEditor(page, row('Text', 'Orange'));
      assert.ok(await page.waitFor(`document.querySelector('.doc-text [data-text-color="orange"]')?.textContent === 'Warm'`, 5000), 'the text colour was not set');
      assert.ok(await until(() => said('Text color orange'), 5000), 'the text colour was not said');

      assert.ok(await until(() => select('.doc-text p', 'Warm'), 5000), 'could not select the words again');
      assert.ok(await page.waitFor(`${trigger('Text color')}?.querySelector('svg')?.getAttribute('stroke') === 'var(--doc-text-orange)'`, 5000));
      await clickInEditor(page, trigger('Fill color'));
      assert.ok(await page.waitFor(row('Highlight', 'Teal'), 5000), 'the Highlight group has no teal');
      assert.deepEqual(await words('Highlight'), ['No highlight', 'Gray', 'Red', 'Orange', 'Yellow', 'Green', 'Teal', 'Blue', 'Purple', 'Pink']);
      assert.equal(await words('Text'), undefined);
      await clickInEditor(page, row('Highlight', 'Teal'));
      assert.ok(await page.waitFor(`document.querySelector('.doc-text mark[data-color="teal"]')?.textContent === 'Warm'`, 5000), 'the highlight was not set');
      assert.ok(await until(() => said('Highlight teal'), 5000), 'the highlight was not said');
      assert.ok(
        await until(async () => {
          const markdown = (await ctx.cli.run(['read', root, tab, '--markdown'])).stdout;
          const files = fs.readdirSync(root, { recursive: true }).filter(name => String(name).endsWith('.json')).map(name => fs.readFileSync(path.join(root, String(name)), 'utf8'));
          return /==<span data-text-color="orange">Warm<\/span>==/.test(markdown) && files.some(text => /"(highlight|color)":\s*"teal"/.test(text));
        }, 8000),
        'the colours were not saved',
      );

      // In a table cell the menu also colours cells, first.
      assert.ok(await until(() => select('.doc-text td', 'one'), 5000), 'could not select words in the cell');
      await clickInEditor(page, trigger('Fill color'));
      assert.ok(await page.waitFor(`(${under('Cell')})?.length > 1`, 5000), 'the menu has no Cell group in a table');
      // Custom opens a picker by the cell; a fill the text can't be read on offers a readable shade.
      await clickInEditor(page, row('Cell', 'Custom'));
      const panel = `document.querySelector('[data-custom-fill]')`;
      assert.ok(await page.waitFor(`${panel}?.getAttribute('aria-label') === 'Fill color'`, 5000), 'Custom did not open the fill picker');
      await clickInEditor(page, `${panel}.querySelector('input[aria-label="Color value"]')`);
      await page.press('a', { meta: process.platform === 'darwin', ctrl: process.platform !== 'darwin', commands: ['selectAll'] });
      await page.type('#1d3f8f');
      await page.press('Enter');
      assert.ok(await page.waitFor(`${panel}?.textContent.includes('Poor contrast')`, 5000), 'a dark fill under dark text is not called poor');
      // The panel grows by the contrast line and may move to fit: let it settle before pressing in it.
      await new Promise(resolve => setTimeout(resolve, 400));
      await clickInEditor(page, `[...${panel}.querySelectorAll('button')].find(button => button.textContent === 'Use a readable shade')`);
      assert.ok(await page.waitFor(`${panel}?.textContent.includes('Good contrast')`, 5000), 'the readable shade does not read well');
      assert.ok(
        await until(() => fs.readdirSync(root, { recursive: true }).filter(name => String(name).endsWith('.json')).some(name => /"background":\s*"#[0-9a-f]{6}"/.test(fs.readFileSync(path.join(root, String(name)), 'utf8')) && !/"background":\s*"#1d3f8f"/.test(fs.readFileSync(path.join(root, String(name)), 'utf8'))), 8000),
        'the custom fill was not saved',
      );
      await page.press('Escape');

      // In Suggesting a colour is proposed: the words show it, marked as a suggested format change.
      await clickInEditor(page, `document.querySelector('button[aria-label="Editing, mode"]')`);
      await clickInEditor(page, `[...document.querySelectorAll('[role^=menuitem]')].find(item => item.textContent.includes('Suggesting'))`);
      assert.ok(await page.waitFor(`document.querySelector('button[aria-label="Suggesting, mode"]')`, 5000), 'Suggesting did not come on');
      assert.ok(await until(() => select('.doc-text p', 'words'), 5000), 'could not select words to suggest a colour on');
      await clickInEditor(page, trigger('Fill color'));
      assert.ok(await page.waitFor(row('Highlight', 'Red'), 5000), 'the Highlight group has no red in Suggesting');
      await clickInEditor(page, row('Highlight', 'Red'));
      assert.ok(await page.waitFor(`document.querySelector('.doc-text .doc-suggest-fmt[data-fmt-highlight="red"]')?.textContent.includes('words')`, 5000), 'the red highlight was not suggested');
    } finally {
      await browser.close();
      await ctx.cli.run(['stop', root]);
    }
  });

  it('the selection toolbar sets a typed size, superscript, line spacing, alignment and a paragraph indent; Font styles sets one font for all', T, async () => {
    const root = path.join(tmpDir('docs-styles'), 'styles');
    const source = path.join(tmpDir('docs-styles-src'), 'styles.md');
    fs.writeFileSync(source, ['# Styles', '', 'First words here.', '', '## Part', '', 'More words.', ''].join('\n'));
    await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Styles']);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('First words here.'), settle: 1000, ignore: [/\/favicon\.ico$/] });
      const FIRST = `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith('First'))`;
      const named = text => `[...document.querySelectorAll('[role^=menuitem]')].find(item => item.textContent.trim().startsWith(${JSON.stringify(text)}))`;
      const menus = async () => Math.max(0, ...(await page.evaluateAll(`document.querySelectorAll('[role=menu]').length`)).filter(n => typeof n === 'number'));
      // Selects the words wherever they are in the paragraph, even split off by a style; true once done.
      const select = async words =>
        (await page.evaluateAll(`(() => {
          const p = ${FIRST};
          if (!p) return null;
          const texts = [];
          for (const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); walker.nextNode(); ) texts.push(walker.currentNode);
          const node = texts.find(text => text.data.includes(${JSON.stringify(words)}));
          const at = node ? node.data.indexOf(${JSON.stringify(words)}) : -1;
          if (at < 0) return null;
          p.closest('[contenteditable]')?.focus();
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + ${JSON.stringify(words)}.length);
          getSelection().removeAllRanges();
          getSelection().addRange(range);
          return true;
        })()`)).includes(true);
      const pick = async (trigger, row) => {
        // A menu still closing from the last pick would take this click as a second close.
        await until(async () => (await menus()) === 0, 3000);
        await clickInEditor(page, trigger);
        assert.ok(await page.waitFor(`(${named(row)}) && (${named(row)}).getAttribute('aria-disabled') !== 'true'`, 5000), `${row} did not show`);
        await clickInEditor(page, named(row));
      };
      // Escape shuts one level at a time: a submenu, then its menu.
      const closeMenus = async () => {
        for (let tries = 0; tries < 3 && (await menus()) > 0; tries++) {
          await page.press('Escape');
          await until(async () => (await menus()) === 0, 1000);
        }
        assert.equal(await menus(), 0, 'a menu did not close');
      };

      // Selecting a heading shows its style and relative size, with no duplicate link or writing button.
      await clickInEditor(page, `document.querySelector('.doc-text h2')`);
      await page.press('Home');
      await page.press('End', { shift: true });
      const toolbar = `document.querySelector('[data-selbar]')`;
      assert.ok(await page.waitFor(`${toolbar}?.querySelector('[aria-label="Heading 2, 15 point, text style"]')`, 5000));
      assert.deepEqual(
        (await page.evaluateAll(`${toolbar} && [...${toolbar}.querySelectorAll('button')].map(button => button.getAttribute('aria-label'))`)).find(Array.isArray),
        ['Heading 2, 15 point, text style', 'Bold', 'Italic', 'Underline', 'Strikethrough, superscript, and subscript', 'Code',
          'Text color', 'Fill color', 'List', 'Line spacing', 'Align', 'Link', 'Link options', 'Comment', 'Add a reaction'],
      );
      assert.ok(await page.waitFor(`${toolbar}?.offsetHeight === 36 && ${toolbar}.scrollWidth === ${toolbar}.clientWidth`, 5000));

      // In a narrow desktop pane Link and its arrow move together, and still act on the original selection.
      await page.cdp('Emulation.setDeviceMetricsOverride', { width: 450, height: 800, deviceScaleFactor: 1, mobile: false });
      const more = `${toolbar}?.querySelector('[aria-label="More formatting"]')`;
      assert.ok(await page.waitFor(`${more} && ${toolbar}.scrollWidth === ${toolbar}.clientWidth`, 5000), 'toolbar does not fit');
      await clickInEditor(page, more);
      const extras = `document.querySelector('[data-selbar-more]')`;
      assert.ok(await page.waitFor(`${extras}?.querySelector('[aria-label="Link options"]')`, 5000));
      await clickInEditor(page, `${extras}?.querySelector('[aria-label="Link"]')`);
      assert.ok(await page.waitFor(`document.querySelector('input[aria-label="Link text"]')?.value === 'Part'`, 5000));
      await page.press('Escape');
      await page.cdp('Emulation.clearDeviceMetricsOverride', {});
      assert.ok(await page.waitFor(`${toolbar}?.querySelector('[aria-label="Link"]') && !${more}`, 5000), 'toolbar stayed folded');

      // Custom takes a typed size.
      assert.ok(await until(() => select('words'), 5000), 'could not select the words');
      assert.ok(await page.waitFor(`${toolbar}?.querySelector('[aria-label="Body, 11 point, text style"]')`, 5000), 'no body style on the selection toolbar');
      await clickInEditor(page, `document.querySelector('[data-testid="selbar-style"]')`);
      await clickInEditor(page, `[...document.querySelectorAll('[role=menuitemradio]')].find(item => item.textContent === 'Custom')`);
      assert.ok(await page.waitFor(`document.querySelector('[role=menu] input[aria-label="Size"]')`, 5000), 'Custom has no size field');
      await clickInEditor(page, `document.querySelector('[role=menu] input[aria-label="Size"]')`);
      await page.type('18');
      await page.press('Enter');
      assert.ok(await page.waitFor(`(${FIRST})?.querySelector('[data-font-size="18"]')?.textContent === 'words'`, 5000), 'the typed size was not set');
      assert.ok(await until(async () => (await menus()) === 0, 5000), 'Enter did not close the menu');
      assert.ok(await until(() => select('words'), 5000), 'could not select the words');
      assert.ok(await page.waitFor(`document.querySelector('[data-testid="selbar-style"]')?.textContent.includes('18')`, 5000), 'the style button does not show the new size');
      await clickInEditor(page, `document.querySelector('[data-testid="selbar-style"]')`);
      assert.ok(await page.waitFor(`[...document.querySelectorAll('[role=menuitemradio]')].some(item => item.textContent === 'Custom')`, 5000), 'the style menu did not open again');
      await clickInEditor(page, `[...document.querySelectorAll('[role=menuitemradio]')].find(item => item.textContent === 'Custom')`);
      assert.ok(await page.waitFor(`document.querySelector('[role=menu] input[aria-label="Size"]')`, 5000), 'Custom has no size field the second time');
      await clickInEditor(page, `document.querySelector('[role=menu] input[aria-label="Size"]')`);
      await page.type('x');
      await page.press('Enter');
      assert.ok(await page.waitFor(`document.querySelector('[role=menu] input[aria-label="Size"]')?.getAttribute('aria-invalid') === 'true' && document.querySelector('[role=menu]')?.textContent.includes('Type a size from 1 to 400')`, 5000), 'a size that is not a number was taken');
      await closeMenus();

      // Superscript is behind underline's arrow.
      assert.ok(await until(() => select('First'), 5000), 'could not select the first word');
      await clickInEditor(page, `document.querySelector('[data-testid="selbar-more-marks"]')`);
      assert.ok(await page.waitFor(`[...document.querySelectorAll('[role=menu]')].length === 1 && document.querySelector('[role=menu]').textContent.includes('Strikethrough')`, 5000), 'the marks menu did not open alone: ' + (await page.evaluateAll(`[...document.querySelectorAll('[role=menu]')].map(m => m.textContent).join(' | ')`)).join());
      assert.deepEqual(
        ((await page.evaluateAll(`[...document.querySelectorAll('[role=menu] [role^=menuitem]')].map(item => item.textContent.replace(/[⌘⇧⌥].*$|Ctrl\\+.*$/, '').trim())`)).find(list => list?.length) ?? []),
        ['Underline', 'Strikethrough', 'Superscript', 'Subscript'],
      );
      await clickInEditor(page, named('Superscript'));
      assert.ok(await page.waitFor(`(${FIRST})?.querySelector('sup')?.textContent === 'First'`, 5000), 'Superscript did not raise the word');

      // Line spacing, then alignment and the paragraph's indent.
      assert.ok(await until(() => select('here'), 5000), 'could not select the words');
      await pick(`document.querySelector('[data-testid="selbar-spacing"]')`, 'Double');
      assert.ok(await page.waitFor(`(${FIRST})?.style.lineHeight === '2'`, 5000), 'Double did not set the line spacing');
      assert.ok(await until(() => select('here'), 5000), 'could not select the words');
      await pick(`document.querySelector('[data-testid="selbar-align"]')`, 'Align center');
      assert.ok(await page.waitFor(`(${FIRST})?.style.textAlign === 'center'`, 5000), 'Align center did not center the paragraph');
      assert.ok(await until(() => select('here'), 5000), 'could not select the words');
      await pick(`document.querySelector('[data-testid="selbar-align"]')`, 'Increase indent');
      assert.ok(await page.waitFor(`parseFloat(getComputedStyle(${FIRST}).paddingInlineStart) > 0`, 5000), 'Increase indent did not indent the paragraph');

      // Font styles in More: All sets the headings' and the body's font together.
      await clickInEditor(page, `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'More words.')`);
      await clickInEditor(page, `document.querySelector('[data-testid="doc-foot-more"]')`);
      await clickInEditor(page, `document.querySelector('[data-testid="doc-font-row"]')`);
      assert.ok(await page.waitFor(`[...document.querySelectorAll('[role=menuitemradio]')].map(item => item.textContent).join() === 'All,Headings,Body'`, 5000), 'Font styles has no All, Headings and Body');
      await clickInEditor(page, named('Georgia'));
      assert.ok(await page.waitFor(`document.querySelector('[data-testid="doc-font-row"]')?.textContent.endsWith('Georgia')`, 5000), 'All did not set one font');
      await closeMenus();
      assert.deepEqual(page.problems, []);
    } finally {
      await Promise.all([browser.close(), ctx.cli.run(['stop', root])]);
    }
  });
});

describe('docs in Chrome: footnotes', { skip: skip() || chromeSkip() }, () => {
  const ctx = {};

  before(() => {
    const { dir } = install(typePath(TYPE), TYPE);
    ctx.cli = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('docs-footnote-state'), 'state'), HOME: tmpDir('docs-footnote-home'), OPEN_ARTIFACTS_USER: 'E2E' });
  });

  after(async () => {
    await ctx.cli?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('[^1] opens as a numbered footnote with its note; ⌘⌥F adds one before it, numbered first; Enter on a number goes to its note', T, async () => {
    const root = path.join(tmpDir('docs-footnote'), 'notes');
    const source = path.join(tmpDir('docs-footnote-src'), 'notes.md');
    fs.writeFileSync(source, ['# Notes', '', 'Early claim here.', '', 'Later claim.[^a]', '', '[^a]: Later source.', ''].join('\n'));
    const created = await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Notes']);
    const tab = created.lids.f;
    assert.match((await ctx.cli.run(['read', root, tab, '--markdown'])).stdout, /Later claim\.\[\^1\]\n\n\[\^1\]: Later source\./);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('Later source.'), settle: 1000, ignore: [/\/favicon\.ico$/] });
      const numbers = `[...document.querySelectorAll('.doc-text sup[data-footnote]')].map(s => s.getAttribute('data-number')).join()`;
      const notes = `[...document.querySelectorAll('.doc-text > p[data-footnote]')].map(p => (p.getAttribute('data-number') ?? '') + ' ' + p.textContent).join('|')`;
      assert.ok(await page.waitFor(`${numbers} === '1' && ${notes} === '1 Later source.'`, 5000), 'the footnote was not numbered with its note');

      const caretIn = `getSelection().anchorNode?.parentElement?.closest('.doc-text p')?.textContent ?? null`;
      const early = `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'Early claim here.')`;
      assert.ok(await until(async () => {
        await clickInEditor(page, early);
        await new Promise(resolve => setTimeout(resolve, 800));
        await clickInEditor(page, early);
        return (await page.evaluateAll(caretIn)).includes('Early claim here.');
      }, 10000), 'the caret did not land in the first line');
      await page.press('End');
      const mods = 1 | (process.platform === 'darwin' ? 4 : 2);
      for (const type of ['rawKeyDown', 'keyUp']) await page.cdp('Input.dispatchKeyEvent', { type, key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70, modifiers: mods });
      assert.ok(await page.waitFor(`[...document.querySelectorAll('[aria-live]')].some(e => e.textContent.includes('Inserted Footnote. Now in its note.'))`, 5000), 'the new footnote was not said');
      await page.type('Early source.');
      assert.ok(await page.waitFor(`${numbers} === '1,2' && ${notes} === '1 Early source.|2 Later source.'`, 5000), 'the new footnote did not take number 1, its note first');
      let saved = '';
      assert.ok(
        await until(async () => (saved = (await ctx.cli.run(['read', root, tab, '--markdown'])).stdout).includes('Early claim here.[^1]') && saved.includes('[^1]: Early source.\n\n[^2]: Later source.'), 10000),
        `the footnotes were not saved in order: ${saved}`,
      );

      await clickInEditor(page, `document.querySelectorAll('.doc-text sup[data-footnote]')[1]`);
      assert.ok(await page.waitFor(`document.querySelector('.doc-text sup.ProseMirror-selectednode')?.getAttribute('data-number') === '2'`, 5000), 'clicking a number did not select it');
      await page.press('Enter');
      assert.ok(await page.waitFor(`${caretIn} === 'Later source.'`, 5000), 'Enter on a number did not go to its note');
      assert.deepEqual(page.problems, []);
    } finally {
      await Promise.all([browser.close(), ctx.cli.run(['stop', root])]);
    }
  });
});

describe('docs in Chrome: toggles', { skip: skip() || chromeSkip() }, () => {
  const ctx = {};

  before(() => {
    const { dir } = install(typePath(TYPE), TYPE);
    ctx.cli = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('docs-toggle-state'), 'state'), HOME: tmpDir('docs-toggle-home'), OPEN_ARTIFACTS_USER: 'E2E' });
  });

  after(async () => {
    await ctx.cli?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('a <details> opens as a closed toggle that its chevron opens; Toggle list in the slash menu makes one, saved as <details>', T, async () => {
    const root = path.join(tmpDir('docs-toggle'), 'notes');
    const source = path.join(tmpDir('docs-toggle-src'), 'notes.md');
    fs.writeFileSync(source, ['# Notes', '', '<details><summary>Risks</summary>', '', 'Late vendor.', '', '</details>', '', 'After words.', ''].join('\n'));
    const created = await ctx.cli.json(['create', root, '--markdown', source, '--name', 'Notes']);
    const tab = created.lids.f;
    assert.match((await ctx.cli.run(['read', root, tab, '--markdown'])).stdout, /<details><summary>Risks<\/summary>\n\nLate vendor\.\n\n<\/details>/);
    const { url } = await ctx.cli.json(['open', root, '--json']);
    const browser = await launch();
    try {
      const page = await browser.load(url, { ready: textIn('After words.'), settle: 1000, ignore: [/\/favicon\.ico$/] });
      const shown = text => `(p => !!p && p.getClientRects().length > 0)([...document.querySelectorAll('.doc-text p')].find(p => p.textContent === ${JSON.stringify(text)}))`;
      const face = `document.querySelector('.doc-text li[data-toggle] .doc-toggle-face')`;
      assert.ok(await page.waitFor(`${face}?.getAttribute('aria-label') === 'Open toggle, Risks'`, 5000), 'the toggle did not start closed');
      assert.ok(!(await page.evaluateAll(shown('Late vendor.'))).includes(true), 'a closed toggle showed what it holds');
      await clickInEditor(page, face);
      assert.ok(await page.waitFor(`${face}?.getAttribute('aria-expanded') === 'true' && ${shown('Late vendor.')}`, 5000), 'the chevron did not open the toggle');
      assert.ok(await page.waitFor(`[...document.querySelectorAll('[aria-live]')].some(e => e.textContent.includes('Toggle opened'))`, 5000), 'opening was not said');

      const caretIn = `getSelection().anchorNode?.parentElement?.closest('.doc-text p')?.textContent ?? null`;
      // The click that focuses the text can leave the editor's caret where it was: click twice, until it is there.
      const last = `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent === 'After words.')`;
      assert.ok(await until(async () => {
        await clickInEditor(page, last);
        await new Promise(resolve => setTimeout(resolve, 800));
        await clickInEditor(page, last);
        return (await page.evaluateAll(caretIn)).includes('After words.');
      }, 10000), 'the caret did not land in the last line');
      await page.press('End');
      await page.press('Enter');
      await page.type('/toggle');
      assert.ok(await page.waitFor(`document.querySelector('[role="listbox"] [role="option"]')?.textContent.includes('Toggle list')`, 5000), 'the slash menu did not offer Toggle list');
      await page.press('Enter');
      assert.ok(await page.waitFor(`document.querySelectorAll('.doc-text li[data-toggle]').length === 2 && !!document.querySelector('.doc-toggle-hint')`, 5000), 'no new open toggle with its hint');
      await page.type('Costs');
      let saved = '';
      assert.ok(
        await until(async () => (saved = (await ctx.cli.run(['read', root, tab, '--markdown'])).stdout).includes('<details><summary>Costs</summary>'), 10000),
        `the new toggle was not saved as a <details>: ${saved}`,
      );
      assert.deepEqual(page.problems, []);
    } finally {
      await Promise.all([browser.close(), ctx.cli.run(['stop', root])]);
    }
  });
});

describe(`${TYPE} in Chrome: comment marks`, { skip: skip() || chromeSkip() }, () => {
  const ctx = {};
  const FRAME = `document.querySelector('iframe[name="open-artifacts-shell"]')`;
  const shots = screenshots(process.env.OA_E2E_SHOTS || process.env.E2E_SHOTS || null);
  const FILLER = Array.from({ length: 40 }, (_, n) => `Filler paragraph ${n + 1} carries enough words to wrap across the column when the window is narrow, and keeps the page long.`);
  const SOURCE = ['# Marks', '', 'The ferry leaves at nine every morning.', '', '## Plans', '', 'The bus leaves at ten and comes back at six.', '', '- First stop', '- Second stop', '', '| Owner | Task |', '| --- | --- |', '| Ana | Design |', '', ...FILLER.flatMap(line => [line, '']), 'The end is here.', ''].join('\n');
  let page, mac;

  /** An expression of the editor's frame (its `document`) in the page. */
  const doc = expr => `((document) => (${expr}))(${FRAME}.contentDocument)`;
  const inDoc = expr => page.evaluate(doc(expr));
  /** Everything matching a selector in the editor's frame, inside open shadow roots too. */
  const deep = sel => `((sel) => { const out = []; const walk = r => { for (const el of r.querySelectorAll('*')) { if (el.matches(sel)) out.push(el); if (el.shadowRoot) walk(el.shadowRoot); } }; walk(document); return out; })(${JSON.stringify(sel)})`;
  const TOOLS = `document.querySelector('[data-annotate-toolbar]')?.shadowRoot`;
  const toolNames = `[...(${TOOLS}?.querySelectorAll('button') ?? [])].map(b => b.getAttribute('aria-label') || b.textContent.trim())`;
  /** The tool in hand: the Shapes menu's button names the shape it holds in its description. */
  const toolPressed = `[...(${TOOLS}?.querySelectorAll('[data-annotate-tools] button[aria-pressed="true"]') ?? [])].map(b => (b.dataset.annotateMenu ? b.getAttribute('aria-description') : b.getAttribute('aria-label'))).join()`;
  const toolButton = label => `[...(${TOOLS}?.querySelectorAll('button') ?? [])].find(b => (b.getAttribute('aria-label') || b.textContent.trim()) === ${JSON.stringify(label)})`;
  const named = (label, sel = 'button') => `${deep(sel)}.find(b => (b.getAttribute('aria-label') || b.textContent.trim()) === ${JSON.stringify(label)})`;
  const markButton = `document.querySelector('[data-comment-mark]')?.textContent.trim()`;
  const commenting = `${COMMENTS_BUTTON}?.getAttribute('aria-pressed') === 'true'`;
  const field = `document.querySelector('textarea[aria-label="Add a comment"]')`;
  const para = start => `[...document.querySelectorAll('.doc-text p')].find(p => p.textContent.startsWith(${JSON.stringify(start)}))`;
  const threads = () => {
    const file = path.join(ctx.root, 'comments.json');
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).threads : [];
  };
  // Sent to the agent, the words start with its @mention.
  const threadWith = text => threads().find(t => t.messages.some(m => m.text === text || m.text.endsWith(' ' + text)));
  const near = (actual, expected, slack = 4) => assert.ok(Math.abs(actual - expected) <= slack, `${actual} is not within ${slack} of ${expected}`);
  const shot = name => shots(page, name + '.png');
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const key = (k, options) => page.press(k, options);
  const undo = () => key('z', { meta: mac, ctrl: !mac });
  const redo = () => key('z', { meta: mac, ctrl: !mac, shift: true });

  /** The middle of an element of the frame, in the page's pixels. */
  const middle = el => page.evaluate(`(() => { const f = ${FRAME}.getBoundingClientRect(); const r = ${doc(el)}?.getBoundingClientRect(); return r && r.width ? [f.x + r.x + r.width / 2, f.y + r.y + r.height / 2] : null; })()`);
  /** Clicks an element of the frame once it holds still. */
  const tap = async (el, what = el) => {
    await page.evaluate(`(() => { const el = ${doc(el)}; if (el && !el.closest('[data-annotate-toolbar]') && el.getRootNode() === el.ownerDocument) el.scrollIntoView({ block: 'nearest' }); return 1; })()`);
    let at = null;
    assert.ok(await until(async () => {
      const was = at;
      at = await middle(el);
      return !!at && !!was && at[0] === was[0] && at[1] === was[1];
    }, 6000), `nothing to click: ${what.slice(0, 160)}`);
    await page.click(...at);
  };
  /** The tab's column: where its top left is in the page, and its zoom. */
  const column = () => page.evaluate(`(() => { const f = ${FRAME}.getBoundingClientRect(); const c = ${doc(`document.querySelector('[data-doc-zoom]')`)}; const r = c.getBoundingClientRect(); return { x: f.x + r.x, y: f.y + r.y, w: r.width, zoom: Number.parseFloat(c.style.zoom) || 1 }; })()`);
  /** A point of the doc's space (column pixels at 100%) in the page. */
  const onDoc = async (x, y) => {
    const c = await column();
    return [c.x + x * c.zoom, c.y + y * c.zoom];
  };
  /** An element's box in the doc's space. */
  const boxOf = async el => {
    const c = await column();
    const r = await page.evaluate(`(() => { const f = ${FRAME}.getBoundingClientRect(); const r = ${doc(el)}.getBoundingClientRect(); return [f.x + r.x, f.y + r.y, r.width, r.height]; })()`);
    return { x: (r[0] - c.x) / c.zoom, y: (r[1] - c.y) / c.zoom, w: r[2] / c.zoom, h: r[3] / c.zoom };
  };
  /** Scrolls a paragraph to the middle of the page. */
  const reveal = async start => {
    await inDoc(`${para(start)}.scrollIntoView({ block: 'center' })`);
    await pause(150);
  };
  /** The words of a paragraph, boxed in the doc's space. */
  const wordsOf = async start => {
    const c = await column();
    const r = await page.evaluate(`(() => { const f = ${FRAME}.getBoundingClientRect(); const p = ${doc(para(start))}; const range = p.ownerDocument.createRange(); range.selectNodeContents(p); const r = range.getBoundingClientRect(); return [f.x + r.x, f.y + r.y, r.width, r.height]; })()`);
    return { x: (r[0] - c.x) / c.zoom, y: (r[1] - c.y) / c.zoom, w: r[2] / c.zoom, h: r[3] / c.zoom };
  };
  /** A pointer drag in small steps, as a mouse moves. */
  const drag = async (from, to) => {
    await page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0], y: from[1] });
    await page.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: from[0], y: from[1], button: 'left', buttons: 1, clickCount: 1 });
    for (let n = 1; n <= 8; n++) await page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0] + (to[0] - from[0]) * n / 8, y: from[1] + (to[1] - from[1]) * n / 8, button: 'left', buttons: 1 });
    await page.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to[0], y: to[1], button: 'left', buttons: 0, clickCount: 1 });
  };
  const dragOnDoc = async (from, to) => drag(await onDoc(...from), await onDoc(...to));
  /** Whether a canvas of the marks shows the mark colour (#e03131) within a few pixels of a point of the doc's space. */
  const inkAt = async (x, y) => {
    const [px, py] = await onDoc(x, y);
    return page.evaluate(`(() => {
      const f = ${FRAME}.getBoundingClientRect();
      const cx = ${px} - f.x, cy = ${py} - f.y;
      for (const canvas of ${doc(deep('canvas'))}) {
        if (!canvas.closest('[data-doc-marks]')) continue;
        const r = canvas.getBoundingClientRect();
        if (!r.width || cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) continue;
        const fx = canvas.width / r.width, fy = canvas.height / r.height;
        const x = Math.round((cx - r.left) * fx), y = Math.round((cy - r.top) * fy), reach = Math.ceil(5 * fx);
        const d = canvas.getContext('2d').getImageData(Math.max(0, x - reach), Math.max(0, y - reach), reach * 2 + 1, reach * 2 + 1).data;
        for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128 && d[i] > 180 && d[i + 1] < 110 && d[i + 2] < 110) return true;
      }
      return false;
    })()`);
  };
  /** The page scrolled to its top. */
  const toTop = async () => {
    await inDoc(`document.querySelector('[data-doc-scroll]').scrollTop = 0`);
    await pause(150);
  };
  /** The keyboard in the page, where nothing types (the page's empty left side). */
  const focusPage = async () => {
    const at = await middle(`document.querySelector('[data-doc-scroll]')`);
    await page.click(at[0] - (await column()).w / 2 - 60, 160);
    await page.evaluate(`${doc('document.activeElement?.blur()')}; 1`);
  };
  /** Comment mode on or off, with the Shell's comments button. */
  const setComments = async on => {
    // The Shell's button says what the page reported: wait for the two to agree before pressing it.
    const agree = `(${commenting}) === ${doc(`!!${TOOLS}`)}`;
    assert.ok(await page.waitFor(agree, 3000), `the Shell's button and the page disagree: ${await page.evaluate(`[${commenting}, ${doc(`!!${TOOLS}`)}]`)}`);
    if ((await page.evaluate(commenting)) === on) return;
    await clickOn(page, COMMENTS_BUTTON, 'the comments button');
    assert.ok(await page.waitFor(on ? `${commenting} && ${doc(`!!${TOOLS}`)}` : `!(${commenting})`, 5000), `comment mode did not turn ${on ? 'on' : 'off'}`);
  };
  /** Closes the open card and its composer, and puts the Comment tool in hand. */
  const closeCard = async () => {
    for (let n = 0; n < 3; n++) {
      // Escape in the composer cancels it; on an open card, closes it.
      const open = await inDoc(`(() => { const el = ${field} ?? document.querySelector('[data-comment-card][data-open]'); el?.focus(); return !!el; })()`);
      if (!open) break;
      await key('Escape');
      await pause(200);
    }
    await setComments(true);
    assert.ok(await page.waitFor(doc(`!!${TOOLS}`), 3000), `comment mode is on in the Shell, but the page shows no tools (${await page.evaluate(commenting)})`);
    if ((await inDoc(toolPressed)) !== 'Comment') await tap(toolButton('Comment'), 'Comment');
    // The keyboard goes back to the text once a card closes.
    await pause(300);
  };
  /** Takes a tool from the toolbar: a shape not on it from the Shapes menu. */
  const tool = async label => {
    if (await inDoc(`!!${toolButton(label)}`)) await tap(toolButton(label), label);
    else {
      await tap(toolButton('Shapes'), 'Shapes');
      await tap(`${deep('[role="menuitemcheckbox"]')}.find(item => item.textContent.includes(${JSON.stringify(label)}))`, label);
    }
    assert.ok(await page.waitFor(doc(`(${toolPressed}) === ${JSON.stringify(label)}`), 3000), `${label} is not in hand: ${await inDoc(toolPressed)} of ${await inDoc(toolNames)}`);
  };
  /** Write comment on the toolbar: the composer opens with the keyboard. */
  const writeComment = async () => {
    await tap(toolButton('Write comment'), 'Write comment');
    assert.ok(await page.waitFor(doc(`document.activeElement === ${field}`), 4000), `the composer does not have the keyboard: ${await inDoc('document.activeElement?.outerHTML.slice(0, 120)')}`);
  };
  const picture = message => readPng(fs.readFileSync(path.join(ctx.root, '_comments', message.id, message.annotation.picture.file)));

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    ctx.cli = cli(dir, { OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmpDir('docs-marks-state'), 'state'), HOME: tmpDir('docs-marks-home'), OPEN_ARTIFACTS_USER: 'E2E' });
    ctx.root = path.join(tmpDir('docs-marks-root'), 'marks');
    const source = path.join(tmpDir('docs-marks-src'), 'marks.md');
    fs.writeFileSync(source, SOURCE);
    const created = await ctx.cli.json(['create', ctx.root, '--markdown', source, '--name', 'Marks']);
    ctx.tab = created.lids.f;
    const { url } = await ctx.cli.json(['open', ctx.root, '--json']);
    ctx.browser = await launch({ initialStorage: { 'open-artifacts.docs.wide-tip-done': '1' } });
    page = await ctx.browser.load(url, { ready: textIn('The ferry leaves'), settle: 1000, ignore: [/\/favicon\.ico$/] });
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    mac = await page.evaluate("navigator.platform.includes('Mac')");
    assert.ok(await page.waitFor(doc(`!!${para('The ferry')}`), 10000));
  });

  after(async () => {
    await ctx.browser?.close();
    await ctx.cli?.run(['stop']).catch(() => {});
    removeTmp();
  });

  // What the page showed when a check failed.
  afterEach(async t => {
    if (shots.dir && t.passed === false) await shot('fail-' + t.name.slice(0, 40).replace(/\W+/g, '-'));
  });

  it('turns comment mode on from the Shell\'s button, puts the tools in place of the toolbar at the foot, and keeps typing typing', T, async () => {
    assert.ok(await page.waitFor(doc(`!!document.querySelector('[data-doc-foot]')`), 5000), 'no toolbar at the foot');
    await setComments(true);
    assert.ok(await page.waitFor(doc(`!document.querySelector('[data-doc-foot]')`), 3000), 'the toolbar at the foot stays beside the tools');
    const names = await inDoc(toolNames);
    for (const name of ['Comment', 'Pen', 'Shapes', 'Text', 'Close']) assert.ok(names.includes(name), `${name} missing from ${names}`);
    for (const name of ['Undo', 'Write comment']) assert.equal(names.includes(name), false, `${name} shows before anything is drawn`);
    assert.equal(await inDoc(toolPressed), 'Comment');
    await shot('toolbar-resting-light');
    await page.colorScheme('dark');
    await pause(300);
    await shot('toolbar-resting-dark');
    await page.colorScheme('light');
    await pause(100);
    // The tools' keys, from the toolbar.
    await tool('Pen');
    await key('r');
    assert.equal(await inDoc(toolPressed), 'Rectangle');
    await key('a');
    assert.equal(await inDoc(toolPressed), 'Arrow');
    await key('v');
    assert.equal(await inDoc(toolPressed), 'Comment');
    // With the Comment tool the text is the page's: a click puts the caret, and letters are typed, not tools.
    await tap(para('The end'));
    await key('End');
    await page.type('r');
    assert.ok(await page.waitFor(doc(`${para('The end')}?.textContent === 'The end is here.r'`), 3000), `typing in comment mode did not type: ${await inDoc(`${para('The end')}?.textContent`)}`);
    assert.equal(await inDoc(toolPressed), 'Comment', 'a letter typed in the text took a tool');
    await key('Backspace');
    assert.ok(await page.waitFor(doc(`${para('The end')}?.textContent === 'The end is here.'`), 3000));
    // Escape from the toolbar, with nothing drawn, ends comment mode; the toolbar at the foot is back.
    await tool('Pen');
    await key('Escape');
    assert.ok(await page.waitFor(`!(${commenting})`, 3000), 'Escape left comment mode on');
    assert.ok(await page.waitFor(doc(`!!document.querySelector('[data-doc-foot]')`), 3000), 'the toolbar at the foot did not come back');
    // C, where nothing types, turns it on again.
    await focusPage();
    await key('c');
    assert.ok(await page.waitFor(commenting, 3000), 'C did not turn comment mode on');
    // At a narrow window the toolbar fits over the page.
    const fits = doc(`(() => { const r = ${TOOLS}.querySelector('[data-annotate-tools]').getBoundingClientRect(); return r.left >= 0 && r.right <= document.documentElement.clientWidth && r.bottom <= document.documentElement.clientHeight; })()`);
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 480, height: 800, deviceScaleFactor: 1, mobile: false });
    try {
      assert.ok(await page.waitFor(fits, 4000), 'the toolbar does not fit a narrow window');
      await shot('toolbar-resting-narrow-light');
      await page.colorScheme('dark');
      await pause(300);
      await shot('toolbar-resting-narrow-dark');
    } finally {
      await page.colorScheme('light');
      await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    }
  });

  let ferry;
  it('draws a box round a paragraph and an arrow to it, selects, undoes, moves and resizes them', T, async () => {
    await setComments(true);
    await toTop();
    ferry = await wordsOf('The ferry');
    await tool('Rectangle');
    const [x1, y1, x2, y2] = [ferry.x - 10, ferry.y - 8, ferry.x + ferry.w + 10, ferry.y + ferry.h + 8];
    await dragOnDoc([x1, y1], [x2, y2]);
    assert.equal(await inDoc(toolPressed), 'Comment', 'the tool goes back to pick with the box selected');
    const names = await inDoc(toolNames);
    for (const name of ['Undo', 'Redo', 'Clear all', 'Write comment']) assert.ok(names.includes(name), `${name} missing from ${names}`);
    assert.ok(await inkAt(x1, ferry.y + ferry.h / 2), 'no box drawn');
    await shot('mark-selected-light');
    await undo();
    assert.ok(await until(async () => !(await inkAt(x1, ferry.y + ferry.h / 2)), 3000), 'undo left the box');
    await redo();
    assert.ok(await until(() => inkAt(x1, ferry.y + ferry.h / 2), 3000), 'redo did not bring the box back');
    // Pick it up by its edge and move it 6 left, then pull its bottom-right corner 20 right.
    await page.click(...await onDoc(x1, ferry.y + ferry.h / 2));
    await dragOnDoc([x1, ferry.y + ferry.h / 2], [x1 - 6, ferry.y + ferry.h / 2]);
    assert.ok(await until(() => inkAt(x1 - 6, ferry.y + ferry.h / 2), 3000), 'the box did not move');
    await dragOnDoc([x2 - 6, y2], [x2 + 14, y2]);
    assert.ok(await until(() => inkAt(x2 + 14, ferry.y + ferry.h / 2), 3000), 'the box did not grow');
    // The text was not touched by the presses on the marks.
    assert.equal(await inDoc(`${para('The ferry')}.textContent`), 'The ferry leaves at nine every morning.');
    await key('Escape');
    assert.ok(await page.evaluate(commenting), 'Escape with a mark selected left comment mode');
    // An arrow from the empty column on the right to the paragraph's end.
    await tool('Arrow');
    await dragOnDoc([ferry.x + ferry.w + 120, ferry.y + ferry.h / 2], [ferry.x + ferry.w - 12, ferry.y + ferry.h / 2]);
    assert.ok(await until(() => inkAt(ferry.x + ferry.w + 70, ferry.y + ferry.h / 2), 3000), 'no arrow');
  });

  it('types a text label and stamps steps that number themselves again after a delete', T, async () => {
    const y = ferry.y + ferry.h / 2;
    await tool('Text');
    await page.click(...await onDoc(ferry.x + ferry.w + 140, y - 6));
    assert.ok(await page.waitFor(doc(`${deep('[data-annotate-text-field]')}.length === 1`), 4000), 'no text field');
    await page.type('Earlier');
    await shot('text-editor-light');
    await key('Enter', { meta: mac, ctrl: !mac });
    assert.ok(await page.waitFor(doc(`${deep('[data-annotate-text-field]')}.length === 0`), 4000), 'the label was not committed');
    await tap(toolButton('Shapes'), 'Shapes');
    await tap(`${deep('[role="menuitemcheckbox"]')}.find(item => item.textContent.includes('Step'))`, 'Step');
    assert.ok(await page.waitFor(doc(`(${toolPressed}) === 'Step'`), 3000), `Step is not in hand: ${await inDoc(toolPressed)}`);
    await page.click(...await onDoc(ferry.x + 40, ferry.y - 2));
    await page.click(...await onDoc(ferry.x + 80, ferry.y - 2));
    await key('v');
    await page.click(...await onDoc(ferry.x + 40, ferry.y - 2));
    await key('Delete');
    await shot('marks-every-kind-light');
    await page.colorScheme('dark');
    await pause(300);
    await shot('marks-every-kind-dark');
    await page.colorScheme('light');
  });

  let first;
  it('posts the marks with the words, kept with the comment in the column\'s pixels and naming the paragraph', T, async () => {
    await tap(toolButton('Write comment'), 'Write comment');
    assert.ok(await page.waitFor(doc(`${markButton} === 'Marks · 4'`), 4000), `Mark button: ${await inDoc(markButton)}`);
    assert.ok(await page.waitFor(doc(`document.activeElement === ${field}`), 3000), 'the composer does not have the keyboard');
    await shot('composer-with-marks-light');
    await page.type('Say when it comes back');
    await key('Enter');
    assert.ok(await until(() => threadWith('Say when it comes back')?.messages[0].annotation?.picture, 10000), 'not posted');
    first = threadWith('Say when it comes back');
    const message = first.messages[0];
    const annotation = message.annotation;
    const bid = await inDoc(`${para('The ferry')}.dataset.bid ?? ${para('The ferry')}.closest('[data-bid]').dataset.bid`);
    // The words are what it is on, the paragraph its place.
    assert.equal(JSON.parse(first.anchor).range.length, 2, first.anchor);
    assert.equal(first.label, 'The ferry leaves at nine every morning.');
    assert.equal(first.location.target.id, bid);
    assert.equal(first.location.target.kind, 'paragraph');
    assert.deepEqual(first.location.space, annotation.space);
    assert.deepEqual(annotation.space, { kind: 'doc', unit: 'px', width: 672, at: { tab: ctx.tab } });
    assert.deepEqual(annotation.marks.map(m => m.kind), ['rect', 'arrow', 'text', 'step']);
    near(annotation.frame.x, ferry.x, 2);
    near(annotation.frame.y, ferry.y, 2);
    const index = annotation.targets.findIndex(t => t.id === bid);
    assert.ok(index >= 0, JSON.stringify(annotation.targets));
    assert.equal(annotation.targets[index].label, 'The ferry leaves at nine every morning.');
    const [rect, arrow, text, step] = annotation.marks;
    assert.ok(rect.covers?.includes(index), JSON.stringify(rect));
    assert.equal(arrow.to, index, JSON.stringify({ arrow, targets: annotation.targets }));
    near(rect.x1, ferry.x - 16, 2);
    near(rect.x2, ferry.x + ferry.w + 24, 2);
    assert.equal(text.text, 'Earlier');
    assert.equal(step.value, '1');
    assert.match(first.detail, /Marks|box|arrow/i);
    // The picture: the words and the marks round them; and its thumbnail.
    if (shots.dir) fs.copyFileSync(path.join(ctx.root, '_comments', message.id, 'marked.png'), path.join(shots.dir, 'stored-marked-1.png'));
    const png = picture(message);
    assert.deepEqual([png.width, png.height], [annotation.picture.width, annotation.picture.height]);
    const red = pixelsLike(png, [224, 49, 49]);
    assert.ok(red && red.n > 100, 'no marks in the picture');
    const words = pixelsLike(png, [30, 30, 30], 120, { x1: red.x1 + 6, y1: red.y1 + 6, x2: red.x2 - 6, y2: red.y2 - 6 });
    assert.ok(words && words.n > 100, `no words inside the marks in the picture: ${JSON.stringify({ red, words })}`);
    assertNoHighlight(png);
    assert.equal(fs.readFileSync(path.join(ctx.root, '_comments', message.id, 'thumb.webp')).subarray(0, 4).toString(), 'RIFF');
    // The marks are comment data: the doc says what it said.
    assert.equal(await inDoc(`${para('The ferry')}.textContent`), 'The ferry leaves at nine every morning.');
  });

  it('numbers the thread in its card and the list, with a thumbnail there, and redraws the marks while it is open', T, async () => {
    const card = `document.querySelector('[data-comment-card="${first.id}"]')`;
    assert.ok(await page.waitFor(doc(`${card}?.querySelector('[data-thread-number="${first.n}"]')?.textContent === '#${first.n}'`), 5000), 'the card does not say its number');
    assert.ok(await inkAt(ferry.x - 16, ferry.y + ferry.h / 2), 'the open thread shows no marks');
    // The card shows the picture as an attachment, which opens full size; Escape closes it, not the card.
    await assertCardPicture({ run: inDoc, wait: (expr, ms) => page.waitFor(doc(expr), ms), deep, close: () => key('Escape'), viewer: '[data-testid="picture-view"] img', viewerDeep: false });
    await shot('card-with-marks-light');
    await page.colorScheme('dark');
    await pause(300);
    await shot('card-with-marks-dark');
    await page.colorScheme('light');
    await pause(100);
    await closeCard();
    assert.ok(await until(async () => !(await inkAt(ferry.x - 16, ferry.y + ferry.h / 2)), 4000), 'the marks stayed after closing');
    // Hovering its card shows them again.
    const at = await middle(card);
    await page.hover(at[0] - 40, at[1]);
    await page.hover(...at);
    const frameAt = await page.evaluate(`(r => [r.x, r.y])(${FRAME}.getBoundingClientRect())`);
    assert.ok(await until(() => inkAt(ferry.x - 16, ferry.y + ferry.h / 2), 4000), `hovering the card does not show its marks: ${await inDoc(`JSON.stringify([!!document.querySelector('[data-doc-posted-marks]'), ${card}.matches(':hover'), document.elementFromPoint(${at[0] - frameAt[0]}, ${at[1] - frameAt[1]})?.outerHTML.slice(0, 160)])`)}`);
    await page.hover(5, 500);
    await commentsList(page);
    const row = `document.querySelector('aside[aria-label="Comments"] [data-comment-card="${first.id}"]')`;
    assert.ok(await page.waitFor(doc(`${row}?.querySelector('[data-thread-number]')?.textContent === '#${first.n}'`), 5000), 'the list row does not say its number');
    assert.ok(await page.waitFor(doc(`${row}?.querySelector('[data-annotation-thumb] img')?.naturalWidth > 0`), 8000), 'no thumbnail in the list');
    await shot('list-with-thumbnail-light');
    await page.colorScheme('dark');
    await pause(300);
    await shot('list-with-thumbnail-dark');
    await page.colorScheme('light');
    await pause(100);
    await commentsList(page, false);
  });

  it('keeps the marks with the words when text above them changes, and while the page scrolls', T, async () => {
    // A line typed above the paragraph moves it down: opened again, its marks are drawn where it is now.
    await closeCard();
    await toTop();
    await tap(`document.querySelector('.doc-text h1')`);
    assert.ok(await page.waitFor(doc(`document.getSelection().anchorNode?.parentElement?.closest('h1')`), 3000), 'the click did not put the caret in the title');
    await pause(200);
    await key('End');
    await key('Enter');
    await page.type('A line put in above.');
    assert.ok(await page.waitFor(doc(`!!${para('A line put in above.')}`), 3000));
    const moved = await wordsOf('The ferry');
    assert.ok(moved.y > ferry.y + 10, `the paragraph did not move: ${ferry.y} → ${moved.y}`);
    await tap(`document.querySelector('[data-comment-card="${first.id}"]')`);
    assert.ok(await until(() => inkAt(moved.x - 16, moved.y + moved.h / 2), 4000), 'the marks did not follow the words');
    assert.equal(await inkAt(ferry.x - 16, ferry.y + ferry.h / 2 - (moved.y - ferry.y) / 2 - 4), false, 'marks were left where the words were');
    // Scrolled down and back, they are with the words.
    await inDoc(`document.querySelector('[data-doc-scroll]').scrollTop = 400`);
    await pause(200);
    const scrolled = await wordsOf('The ferry');
    assert.ok(scrolled.y === moved.y, 'the space moved with the scroll');
    const [, screenY] = await onDoc(moved.x, moved.y);
    assert.ok(screenY < 100, 'the page did not scroll');
    await inDoc(`document.querySelector('[data-doc-scroll]').scrollTop = 0`);
    await pause(200);
    assert.ok(await until(() => inkAt(moved.x - 16, moved.y + moved.h / 2), 4000), 'the marks are not back with the words after a scroll');
    ferry = moved;
  });

  it('follows the words at a narrow window when they keep their shape, and shows the picture when they rewrap', T, async () => {
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 560, height: 900, deviceScaleFactor: 1, mobile: false });
    try {
      await pause(600);
      const now = await wordsOf('The ferry');
      const ratio = now.w / now.h / (first.messages[0].annotation.frame.w / first.messages[0].annotation.frame.h);
      const keeps = Math.max(ratio, 1 / ratio) <= 1.25;
      if (!(await inDoc(`!!document.querySelector('[data-comment-card="${first.id}"][data-open]')`))) await commentsList(page);
      const { frame, marks: [rect] } = first.messages[0].annotation;
      const left = now.x + (rect.x1 - frame.x) * (now.w / frame.w);
      if (keeps) assert.ok(await until(() => inkAt(left, now.y + now.h / 2), 4000), 'the marks did not follow the words');
      else assert.ok(await page.waitFor(doc(`${deep('[data-annotation-picture] figcaption')}.length > 0`), 6000), 'no note where the words rewrapped');
      // The margin's marker for the line steps aside while its open thread's marks are drawn under it (its text label
      // reaches the margin here).
      const label = first.messages[0].annotation.marks.find(mark => mark.kind === 'text');
      if (keeps && label) {
        const scale = now.w / frame.w;
        const [x, y] = await onDoc(now.x + (label.x - frame.x) * scale, now.y + (label.y - frame.y) * scale + label.size * scale / 2);
        const [fx, fy] = await page.evaluate(`(() => { const r = ${FRAME}.getBoundingClientRect(); return [r.x, r.y]; })()`);
        // Points along the label's words (about half its size a letter).
        const along = `[...Array(${label.text.length})].map((_, i) => document.elementFromPoint(${x - fx} + (i + 0.5) * ${label.size * scale * 0.5}, ${y - fy}))`;
        assert.ok(
          await page.waitFor(doc(`${along}.every(el => !el?.closest('[data-margin-marker]'))`), 3000),
          `the margin's marker covers the thread's marks: ${await inDoc(`${along}.map(el => el?.outerHTML.slice(0, 60)).join(' | ')`)}`,
        );
      }
      await shot('narrow-window-light');
      await page.colorScheme('dark');
      await pause(300);
      await shot('narrow-window-dark');
    } finally {
      await page.colorScheme('light');
      await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    }
    await pause(400);
    if (await inDoc(`!!document.querySelector('aside[aria-label="Comments"]')`)) await commentsList(page, false);
  });

  it('adds marks to a comment on picked words and keeps the words as its place, and a plain comment names its block', T, async () => {
    await closeCard();
    await toTop();
    // Words picked and Comment: the composer offers Mark.
    await tap(para('The bus'));
    await key('Home');
    await key('End', { shift: true });
    await tap(buttonNamed('Comment'), 'the selection bar\'s Comment');
    assert.ok(await page.waitFor(doc(`${markButton} === 'Add marks'`), 4000), `no Add marks button: ${await inDoc(markButton)}`);
    await assertMarkInHeader({ run: inDoc, deep, header: '[data-comment-header]' });
    await shot('composer-mark-light');
    assert.ok(await page.waitFor(doc(`document.activeElement === ${field}`), 3000), `the composer does not have the keyboard: ${await inDoc('document.activeElement?.outerHTML.slice(0, 120)')}`);
    await page.type('About the bus');
    await tap(named('Add marks'));
    assert.ok(await page.waitFor(doc(`!${field}`), 3000), 'the composer stays while marking');
    const bus = await wordsOf('The bus');
    assert.ok(await page.waitFor(doc(`(${toolPressed}) === 'Pen'`), 3000), `Mark did not take up the pen: ${await inDoc(toolPressed)}`);
    await key('o');
    assert.equal(await inDoc(toolPressed), 'Ellipse');
    await dragOnDoc([bus.x - 12, bus.y - 10], [bus.x + 120, bus.y + bus.h + 10]);
    await tap(toolButton('Write comment'));
    assert.ok(await page.waitFor(doc(`${markButton} === 'Marks · 1' && ${field}?.value === 'About the bus' && document.activeElement === ${field}`), 4000), 'the composer did not come back with its words');
    await assertMarkInHeader({ run: inDoc, deep, header: '[data-comment-header]' });
    await shot('composer-marks-light');
    await key('Enter');
    assert.ok(await until(() => threadWith('About the bus')?.messages[0].annotation, 10000), 'not posted');
    const thread = threadWith('About the bus');
    assert.equal(thread.label, 'The bus leaves at ten and comes back at six.');
    assert.equal(thread.messages[0].annotation.marks[0].kind, 'ellipse');
    assert.equal(thread.location.target.kind, 'paragraph');
    // A plain comment, on the list item: its place is named too, and it has no marks.
    await closeCard();
    await tap(`[...document.querySelectorAll('.doc-text li')].find(li => li.textContent.startsWith('Second stop'))`);
    await key('Home');
    await key('End', { shift: true });
    await tap(buttonNamed('Comment'), 'the selection bar\'s Comment');
    assert.ok(await page.waitFor(doc(`document.activeElement === ${field}`), 4000), 'the composer does not have the keyboard');
    await page.type('Plain words');
    await key('Enter');
    assert.ok(await until(() => threadWith('Plain words'), 10000), 'not posted');
    const plain = threadWith('Plain words');
    assert.equal(plain.messages[0].annotation, undefined);
    assert.equal(plain.location.target.label, 'Second stop');
    assert.equal(plain.location.space.kind, 'doc');
    assert.equal(plain.n, thread.n + 1);
  });

  it('asks before leaving with marks that are not posted', T, async () => {
    await closeCard();
    await reveal('The end');
    const end = await wordsOf('The end');
    await tool('Rectangle');
    await dragOnDoc([end.x - 8, end.y - 8], [end.x + end.w + 8, end.y + end.h + 8]);
    const question = `${deep('[data-annotate-discard]')}[0]`;
    await tap(toolButton('Close'));
    assert.ok(await page.waitFor(doc(`!!${question}`), 4000), 'no question');
    await shot('discard-question-light');
    await tap(named('Keep editing'));
    assert.ok(await page.waitFor(doc(`!${question}`), 3000));
    assert.ok(await page.evaluate(commenting));
    assert.ok(await inkAt(end.x - 8, end.y + end.h / 2), 'Keep editing lost the marks');
    await tap(toolButton('Close'));
    await tap(named('Discard'));
    assert.ok(await page.waitFor(`!(${commenting})`, 4000), 'Discard left comment mode on');
    await setComments(true);
    assert.equal((await inDoc(toolNames)).includes('Write comment'), false, 'the marks came back');
  });

  it('offers to try again or post without a picture when the picture cannot be taken', T, async () => {
    const encode = `${FRAME}.contentWindow.HTMLCanvasElement.prototype`;
    const pictureButton = label => `[...document.querySelectorAll('[data-comment-picture-failed] button')].find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
    await closeCard();
    await reveal('The end');
    await page.evaluate(`${encode}.__toBlob = ${encode}.toBlob; ${encode}.toBlob = function (done) { setTimeout(() => done(null)); }; 1`);
    const end = await wordsOf('The end');
    try {
      await tool('Rectangle');
      await dragOnDoc([end.x - 8, end.y - 8], [end.x + end.w + 8, end.y + end.h + 8]);
      await writeComment();
      await page.type('Picture refused');
      await key('Enter');
      assert.ok(await page.waitFor(doc(`!!${pictureButton('Try again')}`), 10000), 'no Try again');
      await shot('picture-failed-light');
      await page.evaluate(`${encode}.toBlob = ${encode}.__toBlob; 1`);
      await tap(pictureButton('Try again'));
      assert.ok(await until(() => threadWith('Picture refused')?.messages[0].annotation?.picture, 10000), `Try again did not post the picture: ${await inDoc(`document.querySelector('[data-comment-picture-failed]')?.dataset.commentPictureFailed`)}`);
      await page.evaluate(`${encode}.toBlob = function (done) { setTimeout(() => done(null)); }; 1`);
      await closeCard();
      await reveal('The end');
      await tool('Rectangle');
      await dragOnDoc([end.x - 8, end.y - 8], [end.x + end.w + 8, end.y + end.h + 8]);
      await writeComment();
      await page.type('Picture stuck');
      await key('Enter');
      assert.ok(await page.waitFor(doc(`!!${pictureButton('Post without picture')}`), 10000), 'no Post without picture');
      // The pointer rests on the box's edge (the marks layer takes a press there), then clicks the button at once: the
      // move must hand the press back to the page before the next render, or the click lands on the layer and is lost.
      const [edgeX, edgeY] = await onDoc(end.x - 8, end.y + end.h / 2);
      await page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: edgeX, y: edgeY });
      assert.ok(await page.waitFor(doc(`document.querySelector('[data-doc-marks]')?.style.pointerEvents === 'auto'`), 3000), 'the marks layer does not take a press on a mark');
      const [bx, by] = await middle(pictureButton('Post without picture'));
      // Sent together: the page gets no frame between the move and the press.
      await Promise.all([
        page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: bx, y: by }),
        page.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: bx, y: by, button: 'left', clickCount: 1 }),
        page.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: bx, y: by, button: 'left', clickCount: 1 }),
      ]);
      assert.ok(await until(() => threadWith('Picture stuck'), 10000), 'a quick click from a mark onto Post without picture was lost');
      const stuck = threadWith('Picture stuck').messages[0];
      assert.equal(stuck.annotation?.marks.length, 1);
      assert.equal(stuck.annotation.picture, undefined);
    } finally {
      await page.evaluate(`${encode}.toBlob = ${encode}.__toBlob ?? ${encode}.toBlob; 1`);
    }
  });

  it('sends the agent the number, the box, the marks naming the paragraph and the picture', { timeout: 90000 }, async () => {
    await closeCard();
    await toTop();
    const waiter = await startWait(ctx, ctx.root, 60);
    try {
      const plans = await boxOf(`[...document.querySelectorAll('.doc-text h2')].find(h => h.textContent === 'Plans')`);
      await tool('Rectangle');
      await dragOnDoc([plans.x - 8, plans.y - 6], [plans.x + 90, plans.y + plans.h + 6]);
      await writeComment();
      const send = `document.querySelector('[data-send-to-agent] input')`;
      assert.ok(await page.waitFor(doc(`!!${send}`), 6000), 'no Send to agent');
      if (!(await inDoc(`${send}.checked`))) await tap(send);
      await page.type('Rename this part');
      await key('Enter');
      const { code, stdout, stderr } = await Promise.race([waiter.done, pause(30000).then(() => ({ code: 'timeout', stdout: waiter.stdout(), stderr: '' }))]);
      assert.equal(code, 0, stdout + stderr);
      const thread = threadWith('Rename this part');
      const bid = await inDoc(`[...document.querySelectorAll('.doc-text h2')].find(h => h.textContent === 'Plans').closest('[data-bid]').dataset.bid`);
      assert.match(stdout, new RegExp(`Comment: #${thread.n}\\b`));
      assert.match(stdout, /Where: /);
      assert.match(stdout, /Target box: x [-\d.]+, y [-\d.]+, w [\d.]+, h [\d.]+/);
      assert.match(stdout, new RegExp(`Marks \\(1\\)[^\\n]*\\n {2}1\\. [^\\n]*box[^\\n]*${bid.replace('.', '\\.')}`));
      const file = /Picture: (.+)/.exec(stdout)?.[1]?.trim();
      assert.ok(file && fs.existsSync(file), `no picture file: ${file}`);
      if (shots.dir) fs.copyFileSync(file, path.join(shots.dir, 'stored-marked-2.png'));
      // Another comment's words are in this one's place too: neither shows its highlight.
      assertNoHighlight(readPng(fs.readFileSync(file)));
    } finally {
      waiter.child.kill();
    }
  });

  it('keeps a box drawn at 150% with 2× pixels where the pointer was, and shows the picture once its words are gone', { timeout: 90000 }, async () => {
    await closeCard();
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
    try {
      assert.ok(await page.waitFor(doc('devicePixelRatio === 2'), 3000), 'the page is not at 2×');
      await setComments(false);
      await tap(`document.querySelector('[data-testid="doc-zoom"]')`);
      await tap(`document.querySelector('[data-testid="doc-zoom-in"]')`);
      await tap(`document.querySelector('[data-testid="doc-zoom-in"]')`);
      assert.ok(await page.waitFor(doc(`document.querySelector('[data-doc-zoom]')?.style.zoom === '1.5'`), 5000), 'the zoom did not change');
      await key('Escape');
      await setComments(true);
      const bus = await wordsOf('The bus');
      await tool('Rectangle');
      const from = (await onDoc(bus.x - 10, bus.y - 8)).map(Math.round);
      const to = (await onDoc(bus.x + bus.w + 10, bus.y + bus.h + 8)).map(Math.round);
      // A press on a pin or a card (an earlier case's thread) opens that thread rather than drawing.
      await assertClearStart(page, from);
      await drag(from, to);
      await drawnAt(page, doc(`[...document.querySelectorAll('[data-doc-marks] canvas')]`), 2, async () => {
        await shot('fail-no-box-zoomed-2x');
        return `tool ${await inDoc(toolPressed)}, at the start ${await pressLandsOn(page, from)}`;
      });
      await writeComment();
      await page.type('Drawn zoomed');
      await key('Enter');
      assert.ok(await until(() => threadWith('Drawn zoomed')?.messages[0].annotation?.picture, 10000), 'not posted');
      const message = threadWith('Drawn zoomed').messages[0];
      const [rect] = message.annotation.marks;
      const c = await column();
      near(rect.x1, (from[0] - c.x) / c.zoom, 1.5);
      near(rect.y1, (from[1] - c.y) / c.zoom, 1.5);
      near(rect.x2, (to[0] - c.x) / c.zoom, 1.5);
      near(rect.y2, (to[1] - c.y) / c.zoom, 1.5);
      const png = picture(message);
      assert.ok(Math.max(png.width, png.height) <= 1600, `picture ${png.width}×${png.height}`);
      assert.ok(pixelsLike(png, [224, 49, 49])?.n > 100, 'no marks in the picture');
      await shot('zoomed-2x-light');
      // The paragraph deleted: the open card shows the picture taken when it was posted, and says why.
      const thread = threadWith('Drawn zoomed');
      await closeCard();
      await setComments(false);
      // A click on the words of a thread opens it; the next puts the caret there.
      const inBus = doc(`${para('The bus')}?.contains(document.getSelection().anchorNode) && document.activeElement?.classList.contains('ProseMirror')`);
      for (let n = 0; n < 3 && !(await page.evaluate(inBus)); n++) {
        await tap(para('The bus'));
        await page.waitFor(inBus, 1500);
      }
      assert.ok(await page.evaluate(inBus), 'the click did not put the caret in the paragraph');
      await pause(200);
      await key('Home');
      await key('End', { shift: true });
      await key('Backspace');
      await key('Backspace');
      assert.ok(await page.waitFor(doc(`!${para('The bus')}`), 3000), 'the paragraph is still there');
      await commentsList(page);
      await tap(`document.querySelector('aside[aria-label="Comments"] [data-comment-card="${thread.id}"]')`);
      assert.ok(await page.waitFor(doc(`${deep('[data-annotation-picture] img')}.some(img => img.naturalWidth > 0)`), 8000), 'no picture in the card');
      assert.match(await inDoc(`${deep('[data-annotation-picture] figcaption')}[0].textContent`), /changed|moved|gone|removed/i);
      await shot('fallback-picture-light');
      await page.colorScheme('dark');
      await pause(300);
      await shot('fallback-picture-dark');
      await page.colorScheme('light');
    } finally {
      await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    }
    assert.deepEqual(page.problems, []);
  });
  it('reaches the annotation tools, Write comment and the comment field with the keyboard, and goes back', T, async () => {
    await setComments(true);
    const doc = `document.querySelector('iframe[name="open-artifacts-shell"]').contentDocument`;
    const seen = await walkAnnotateKeys(page, { doc, frame: `document.querySelector('iframe[name="open-artifacts-shell"]')`, artifact: `${doc}.querySelector('.ProseMirror')` });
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
/**
 * A stored picture has the content and the marks only: no comment highlight (its tint and its underline, as the page
 * paints them on white) on any words, this comment's or another's.
 */
function assertNoHighlight(png) {
  const tint = pixelsLike(png, [255, 238, 184], 12);
  const underline = pixelsLike(png, [255, 208, 51], 30);
  assert.ok((tint?.n ?? 0) < 20 && (underline?.n ?? 0) < 20, `comment highlight in the picture: ${JSON.stringify({ tint, underline })}`);
}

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
