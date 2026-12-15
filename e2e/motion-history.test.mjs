// Open the installed editor through the Shell. A preview has its own stage and restoring goes through the host.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { it } from 'node:test';
import { launch, screenshots } from './lib/browser.mjs';
import { cli } from './lib/cli.mjs';
import { buttonNamed, chromeSkip, clickOn, textIn } from './lib/editor.mjs';
import { until } from './lib/http.mjs';
import { install, removeTmp, repoRoot, skipFor, tmpDir, typePath } from './lib/target.mjs';

const shots = screenshots();

function copyFilm(root) {
  for (const name of ['db', '_blobs']) {
    fs.cpSync(path.join(repoRoot, 'test-artifacts/motion/playback', name), path.join(root, name), { recursive: true });
  }
}

it('Motion version history previews a saved film and restores it for both open pages', { skip: skipFor('motion') || chromeSkip(), timeout: 90000 }, async () => {
  const { dir, work } = install(typePath('motion'));
  const home = tmpDir('motion-history');
  const run = cli(dir, { HOME: home, OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(home, 'state') });
  const root = path.join(home, 'film');
  const browser = await launch({ width: 1320, height: 870 });
  const env = {
    HOME: home, OPEN_ARTIFACTS_HOME: path.join(home, 'oa'), OPEN_ARTIFACTS_APP_HOME: home,
    OPEN_ARTIFACTS_HOME_WORKSPACE: path.join(home, 'workspace'), OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(home, 'server'),
    OPEN_ARTIFACTS_BROWSER: 'none', OPEN_ARTIFACTS_USER_TYPES: path.join(home, 'types'),
  };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  let daemon;
  try {
    copyFilm(root);
    fs.writeFileSync(path.join(root, '.artifact.json'), JSON.stringify({ type: 'motion' }));
    const history = async () => (await run.json(['history', root, '--json'])).versions;
    const first = (await history())[0].n;
    const file = path.join(root, 'db/modules/shared.js.json');
    const read = () => JSON.parse(fs.readFileSync(file, 'utf8')).text;
    const original = read();
    const current = original.replace('Hello motion', 'Second cut');
    fs.writeFileSync(file, JSON.stringify({ kind: 'js', text: current }));
    const before = (await history()).map((version) => version.n);
    assert.equal(before.length, 2);
    const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
    daemon = await startDaemon({ port: 0, idleMs: 0, quiet: true, builtinTypesDir: work, browse: null });
    const url = daemon.viewUrl(daemon.store.create({ root, type: 'motion', title: 'Motion playback test' }).id);
    const peer = await browser.load(url, { ready: textIn('Second cut') });
    const page = await browser.load(url, { ready: textIn('Second cut') });
    const clickInside = async (expression) => {
      assert.ok(await page.waitFor(expression, 8000), 'missing ' + expression);
      assert.ok((await page.evaluateAll(`(() => { const button = ${expression}; if (button) { button.scrollIntoView({ block: 'nearest' }); button.click(); return true; } })()`)).includes(true));
    };
    await shots(page, 'motion-toolbar.png');
    await clickOn(page, buttonNamed('Version history'));
    await clickInside('[...document.querySelectorAll(\'[role="dialog"] button[aria-expanded]\')].at(-1)');
    await clickInside(buttonNamed('Preview'));
    assert.ok(await page.waitFor('document.querySelector(\'input[aria-label="Preview time"]\')', 15000));
    assert.ok(await page.waitFor(textIn('Hello motion'), 5000));
    assert.ok(await page.waitFor(textIn('Second cut'), 5000));
    assert.equal(read(), current);
    await page.evaluateAll(`${buttonNamed('Restore this version')}?.scrollIntoView({ block: 'nearest' })`);
    await shots(page, 'motion-preview.png');
    await clickInside(buttonNamed('Play from start'));
    assert.ok(await page.waitFor('document.querySelector(\'[aria-label="Read-only film preview"] [data-animation-playing]\')', 5000));
    await clickInside(buttonNamed('Restore this version'));
    assert.equal(read(), current);
    await clickInside(buttonNamed('Restore'));
    assert.ok(await until(() => read() === original, 10000));
    assert.ok(await peer.waitFor(textIn('Hello motion'), 10000));
    assert.ok(await page.waitFor('document.querySelectorAll(\'[role="dialog"] button[aria-expanded]\').length === 3 && !document.querySelector(\'input[aria-label="Preview time"]\')', 10000));
    assert.ok(await page.waitFor(textIn('Hello motion'), 5000));
    const after = await history();
    assert.equal(after[0].restoredFrom, first);
    assert.deepEqual(after.slice(1).map((version) => version.n), before);
    await shots(page, 'motion-restored.png');
    assert.deepEqual([...page.problems, ...peer.problems], []);
  } finally {
    await browser.close();
    await daemon?.close();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    removeTmp();
  }
});

it('standalone Motion offers saved versions in More without a Shell', { skip: skipFor('motion') || chromeSkip(), timeout: 60000 }, async () => {
  const { dir } = install(typePath('motion'));
  const home = tmpDir('motion-history-standalone');
  const run = cli(dir, { HOME: home, OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(home, 'state') });
  const root = path.join(home, 'film');
  const browser = await launch();
  try {
    copyFilm(root);
    const { url } = await run.json(['open', root, '--type', 'motion', '--json']);
    const page = await browser.load(url, { ready: textIn('Hello motion') });
    await clickOn(page, 'document.querySelector("[data-video-more]")');
    assert.ok(await page.waitFor(buttonNamed('Version history'), 5000));
    if (shots.dir) {
      await page.evaluate('Promise.all(document.querySelector("[role=menu]").getAnimations({ subtree: true }).map(animation => animation.finished))');
      await shots(page, 'motion-standalone.png');
    }
    await clickOn(page, buttonNamed('Version history'));
    assert.ok(await page.waitFor('document.querySelector(\'[role="dialog"] button[aria-expanded]\')', 5000));
    assert.deepEqual(page.problems.filter((problem) => !problem.endsWith('/favicon.ico')), []);
  } finally {
    await browser.close();
    await run.run(['stop']).catch(() => {});
    removeTmp();
  }
});
