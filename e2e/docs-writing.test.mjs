// A writing request goes to a fake model only after the Shell's grant. Using a reply is a separate, undoable action.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { it } from 'node:test';
import { findChrome, launch, screenshots } from './lib/browser.mjs';
import { byText, clickOn, centerOf } from './lib/host-page.mjs';
import { until } from './lib/http.mjs';
import { browserOff, removeTmp, repoRoot, tmpDir, typePath } from './lib/target.mjs';

const skip =
  browserOff ||
  !findChrome() ||
  !fs.existsSync(path.join(repoRoot, 'dist/daemon/shell/index.html')) ||
  !fs.existsSync(path.join(typePath('docs'), 'scripts/editors/docs/index.html'));
const shot = screenshots();
const paragraph = "document.querySelector('.doc-text p')";
const panel = "document.querySelector('[data-writing-panel]')";
const read = async (page, expression) => (await page.evaluateAll(`document.querySelector('.doc-text') ? (${expression}) : null`)).find(value => value != null);

async function click(page, selector) {
  let point;
  assert.ok(
    await until(async () => {
      const last = point;
      point = await read(page, centerOf(selector));
      return point && last && point.every((x, i) => x === last[i]);
    }, 8000),
    `No control: ${selector} on ${await read(page, 'document.body.innerText')}`,
  );
  const [x, y] = await page.evaluate("(() => { const r = document.querySelector('iframe').getBoundingClientRect(); return [r.x, r.y] })()");
  await page.click(x + point[0], y + point[1]);
}

async function availablePort() {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

it('Docs reviews the tab, shows variants only to the owner and keeps a chosen edit undoable', { skip, timeout: 120000 }, async t => {
  const tmp = tmpDir('docs-writing');
  const workspace = path.join(tmp, 'workspace');
  fs.mkdirSync(workspace);
  for (const name of ['EXTRA_TYPES', 'REMOTE', 'REMOTE_TOKEN', 'HARNESS', 'SESSION', 'SHELL_DIR', 'HOME_DIR']) delete process.env['OPEN_ARTIFACTS_' + name];
  Object.assign(process.env, {
    HOME: path.join(tmp, 'user'),
    OPEN_ARTIFACTS_HOME: path.join(tmp, 'home'),
    OPEN_ARTIFACTS_USER_TYPES: path.join(tmp, 'types'),
    OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmp, 'servers'),
    OPEN_ARTIFACTS_BROWSER: 'none',
  });
  const { startFakeModel } = await import('../packages/model-gateway/testing/fake-model.ts');
  const fake = await startFakeModel();
  let daemon, browser;
  t.after(async () => {
    await browser?.close();
    await daemon?.close();
    await fake.close();
    removeTmp();
  });
  const { modelsFile, writeModels } = await import('../packages/daemon/src/models/config.ts');
  writeModels(
    { default: 'test', providers: { test: { kind: 'openai', baseUrl: fake.baseUrls.openai, apiKey: 'test-docs-model', models: { default: 'test-default' } } } },
    modelsFile(),
  );
  const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
  daemon = await startDaemon({
    port: await availablePort(),
    idleMs: 0,
    quiet: true,
    browse: null,
    builtinTypesDir: path.dirname(typePath('docs')),
    harnessCli: async () => [],
  });
  const call = args => daemon.tools.call('Artifact', args, { harness: 'dsh', session: 'docs-writing', workspace });
  const { url } = await call({ action: 'publish', type_url: 'open-artifacts://type/docs', title: 'Plan', open: 'never' });
  const created = await call({ action: 'call', url, name: 'create', args: { call: { name: 'Plan', doc: { markdown: '# Plan\n\nSend a report.' } } } });
  assert.equal(created.ok, true, JSON.stringify(created));
  const id = daemon.store.require(url).id;
  const response = {
    versions: [
      { title: 'Short', lines: ['Send it.'] },
      { title: 'Formal', lines: ['Please send a report.'] },
    ],
  };
  fake.handle(() => ({ text: JSON.stringify(response) }));
  browser = await launch({ width: 1440, height: 900 });
  const page = await browser.load(`${daemon.origin}/a/${id}`, { ready: paragraph, settle: 400, ignore: [/favicon\.ico/] });
  const selection = () =>
    read(
      page,
      `(() => { const p = ${paragraph}; p.closest('.doc-text').focus(); const range = document.createRange(); range.selectNodeContents(p); const s = getSelection(); s.removeAllRanges(); s.addRange(range); return s.toString(); })()`,
    );
  const review = async label => {
    await click(page, `document.querySelector('[data-testid="doc-foot-more"]')`);
    await click(page, `[...document.querySelectorAll('[role=menuitem][aria-haspopup=menu]')].find(item => item.textContent.trim() === 'Review')`);
    // The submenu and its first whole-tab command are both called Review.
    await click(page, `[...document.querySelectorAll('[role=menuitem]:not([aria-haspopup=menu])')].find(item => item.textContent.trim() === ${JSON.stringify(label)})`);
  };
  const button = label => click(page, byText(label));
  const run = () => click(page, "document.querySelector('[data-writing-panel] button[type=submit]')");
  const says = text => page.waitFor(`(${panel})?.innerText.includes(${JSON.stringify(text)})`, 10000);
  assert.equal(await selection(), 'Send a report.');
  assert.ok(await page.waitFor("document.querySelector('[data-selbar]')", 5000));
  assert.equal(await read(page, "!!document.querySelector('[data-selbar] [aria-label=\"Ask Agent about the selection\"]')"), false);
  await review('Write versions');
  await run();
  assert.ok(await page.waitFor("window === window.top && document.querySelector('[data-grant-ask] input:checked')", 12000));
  assert.equal(fake.requests.filter(request => request.protocol === 'openai').length, 0);
  await clickOn(page, byText('Allow this page'));
  assert.ok(await says('Please send a report.'), await read(page, 'document.body.innerText'));
  assert.equal(await read(page, `${paragraph}.textContent`), 'Send a report.');
  await shot(page, 'docs-variants.png');
  await click(page, "document.querySelector('[data-writing-panel] section button')");
  assert.ok(await page.waitFor(`${paragraph}?.textContent === 'Send it.'`, 5000), await read(page, 'document.body.innerText'));
  await page.press('z', process.platform === 'darwin' ? { meta: true } : { ctrl: true });
  assert.ok(await page.waitFor(`${paragraph}?.textContent === 'Send a report.'`, 5000));
  fake.handle(() => ({ text: JSON.stringify({ notes: [{ title: 'Missing', quote: 'Send a report.', text: 'Who will send it?' }] }) }));
  await review('Review');
  await run();
  assert.ok(await says('Who will send it?'));
  await shot(page, 'docs-review.png');
  await button('Discard');
  await review('Whose turn');
  assert.ok(await says('Waiting for you'));
  assert.equal(fake.requests.filter(request => request.protocol === 'openai').length, 2);
  await review('Catch me up');
  assert.ok(await says('First visit'));
  fake.handle(() => ({ text: ['{"notes":[', '{"title":"Too late","text":"Do not show."}]}'], chunkDelayMs: 1500 }));
  await review('Agent summary');
  await run();
  assert.ok(
    await until(() => fake.requests.filter(request => request.protocol === 'openai').length === 3),
    JSON.stringify({ screen: await read(page, 'document.body.innerText'), count: fake.requests.length, problems: page.problems }),
  );
  await button('Stop');
  assert.ok(await says('That didn’t finish.'));
  await button('Discard');

  fake.handle(() => ({ text: JSON.stringify(response) }));
  await selection();
  await review('Write versions');
  await run();
  assert.ok(await says('Please send a report.'));
  await click(page, paragraph);
  await page.press('End');
  await page.cdp('Input.insertText', { text: ' Today.' });
  assert.ok(await says('These words have changed'));
  assert.ok(await read(page, `${paragraph}.textContent.includes('Today.') && !document.body.innerText.includes('Use this wording')`));
  await click(page, "document.querySelector('[data-writing-panel] [aria-label=Close]')");
  await click(page, paragraph);
  await page.press('End');
  await page.press('Enter');
  await page.press(' ');
  assert.ok(await says('Continue writing'));
  fake.handle(() => ({ text: JSON.stringify({ versions: [{ title: 'Draft', lines: ['This is the next sentence.'] }] }) }));
  await run();
  assert.ok(await says('This is the next sentence.'));
  await button('Keep as text');
  assert.ok(await page.waitFor("document.querySelector('.doc-text')?.textContent.includes('This is the next sentence.')", 5000));
  assert.deepEqual(page.problems, []);
});
