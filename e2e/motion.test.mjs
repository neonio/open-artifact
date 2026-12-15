// End-to-end tests of the installed Motion type: CLI validation and write rules, live playback in Chrome,
// the toolbar on top or at the bottom, compact Properties / Theme inspector, panel toggle announcements, layer retouching (Esc in Text styles back to the
// picked row, a line whose words set their own weight) and SVG group hide parts, the text styles bar over a pressed word
// in full screen (folding when narrow), standalone HTML export after an
// editor rebuild, the reload ask when a rebuild took away a part not loaded yet, Export dialog Escape, stray file-drop
// guard, Read as text from the More menu (saved text, focus back to More), the
// screen reader scene section, read-only inline iframe (#view-inline), a clip's own sound, captions and a counting
// figure, video scenes trimmed, split, added and removed by hand, and a film in the current format whose scenes come
// on over the one before (stills in an entrance, the whole film played, and its standalone HTML), a point
// comment's pin dragged to another spot of the frame, titles a person writes on a scene with Theme's Colors, and the
// export dialog's estimate held against the export's own time, with the frames a second its progress says, and a
// MOV of hundreds of megabytes whose frames wait on disk, the page's memory not growing with it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';
import { findChrome, launch as launchBrowser, screenshots } from './lib/browser.mjs';
import { enableMotionTools } from './lib/motion.mjs';
import { cli } from './lib/cli.mjs';
import { buttonNamed, checkCanvasPinch, clickOn, middleOf, pinchOver, safariPinch, textIn } from './lib/editor.mjs';

// Exercise optional tools with explicit preferences in an isolated browser profile.
const optionalTools = [
  'versions', 'pages', 'ratios', 'shapeMenu',
  'layers', 'titles', 'shapes', 'sceneCopy', 'hideScenes', 'trimScenes', 'splitScenes', 'moveScenes', 'transitions',
  'timelineRows', 'musicRows', 'captionRows', 'workingCursor',
  'addClips', 'trimClips', 'clipCaptions', 'soundFiles', 'restoreLinks', 'musicCheck',
  'media', 'sources', 'controls', 'script', 'recording', 'voiceover',
  'fontSlots', 'fetchFonts', 'colorRows',
  'storyboard', 'answerLooks', 'lookFlashes', 'lookNotes', 'undoAgent', 'smoothRestart', 'phoneEditing',
  'movExport', 'sceneExport', 'sourceExport',
];
const tools = Object.fromEntries(optionalTools.map((key) => [key, true]));
const launch = (options) => launchBrowser({ ...options, initialStorage: { 'open-artifacts.video.flags': JSON.stringify(tools) } });

/** Waits until the page itself shows no menu (`waitFor` would take any frame's answer); plain keys stay in a closing menu. */
async function menuClosed(page, ms = 5_000) {
  return goneFromPage(page, '[role="menu"]', ms);
}

/** Whether nothing on the page itself matches `selector` within `ms` (a closing popover still counts until it has gone). */
async function goneFromPage(page, selector, ms = 5_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (!(await page.evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`))) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}
import { until } from './lib/http.mjs';
import { browserOff, install, removeTmp, repoRoot, tmpDir, typePath } from './lib/target.mjs';
import { assertClearStart, drawnAt, pressLandsOn } from './lib/annotate-drawing.mjs';
import { walkAnnotateKeys } from './lib/annotate-keys.mjs';

const TYPE = 'motion';
const T = { timeout: 90_000 };
const browserSkip = browserOff || !findChrome();

function skip() {
  const dir = typePath(TYPE);
  if (!fs.existsSync(path.join(dir, 'SKILL.md'))) return `${TYPE} is not in ${dir}`;
  const missing = ['scripts/cli.mjs', 'scripts/editors/motion/index.html'].filter((f) => !fs.existsSync(path.join(dir, f)));
  return missing.length ? `${TYPE} is not built (npm run build): no ${missing.join(', ')}` : false;
}

const docPath = (root, doc) => path.join(root, 'db', `${doc}.json`);
const readDoc = (root, doc) => JSON.parse(fs.readFileSync(docPath(root, doc), 'utf8'));

function introSceneCode(extraShape = '') {
  return `kit.scene('intro', {
  init(kit) {
    const wrap = kit.h(
      '<div class="wrap">' +
      '<h1 class="headline">Hello motion</h1>' +
      '<svg class="art" viewBox="0 0 240 160" width="240" height="160">' +
      '<rect x="0" y="0" width="240" height="160" fill="none" stroke="#6b7280" stroke-width="2"/>' +
      '<g class="badge">' +
      '<rect x="10" y="10" width="100" height="60" rx="8" fill="#d98a3d"/>' +
      '<circle cx="160" cy="40" r="24" fill="#2b5f8c"/>' +
      '<polygon points="40,100 90,100 65,145" fill="#4f8a5b"/>' +
      '<line x1="120" y1="110" x2="220" y2="110" stroke="#1c2430" stroke-width="6"/>' +
      ${JSON.stringify(extraShape)} +
      '</g></svg>' +
      // Every word sets its own weight: the line's Weight and Bold are not offered.
      '<p class="tagline"><b>Bold</b> <b>words</b></p>' +
      '</div>'
    );
    kit.stage.append(wrap);
  },
  render() {},
});`;
}

// A line on only in the middle of a scene that starts seconds in: Read as text must look between its ends.
const OUTRO_SCENE = `kit.scene('outro', {
  init(kit) {
    kit.stage.append(kit.h('<div class="wrap"><h1 class="headline">See you soon</h1><p class="aside">Back next week</p></div>'));
    this.aside = kit.stage.querySelector('.aside');
  },
  render(t) {
    this.aside.style.opacity = t > 0.6 && t < 1.4 ? '1' : '0';
  },
});`;

const SCENES_JSON = {
  v: 1,
  stage: 'final',
  width: 1280,
  height: 720,
  fps: 30,
  background: '#f5efe6',
  fonts: { display: 'space-grotesk', sans: 'manrope' },
  palettes: [
    { name: 'Warm', colors: { bg: '#f5efe6', ink: '#1c2430', accent: '#d98a3d', muted: '#6b7280' } },
    { name: 'Cool', colors: { bg: '#eef3f8', ink: '#102033', accent: '#2b5f8c', muted: '#5a6b7c' } },
  ],
  scenes: [
    { id: 'intro', name: 'Intro', dur: 3, desc: 'Opening card with headline and badge.' },
    { id: 'outro', name: 'Outro', dur: 2, desc: 'Closing headline.' },
  ],
};

const BASE_CSS = `:root { --bg: #f5efe6; --ink: #1c2430; --accent: #d98a3d; --muted: #6b7280; }
.wrap { width: 100%; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 28px; background: var(--bg); }
.headline { font-family: var(--font-display, sans-serif); font-size: 72px; color: var(--ink); margin: 0; align-self: stretch; text-align: center; }`;

describe(TYPE, { skip: skip() }, () => {
  let run, root, url, publicUrl, browser, page, editorAssets, downloads;

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    const home = tmpDir('motion-home');
    editorAssets = path.join(dir, 'scripts', 'editors', TYPE, 'assets');
    downloads = path.join(home, 'Downloads');
    run = cli(dir, { HOME: home, OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    root = path.join(tmpDir('motion-film'), 'film');
    ({ url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--title', 'Smoke film', '--json']));
    const writes = [
      { op: 'set', path: 'film/meta', data: { v: 1, title: 'Smoke film', updatedAt: Date.now() } },
      { op: 'set', path: 'modules/scenes.json', data: { kind: 'json', text: JSON.stringify(SCENES_JSON) } },
      { op: 'set', path: 'modules/base.css', data: { kind: 'css', text: BASE_CSS } },
      { op: 'set', path: 'modules/scene-intro.js', data: { kind: 'js', text: introSceneCode() } },
      { op: 'set', path: 'modules/scene-outro.js', data: { kind: 'js', text: OUTRO_SCENE } },
      { op: 'set', path: 'modules/score.js', data: { kind: 'js', text: `kit.score((S) => {
        S.program('keys', 'marimba');
        S.note('keys', 'C5', { t: 0, dur: 0.5, vel: 65 });
      });` } },
      { op: 'set', path: 'film/script', data: { code: 'window.CUT = kit.scenes();' } },
    ];
    const wrote = await run.run(['write-db', root, JSON.stringify(writes)]);
    assert.equal(wrote.code, 0, wrote.stdout + wrote.stderr);
    url = new URL('index.html', publicUrl).href;
    if (!browserSkip) {
      browser = await launch();
      page = await browser.load(url, { ready: `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')` });
    }
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('checks a valid film and refuses writing page-owned edit records', T, async () => {
    const checked = await run.run(['check', root, '--json']);
    assert.equal(checked.code, 0, checked.stdout + checked.stderr);
    assert.equal(checked.json.findings.filter((f) => f.level === 'error').length, 0);

    const refused = await run.run([
      'write-db',
      root,
      JSON.stringify([{ op: 'set', path: 'modules/retouched.json', data: { kind: 'json', text: '{"v":1,"layers":[]}' } }]),
    ]);
    assert.equal(refused.code, 1, refused.stdout);
    assert.ok(!fs.existsSync(docPath(root, 'modules/retouched.json')));
  });

  it('starts with basic tools, named scenes, playback above the picture and no extra tracks', { ...T, skip: browserSkip }, async () => {
    const fresh = await launchBrowser();
    try {
      const editor = await fresh.load(url, { ready: `document.querySelectorAll('[data-scene-name]').length === 2` });
      assert.ok(await editor.evaluate(`document.querySelector('[data-video-play]').getBoundingClientRect().bottom <=
        document.querySelector('[data-video-stage]').getBoundingClientRect().top`));
      assert.equal(await editor.evaluate(`document.querySelectorAll('[data-ratio-strip], [data-add-media], [data-timeline-lane], [data-filmstrip], [data-clip-music]').length`), 0);
      // Nothing to edit with yet, and comments are the Shell's: no editing tools bar, and no comment button of the film's own.
      assert.equal(await editor.evaluate(`document.querySelectorAll('[data-edit-tools], [data-comment-button]').length`), 0);
      await editor.evaluate(`document.querySelector('button[aria-label="Properties"]').click()`);
      assert.ok(await editor.waitFor(`document.querySelector('[data-video-tweaks]')`));
      assert.equal(await editor.evaluate(`document.querySelectorAll('[data-video-panel] [role="treeitem"], [data-motion-controls], [data-video-panel] [role="tab"][aria-label="Media"]').length`), 0);
      await editor.evaluate(`document.querySelector('button[aria-label="Export"]').click()`);
      assert.ok(await editor.waitFor(`document.querySelector('.motion-export-options')`));
      const text = await editor.evaluate(`document.querySelector('.motion-export-options').innerText`);
      assert.match(text, /MP4/);
      assert.match(text, /GIF/);
      assert.doesNotMatch(text, /MOV|HTML|ZIP|Entire film/);
      assert.deepEqual(editor.problems, []);
    } finally {
      await fresh.close();
    }
  });

  it('uses the browser language in the editor and the export dialog while preserving the words in the film', { ...T, skip: browserSkip }, async () => {
    const local = await launch({ args: ['--lang=zh-CN', '--accept-lang=zh-CN'] });
    try {
      const editor = await local.load(url, { ready: `document.querySelector('[data-video-transport] button')` });
      assert.equal(await editor.evaluate('document.documentElement.lang'), 'zh-Hans');
      assert.ok(await editor.waitFor(`document.querySelector('.headline')?.textContent === 'Hello motion'`, 10_000));
      await editor.evaluate(`document.querySelector('button[aria-label="\u5bfc\u51fa"]').click()`);
      const dialog = `document.querySelector('.motion-export-options')`;
      assert.ok(await editor.waitFor(`${dialog}?.textContent.includes('\u683c\u5f0f')`, 10_000));
      await editor.evaluate(`[...${dialog}.querySelectorAll('button')].find(b => b.textContent.trim() === 'GIF').click()`);
      assert.ok(await editor.waitFor(`${dialog}?.textContent.includes('GIF \u6ca1\u6709\u58f0\u97f3\uff0c\u4f1a\u5faa\u73af\u64ad\u653e\u3002')`, 5_000));
      assert.deepEqual(editor.problems, []);
    } finally {
      await local.close();
    }
  });

  it('keeps playback above the picture and editing tools below the named scenes, with one bottom bar on narrow screens', { ...T, skip: browserSkip }, async () => {
    const bars = `JSON.stringify([...document.querySelectorAll('[data-video-transport]')].map((bar) => ({
      label: bar.getAttribute('aria-label'),
      top: Math.round(bar.getBoundingClientRect().top),
      panel: !!bar.querySelector('button[aria-label="Properties"]'),
      row: bar.hasAttribute('data-play-row'),
    })))`;
    try {
      await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
      assert.ok(await page.waitFor(`document.querySelectorAll('[data-video-transport]').length === 2`, 10_000), await page.evaluate(bars));
      const top = JSON.parse(await page.evaluate(bars));
      assert.deepEqual(top.map((bar) => bar.label), ['Playback', 'Actions']);
      assert.ok(top[0].row && top[0].top < 40 && top[1].top === top[0].top, JSON.stringify(top));
      assert.deepEqual(top.map((bar) => bar.panel), [false, true]);
      assert.ok(await page.waitFor(`(() => {
        const box = (selector) => document.querySelector(selector)?.getBoundingClientRect();
        const stage = box('[data-video-stage]');
        const play = box('[data-video-play]');
        const tools = box('[data-edit-tools]');
        const timeline = box('[data-video-timeline]');
        return stage?.height > 0 && play?.height > 0 && play.bottom <= stage.top && tools?.height > 0 && tools.top >= timeline?.bottom;
      })()`, 10_000), 'both toolbars leave the stage and scene cards clear');
      const names = await page.evaluate(`[...document.querySelectorAll('[data-scene-name]')].map((name) => name.firstElementChild.textContent)`);
      assert.deepEqual(names, ['Intro', 'Outro']);
      assert.equal(await page.evaluate(`document.querySelectorAll('[data-timeline-ruler], [data-filmstrip], [data-timeline-height]').length`), 0);
      assert.equal(await page.evaluate(`document.querySelectorAll('button[aria-label="Theme"]').length`), 0);

      // Keep the cut buttons with playback, the zoom buttons by the timeline and the actions on the right.
      const controls = JSON.parse(await page.evaluate(`JSON.stringify([...document.querySelectorAll('[data-video-transport]')].map((bar) =>
        [...bar.querySelectorAll('button[aria-label], div[aria-hidden="true"].w-px')].map((el) => el.tagName === 'BUTTON' ? el.getAttribute('aria-label') : '|')))`));
      const [playback, actions] = controls;
      assert.deepEqual(playback.slice(0, 3).map((label) => (label === 'Pause' ? 'Play' : label)), ['Previous cut', 'Play', 'Next cut'], JSON.stringify(playback));
      assert.deepEqual(playback.slice(3).filter((label) => label !== 'Mute' && label !== 'Unmute'), ['Back to the start', '|', 'Loop'], JSON.stringify(playback));
      assert.deepEqual(actions.slice(-5).map((label) => label.startsWith('Full screen') ? 'Full screen' : label), ['Export', 'Full screen', 'More', 'Properties', 'Watch'], JSON.stringify(actions));
      assert.ok(!actions.includes('Comments') && !actions.includes('Make it in another shape'), JSON.stringify(actions));
      assert.ok(await page.evaluate(`Boolean(document.querySelector('[data-edit-tools][role="toolbar"][aria-label="Editing tools"]'))`), 'the editing tools have a separate toolbar');
      assert.ok(await page.waitFor(`(() => {
        const bars = [...document.querySelectorAll('[data-video-transport]')].map(el => el.getBoundingClientRect());
        const versions = document.querySelector('[data-ratio-strip]')?.getBoundingClientRect();
        return versions?.left >= bars[0].right && versions.right <= bars[1].left && versions.top < bars[0].bottom;
      })()`, 5_000), 'the page controls fit between the two bars');
      await page.cdp('Emulation.setDeviceMetricsOverride', { width: 688, height: 800, deviceScaleFactor: 1, mobile: false });
      assert.ok(await page.waitFor(`(() => {
        const box = (s) => document.querySelector(s)?.getBoundingClientRect();
        const zoom = box('[data-timeline-zoom]');
        const tools = box('[data-edit-tools]');
        return box('[data-video-play]')?.bottom <= box('[data-video-stage]')?.top && zoom?.left >= tools?.right && zoom.top < tools.bottom;
      })()`, 5_000), 'editing and zoom still fit with the width of a side panel taken out');

      await page.cdp('Emulation.setDeviceMetricsOverride', { width: 340, height: 800, deviceScaleFactor: 1, mobile: false });
      assert.ok(await page.waitFor(`document.querySelectorAll('[data-video-transport]').length === 1`, 10_000), await page.evaluate(bars));
      const [bottom] = JSON.parse(await page.evaluate(bars));
      assert.ok(bottom.top > 400 && bottom.panel, JSON.stringify(bottom));
    } finally {
      await page.cdp('Emulation.clearDeviceMetricsOverride', {});
    }
    assert.ok(await page.waitFor(`document.querySelectorAll('[data-video-transport]').length === 2`, 10_000), await page.evaluate(bars));
  });

  it('opens in compact inspector mode, announces Properties toggle, and switches palette under Theme', { ...T, skip: browserSkip }, async () => {
    assert.equal(await page.evaluate(`document.documentElement.hasAttribute('data-inspector-v1')`), true);

    await page.evaluate(`document.querySelector('button[aria-label="Properties"]').click()`);
    assert.ok(await page.waitFor(`document.querySelector('[data-video-panel]')`, 10_000));
    assert.ok(
      await page.waitFor(
        `[...document.querySelectorAll('[role="status"][aria-live]')].some((el) => /Properties(?: and Theme)? opened/.test(el.textContent || ''))`,
        10_000,
      ),
    );

    // Wait for Theme tab to appear once palettes are probed, then pick an alternate palette radio.
    assert.ok(await page.waitFor(`[...document.querySelectorAll('[data-video-panel] [role="tab"]')].some((t) => t.textContent?.trim() === 'Theme')`, 20_000));
    await page.evaluate(`[...document.querySelectorAll('[data-video-panel] [role="tab"]')].find((t) => t.textContent?.trim() === 'Theme').click()`);
    assert.ok(await page.waitFor(`document.querySelector('[data-video-panel] [role="radiogroup"] button[role="radio"][aria-checked="false"]')`, 20_000));
    await page.evaluate(`document.querySelector('[data-video-panel] [role="radiogroup"] button[role="radio"][aria-checked="false"]').click()`);

    assert.ok(await until(() => fs.existsSync(docPath(root, 'modules/recolored.json')), 15_000), 'recolored.json should be written');
    const recolored = JSON.parse(readDoc(root, 'modules/recolored.json').text);
    assert.ok(Array.isArray(recolored.colors) && recolored.colors.length >= 2, JSON.stringify(recolored));

    await page.evaluate(`document.querySelector('button[aria-label="Close panel"]').click()`);
    assert.ok(await page.waitFor(`!document.querySelector('[data-video-panel]')`, 10_000));
    assert.ok(
      await page.waitFor(
        `[...document.querySelectorAll('[role="status"][aria-live]')].some((el) => /Properties(?: and Theme)? closed/.test(el.textContent || ''))`,
        10_000,
      ),
    );
  });

  it('tries a palette on the paused picture while the pointer rests on its card, and takes it away when it leaves', { ...T, skip: browserSkip }, async () => {
    await page.evaluate(`document.querySelector('button[aria-label="Properties"]').click()`);
    assert.ok(await page.waitFor(`[...document.querySelectorAll('[data-video-panel] [role="tab"]')].some((t) => t.textContent?.trim() === 'Theme')`, 20_000));
    await page.evaluate(`[...document.querySelectorAll('[data-video-panel] [role="tab"]')].find((t) => t.textContent?.trim() === 'Theme').click()`);
    const card = `document.querySelector('[data-video-panel] [role="radiogroup"] button[role="radio"][aria-checked="false"]')`;
    assert.ok(await page.waitFor(card, 20_000));
    const [x, y] = await page.evaluate(`(() => { const r = ${card}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    await page.hover(x, y);
    assert.ok(await page.waitFor(`document.querySelector('[data-palette-peek]')?.hidden === false`, 20_000), 'the frame in the palette shows over the picture');
    assert.equal(await page.evaluate(`document.querySelector('[data-palette-peek]').width > 0`), true);
    await page.hover(5, 5);
    assert.ok(await page.waitFor(`document.querySelector('[data-palette-peek]')?.hidden !== false`, 10_000), 'it goes when the pointer leaves');
    await page.evaluate(`document.querySelector('button[aria-label="Close panel"]').click()`);
    assert.ok(await page.waitFor(`!document.querySelector('[data-video-panel]')`, 10_000));
  });

  it('edits a text layer color and keeps a hidden SVG group hidden via parts across an in-place edit', { ...T, skip: browserSkip }, async () => {
    // Pause at scene 1 and open Properties.
    await page.evaluate(`(() => {
      const pause = document.querySelector('[data-video-transport] button[aria-label="Pause"]');
      if (pause) pause.click();
      const home = document.querySelector('[data-video-transport] button[aria-label="Back to start"]');
      if (home) home.click();
      if (!document.querySelector('[data-video-panel]')) document.querySelector('button[aria-label="Properties"]').click();
    })()`);
    // The panel toggle opens the tab used last (Theme, after the case above).
    const PROPERTIES_TAB = `[...document.querySelectorAll('[data-video-panel] [role="tab"]')].find((t) => t.textContent?.trim() === 'Properties')`;
    assert.ok(await page.waitFor(PROPERTIES_TAB, 10_000));
    await page.evaluate(`${PROPERTIES_TAB}.click()`);
    assert.ok(await page.waitFor(`document.querySelector('[data-layers-tree] [role="treeitem"]')`, 20_000));

    // Pick the Text layer and verify Text styles, Appearance and Animate sections appear.
    await page.evaluate(`[...document.querySelectorAll('[data-layers-tree] [role="treeitem"]')].find((r) => (r.getAttribute('aria-label') || '').includes('Hello motion')).click()`);
    assert.ok(await page.waitFor(`document.querySelector('[data-video-panel] button[aria-label^="Text color:"]')`, 15_000));
    const headings = await page.evaluate(`[...document.querySelectorAll('[data-video-panel] [data-ui-section-head] button')].map((b) => b.textContent?.trim())`);
    assert.ok(headings.includes('Text styles'), JSON.stringify(headings));
    assert.ok(headings.includes('Animate'), JSON.stringify(headings));

    // Esc in a Text styles field puts the focus back on the picked layer's row and keeps the pick.
    const fontSizeField = `[data-video-panel] [data-ui-field] input[aria-label="Font size"]:not([type="range"])`;
    assert.ok(await page.waitFor(`Boolean(document.querySelector(${JSON.stringify(fontSizeField)}))`, 10_000), 'Font size field');
    await page.evaluate(`document.querySelector(${JSON.stringify(fontSizeField)}).focus()`);
    assert.equal(await page.evaluate(`document.activeElement?.matches(${JSON.stringify(fontSizeField)}) === true`), true);
    await page.press('Escape');
    assert.ok(
      await page.waitFor(`document.activeElement?.matches('[data-layers-tree] [role="treeitem"][aria-selected="true"]') === true`, 5_000),
      'Esc in Text styles should focus the picked layer row',
    );
    assert.ok(await page.evaluate(`Boolean(document.querySelector('[data-video-panel] button[aria-label^="Text color:"]'))`), 'the pick should be kept');

    // A line whose words all set their own weight: Weight and Bold are a disabled stand-in that says why, its Reset is off.
    const pickRow = (words) => page.evaluate(`[...document.querySelectorAll('[data-layers-tree] [role="treeitem"]')].find((r) => (r.getAttribute('aria-label') || '').includes(${JSON.stringify(words)})).click()`);
    await pickRow('Bold words');
    const ownWeight = `[data-video-panel] [data-own-style][role="group"]`;
    assert.ok(await page.waitFor(`Boolean(document.querySelector(${JSON.stringify(ownWeight)}))`, 15_000), 'own weight stand-in');
    const own = await page.evaluate(`(() => {
      const group = document.querySelector(${JSON.stringify(ownWeight)});
      const text = (id) => document.getElementById(id)?.textContent ?? '';
      return {
        name: text(group.getAttribute('aria-labelledby')),
        why: text(group.getAttribute('aria-describedby')),
        hidden: group.querySelector('[aria-hidden="true"]') !== null,
        bold: document.querySelector('[data-video-panel] button[aria-label="Bold"]') !== null,
        fontSize: document.querySelector('[data-video-panel] [data-ui-field] input[aria-label="Font size"]') !== null,
        resetWeight: document.querySelector('[data-video-panel] button[aria-label="Reset weight"]')?.disabled ?? null,
      };
    })()`);
    assert.equal(own.name, 'Weight, Bold', JSON.stringify(own));
    assert.match(own.why, /set this style themselves/, JSON.stringify(own));
    assert.equal(own.hidden, true, JSON.stringify(own));
    assert.equal(own.bold, false, JSON.stringify(own));
    // What the words do not set stays: the size is the line's.
    assert.equal(own.fontSize, true, JSON.stringify(own));
    assert.equal(own.resetWeight, true, JSON.stringify(own));
    await pickRow('Hello motion');
    assert.ok(await page.waitFor(`document.querySelector('[data-video-panel] button[aria-label^="Text color:"]') && !document.querySelector(${JSON.stringify(ownWeight)})`, 15_000));

    // With an unfocused synthetic input Escape could reach the layer row before the popup took focus.
    await page.evaluate(`document.querySelector('[data-video-panel] button[aria-label^="Text color:"]').click()`);
    const colorInput = `document.querySelector('[role="dialog"] input[aria-label="Color value"]')`;
    assert.ok(await page.waitFor(colorInput, 10_000));
    await page.evaluate(`${colorInput}.focus(); ${colorInput}.select()`);
    await page.type('#2244aa');
    await page.press('Enter');
    await page.press('Escape');
    assert.ok(await goneFromPage(page, '[role="dialog"] input[aria-label="Color value"]'), 'the color popup closes on Escape');
    assert.ok(await page.evaluate(`Boolean(document.querySelector('[data-layers-tree] [role="treeitem"][aria-selected="true"]'))`), 'the layer stays selected');

    assert.ok(
      await until(() => {
        if (!fs.existsSync(docPath(root, 'modules/retouched.json'))) return false;
        const rec = JSON.parse(readDoc(root, 'modules/retouched.json').text);
        return rec.layers.some((layer) => layer.ink?.v === '#2244aa');
      }, 15_000),
      'retouched.json should store ink #2244aa',
    );

    // A line takes a typeface of its own: Font lists the film's typefaces, then every font by name; a pick is saved on the line.
    const fontButton = `document.querySelector('[data-video-panel] [data-line-font]')`;
    assert.ok(await page.waitFor(`Boolean(${fontButton})`, 15_000), 'the Font row');
    await page.evaluate(`${fontButton}.click()`);
    const FONT_LIST = `document.querySelector('[role="listbox"][aria-label="Font"]')`;
    assert.ok(await page.waitFor(`(${FONT_LIST}?.querySelectorAll('[role="group"]').length ?? 0) >= 2`, 10_000), 'the Font menu');
    assert.deepEqual(await page.evaluate(`[...${FONT_LIST}.querySelectorAll('[role="group"]')].map((g) => g.getAttribute('aria-label'))`), ['In this animation', 'All fonts']);
    await page.evaluate(`[...${FONT_LIST}.querySelectorAll('[role="group"][aria-label="All fonts"] [role="option"]')].find((o) => o.textContent.trim() === 'Fraunces').click()`);
    assert.ok(
      await until(() => {
        if (!fs.existsSync(docPath(root, 'modules/retouched.json'))) return false;
        const rec = JSON.parse(readDoc(root, 'modules/retouched.json').text);
        return rec.layers.some((layer) => layer.face?.v === 'fraunces' && layer.ink?.v === '#2244aa');
      }, 15_000),
      'retouched.json should store the line’s typeface',
    );
    assert.ok(await page.waitFor(`${fontButton}?.getAttribute('aria-label') === 'Font: Fraunces'`, 15_000), 'the Font row shows the pick');
    // Reset puts the line's own typeface back, and keeps its color.
    await page.evaluate(`document.querySelector('[data-video-panel] button[aria-label="Reset font"]').click()`);
    assert.ok(
      await until(() => {
        const rec = JSON.parse(readDoc(root, 'modules/retouched.json').text);
        return rec.layers.every((layer) => layer.face === undefined) && rec.layers.some((layer) => layer.ink?.v === '#2244aa');
      }, 15_000),
      'Reset font should take the typeface off the line',
    );

    // Hide the SVG group (.badge) and confirm `parts` is saved.
    const hideSelector = `[data-layers-tree] [data-layer$="/g"] button[aria-label^="Hide "]`;
    assert.ok(
      await page.waitFor(`(() => {
        if (document.querySelector(${JSON.stringify(hideSelector)})) return true;
        for (const btn of document.querySelectorAll('[data-layers-tree] button[aria-label^="Expand "]')) btn.click();
        return Boolean(document.querySelector(${JSON.stringify(hideSelector)}));
      })()`, 10_000),
      'should find Hide button on SVG <g> layer',
    );
    await page.evaluate(`document.querySelector(${JSON.stringify(hideSelector)}).click()`);

    assert.ok(
      await until(() => {
        if (!fs.existsSync(docPath(root, 'modules/retouched.json'))) return false;
        const rec = JSON.parse(readDoc(root, 'modules/retouched.json').text);
        return rec.layers.some((layer) => layer.id.endsWith('/g') && layer.hidden?.v === 1 && typeof layer.parts === 'string');
      }, 15_000),
      'retouched.json should store hidden SVG group with parts',
    );

    // Edit the hidden <g> in place by adding a small shape: it must stay hidden via `parts`.
    const updated = await run.run([
      'write-db',
      root,
      JSON.stringify([{ op: 'set', path: 'modules/scene-intro.js', data: { kind: 'js', text: introSceneCode('<circle cx="200" cy="135" r="8" fill="#d98a3d"/>') } }]),
    ]);
    assert.equal(updated.code, 0, updated.stdout + updated.stderr);
    assert.ok(
      await page.waitFor(`(() => {
        for (const btn of document.querySelectorAll('[data-layers-tree] button[aria-label^="Expand "]')) btn.click();
        return document.querySelectorAll('[data-layers-tree] [data-layer$="/g"] button[aria-label^="Show "]').length > 0;
      })()`, 20_000),
    );
  });

  it('in full screen, a pressed word opens its line’s text styles on a bar over the words that folds when narrow', { ...T, skip: browserSkip }, async () => {
    const BAR = `document.querySelector('[data-video-text-bar]')`;
    const inBar = (label) => `${BAR}?.querySelector('[aria-label=${JSON.stringify(label)}]')`;
    const centre = async (expression) => page.evaluate(`(() => { const e = ${expression}; if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    // Where an element rests once the page has settled (full screen moves the picture as the page grows).
    const settled = async (expression) => {
      let last = null;
      for (let still = 0, tries = 0; still < 3 && tries < 50; tries++) {
        const now = await centre(expression);
        still = now !== null && last !== null && now[0] === last[0] && now[1] === last[1] ? still + 1 : 0;
        last = now;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return last;
    };
    // Paused at the start, with Properties open.
    await page.evaluate(`(() => {
      document.querySelector('[data-video-transport] button[aria-label="Pause"]')?.click();
      document.querySelector('[data-video-transport] button[aria-label="Back to start"]')?.click();
      if (!document.querySelector('[data-video-panel]')) document.querySelector('button[aria-label="Properties"]').click();
    })()`);
    const PROPERTIES_TAB = `[...document.querySelectorAll('[data-video-panel] [role="tab"]')].find((t) => t.textContent?.trim() === 'Properties')`;
    assert.ok(await page.waitFor(PROPERTIES_TAB, 10_000));
    await page.evaluate(`${PROPERTIES_TAB}.click()`);
    assert.ok(await page.waitFor(`document.querySelector('[data-layers-tree] [role="treeitem"]')`, 20_000));
    const full = await centre(`document.querySelector('button[aria-label="Full screen"]')`);
    await page.click(...full);
    try {
      assert.ok(await page.waitFor(`document.fullscreenElement === document.documentElement`, 5000), 'the whole page goes full screen');
      // The panel stays beside the player; its Layers section does not, and no bar shows before a word is pressed.
      assert.ok(await page.waitFor(`Boolean(document.querySelector('[data-video-tweaks]')) && !document.querySelector('[data-layers-tree]')`, 5000), 'Layers leaves the panel in full screen');
      assert.equal(await page.evaluate(`Boolean(${BAR})`), false);
      const word = `document.querySelector('button[aria-label="Hello motion, change"]')`;
      assert.ok(await page.waitFor(`Boolean(${word})`, 10_000), 'the words can be pressed');
      await page.click(...(await settled(word)));
      assert.ok(await page.waitFor(`Boolean(${inBar('Bold')}) && ${BAR}.getAttribute('role') === 'toolbar' && ${BAR}.getAttribute('aria-label') === 'Text styles'`, 15_000), 'the bar shows for the pressed word');
      // Its field under Text has the focus, as out of full screen.
      assert.equal(await page.evaluate(`document.activeElement?.getAttribute('aria-label')`), 'Text 1');
      const layout = await page.evaluate(`(() => {
        const bar = ${BAR}.getBoundingClientRect();
        const picture = document.querySelector('[data-video-stage]').getBoundingClientRect();
        const word = ${word}.getBoundingClientRect();
        const tail = [...${BAR}.querySelectorAll('[data-fold-tail] [aria-label]')].map((b) => b.getAttribute('aria-label'));
        return { inside: bar.left >= picture.left && bar.right <= picture.right + 0.5 && bar.top >= picture.top && bar.bottom <= picture.bottom + 0.5, above: bar.bottom <= word.top, tail };
      })()`);
      assert.deepEqual(layout, { inside: true, above: true, tail: ['Reset', 'Close'] }, JSON.stringify(layout));
      // The color set by hand in the case above: Reset puts the line back, and is then off.
      if ((await page.evaluate(`${inBar('Reset')}.disabled`)) === false) await page.click(...(await settled(inBar('Reset'))));
      assert.ok(await page.waitFor(`${inBar('Reset')}?.disabled === true`, 15_000), 'Reset puts the line back');
      // Bold from the bar sets the line's weight by hand: Reset is offered again.
      const pressed = await page.evaluate(`${inBar('Bold')}.getAttribute('aria-pressed')`);
      await page.click(...(await settled(inBar('Bold'))));
      assert.ok(await page.waitFor(`${inBar('Bold')}?.getAttribute('aria-pressed') !== ${JSON.stringify(pressed)} && ${inBar('Reset')}?.disabled === false`, 15_000), 'Bold changes the line');
      // Cmd+B (Ctrl elsewhere) toggles it back.
      await page.press('b', process.platform === 'darwin' ? { meta: true } : { ctrl: true });
      assert.ok(await page.waitFor(`${inBar('Bold')}?.getAttribute('aria-pressed') === ${JSON.stringify(pressed)}`, 15_000), 'Cmd+B toggles Bold');
      // The style chip opens its fields, and Alignment its menu, over the full-screen page.
      await page.click(...(await settled(`[...${BAR}.querySelectorAll('button[aria-label]')].find((b) => b.getAttribute('aria-label').startsWith('Text style: '))`)));
      assert.ok(await page.waitFor(`Boolean(document.querySelector('[data-video-text-bar-fields] [aria-label="Font size"]'))`, 5000), 'the style chip opens its fields');
      assert.deepEqual(await page.evaluate(`['Weight', 'Font size', 'Line height', 'Letter spacing', 'Common sizes'].filter((label) => document.querySelector('[data-video-text-bar-fields] [aria-label="' + label + '"]'))`), ['Weight', 'Font size', 'Line height', 'Letter spacing', 'Common sizes']);
      await page.press('Escape');
      assert.ok(await goneFromPage(page, '[data-video-text-bar-fields]'), 'Escape closes the fields');
      // Cmd+Shift+. (Ctrl elsewhere) takes the line up to the next common size.
      const CHIP = `[...${BAR}.querySelectorAll('button[aria-label]')].find((b) => b.getAttribute('aria-label').startsWith('Text style: '))`;
      const chipSize = async () => Number((await page.evaluate(`${CHIP}.getAttribute('aria-label')`)).split(' · ').pop());
      const before = await chipSize();
      // Once the fields have gone from the page: the bar leaves keys alone while a dialog is open, a closing one too.
      assert.ok(await goneFromPage(page, '[role="dialog"]'), 'the fields have gone');
      await page.press('.', process.platform === 'darwin' ? { meta: true, shift: true } : { ctrl: true, shift: true });
      assert.ok(await page.waitFor(`Number(${CHIP}.getAttribute('aria-label').split(' · ').pop()) > ${before}`, 15_000), `Cmd+Shift+. takes the size up from ${before}`);
      await page.click(...(await settled(`[...${BAR}.querySelectorAll('button[aria-label]')].find((b) => b.getAttribute('aria-label').startsWith('Alignment: '))`)));
      assert.ok(await page.waitFor(`[...document.querySelectorAll('[role="menuitemradio"], [role="menuitemcheckbox"], [role="menuitem"]')].map((m) => m.textContent.trim()).join() === 'Left,Center,Right,Justify'`, 5000), `Alignment opens its menu: ${await page.evaluate(`[...document.querySelectorAll('[role^="menuitem"]')].map((m) => m.textContent.trim()).join()`)}`);
      await page.press('Escape');
      assert.ok(await menuClosed(page), 'Escape closes the menu');
      // Narrow: what does not fit folds into More tools; Reset and Close stay on the bar. (Not while the focus is on
      // a control that would move: it goes back to the word's field first.)
      await page.evaluate(`document.querySelector('[aria-label="Text 1"]').focus()`);
      // On a window this narrow the panel is a sheet over the page, so the picture has the whole width: narrower than
      // the bar, it folds.
      await page.cdp('Emulation.setDeviceMetricsOverride', { width: 300, height: 600, deviceScaleFactor: 1, mobile: false });
      assert.ok(await page.waitFor('innerWidth === 300'));
      assert.ok(await page.waitFor(`${BAR}?.hasAttribute('data-folded')`, 10_000), 'the bar folds when narrow');
      const card = `${BAR}.querySelector('[data-fold-card]')`;
      await page.click(...(await settled(`${BAR}.querySelector('[data-fold-toggle]')`)));
      assert.ok(await page.waitFor(`${card}?.hidden === false`, 5000), 'More tools opens');
      const folded = await page.evaluate(`(() => {
        const stage = document.querySelector('[data-video-stage]').getBoundingClientRect();
        const bar = ${BAR}.getBoundingClientRect();
        return {
          inCard: [...${card}.querySelectorAll('button[aria-label]')].map((b) => b.getAttribute('aria-label')),
          tail: [...${BAR}.querySelectorAll('[data-fold-tail] [aria-label]')].filter((b) => !${card}.contains(b)).map((b) => b.getAttribute('aria-label')),
          fits: bar.left >= stage.left - 0.5 && bar.right <= stage.right + 0.5,
        };
      })()`);
      assert.ok(folded.inCard.length > 0 && !folded.inCard.includes('Reset') && !folded.inCard.includes('Close'), JSON.stringify(folded));
      assert.deepEqual(folded.tail, ['Reset', 'Close'], JSON.stringify(folded));
      assert.equal(folded.fits, true, JSON.stringify(folded));
      await page.press('Escape');
      assert.ok(await page.waitFor(`${card}?.hidden !== false`, 5000), 'Escape closes More tools');
      assert.ok(await page.evaluate(`Boolean(${BAR})`), 'Escape from the card keeps the bar');
      await page.cdp('Emulation.clearDeviceMetricsOverride');
      // Close lets the bar go.
      assert.ok(await page.waitFor(`Boolean(${inBar('Close')})`, 5000));
      await page.click(...(await settled(inBar('Close'))));
      assert.ok(await goneFromPage(page, '[data-video-text-bar]'), 'Close lets the bar go');
      // The word's field taking the focus again does not bring it back; pressing the word again does.
      await page.evaluate(`document.querySelector('[aria-label="Text 1"]').blur(); document.querySelector('[aria-label="Text 1"]').focus()`);
      await new Promise((resolve) => setTimeout(resolve, 500));
      assert.equal(await page.evaluate(`Boolean(${BAR})`), false, 'the field’s focus brought the bar back');
      await page.click(...(await settled(word)));
      assert.ok(await page.waitFor(`Boolean(${inBar('Close')})`, 10_000), 'pressing the word again brings the bar back');
    } finally {
      await page.cdp('Emulation.clearDeviceMetricsOverride').catch(() => {});
      await page.evaluate(`document.fullscreenElement ? document.exitFullscreen() : null`);
    }
    // Out of full screen the bar does not come back, the layers are listed again and nothing is picked.
    assert.ok(await page.waitFor(`!document.fullscreenElement && Boolean(document.querySelector('[data-layers-tree] [role="treeitem"]'))`, 15_000));
    assert.equal(await page.evaluate(`Boolean(${BAR}) || Boolean(document.querySelector('[data-layers-tree] [role="treeitem"][aria-selected="true"]'))`), false);
    // A press away from the words in Watch plays the film. The stage can resize twice as the panel closes
    // and the edit tools give up their row. An old bottom corner can land on the playback toolbar instead.
    await page.evaluate(`document.querySelector('button[aria-label="Properties"]').click()`);
    assert.ok(await goneFromPage(page, '[data-video-panel]'));
    await page.evaluate(`document.querySelector('button[data-watch="off"]').click()`);
    try {
      assert.ok(await page.waitFor(`document.querySelector('button[data-watch="on"]') && !document.querySelector('[data-edit-tools]')`, 5000), 'Watch hides the editing tools');
      const stage = `document.querySelector('[data-video-stage]')`;
      await settled(stage);
      const corner = await page.evaluate(`(() => { const r = ${stage}.getBoundingClientRect(); return [r.left + 12, r.bottom - 12]; })()`);
      await page.click(...corner);
      assert.ok(await page.waitFor(`Boolean(document.querySelector('[data-video-transport] button[aria-label="Pause"]'))`, 5000), 'a press on the picture plays');
      await page.evaluate(`document.querySelector('[data-video-transport] button[aria-label="Pause"]').click()`);
      assert.ok(await page.waitFor(`Boolean(document.querySelector('[data-video-transport] button[aria-label="Play"]'))`, 5000));
    } finally {
      await page.evaluate(`document.querySelector('[data-video-transport] button[aria-label="Pause"]')?.click(); document.querySelector('button[data-watch="on"]')?.click()`);
    }
    assert.ok(await page.waitFor(`Boolean(document.querySelector('[data-edit-tools]'))`, 5000), 'Edit brings the tools back');
    await page.evaluate(`document.querySelector('button[aria-label="Properties"]').click()`);
    assert.ok(await page.waitFor(`Boolean(document.querySelector('[data-video-panel]'))`, 5000));
  });

  it('closes Export with Escape and blocks stray external file drops', { ...T, skip: browserSkip }, async () => {
    // 2026-12-02: waitFor holds when any frame says yes, and the stage's frame never has a dialog: the checks name the
    // page's own frame (it has the toolbar), and Escape waits for the dialog to hold the focus. About one full run in
    // three a text field in the side panel takes the focus back after the dialog has it, and Escape then misses it.
    const topFrame = `document.querySelector('[data-video-transport]')`;
    await page.evaluate(`document.querySelector('button[aria-label="Export"]').click()`);
    assert.ok(await page.waitFor(`document.querySelector('[role="dialog"]')?.contains(document.activeElement)`, 10_000));
    await page.press('Escape');
    assert.ok(await page.waitFor(`${topFrame} && !document.querySelector('[role="dialog"]') && !document.querySelector('[data-base-ui-portal] > [role="presentation"][data-open]')`, 10_000));

    const dropResult = await page.evaluate(`(() => {
      const dt = { types: ['Files'], dropEffect: 'copy' };
      const event = new Event('dragover', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: dt });
      window.dispatchEvent(event);
      return { prevented: event.defaultPrevented, effect: dt.dropEffect };
    })()`);
    assert.deepEqual(dropResult, { prevented: true, effect: 'none' });
  });

  it('reads the film as text from the More menu, saves it, and gives focus back to More when the panel closes', { ...T, skip: browserSkip }, async () => {
    const more = `document.querySelector('[data-video-more]')`;
    const menuItem = (name) => `[...document.querySelectorAll('[role="menu"] [role^="menuitem"]')].find((item) => item.textContent.trim() === ${JSON.stringify(name)})`;
    await page.evaluate(`(() => {
      document.querySelector('[data-video-transport] button[aria-label="Pause"]')?.click();
      document.querySelector('button[aria-label="Close panel"]')?.click();
    })()`);
    assert.ok(await page.waitFor(`document.querySelector('[data-video-transport]') && !document.querySelector('[data-video-panel]') && !document.querySelector('[role="dialog"]')`, 10_000));
    await page.evaluate(`document.activeElement?.blur()`);
    await page.press('Home');
    assert.ok(await page.waitFor(`[...document.querySelectorAll('[data-video-transport]')].some((bar) => bar.innerText.includes('0:00 /'))`, 10_000));

    // The words for screen readers sit under the picture, the scene playing marked current.
    assert.ok(await page.waitFor(`document.querySelector('[data-video-scene-words] li[aria-current="true"]')?.textContent.includes('Intro')`, 10_000));
    assert.match(await page.evaluate(`document.querySelector('[data-video-scene-words]').textContent`), /Outro.*Closing headline/);

    // More opens a menu; Escape closes it and gives focus back to its button.
    await clickOn(page, more, 'More');
    assert.ok(await page.waitFor(menuItem('Read as text'), 10_000));
    assert.equal(await page.evaluate(`${menuItem('Single-key shortcuts')}?.getAttribute('role')`), 'menuitemcheckbox');
    assert.equal(await page.evaluate(`${menuItem('Single-key shortcuts')}?.getAttribute('aria-checked')`), 'true');
    await page.press('Escape');
    assert.ok(await page.waitFor(`!document.querySelector('[role="menu"]') && document.activeElement?.hasAttribute('data-video-more')`, 10_000));

    await clickOn(page, more, 'More');
    assert.ok(await page.waitFor(menuItem('Read as text'), 10_000));
    await page.evaluate(`${menuItem('Read as text')}.click()`);
    assert.ok(await page.waitFor(`document.querySelector('[data-video-panel] [data-video-read]')`, 10_000));
    // While paused the words on screen are read, one scene at a time.
    assert.ok(
      await page.waitFor(`(() => {
        const text = document.querySelector('[data-video-read]')?.textContent ?? '';
        return text.includes('Hello motion') && text.includes('See you soon') && text.includes('Back next week');
      })()`, 30_000),
      await page.evaluate(`document.querySelector('[data-video-read]')?.innerText ?? 'no panel'`),
    );
    assert.equal(await page.evaluate(`document.querySelectorAll('[data-video-read-scene]').length`), 2);
    // Reading a scene draws it on the stage; the playhead's moment is shown again after.
    assert.ok(await page.waitFor(`document.querySelector('.headline')?.textContent === 'Hello motion'`, 10_000));
    // The panel takes the screen reader section's place, and its header has the touch Undo menu (hidden for a mouse).
    assert.equal(await page.evaluate(`document.querySelector('[data-video-scene-words]')`), null);
    assert.equal(await page.evaluate(`getComputedStyle(document.querySelector('[data-video-panel] [data-video-undo-menu]')).display`), 'none');

    const saveText = `[...document.querySelectorAll('[data-video-read] button')].find((button) => button.textContent.trim() === 'Save text')`;
    assert.ok(await page.waitFor(`${saveText} && !${saveText}.disabled`, 10_000));
    await page.evaluate(`${saveText}.click()`);
    const file = path.join(downloads, 'smoke-film.txt');
    assert.ok(await until(() => fs.existsSync(file), 10_000), 'smoke-film.txt should be saved');
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /^Smoke film\nLength 0:0\d\n\n0:00  Intro\nShows: Opening card with headline and badge\.\nOn screen:\n  Hello motion\n/, text);
    assert.match(text, /0:0\d  Outro\nShows: Closing headline\.\nOn screen:\n  See you soon\n  Back next week\n/, text);

    await clickOn(page, `document.querySelector('[data-video-panel] button[aria-label="Close panel"]')`, 'Close panel');
    assert.ok(await page.waitFor(`!document.querySelector('[data-video-panel]') && document.activeElement?.hasAttribute('data-video-more')`, 10_000));
    assert.ok(await page.waitFor(`document.querySelector('[data-video-scene-words]')`, 10_000));
  });

  it('plays at the speed picked under More, Playback speed, and says it after the time', { ...T, skip: browserSkip }, async () => {
    const more = `document.querySelector('[data-video-more]')`;
    const speedRow = `[...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find((item) => item.textContent.includes('Playback speed'))`;
    const choice = (name) => `[...document.querySelectorAll('[role="menu"] [role="menuitemradio"]')].find((item) => item.textContent.trim() === ${JSON.stringify(name)})`;
    const pick = async (name) => {
      await clickOn(page, more, 'More');
      assert.ok(await page.waitFor(speedRow, 10_000));
      await page.evaluate(`${speedRow}.click()`);
      assert.ok(await page.waitFor(choice(name), 10_000), name);
      await page.evaluate(`${choice(name)}.click()`);
      for (let i = 0; i < 3 && !(await menuClosed(page, 1_000)); i++) await page.press('Escape');
      assert.ok(await menuClosed(page));
    };
    await pick('2×');
    assert.ok(await page.waitFor(`document.querySelector('[data-time-display] [data-animation-speed]')?.textContent.includes('2×')`, 10_000));
    assert.equal(await page.evaluate(`sessionStorage.getItem('motion-speed')`), '2');
    await clickOn(page, more, 'More');
    assert.ok(await page.waitFor(`${speedRow}?.textContent.includes('2×')`, 10_000));
    await page.press('Escape');
    await pick('Normal');
    assert.ok(await page.waitFor(`!document.querySelector('[data-animation-speed]')`, 10_000));
  });

  it('plays with L and faster with each L, pauses with K, steps back a second with J, and shows timecode and safe zones from Review tools', { ...T, skip: browserSkip }, async () => {
    const more = `document.querySelector('[data-video-more]')`;
    const playhead = `Number(document.querySelector('[role="slider"][aria-label="Playhead"]')?.getAttribute('aria-valuenow'))`;
    const playing = `Boolean(document.querySelector('[data-video-transport] button[aria-label="Pause"]'))`;
    const speed = `document.querySelector('[data-time-display] [data-animation-speed]')?.textContent ?? ''`;
    // Keys go to the page, not to a control or a side panel an earlier test left focused.
    const key = async (name) => {
      await page.evaluate(`document.activeElement?.blur()`);
      await page.press(name);
    };
    await page.evaluate(`document.querySelector('[data-video-transport] button[aria-label="Pause"]')?.click()`);
    for (let i = 0; i < 3 && !(await menuClosed(page, 1_000)); i++) await page.press('Escape');
    assert.ok(await menuClosed(page));
    // While the editing tools are up their letters are the tools' (L adds a line), so J, K and L are tried under Watch.
    await page.evaluate(`document.querySelector('button[data-watch="off"]')?.click()`);
    assert.ok(await page.waitFor(`!document.querySelector('[data-edit-tools]')`, 5_000), 'Watch hides the editing tools');
    await key('Home');
    assert.ok(await page.waitFor(`${playhead} === 0`, 5_000));
    await key('l');
    assert.ok(await page.waitFor(playing, 5_000), 'L plays');
    await key('l');
    assert.ok(await page.waitFor(`(${speed}).includes('1.5×')`, 5_000), 'a second L plays faster');
    await key('l');
    assert.ok(await page.waitFor(`(${speed}).includes('2×')`, 5_000));
    await key('k');
    assert.ok(await page.waitFor(`!${playing}`, 5_000), 'K pauses');
    assert.ok(await page.waitFor(`(${speed}) === ''`, 5_000), 'the speed goes back once it stops');
    const was = Number(await page.evaluate(playhead));
    await key('j');
    assert.ok(await page.waitFor(`Math.abs(${playhead} - ${Math.max(0, was - 1)}) < 0.05`, 5_000), await page.evaluate(playhead));
    await key('Home');
    await page.evaluate(`document.querySelector('button[data-watch="on"]')?.click()`);
    assert.ok(await page.waitFor(`Boolean(document.querySelector('[data-edit-tools]'))`, 5_000), 'Edit brings the tools back');

    const review = `document.querySelector('[role="menu"] [data-more-review]')?.closest('[role="menuitem"]')`;
    const check = (name) => `[...document.querySelectorAll('[role="menu"] [role="menuitemcheckbox"]')].find((item) => item.textContent.trim() === ${JSON.stringify(name)})`;
    const toggle = async (name) => {
      await clickOn(page, more, 'More');
      assert.ok(await page.waitFor(review, 10_000), 'Review tools');
      await page.evaluate(`${review}.click()`);
      assert.ok(await page.waitFor(check(name), 10_000), name);
      await page.evaluate(`${check(name)}.click()`);
      for (let i = 0; i < 3 && !(await menuClosed(page, 1_000)); i++) await page.press('Escape');
      assert.ok(await menuClosed(page));
    };
    await toggle('Show timecode');
    assert.ok(await page.waitFor(`/^00:00:00$/.test(document.querySelector('[data-time-display] > span')?.textContent ?? '')`, 5_000), await page.evaluate(`document.querySelector('[data-time-display]')?.textContent`));
    await toggle('Show timecode');
    assert.ok(await page.waitFor(`document.querySelector('[data-time-display] > span')?.textContent === '0:00'`, 5_000));
    await toggle('Show safe zones');
    assert.equal(await page.waitFor(`document.querySelector('[data-safe-zones]')?.getAttribute('data-safe-zones') === 'tv'`, 5_000), true);
    assert.equal(await page.evaluate(`sessionStorage.getItem('motion-safe-zones')`), 'on');
    await toggle('Show safe zones');
    assert.ok(await page.waitFor(`!document.querySelector('[data-safe-zones]')`, 5_000));
  });

  it('hides the editing tools under Watch until Edit, and loops the stretch marked with R until the playhead leaves it', { ...T, skip: browserSkip }, async () => {
    const playhead = `Number(document.querySelector('[role="slider"][aria-label="Playhead"]')?.getAttribute('aria-valuenow'))`;
    const loop = `document.querySelector('[data-video-transport] button[aria-label="Loop"]')`;
    const key = async (name) => {
      await page.evaluate(`document.activeElement?.blur()`);
      await page.press(name);
    };
    await page.evaluate(`document.querySelector('[data-video-transport] button[aria-label="Pause"]')?.click()`);
    for (let i = 0; i < 3 && !(await menuClosed(page, 1_000)); i++) await page.press('Escape');
    assert.ok(await menuClosed(page));

    await page.evaluate(`document.querySelector('button[data-watch="off"]')?.click()`);
    assert.ok(await page.waitFor(`document.querySelector('button[data-watch="on"]')?.getAttribute('aria-label') === 'Edit'`, 5_000), 'Watch turns to Edit');
    assert.ok(await page.waitFor(`!document.querySelector('button[aria-label="Properties"]')`, 5_000), 'the editing tools hide');
    assert.equal(await page.evaluate(`sessionStorage.getItem('motion-place')`), 'watch');
    await page.evaluate(`document.querySelector('button[data-watch="on"]').click()`);
    assert.ok(await page.waitFor(`Boolean(document.querySelector('button[aria-label="Properties"]'))`, 5_000), 'Edit shows them again');
    assert.equal(await page.evaluate(`sessionStorage.getItem('motion-place')`), 'edit');

    const loopWas = await page.evaluate(`${loop}?.getAttribute('aria-pressed')`);
    await page.evaluate(`document.querySelector('button[data-watch="off"]')?.click()`);
    assert.ok(await page.waitFor(`!document.querySelector('[data-edit-tools]')`, 5_000), 'Watch again, so L plays');
    await key('c');
    await key('Home');
    assert.ok(await page.waitFor(`${playhead} === 0`, 5_000));
    await key('l');
    assert.ok(await page.waitFor(`${playhead} >= 1`, 10_000));
    await key('k');
    await key('r');
    await key('l');
    assert.ok(await page.waitFor(`${playhead} >= 3`, 10_000));
    await key('k');
    await page.evaluate(`${loop}.click()`);
    assert.ok(await page.waitFor(`Boolean(document.querySelector('[data-loop-span]')) && ${loop}?.getAttribute('aria-pressed') === 'true'`, 5_000), 'Loop loops the marked stretch');
    await key('Home');
    assert.ok(await page.waitFor(`!document.querySelector('[data-loop-span]') && ${loop}?.getAttribute('aria-pressed') === ${JSON.stringify(loopWas)}`, 5_000), 'leaving the stretch ends the loop');
    await key('Escape');
    await page.evaluate(`document.querySelector('button[data-watch="on"]')?.click()`);
    assert.ok(await page.waitFor(`Boolean(document.querySelector('[data-edit-tools]'))`, 5_000), 'back to editing');
  });

  it('lays every scene out on the storyboard; arrows choose one, Enter goes back to the film there, Escape closes it', { ...T, skip: browserSkip }, async () => {
    const playhead = `Number(document.querySelector('[role="slider"][aria-label="Playhead"]')?.getAttribute('aria-valuenow'))`;
    const board = `document.querySelector('[data-storyboard]')`;
    const button = `document.querySelector('[data-storyboard-button]')`;
    const scene = (index) => `document.querySelector('[data-board-scene="${index}"]')`;
    await page.evaluate(`document.querySelector('[data-video-transport] button[aria-label="Pause"]')?.click()`);
    for (let i = 0; i < 3 && !(await menuClosed(page, 1_000)); i++) await page.press('Escape');
    await page.evaluate(`document.activeElement?.blur()`);
    await page.press('Home');
    assert.ok(await page.waitFor(`${playhead} === 0`, 5_000));

    // First on the actions bar.
    const first = await page.evaluate(`document.querySelector('[data-video-transport][aria-label="Actions"] button[aria-label]')?.getAttribute('aria-label')`);
    assert.equal(first, 'Storyboard');
    await page.evaluate(`${button}.click()`);
    assert.ok(await page.waitFor(`Boolean(${board}) && ${button}.getAttribute('aria-pressed') === 'true'`, 5_000), 'the storyboard opens');
    assert.equal(await page.evaluate(`${board}.querySelector('[role="listbox"]').getAttribute('aria-label')`), 'Storyboard');
    assert.ok(await page.evaluate(`!document.querySelector('[data-edit-tools]')`), 'the floating tools step aside');
    const labels = JSON.parse(await page.evaluate(`JSON.stringify([...document.querySelectorAll('[data-board-scene]')].map((cell) => cell.getAttribute('aria-label')))`));
    assert.equal(labels.length, 2, JSON.stringify(labels));
    assert.ok(labels.every((label, index) => new RegExp(`^${index + 1} .+ \\d+(\\.\\d)?s$`).test(label)), JSON.stringify(labels));
    assert.equal(await page.evaluate(`${scene(0)}.getAttribute('aria-selected')`), 'true');
    assert.ok(await page.waitFor(`document.querySelectorAll('[data-board-scene] [data-still="shown"] img').length === 2`, 15_000), 'each scene has its still');

    await page.evaluate(`${scene(0)}.focus()`);
    await page.press('ArrowRight');
    assert.ok(await page.waitFor(`${scene(1)}.getAttribute('aria-selected') === 'true' && document.activeElement === ${scene(1)}`, 5_000), 'the arrow chooses the next scene');
    // The scene's still is taken 60% of the way in; choosing it goes there.
    assert.ok(await page.waitFor(`${playhead} > 3 && ${playhead} < 6`, 5_000), await page.evaluate(playhead));
    await page.press('Enter');
    assert.ok(await page.waitFor(`!${board} && document.activeElement === ${button}`, 5_000), 'Enter goes back to the film, focus on the button');

    await page.evaluate(`${button}.click()`);
    assert.ok(await page.waitFor(`Boolean(${board})`, 5_000));
    await page.evaluate(`${scene(1)}.focus()`);
    await page.press('Escape');
    assert.ok(await page.waitFor(`!${board} && ${button}.getAttribute('aria-pressed') === 'false'`, 5_000), 'Escape closes the storyboard');
  });

  it('keeps the frame at the playhead as the thumbnail, shows it when the picture is taken, and goes back to the original', { ...T, skip: browserSkip }, async () => {
    const more = `document.querySelector('[data-video-more]')`;
    const row = `document.querySelector('[role="menu"] [data-more-thumbnail]')?.closest('[role="menuitem"]')`;
    const item = (name) => `[...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find((item) => item.textContent.trim() === ${JSON.stringify(name)})`;
    const playhead = `Number(document.querySelector('[role="slider"][aria-label="Playhead"]')?.getAttribute('aria-valuenow'))`;
    const STAGE = `document.querySelector('[data-video-stage]')`;
    await page.evaluate(`document.querySelector('[data-video-transport] button[aria-label="Pause"]')?.click()`);
    await page.evaluate(`document.activeElement?.blur()`);
    await page.press('Home');
    assert.ok(await page.waitFor(`${playhead} === 0`, 5_000));
    // The start of the outro, 3 s in.
    await page.evaluate(`document.querySelector('[data-play-row] button[aria-label="Next cut"]').click()`);
    assert.ok(await page.waitFor(`${playhead} >= 2.9 && ${playhead} < 3.5`, 5_000), await page.evaluate(playhead));
    const at = Number(await page.evaluate(playhead));

    await clickOn(page, more, 'More');
    assert.ok(await page.waitFor(`${row}?.textContent.includes('Set as thumbnail')`, 10_000));
    await page.evaluate(`${row}.click()`);
    assert.ok(await until(() => fs.existsSync(docPath(root, 'film/cover')), 10_000), 'film/cover is written');
    const cover = readDoc(root, 'film/cover');
    assert.equal(cover.v, 1);
    assert.equal(cover.scene, 'outro');
    assert.ok(Math.abs(cover.at - (at - 3)) < 0.01, JSON.stringify(cover));

    // Taking the thumbnail: the stage holds a frame of its own, and shows it when asked.
    await page.press('Home');
    assert.ok(await page.waitFor(`${playhead} === 0`, 5_000));
    assert.ok(await page.waitFor(`${STAGE}.getAttribute('data-thumbnail-frame') === 'ready'`, 10_000));
    await page.evaluate(`${STAGE}.dispatchEvent(new CustomEvent('showthumbnailframe'))`);
    assert.ok(await page.waitFor(`${STAGE}.getAttribute('data-thumbnail-frame') === 'shown'`, 10_000));
    assert.ok(Math.abs(Number(await page.evaluate(playhead)) - at) < 0.05);

    await clickOn(page, more, 'More');
    assert.ok(await page.waitFor(`${row}?.textContent.includes('Thumbnail') && ${row}.textContent.includes('0:03')`, 10_000));
    await page.evaluate(`${row}.click()`);
    assert.ok(await page.waitFor(item('Use original'), 10_000));
    assert.ok(await page.evaluate(`!!${item('Use this frame')}`));
    await page.evaluate(`${item('Use original')}.click()`);
    assert.ok(await until(() => !fs.existsSync(docPath(root, 'film/cover')), 10_000), 'film/cover is gone');
  });

  it('runs a framed #view-inline page as live and read-only while the top-level page stays editable', { ...T, skip: browserSkip }, async () => {
    assert.equal(await page.evaluate(`document.documentElement.hasAttribute('data-display-inline')`), false);
    const inlineResult = await page.evaluate(`(async () => {
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;left:0;top:0;width:640px;height:400px;z-index:9999';
      frame.src = ${JSON.stringify(url + '#view-inline')};
      document.body.appendChild(frame);
      try {
        const deadline = Date.now() + 20_000;
        while (Date.now() < deadline) {
          const doc = frame.contentDocument;
          if (doc && doc.querySelector('[data-video-transport]')) break;
          await new Promise((r) => setTimeout(r, 100));
        }
        const win = frame.contentWindow;
        const doc = frame.contentDocument;
        const user = await (await win.openartifacts.use('user')).me();
        const db = await win.openartifacts.use('db');
        let writeError = null;
        try {
          await db.write([{ op: 'update', path: 'film/meta', patch: { title: 'Blocked' } }]);
        } catch (err) {
          writeError = err?.code || String(err);
        }
        return {
          hasAttr: doc.documentElement.hasAttribute('data-display-inline'),
          role: user.role,
          writeError,
          commentsCap: await win.openartifacts.use('comments'),
          agentCap: await win.openartifacts.use('agent'),
          downloadsCap: await win.openartifacts.use('downloads'),
          hasCommentsButton: !!doc.querySelector('button[aria-label="Comments"]'),
        };
      } finally {
        frame.remove();
      }
    })()`);
    assert.deepEqual(inlineResult, {
      hasAttr: true,
      role: 'viewer',
      writeError: 'not_granted',
      commentsCap: null,
      agentCap: null,
      downloadsCap: null,
      hasCommentsButton: false,
    });
    assert.equal(readDoc(root, 'film/meta').title, 'Smoke film');
    assert.deepEqual(page.problems.filter((p) => !p.includes('/favicon.ico')), []);
  });

  it('exports a playable HTML file with sound after the open editor loses its JavaScript files', { ...T, skip: browserSkip }, async () => {
    await page.evaluate(`document.querySelector('button[aria-label="Export"]').click()`);
    // Let the dialog finish its MP4 capability check, which uses a separate renderer.
    assert.ok(await page.waitFor(`(() => {
      const dialog = document.querySelector('[role="dialog"]');
      return dialog && !dialog.textContent.includes('Checking this browser');
    })()`, 10_000));
    await page.evaluate(`document.querySelector('[role="dialog"] button[aria-label="One HTML file that plays the animation offline"]').click()`);
    assert.ok(await page.waitFor(`document.querySelector('[role="dialog"] button[aria-label="One HTML file that plays the animation offline"][aria-pressed="true"]')`, 10_000));

    // A rebuild can replace the JavaScript files while this tab is still running the old editor.
    const scripts = fs.readdirSync(editorAssets).filter((name) => name.endsWith('.js'));
    const held = tmpDir('motion-editor-scripts');
    const moved = [];
    // Built files are kept for good: without this the browser could answer for the files a rebuild took away.
    await page.cdp('Network.setCacheDisabled', { cacheDisabled: true });
    try {
      for (const name of scripts) {
        fs.renameSync(path.join(editorAssets, name), path.join(held, name));
        moved.push(name);
      }
      // Toasts leave after a few seconds: keep what they said.
      await page.evaluate(`(() => {
        window.toastsSeen = [];
        new MutationObserver(() => {
          for (const card of document.querySelectorAll('[data-toast]')) if (!window.toastsSeen.includes(card.textContent)) window.toastsSeen.push(card.textContent);
        }).observe(document.body, { childList: true, subtree: true, characterData: true });
      })()`);
      await page.evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.trim() === 'Export').click()`);
      // A saved export closes the dialog and says so in a toast; a failed one stays open.
      assert.ok(await page.waitFor(`(() => {
        const dialog = document.querySelector('[role="dialog"]');
        const said = window.toastsSeen.some((text) => /^Exported (to .*\\/)?Smoke film\\.html/.test(text.trim()));
        return (said && !dialog) || dialog?.textContent.includes('Try again') || dialog?.textContent.includes('isn’t saved yet');
      })()`, 10_000), await page.evaluate(`JSON.stringify({
        dialog: document.querySelector('[role="dialog"]')?.innerText ?? null,
        toasts: window.toastsSeen,
      })`));
      const status = await page.evaluate(`document.querySelector('[role="dialog"]')?.innerText ?? 'closed'`);
      assert.equal(status, 'closed', status);

      const file = path.join(downloads, 'Smoke film.html');
      const player = await browser.load(pathToFileURL(file).href, {
        ready: `typeof window.filmAudio === 'function' && !!document.querySelector('iframe')`,
      });
      try {
        assert.ok(await player.waitFor(`document.querySelector('.headline')?.textContent === 'Hello motion'`, 10_000));
        assert.deepEqual(player.problems, []);
      } finally {
        await player.close();
      }
    } finally {
      for (const name of moved) fs.renameSync(path.join(held, name), path.join(editorAssets, name));
      await page.cdp('Network.setCacheDisabled', { cacheDisabled: false });
    }
  });

  it('asks for a reload when a rebuild took away a part the open editor had not loaded yet', { ...T, skip: browserSkip }, async () => {
    // The GIF and video exports load the frame painter on demand; a rebuild that ran first has deleted it.
    const painters = fs.readdirSync(editorAssets).filter((name) => /^_virtual_motion-raster-frame-.*\.js$/.test(name));
    assert.ok(painters.length > 0, 'the build has no frame painter chunk');
    const held = tmpDir('motion-editor-painter');
    const moved = [];
    let fresh = null;
    try {
      for (const name of painters) {
        fs.renameSync(path.join(editorAssets, name), path.join(held, name));
        moved.push(name);
      }
      // A page that never loaded the painter: not one whose browser holds it from an earlier tab (built files are kept for good).
      fresh = await browser.load(url, {
        cache: false,
        ready: `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`,
        ignore: [/raster-frame/, /dynamically imported module/i],
      });
      await fresh.evaluate(`document.querySelector('button[aria-label="Export"]').click()`);
      assert.ok(await fresh.waitFor(`document.querySelector('[role="dialog"]')`, 10_000));
      await fresh.evaluate(`document.querySelector('[role="dialog"] button[aria-label="A GIF: no sound, plays in a loop"]').click()`);
      assert.ok(await fresh.waitFor(`document.querySelector('[role="dialog"] button[aria-label="A GIF: no sound, plays in a loop"][aria-pressed="true"]')`, 10_000));
      await fresh.evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.trim() === 'Export').click()`);

      assert.ok(
        await fresh.waitFor(`document.querySelector('[role="dialog"]')?.textContent.includes('Reload the page, then export again')`, 10_000),
        await fresh.evaluate(`document.querySelector('[role="dialog"]')?.innerText ?? 'no dialog'`),
      );
      const buttons = await fresh.evaluate(`[...document.querySelectorAll('[role="dialog"] button')].map((button) => button.textContent.trim())`);
      assert.ok(buttons.includes('Reload'), JSON.stringify(buttons));
      assert.ok(!buttons.includes('Try again'), JSON.stringify(buttons));
      assert.equal(
        await fresh.evaluate(`[...document.querySelectorAll('[data-tone="warning"]')].some((notice) => notice.textContent.includes('The editor was updated') && [...notice.querySelectorAll('button')].some((button) => button.textContent.trim() === 'Reload'))`),
        true,
      );
    } finally {
      await fresh?.close();
      for (const name of moved) fs.renameSync(path.join(held, name), path.join(editorAssets, name));
    }
  });
});

// A clip of theirs: its own sound played under the film, its captions over it, and a figure that counts.
describe(`${TYPE} clips`, { skip: skip() || (browserSkip && 'no Chrome') }, () => {
  let run, root, url, browser, page;

  const PLAYING = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;
  const CLIP_SCENE = `kit.scene('clip', {
  init(kit) {
    this.v = kit.video('clip.webm', { from: 0.2, sound: true, captions: [{ at: 0.2, dur: 1.5, text: 'Said in the clip' }] });
    kit.stage.append(this.v);
    this.n = kit.h('<b class="fans-n">1,200</b>');
    kit.stage.append(this.n);
  },
  render(t) { kit.count(this.n, t, 0, 1); },
});`;

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    const home = tmpDir('motion-clips-home');
    run = cli(dir, { HOME: home, OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-clips-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    root = path.join(tmpDir('motion-clips-film'), 'film');
    const { url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--title', 'Clip film', '--json']);
    url = new URL('index.html', publicUrl).href;
    // Sound starts without a click here, so the page's audio graph runs as it would after one.
    browser = await launchBrowser({ args: ['--autoplay-policy=no-user-gesture-required'] });

    // A short WebM with a tone, recorded in the browser: the suite needs no ffmpeg.
    const maker = await browser.load('about:blank');
    const base64 = await maker.evaluate(`(async () => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
      const g = canvas.getContext('2d');
      const audio = new AudioContext();
      const tone = new OscillatorNode(audio, { frequency: 440 });
      const out = audio.createMediaStreamDestination();
      tone.connect(new GainNode(audio, { gain: 0.3 })).connect(out);
      tone.start();
      const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...out.stream.getAudioTracks()]);
      const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8,opus' });
      const parts = [];
      recorder.ondataavailable = (e) => parts.push(e.data);
      let frame = 0;
      const draw = setInterval(() => { g.fillStyle = 'hsl(' + (frame++ * 7) % 360 + ' 60% 50%)'; g.fillRect(0, 0, 160, 90); }, 33);
      recorder.start();
      await new Promise((done) => setTimeout(done, 3000));
      const stopped = new Promise((done) => { recorder.onstop = done; });
      recorder.stop();
      await stopped;
      clearInterval(draw);
      await audio.close();
      const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
      let text = '';
      for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(text);
    })()`, { timeout: 20_000 });
    await maker.close();
    const file = path.join(tmpDir('motion-clips-media'), 'clip.webm');
    fs.writeFileSync(file, Buffer.from(base64, 'base64'));
    const uploaded = await run.run(['upload', root, file]);
    assert.equal(uploaded.code, 0, uploaded.stdout + uploaded.stderr);
    const [ref, mime] = uploaded.stdout.trim().split('\n')[0].split('\t');
    assert.match(ref, /^\/_blob\/[0-9a-f]{32}$/);
    assert.match(uploaded.stderr, /"note"/, 'the upload hint asks for the clip’s note');

    const scenes = { ...SCENES_JSON, fonts: {}, palettes: [], scenes: [{ id: 'clip', name: 'Clip', dur: 2, desc: 'A coloured clip with a tone.' }] };
    const writes = [
      { op: 'set', path: 'film/meta', data: { v: 1, title: 'Clip film', updatedAt: Date.now() } },
      { op: 'set', path: 'assets/clip.webm', data: { ref, mime: mime.split(';')[0], note: 'a test tone, 0–3 s' } },
      { op: 'set', path: 'modules/scenes.json', data: { kind: 'json', text: JSON.stringify(scenes) } },
      { op: 'set', path: 'modules/base.css', data: { kind: 'css', text: '.fans-n { position:absolute; left:40px; top:40px; font-size:64px }' } },
      { op: 'set', path: 'modules/scene-clip.js', data: { kind: 'js', text: CLIP_SCENE } },
      { op: 'set', path: 'film/script', data: { code: 'window.CUT = kit.scenes();' } },
    ];
    const wrote = await run.run(['write-db', root, JSON.stringify(writes)]);
    assert.equal(wrote.code, 0, wrote.stdout + wrote.stderr);
    page = await browser.load(url, { ready: PLAYING });
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('plays the clip’s own sound once unmuted, with its captions over the film', { ...T, skip: browserSkip }, async () => {
    // Note every sound the page starts from a decoded buffer: this film has no score, so only the clip's sound is one.
    await page.evaluate(`(() => {
      window.__started = [];
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        window.__started.push(this.buffer ? this.buffer.duration : 0);
        return start.apply(this, args);
      };
    })()`);
    await page.evaluate(`document.querySelector('[data-video-transport] button[aria-label="Unmute"]')?.click()`);
    await page.evaluate(`document.querySelector('[data-video-transport] button[aria-label="Play"]')?.click()`);
    // From second 0.2 of a 3 s file to the end of a 2 s scene: one piece of about 2 s.
    assert.ok(
      await page.waitFor(`window.__started?.some((seconds) => seconds > 1.5 && seconds < 2.1)`, 20_000),
      JSON.stringify(await page.evaluate(`window.__started`)),
    );
    assert.ok(await page.waitFor(`document.body.innerText.includes('Said in the clip')`, 20_000), 'the clip’s caption is shown');
    const assets = await page.evaluate(`performance.getEntriesByType('resource').map(r => new URL(r.name).pathname)`);
    assert.ok(!assets.some(name => /\/music[.-].*\.(?:bin|js)$/.test(name)), 'no music classifier or worker on playback');
    assert.ok(!fs.existsSync(docPath(root, 'modules/clip-music.json')), 'playback alone leaves the music review untouched');
  });

  it('counts a figure up from half to the words in the markup', { ...T, skip: browserSkip }, async () => {
    await page.evaluate(`(() => {
      document.querySelector('[data-video-transport] button[aria-label="Pause"]')?.click();
      document.querySelector('[data-video-transport] button[aria-label="Back to start"]')?.click();
    })()`);
    assert.ok(await page.waitFor(`document.querySelector('.fans-n')?.textContent === '600'`, 10_000));
    await page.evaluate(`document.querySelector('[data-video-transport] button[aria-label="Play"]')?.click()`);
    assert.ok(await page.waitFor(`document.querySelector('.fans-n')?.textContent === '1,200'`, 10_000));
  });
});

// Video scenes by hand: trimming a scene's ends from the keyboard, splitting it at the playhead, removing a video
// added on the page, undoing each, and adding a video from a file to an empty film. The clip is made with ffmpeg; without it these are skipped.
const ffmpegSkip = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0 ? false : 'no ffmpeg';

describe(`${TYPE} video scenes`, { skip: skip() || (browserSkip && 'no Chrome') || ffmpegSkip }, () => {
  let run, root, url, browser, page, clipFile;

  const READY = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;
  const UNDO = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
  const clipScene = (id, from) => `const FROM = ${from};
kit.scene('${id}', {
  init(kit) {
    kit.stage.append(kit.video('clip.mp4', { sound: true, from: FROM, style: 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain' }));
  },
  render() {},
});
`;
  const moduleText = (id) => readDoc(root, `modules/scene-${id}.js`).text;
  const sceneList = () => JSON.parse(readDoc(root, 'modules/scenes.json').text).scenes.map(({ id, name, dur }) => ({ id, name, dur }));
  const blur = () => page.evaluate(`document.activeElement?.blur?.()`);
  const pressLetter = async (key) => {
    const code = `Key${key.toUpperCase()}`;
    await page.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0), text: key });
    await page.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) });
  };

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    run = cli(dir, { HOME: tmpDir('motion-cut-home'), OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-cut-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    clipFile = path.join(tmpDir('motion-cut-media'), 'clip.mp4');
    const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440',
      '-t', '6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', '-y', clipFile], { encoding: 'utf8' });
    assert.equal(made.status, 0, made.stderr);

    root = path.join(tmpDir('motion-cut-film'), 'film');
    const { url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--title', 'Cut film', '--json']);
    url = new URL('index.html', publicUrl).href;
    const uploaded = await run.run(['upload', root, clipFile]);
    assert.equal(uploaded.code, 0, uploaded.stdout + uploaded.stderr);
    const [ref] = uploaded.stdout.trim().split('\n')[0].split('\t');
    const scenes = { ...SCENES_JSON, fonts: {}, palettes: [], scenes: [
      { id: 'a', name: 'First', dur: 2, desc: 'The clip from second 1.' },
      { id: 'b', name: 'Second', dur: 2, desc: 'The clip from second 3.' },
    ] };
    const writes = [
      { op: 'set', path: 'film/meta', data: { v: 1, title: 'Cut film', updatedAt: Date.now() } },
      { op: 'set', path: 'assets/clip.mp4', data: { ref, mime: 'video/mp4', w: 320, h: 180, note: 'a test pattern, 0–6 s' } },
      { op: 'set', path: 'modules/scenes.json', data: { kind: 'json', text: JSON.stringify(scenes) } },
      { op: 'set', path: 'modules/scene-a.js', data: { kind: 'js', text: clipScene('a', 1) } },
      { op: 'set', path: 'modules/scene-b.js', data: { kind: 'js', text: clipScene('b', 3) } },
      { op: 'set', path: 'film/script', data: { code: 'window.CUT = kit.scenes();' } },
    ];
    const wrote = await run.run(['write-db', root, JSON.stringify(writes)]);
    assert.equal(wrote.code, 0, wrote.stdout + wrote.stderr);
    browser = await launch();
    page = await browser.load(url, { ready: READY });
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('trims a video scene’s start from the keyboard, changing only FROM and the length, and undoes it byte for byte', { ...T, skip: browserSkip }, async () => {
    const was = moduleText('a');
    const scenesWas = readDoc(root, 'modules/scenes.json').text;
    const START = `[data-trim="start"][aria-label^="Start of First"]`;
    assert.ok(await page.waitFor(`document.querySelector('${START}')`, 20_000), 'the first scene has trim handles');
    assert.ok(await page.waitFor(`document.querySelectorAll('[data-trim]').length === 4`, 10_000), 'both video scenes have two ends');
    await page.evaluate(`document.querySelector('${START}').focus()`);
    await page.press('ArrowRight');
    assert.ok(await until(() => moduleText('a') !== was, 10_000));
    assert.equal(moduleText('a'), was.replace('const FROM = 1;', 'const FROM = 1.1;'));
    assert.deepEqual(sceneList()[0], { id: 'a', name: 'First', dur: 1.9 });
    assert.equal(moduleText('b'), clipScene('b', 3), 'the other scene is left alone');

    await blur();
    await page.press('z', UNDO);
    assert.ok(await until(() => moduleText('a') === was, 10_000));
    assert.equal(readDoc(root, 'modules/scenes.json').text, scenesWas);
  });

  it('splits a video scene at the playhead into two of the same name, and undoes the split', { ...T, skip: browserSkip }, async () => {
    const scenesWas = readDoc(root, 'modules/scenes.json').text;
    // The playhead a second in: a quarter of the way along the 4 s film.
    const bar = await page.evaluate(`(() => { const r = document.querySelector('[role="slider"][aria-label="Playhead"]').getBoundingClientRect(); return { x: r.x + r.width / 4, y: r.y + r.height / 2 }; })()`);
    await page.click(bar.x, bar.y);
    assert.ok(await page.waitFor(`document.querySelector('[role="slider"][aria-label="Playhead"]')?.getAttribute('aria-valuenow') > 0.8 && document.querySelector('[role="slider"][aria-label="Playhead"]').getAttribute('aria-valuenow') < 1.2`, 5_000), 'the playhead is a second in');
    await page.evaluate(`document.querySelector('[data-trim="end"][aria-label^="End of First"]').focus()`);
    await pressLetter('s');
    const split = await until(() => fs.existsSync(docPath(root, 'modules/scene-a-2.js')), 10_000);
    assert.ok(split, await page.evaluate(`JSON.stringify({ focus: document.activeElement?.getAttribute('aria-label'), said: [...document.querySelectorAll('[aria-live], [role=status], [data-sonner-toast], li')].map((e) => e.textContent).filter(Boolean).slice(-6), time: document.querySelector('[data-video-transport]')?.textContent })`));
    assert.deepEqual(sceneList(), [
      { id: 'a', name: 'First', dur: 1 },
      { id: 'a-2', name: 'First', dur: 1 },
      { id: 'b', name: 'Second', dur: 2 },
    ]);
    assert.match(moduleText('a-2'), /^const FROM = 2;\n/);
    assert.match(moduleText('a-2'), /kit\.scene\('a-2'/);
    assert.equal(moduleText('a'), clipScene('a', 1));

    await blur();
    await page.press('z', UNDO);
    assert.ok(await until(() => !fs.existsSync(docPath(root, 'modules/scene-a-2.js')), 10_000));
    assert.equal(readDoc(root, 'modules/scenes.json').text, scenesWas);
  });

  it('removes a video added on the page from its scene’s menu, and undo puts it back', { ...T, skip: browserSkip }, async () => {
    // A scene as the page writes it when a video is added, with its own file.
    const ID = 'video-aaaaaa';
    const added = `const FROM = 0;
kit.scene("${ID}", {
  init(kit) {
    kit.stage.append(kit.video("${ID}.mp4", { sound: true, from: FROM, style: 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain' }));
  },
  render() {},
});
`;
    const scenes = JSON.parse(readDoc(root, 'modules/scenes.json').text);
    scenes.scenes.splice(1, 0, { id: ID, name: 'Video', dur: 2 });
    const asset = { ...readDoc(root, 'assets/clip.mp4') };
    delete asset.note;
    const wrote = await run.run(['write-db', root, JSON.stringify([
      { op: 'set', path: `assets/${ID}.mp4`, data: asset },
      { op: 'set', path: `modules/scene-${ID}.js`, data: { kind: 'js', text: added } },
      { op: 'set', path: 'modules/scenes.json', data: { kind: 'json', text: JSON.stringify(scenes) } },
    ])]);
    assert.equal(wrote.code, 0, wrote.stdout + wrote.stderr);
    const scenesWas = readDoc(root, 'modules/scenes.json').text;
    const assetWas = readDoc(root, `assets/${ID}.mp4`);

    const OPTIONS = `document.querySelector('button[aria-label="Video, scene 2, scene options"]')`;
    assert.ok(await page.waitFor(OPTIONS, 20_000), 'the added scene is on the timeline');
    // Its module can land a moment after scenes.json: the trim handles show the page has read it.
    assert.ok(await page.waitFor(`document.querySelector('[data-trim="start"][aria-label^="Start of Video"]')`, 10_000), 'the page has read the scene’s module');
    const center = (expression) => page.evaluate(`(() => { const r = ${expression}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const ITEM = (label) => `[...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent.trim() === '${label}')`;
    const optionsOf = async (expression) => {
      const at = await center(expression);
      await page.click(at.x, at.y);
      assert.ok(await page.waitFor(ITEM('Add video after this scene'), 10_000), 'the scene’s menu is open');
    };
    // A scene made by hand has no Remove video.
    await optionsOf(`document.querySelector('button[aria-label="First, scene 1, scene options"]')`);
    assert.equal(await page.evaluate(`Boolean(${ITEM('Remove video')})`), false);
    await page.press('Escape');
    assert.ok(await page.waitFor(`!document.querySelector('[role="menu"]')`, 5_000));

    await optionsOf(OPTIONS);
    const offered = await page.waitFor(ITEM('Remove video'), 10_000);
    assert.ok(offered, await page.evaluate(`JSON.stringify([...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent.trim()))`));
    const remove = await center(ITEM('Remove video'));
    await page.click(remove.x, remove.y);
    assert.ok(await until(() => !fs.existsSync(docPath(root, `modules/scene-${ID}.js`)), 10_000), 'its module is gone');
    assert.ok(await until(() => !fs.existsSync(docPath(root, `assets/${ID}.mp4`)), 10_000), 'its file is gone: nothing else plays it');
    assert.deepEqual(sceneList().map(({ id }) => id), ['a', 'b']);
    assert.ok(fs.existsSync(docPath(root, 'assets/clip.mp4')), 'the other scenes’ file stays');

    await blur();
    await page.press('z', UNDO);
    assert.ok(await until(() => fs.existsSync(docPath(root, `modules/scene-${ID}.js`)), 10_000), 'undo puts it back');
    assert.ok(await until(() => fs.existsSync(docPath(root, `assets/${ID}.mp4`)), 10_000));
    assert.ok(await until(() => readDoc(root, 'modules/scenes.json').text === scenesWas, 10_000), 'back in its place');
    assert.equal(moduleText(ID), added);
    assert.deepEqual(readDoc(root, `assets/${ID}.mp4`), assetWas);
  });

  const addVideo = (local) => it(local
    ? 'keeps a chosen local video out of the film\u2019s blob store'
    : 'adds a chosen part of a video file to an empty film as a scene of its own', { ...T, timeout: 180_000, skip: browserSkip }, async (t) => {
    const blank = path.join(tmpDir('motion-cut-blank'), 'film');
    const { url: blankUrl } = await run.json(['open', blank, '--type', TYPE, '--title', 'Blank film', '--json']);
    const other = await browser.load(new URL('index.html', blankUrl).href, { ready: READY });
    try {
      // With photos and recordings on offer too, the toolbar's add is a menu.
      const ADD = `document.querySelector('[data-video-transport] button[aria-label="Add video or photo"]')`;
      assert.ok(await other.waitFor(ADD, 20_000), 'an empty film offers Add video or photo on the toolbar');
      await other.evaluate(`${ADD}.click()`);
      const UPLOAD = `[...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find((item) => item.textContent.trim() === 'Video')`;
      assert.ok(await other.waitFor(UPLOAD, 10_000), 'its menu offers a video to upload');
      await other.evaluate(`${UPLOAD}.click()`);
      const selector = local ? '[role="dialog"] input[aria-label="Choose local videos"]' : '[role="dialog"] input[type="file"]';
      assert.ok(await other.waitFor(`document.querySelector('${selector}')`, 10_000));
      const { root: doc } = await other.cdp('DOM.getDocument', { depth: 0 });
      const { nodeId } = await other.cdp('DOM.querySelector', { nodeId: doc.nodeId, selector });
      await other.cdp('DOM.setFileInputFiles', { nodeId, files: [clipFile] });
      const ADD_BUTTON = `[...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === 'Add')`;
      assert.ok(await other.waitFor(`${ADD_BUTTON} && !${ADD_BUTTON}.disabled`, 20_000), 'the file is read and its part can be chosen');
      assert.equal(await other.evaluate(`document.querySelectorAll('[role="dialog"] [role="slider"]').length`), 2);
      assert.equal(await other.evaluate(`document.querySelector('[role="dialog"] input[aria-label="Keep clip.mp4 on this computer"]')?.checked`), local);
      // A typed end past the video is held at its end, and the note under the fields says so; text that is no number
      // changes nothing and is refused in red.
      const FIELD = (name) => `document.querySelector('[role="dialog"] input[aria-label="${name}"]')`;
      const NOTE = `document.querySelector('[role="dialog"] [data-part-told]')`;
      const typeIn = async (name, text) => {
        await other.evaluate(`${FIELD(name)}.focus(); ${FIELD(name)}.select()`);
        await other.type(text);
        await other.press('Tab');
      };
      await typeIn('End of the part', '99');
      assert.ok(await other.waitFor(`${NOTE}?.textContent === 'Changed to 6 s. End can’t go higher.'`, 5_000), await other.evaluate(`${NOTE}?.textContent ?? 'no note'`));
      assert.equal(await other.evaluate(`${FIELD('End of the part')}.getAttribute('aria-describedby') === ${NOTE}.id`), true, 'the end field is described by the note');
      await typeIn('Start of the part', 'abc');
      assert.ok(await other.waitFor(`${NOTE}?.textContent === 'Nothing changed. Start takes a number in s.' && ${NOTE}.classList.contains('text-danger')`, 5_000), await other.evaluate(`${NOTE}?.textContent ?? 'no note'`));
      assert.equal(await other.evaluate(`${FIELD('Start of the part')}.value`), '0');
      await other.evaluate(`${ADD_BUTTON}.click()`);
      const OUTCOME = `(() => { const text = document.querySelector('[role="dialog"]')?.textContent ?? ''; return text.includes('Your video is in') ? 'added' : text.includes('can’t prepare videos') ? 'no-encoder' : text.includes('Try again') ? text : ''; })()`;
      await other.waitFor(OUTCOME, 120_000);
      const outcome = await other.evaluate(OUTCOME);
      if (outcome === 'no-encoder') return t.skip('this Chrome has no H.264 encoder');
      assert.equal(outcome, 'added');
      assert.ok(await until(() => fs.existsSync(docPath(blank, 'modules/scenes.json')), 10_000), 'the scene is saved');
      const scenes = JSON.parse(readDoc(blank, 'modules/scenes.json').text).scenes;
      assert.equal(scenes.length, 1);
      assert.match(scenes[0].id, /^video-[a-z0-9]{6}$/);
      assert.ok(Math.abs(scenes[0].dur - 6) < 0.05, `the whole six seconds fit: ${scenes[0].dur}`);
      const asset = readDoc(blank, `assets/${scenes[0].id}.mp4`);
      assert.equal(asset.mime, 'video/mp4');
      if (local) {
        assert.match(asset.ref, /^local:v1-\d+-[0-9a-f]{32}$/);
        assert.equal(asset.local.bytes, fs.statSync(clipFile).size);
        assert.equal(asset.local.preview, undefined);
        assert.deepEqual(fs.existsSync(path.join(blank, '_blobs')) ? fs.readdirSync(path.join(blank, '_blobs')) : [], []);
      } else {
        assert.match(asset.ref, /^\/_blob\/[0-9a-f]{32}$/);
        assert.equal(asset.local, undefined);
      }
      assert.match(readDoc(blank, `modules/scene-${scenes[0].id}.js`).text, /^const FROM = 0;\n/);
      assert.equal(readDoc(blank, 'film/script').code, 'window.CUT = kit.scenes();');
      const checked = await run.run(['check', blank, '--json']);
      assert.equal(checked.json.findings.filter((f) => f.level === 'error').length, 0, JSON.stringify(checked.json.findings));
    } finally {
      await other.close();
    }
  });
  addVideo(false);
  addVideo(true);
});

// A film in the current format (test-artifacts/motion/entrances): shared parts run in order, each scene comes on over a
// picture of the one before it, and the band's score plays. Live play, a still and the standalone HTML draw the same.
describe(`${TYPE} current format`, { skip: skip() || (browserSkip && 'no Chrome') }, () => {
  let run, root, url, browser, page, downloads;
  const fixture = path.join(repoRoot, 'test-artifacts', 'motion', 'entrances', 'db');
  const PLAYING = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;
  // The title of the scene on the stage now: scenes not playing are kept but not shown.
  const TITLE = `[...document.querySelectorAll('.sky h1')].filter((h) => h.getClientRects().length > 0 && getComputedStyle(h).visibility !== 'hidden').map((h) => h.textContent).pop()`;

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    const home = tmpDir('motion-entrances-home');
    downloads = path.join(home, 'Downloads');
    run = cli(dir, { HOME: home, OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-entrances-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    root = path.join(tmpDir('motion-entrances-film'), 'film');
    fs.cpSync(fixture, path.join(root, 'db'), { recursive: true });
    const { url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--json']);
    url = new URL('index.html', publicUrl).href;
    browser = await launch();
    page = await browser.load(url, { ready: PLAYING });
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('checks clean, and upgrade finds it current', T, async () => {
    const checked = await run.run(['check', root, '--json']);
    assert.equal(checked.code, 0, checked.stdout + checked.stderr);
    assert.deepEqual(checked.json.findings, []);
    const upgraded = await run.run(['upgrade', root, '--json']);
    assert.equal(upgraded.code, 0, upgraded.stdout + upgraded.stderr);
    assert.equal(upgraded.json.already, true);
    assert.deepEqual(upgraded.json.wrote, []);
  });

  it('keeps the drawing seed, canvas and custom shapes local to a pasted scene', { ...T, timeout: 180_000 }, async () => {
    const folder = path.join(tmpDir('motion-drawings'), 'film');
    const record = (key, data) => {
      const file = docPath(folder, key);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(data));
    };
    const manifest = (width, height, ids, things) => ({
      kind: 'json',
      text: JSON.stringify({
        v: 1,
        prompt: '2',
        stage: 'final',
        width,
        height,
        things,
        background: '#234461',
        scenes: ids.map((id) => ({ id, name: id, dur: 2 })),
      }),
    });
    const sample = (id, seed, width, height) => `kit.scene('${id}', {
      init(k) {
        const tool=k.thing;
        if (tool.seed!==${seed} || tool.frame.w!==${width} || tool.frame.h!==${height}) throw Error('wrong drawing context');
        if (tool.paint!==k.paint || tool.weigh!==k.weigh || tool.kinds().includes('pennant')) throw Error('shared drawing tools');
        if ('${id}'==='drift') tool.add('pennant',{parts:[{name:'flag',fill:'body',d:'M0 0L1 -.5L0 -1Z'}], colors:{body:'orange'}});
        const layer=k.svgLayer();
        const parts=['flame','smoke','steam','water','rain','snow','cloud'].map((kind,i) => tool({kind,h:68,w:73}).at(55+i*91,155));
        const sun=k.paint(tool.ellipse(0,-15,15,15),{fill:'gold'}).at(92,280);
        const path=document.createElementNS('http://www.w3.org/2000/svg','path');
        path.setAttribute('d',tool.round([[-15,0],[15,0],[15,-30],[-15,-30]],4));
        layer.append(path);
        const marker=k.weigh(path,{h:30,w:30}).at(222,256);
        if (path.parentNode!==marker.el || marker.el.parentNode!==layer) throw Error('marker moved outside the scene');
        layer.append(sun.el,...parts.map(d=>d.el));
        this.parts=parts;
      },
      render(t,k) {
        if(k.thing.seed!==${seed}) throw Error('another drawing context became active');
        for(const prop of this.parts) {
          if(prop.play(t)!==prop || !prop.el.querySelector('path[d]') || /NaN|Infinity/.test(prop.el.outerHTML)) throw Error('bad '+prop.kind);
        }
      }
    });`;
    record('film/meta', { v: 1, title: 'Coast' });
    record('film/script', { code: 'window.CUT=kit.scenes();' });
    record('modules/scenes.json', manifest(1280, 720, ['shore', 'borrowed', 'wind']));
    record('modules/from-12345678.scenes.json', manifest(680, 420, ['drift'], 'scene-drift.js'));
    record('modules/scene-shore.js', { kind: 'js', text: sample('shore', 98765, 1280, 720) });
    record('modules/scene-borrowed.js', { kind: 'js', text: "kit.from('12345678','drift');\n" + sample('drift', 19915, 680, 420) });
    record('modules/scene-wind.js', { kind: 'js', text: sample('wind', 98765, 1280, 720) });
    const shot = await run.run(['stills', folder, '--at', '0.5,2.5,4.5', '--out', tmpDir('drawing-stills'), '--json'], { timeout: 150_000 });
    assert.equal(shot.code, 0, shot.stdout + shot.stderr);
    assert.deepEqual(shot.json.problems, []);
    assert.deepEqual(
      shot.json.log.filter((row) => row.level === 'error'),
      [],
    );
    assert.deepEqual(
      shot.json.film.scenes.map((s) => s.state),
      ['final', 'final', 'final'],
    );
  });

  it('keeps hand and mouth anchors when printing and moving the park cast', { ...T, timeout: 180_000 }, async () => {
    const film = path.join(tmpDir('park-film'), 'film');
    fs.cpSync(path.join(repoRoot, 'test-artifacts', 'motion', 'park', 'db'), path.join(film, 'db'), { recursive: true });
    const shot = await run.run(['stills', film, '--at', '1.16,2.78,7.9,12.4,17.1', '--out', tmpDir('park-stills'), '--json'], { timeout: 150_000 });
    assert.equal(shot.code, 0, shot.stdout + shot.stderr);
    assert.deepEqual(shot.json.problems, []);
    assert.deepEqual(shot.json.log.filter((issue) => issue.level === 'error'), []);
    assert.deepEqual(shot.json.film.scenes.map((scene) => [scene.id, scene.state]),
      ['ball', 'pond', 'walk', 'print'].map((id) => [id, 'final']));
    assert.equal(shot.json.stills.length, 5);
  });

  it('draws two scenes at once in the middle of an entrance, in a still', { ...T, timeout: 180_000 }, async () => {
    const out = tmpDir('motion-entrances-stills');
    // 2.8 s: a third into Noon's 0.6 s fade over Dawn. 7.9 s: half way through Night's 0.8 s wipe over Dusk.
    const stills = await run.run(['stills', root, '--at', '2.8,7.9', '--out', out], { timeout: 150_000 });
    assert.equal(stills.code, 0, stills.stdout + stills.stderr);
    const pixels = async (file, points) => {
      const data = fs.readFileSync(path.join(out, file)).toString('base64');
      const probe = await browser.load('about:blank');
      try {
        return await probe.evaluate(`(async () => {
          const image = new Image();
          image.src = 'data:image/png;base64,${data}';
          await image.decode();
          const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
          const g = canvas.getContext('2d');
          g.drawImage(image, 0, 0);
          return ${JSON.stringify(points)}.map(([x, y]) => [...g.getImageData(x * image.width, y * image.height, 1, 1).data.slice(0, 3)]);
        })()`);
      } finally {
        await probe.close();
      }
    };
    const near = (rgb, hex) => [1, 3, 5].every((at, i) => Math.abs(rgb[i] - parseInt(hex.slice(at, at + 2), 16)) <= 6);
    // The fade: the sky is neither Dawn's nor Noon's, but between the two.
    const [[r, g, b]] = await pixels('t_2.800.png', [[0.95, 0.05]]);
    assert.ok(!near([r, g, b], '#2d3a4e') && !near([r, g, b], '#6fa3c7'), `fade sky ${r},${g},${b}`);
    assert.ok(r > 0x2d && r < 0x6f && b > 0x4e && b < 0xc7, `fade sky ${r},${g},${b}`);
    // The wipe: Night has reached the left of the stage, the right is still Dusk.
    const [left, right] = await pixels('t_7.900.png', [[0.05, 0.05], [0.95, 0.05]]);
    assert.ok(near(left, '#0d1520'), `wipe left ${left}`);
    assert.ok(near(right, '#c2674a'), `wipe right ${right}`);
  });

  it('draws the scene a scene comes on over at the still’s own scale', { ...T, timeout: 240_000 }, async () => {
    // 10.02 s: The end has only begun its iris, so the title on show is Night's, from the picture of Night's end.
    const sharpest = async (scale) => {
      const out = tmpDir(`motion-entrances-scale-${scale}`);
      const stills = await run.run(['stills', root, '--at', '10.02', '--scale', String(scale), '--out', out], { timeout: 150_000 });
      assert.equal(stills.code, 0, stills.stdout + stills.stderr);
      assert.doesNotMatch(stills.stdout + stills.stderr, /cuts in|smaller picture/);
      const data = fs.readFileSync(path.join(out, 't_10.020.png')).toString('base64');
      const probe = await browser.load('about:blank');
      try {
        // The largest step in brightness from one pixel to the next across the title: a picture drawn smaller and
        // stretched to the still spreads each edge over more pixels.
        return await probe.evaluate(`(async () => {
          const image = new Image();
          image.src = 'data:image/png;base64,${data}';
          await image.decode();
          const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
          const g = canvas.getContext('2d');
          g.drawImage(image, 0, 0);
          const [x0, y0] = [Math.round(image.width * 0.36), Math.round(image.height * 0.12)];
          const box = g.getImageData(x0, y0, Math.round(image.width * 0.28), Math.round(image.height * 0.18));
          const light = (i) => 0.299 * box.data[i] + 0.587 * box.data[i + 1] + 0.114 * box.data[i + 2];
          let most = 0;
          for (let y = 0; y < box.height; y++) for (let x = 0; x + 1 < box.width; x++) {
            const i = (y * box.width + x) * 4;
            most = Math.max(most, Math.abs(light(i + 4) - light(i)));
          }
          return { most, width: image.width };
        })()`);
      } finally {
        await probe.close();
      }
    };
    const one = await sharpest(1);
    const two = await sharpest(2);
    assert.equal(one.width, 640);
    assert.equal(two.width, 1280);
    assert.ok(one.most > 150, `the title's edge at scale 1: ${one.most}`);
    assert.ok(two.most > one.most * 0.8, `the title's edge at scale 2 (${two.most}) is as sharp as at scale 1 (${one.most})`);
  });

  it('plays from the first scene to the last', { ...T, timeout: 60_000 }, async () => {
    assert.ok(await page.waitFor(`${TITLE} === 'Dawn'`, 10_000), String(await page.evaluate(TITLE)));
    await page.evaluate(`document.querySelector('[data-video-transport] button[aria-label="Play"]')?.click()`);
    const seen = new Set();
    for (const title of ['Noon', 'Dusk', 'Night', 'The end']) {
      assert.ok(await page.waitFor(`${TITLE} === ${JSON.stringify(title)}`, 15_000), `${title}: ${await page.evaluate(TITLE)}`);
      seen.add(title);
    }
    assert.equal(seen.size, 4);
    assert.ok(!page.problems.some((problem) => /cuts in|not run/.test(problem)), page.problems.join('\n'));
  });

  it('exports a standalone HTML file that plays the film offline', { ...T, timeout: 60_000 }, async () => {
    await page.evaluate(`document.querySelector('[data-video-transport] button[aria-label="Pause"]')?.click()`);
    await page.evaluate(`document.querySelector('button[aria-label="Export"]').click()`);
    assert.ok(await page.waitFor(`(() => {
      const dialog = document.querySelector('[role="dialog"]');
      return dialog && !dialog.textContent.includes('Checking this browser');
    })()`, 10_000));
    await page.evaluate(`document.querySelector('[role="dialog"] button[aria-label="One HTML file that plays the animation offline"]').click()`);
    assert.ok(await page.waitFor(`document.querySelector('[role="dialog"] button[aria-label="One HTML file that plays the animation offline"][aria-pressed="true"]')`, 10_000));
    await page.evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.trim() === 'Export').click()`);
    assert.ok(await until(() => fs.existsSync(downloads) && fs.readdirSync(downloads).some((file) => file.endsWith('.html')), 20_000), 'an HTML file is saved');
    const file = path.join(downloads, fs.readdirSync(downloads).find((one) => one.endsWith('.html')));
    const html = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(html, /https?:\/\/(?!www\.w3\.org)[^"'\s)]+\.(js|css)\b/, 'no script or style is fetched from the network');
    const player = await browser.load(pathToFileURL(file).href, { ready: `typeof window.filmAudio === 'function' && !!document.querySelector('iframe')` });
    try {
      assert.ok(await player.waitFor(`${TITLE} === 'Dawn'`, 10_000));
      // The player's own button beside the frame.
      await player.evaluate(`[...document.querySelectorAll('button')].find((button) => button.textContent === 'Play')?.click()`);
      assert.ok(await player.waitFor(`${TITLE} === 'Noon'`, 15_000), String(await player.evaluate(TITLE)));
      assert.deepEqual(player.problems, []);
    } finally {
      await player.close();
    }
  });

  // The video is drawn frame by frame as stills are, each entrance over its picture at the video's own size.
  it('exports an MP4 whose frames show each entrance', { ...T, timeout: 300_000, skip: spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0 ? false : 'no ffmpeg' }, async (t) => {
    await page.evaluate(`document.querySelector('button[aria-label="Export"]').click()`);
    assert.ok(await page.waitFor(`(() => {
      const dialog = document.querySelector('[role="dialog"]');
      return dialog && !dialog.textContent.includes('Checking this browser');
    })()`, 10_000));
    const MP4 = `document.querySelector('[role="dialog"] button[aria-label="An MP4 video with its sound"]')`;
    if (!(await page.evaluate(`!!${MP4}`))) {
      await page.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      t.skip('this browser cannot make an MP4');
      return;
    }
    await page.evaluate(`${MP4}.click()`);
    assert.ok(await page.waitFor(`document.querySelector('[role="dialog"] button[aria-label="An MP4 video with its sound"][aria-pressed="true"]')`, 10_000));
    await page.evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.trim() === 'Export').click()`);
    assert.ok(await until(() => fs.existsSync(downloads) && fs.readdirSync(downloads).some((file) => file.endsWith('.mp4')), 240_000, 500), 'an MP4 file is saved');
    const file = path.join(downloads, fs.readdirSync(downloads).find((one) => one.endsWith('.mp4')));
    // A file still being written grows; wait until its size holds.
    let size = -1;
    await until(() => {
      const now = fs.statSync(file).size;
      const still = now > 0 && now === size;
      size = now;
      return still;
    }, 20_000, 1000);
    const SIDE = [64, 36];
    const frameAt = (seconds) => {
      const made = spawnSync('ffmpeg', ['-v', 'error', '-ss', String(seconds), '-i', file, '-frames:v', '1', '-vf', `scale=${SIDE[0]}:${SIDE[1]}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
      assert.equal(made.status, 0, String(made.stderr));
      return ([x, y]) => {
        const i = (Math.min(SIDE[1] - 1, Math.floor(y * SIDE[1])) * SIDE[0] + Math.min(SIDE[0] - 1, Math.floor(x * SIDE[0]))) * 3;
        return [made.stdout[i], made.stdout[i + 1], made.stdout[i + 2]];
      };
    };
    const near = (rgb, hex) => [1, 3, 5].every((at, i) => Math.abs(rgb[i] - parseInt(hex.slice(at, at + 2), 16)) <= 16);
    // The fade: Noon's sky over Dawn's, neither yet.
    const fade = frameAt(2.8)([0.95, 0.05]);
    assert.ok(!near(fade, '#2d3a4e') && !near(fade, '#6fa3c7') && fade[2] > 0x4e && fade[2] < 0xc7, `fade ${fade}`);
    // The push: Dusk comes in from the right, Noon goes out to the left.
    const push = frameAt(5.3);
    assert.ok(near(push([0.05, 0.05]), '#6fa3c7') && near(push([0.95, 0.05]), '#c2674a'), `push ${push([0.05, 0.05])} ${push([0.95, 0.05])}`);
    // The wipe: Night from the left over Dusk.
    const wipe = frameAt(7.9);
    assert.ok(near(wipe([0.05, 0.05]), '#0d1520') && near(wipe([0.95, 0.05]), '#c2674a'), `wipe ${wipe([0.05, 0.05])} ${wipe([0.95, 0.05])}`);
    // The iris: The end's sky in a circle in the middle, Night's round it.
    const iris = frameAt(10.5);
    assert.ok(near(iris([0.5, 0.45]), '#4a3b6b') && near(iris([0.02, 0.05]), '#0d1520'), `iris ${iris([0.5, 0.45])} ${iris([0.02, 0.05])}`);
  });

  it('says how far the sound has come when the frames are done before it', { ...T, timeout: 120_000 }, async (t) => {
    // The sound made slow: each stretch of its render waits 1.5 s, so the frames are drawn long before it is done.
    await page.evaluate(`(() => {
      const suspend = window.__suspend ??= OfflineAudioContext.prototype.suspend;
      OfflineAudioContext.prototype.suspend = function (at) {
        return suspend.call(this, at).then(() => new Promise((next) => setTimeout(next, 1500)));
      };
      return true;
    })()`);
    try {
      // The export dialog, not the toast (a dialog too) that says where an export went.
      const EXPORT = `[...document.querySelectorAll('[role="dialog"]')].find((dialog) => document.getElementById(dialog.getAttribute('aria-labelledby') ?? '')?.textContent === 'Export')`;
      // The export before this one may still be saving its file.
      assert.ok(await page.waitFor(`!${EXPORT}`, 20_000), 'no export running before this one');
      const before = fs.existsSync(downloads) ? fs.readdirSync(downloads).filter((file) => file.endsWith('.mp4')).length : 0;
      await page.evaluate(`document.querySelector('button[aria-label="Export"]').click()`);
      assert.ok(await page.waitFor(`(() => { const dialog = ${EXPORT}; return dialog && !dialog.textContent.includes('Checking this browser'); })()`, 10_000));
      const MP4 = `document.querySelector('[role="dialog"] button[aria-label="An MP4 video with its sound"]')`;
      if (!(await page.evaluate(`!!${MP4}`))) {
        await page.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
        t.skip('this browser cannot make an MP4');
        return;
      }
      await page.evaluate(`${MP4}.click()`);
      await page.evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.trim() === '15 fps')?.click()`);
      await page.evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.trim() === 'Export').click()`);
      const sound = [];
      const seen = [];
      const began = Date.now();
      for (;;) {
        const text = String(await page.evaluate(`${EXPORT}?.textContent ?? ''`));
        if (seen.at(-1) !== text.slice(0, 80)) seen.push(text.slice(0, 80));
        const said = /Rendering sound…\s*(\d+)%/.exec(text);
        if (said && sound.at(-1) !== Number(said[1])) sound.push(Number(said[1]));
        if (!text.includes('Rendering') && !text.includes('Starting') && !text.includes('Writing') && !text.includes('Saving') && Date.now() - began > 2000) break;
        assert.ok(Date.now() - began < 90_000, `the export did not end: ${text.slice(0, 200)}`);
        await new Promise((next) => setTimeout(next, 100));
      }
      const under = sound.filter((share) => share < 100);
      assert.ok(under.length >= 2, `the sound's progress moves while the file waits for it: ${sound}\n${seen.join('\n')}`);
      assert.ok(sound.every((share, i) => i === 0 || share > sound[i - 1]), `and only forward: ${sound}`);
      assert.ok(await page.waitFor(`!${EXPORT}`, 20_000), 'the dialog closes on the saved file');
      assert.ok(await until(() => fs.readdirSync(downloads).filter((file) => file.endsWith('.mp4')).length > before, 20_000, 500), 'an MP4 file is saved');
    } finally {
      await page.evaluate(`(() => { if (window.__suspend) OfflineAudioContext.prototype.suspend = window.__suspend; return true; })()`);
    }
  });
});

// Painted scenes: the FX backdrops of test-artifacts/motion/painted (a valley at sunrise, and a sea of cloud drawn by a
// fragment shader), live and playing, the same still twice, the flat stand-ins where WebGL is off, and an HTML export.
describe(`${TYPE} painted backdrops`, { skip: skip() || (browserSkip && 'no Chrome') }, () => {
  let run, root, url, browser, page, downloads;
  const shots = screenshots();
  const READY = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;
  const source = path.join(import.meta.dirname, '..', 'test-artifacts', 'motion', 'painted-src');
  const painted = (label) => `(() => { const c = document.querySelector('[data-film-backdrop][data-label="${label}"]'); return !!c && c.isConnected && c.width > 100 && c.height > 50; })()`;
  const playheadAt = async (on, seconds, length) => {
    const bar = await on.evaluate(`(() => { const r = document.querySelector('[role="slider"][aria-label="Playhead"]').getBoundingClientRect(); return { x: r.x + r.width * ${seconds / length}, y: r.y + r.height / 2 }; })()`);
    await on.click(bar.x, bar.y);
  };

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    const home = tmpDir('motion-painted-home');
    downloads = path.join(home, 'Downloads');
    run = cli(dir, { HOME: home, OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-painted-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    root = path.join(tmpDir('motion-painted-film'), 'film');
    const { url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--title', 'Painted balloon', '--json']);
    url = new URL('index.html', publicUrl).href;
    const scenes = { v: 1, prompt: '2', stage: 'final', width: 1920, height: 1080, fps: 30, background: '#f6e7d2', scenes: [
      { id: 'field', name: 'Field', dur: 6, desc: 'A balloon lifts off a valley field at sunrise.' },
      { id: 'clouds', name: 'Clouds', dur: 5, desc: 'The balloon drifts over a sea of cloud drawn by a shader.' },
    ] };
    const css = '#stage { --ground: #f6e7d2; --main: #22303c; --second: #3d5566; --accent: #e2763f; --grass: #6f8f55; --cloth: #c8553d; --cloud: #fbf6ef; --flame: #ffb347; }\n' +
      '.ground { position: absolute; inset: 0; overflow: hidden; }\n.copy { position: absolute; color: var(--main); }\n.caption { margin: 0; font: 600 76px/1.05 Georgia, serif; }';
    const writes = [
      { op: 'set', path: 'film/meta', data: { v: 1, title: 'Painted balloon', updatedAt: Date.now() } },
      { op: 'set', path: 'modules/scenes.json', data: { kind: 'json', text: JSON.stringify(scenes) } },
      { op: 'set', path: 'modules/base.css', data: { kind: 'css', text: css } },
      ...fs.readdirSync(source).filter((name) => name.endsWith('.js')).sort()
        .map((name) => ({ op: 'set', path: 'modules/' + name, data: { kind: 'js', text: fs.readFileSync(path.join(source, name), 'utf8') } })),
      { op: 'set', path: 'film/script', data: { code: 'window.CUT = kit.scenes();' } },
    ];
    const wrote = await run.run(['write-db', root, JSON.stringify(writes)]);
    assert.equal(wrote.code, 0, wrote.stdout + wrote.stderr);
    browser = await launch();
    page = await browser.load(url, { ready: READY });
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('paints the valley and its things on the backdrop, and keeps painting while it plays', T, async () => {
    assert.ok(await page.waitFor(painted('Valley at sunrise'), 20_000), 'the valley backdrop is painted');
    assert.ok(await page.waitFor(`document.querySelectorAll('[data-film-thing]:not([style*="display: none"])').length === 2`, 5_000), 'the windmill and the balloon each stand in for a row');
    await shots(page, 'painted-field.png');
    await page.evaluate(`document.querySelector('[data-video-transport] button[aria-label="Play"]').click()`);
    assert.ok(await page.waitFor(`Number(document.querySelector('[role="slider"][aria-label="Playhead"]')?.getAttribute('aria-valuenow')) > 1`, 10_000), 'it plays');
    await page.evaluate(`document.querySelector('[data-video-transport] button[aria-label="Pause"]')?.click()`);
    assert.ok(await page.waitFor(painted('Valley at sunrise'), 5_000));
    assert.deepEqual(page.problems.filter((p) => !p.includes('/favicon.ico')), []);
  });

  it('grades a still backdrop per frame and clears the grade on a seek', T, async () => {
    const folder = path.join(tmpDir('motion-grade'), 'film');
    const result = await run.json(['open', folder, '--type', TYPE, '--title', 'Tones', '--json']);
    const scenes = { v: 1, prompt: '2', stage: 'final', width: 640, height: 360, fps: 30, background: '#405060',
      scenes: [{ id: 'wash', name: 'Wash', dur: 6, controls: [
        { id: 'shine', label: 'Shine', min: 0, max: 1, value: 0, keys: [[0, 0], [5, 1]], ease: 'linear' },
      ] }] };
    const code = `kit.scene('wash', {
      init(kit) {
        this.bg = FX.backdrop(kit, { label: 'Wash', flat: '#123456' });
        this.paint = this.bg.paint(c => {
          c.fillStyle = '#b46428';
          c.fillRect(0, 0, 320, 360);
          c.fillStyle = kit.control('shine', 0) > 0.5 ? '#ffff00' : '#222222';
          c.fillRect(0, 180, 320, 180);
        }, { still: true });
        this.glow = this.bg.paint(c => {
          c.fillStyle = kit.controlSum('seconds', 1) > 2 ? '#00ff00' : '#333333';
          c.fillRect(320, 180, 320, 180);
        }, { still: true, blur: 6 });
      },
      render(t) {
        const i = Math.floor(t);
        this.bg.el.dataset.step = String(i);
        if (i === 1) this.bg.grade({ saturation: -1 });
        this.paint();
        this.glow();
        if (i === 2) this.bg.grade({ exposure: 1 });
        if (i === 3) this.bg.grade({ grain: 1 });
        if (i === 4) this.bg.el.style.background = '#602020';
        else this.bg.el.style.background = '#123456';
      }
    });`;
    const wrote = await run.run(['write-db', folder, JSON.stringify([
      { op: 'set', path: 'film/meta', data: { v: 1, title: 'Tones', updatedAt: Date.now() } },
      { op: 'set', path: 'modules/scenes.json', data: { kind: 'json', text: JSON.stringify(scenes) } },
      { op: 'set', path: 'modules/scene-wash.js', data: { kind: 'js', text: code } },
      { op: 'set', path: 'film/script', data: { code: 'window.CUT = kit.scenes();' } },
    ])]);
    assert.equal(wrote.code, 0, wrote.stdout + wrote.stderr);
    const tab = await browser.load(new URL('index.html', result.url).href, { ready: READY });
    try {
      const check = async (step, expression) => {
        await playheadAt(tab, step + 0.4, 6);
        const matches = `(() => {
          const c = document.querySelector('[data-film-backdrop][data-step="${step}"]');
          if (!c || c.width < 100) return false;
          const ctx = c.getContext('2d');
          const [r,g,b,a] = ctx.getImageData(10, 10, 1, 1).data;
          const [right] = ctx.getImageData(c.width - 10, 10, 1, 1).data;
          const [shine] = ctx.getImageData(c.width * 0.25, c.height * 0.75, 1, 1).data;
          const [,glow] = ctx.getImageData(c.width * 0.75, c.height * 0.75, 1, 1).data;
          return a === 255 && (${expression});
        })()`;
        assert.ok(await tab.waitFor(matches, 8_000), `step ${step} expected ${expression}. ${tab.problems.join(' ')}`);
      };
      await check(1, 'r === g && g === b');
      await check(2, 'r > 190 && g > 105 && b > 45');
      await check(3, 'new Set(ctx.getImageData(8, 8, 16, 16).data).size > 12');
      await check(4, 'r === 180 && g === 100 && b === 40 && right === 96');
      await check(0, 'r === 180 && g === 100 && b === 40 && right === 18 && shine < 60 && glow < 90');
      await check(5, 'shine > 230 && glow > 230');
      await check(0, 'shine < 60 && glow < 90');
      await check(1, 'r === g && g === b');
      assert.deepEqual(tab.problems.filter((p) => !p.includes('/favicon.ico')), []);
    } finally {
      await tab.close();
    }
  });

  it('runs the cloud sea’s shader step among its paints', T, async () => {
    await playheadAt(page, 8.25, 11);
    assert.ok(await page.waitFor(painted('Cloud sea'), 10_000), 'the cloud backdrop is painted');
    assert.ok(await page.waitFor(`typeof FX === 'object' && FX.flat === false && document.querySelector('.caption')?.textContent === 'Above the weather'`, 5_000));
    await shots(page, 'painted-clouds.png');
    assert.deepEqual(page.problems.filter((p) => !p.includes('/favicon.ico')), []);
  });

  it('draws the same still twice, byte for byte', { ...T, timeout: 180_000 }, async () => {
    const bytes = [];
    for (const n of [1, 2]) {
      const out = tmpDir('motion-painted-stills-' + n);
      const made = await run.run(['stills', root, '--at', '2.5,8.25', '--scale', '0.5', '--out', out]);
      assert.equal(made.code, 0, made.stdout + made.stderr);
      bytes.push(['t_2.500.png', 't_8.250.png'].map((name) => fs.readFileSync(path.join(out, name))));
    }
    assert.ok(bytes[0][0].equals(bytes[1][0]), 'the valley still is the same');
    assert.ok(bytes[0][1].equals(bytes[1][1]), 'the cloud still is the same');
  });

  it('paints the flat stand-ins without WebGL, and shows no name card', T, async () => {
    const flat = await launch({ args: ['--disable-gpu', '--disable-software-rasterizer'] });
    try {
      const plain = await flat.load(url, { ready: READY });
      assert.ok(await plain.waitFor(`typeof FX === 'object' && FX.flat === true`, 20_000), 'FX says it is flat');
      assert.ok(await plain.waitFor(painted('Valley at sunrise'), 20_000));
      await playheadAt(plain, 8.25, 11);
      assert.ok(await plain.waitFor(painted('Cloud sea'), 10_000), 'the cloud sea is painted without its shader');
      assert.ok(await plain.waitFor(`document.querySelector('.caption')?.textContent === 'Above the weather'`, 5_000), 'the scene, not its name card');
      await shots(plain, 'painted-clouds-flat.png');
      assert.deepEqual(plain.problems.filter((p) => !p.includes('/favicon.ico')), []);
    } finally {
      await flat.close();
    }
  });

  it('exports one HTML file that paints the backdrops offline', T, async () => {
    await page.evaluate(`document.querySelector('button[aria-label="Export"]').click()`);
    assert.ok(await page.waitFor(`(() => { const d = document.querySelector('[role="dialog"]'); return d && !d.textContent.includes('Checking this browser'); })()`, 10_000));
    await page.evaluate(`document.querySelector('[role="dialog"] button[aria-label="One HTML file that plays the animation offline"]').click()`);
    assert.ok(await page.waitFor(`document.querySelector('[role="dialog"] button[aria-label="One HTML file that plays the animation offline"][aria-pressed="true"]')`, 10_000));
    await page.evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.trim() === 'Export').click()`);
    const file = path.join(downloads, 'Painted balloon.html');
    assert.ok(await until(() => fs.existsSync(file), 30_000), 'the HTML file is saved');
    const player = await browser.load(pathToFileURL(file).href, { ready: `!!document.querySelector('iframe')` });
    try {
      assert.ok(await player.waitFor(painted('Valley at sunrise'), 20_000), 'the exported player paints the backdrop');
      await shots(player, 'painted-export.png');
      assert.deepEqual(player.problems, []);
    } finally {
      await player.close();
    }
  });
});

// The band: a current-format film's tracks play their own instruments in the editor, and the band's chains do what the
// score asks of them (a tape stop halts a track and the next note comes back, a filter move darkens it, the kick pumps
// the others), the same every render. The chains are rendered offline from the audio package itself.
describe(`${TYPE} band`, { skip: skip() || (browserSkip && 'no Chrome') }, () => {
  let run, root, browser, page, lab;
  const fixture = path.join(repoRoot, 'test-artifacts', 'motion', 'entrances', 'db');
  const PLAYING = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;
  const RENDER = `async (data, seconds) => {
    const { playScore, identityTimeline, createMasterBus, setNormalization, createScoreSession, scheduleSound } = window.audio;
    const rate = 48000;
    const context = new OfflineAudioContext(2, Math.round(rate * seconds), rate);
    const played = playScore(data, identityTimeline(seconds));
    const master = createMasterBus(context);
    setNormalization(master, 1);
    const session = createScoreSession(master, { master: played.master, speech: null, duration: played.duration, origin: 0, rate: 1, band: played.band ?? null });
    for (const heard of played.sounds) scheduleSound(session.bus, heard.patch, heard.sound, session.contextTime(heard.at));
    const buffer = await context.startRendering();
    return [buffer.getChannelData(0), buffer.getChannelData(1)];
  }`;
  // Measures over a stretch of a render: its level, how bright it is (the level of its slope over its level), and its
  // level after another render is taken from it.
  const MEASURE = `(channels, from, to, other) => {
    const [a, b] = [Math.round(from * 48000), Math.round(to * 48000)];
    let sum = 0, slope = 0;
    for (const channel of channels) {
      for (let i = a; i < b; i++) {
        const value = other ? channel[i] - other[channels.indexOf(channel)][i] : channel[i];
        sum += value * value;
        if (i > a) { const before = other ? channel[i - 1] - other[channels.indexOf(channel)][i - 1] : channel[i - 1]; slope += (value - before) ** 2; }
      }
    }
    const n = (b - a) * channels.length;
    return { rms: Math.sqrt(sum / n), bright: Math.sqrt(slope / Math.max(sum, 1e-20)) };
  }`;
  const note = (t, track, patch, more = {}) => ({ t, dur: 0.5, kind: 'note', patch, track, midi: 60, vel: 100, ...more });
  const score = (events, master = {}) => ({ events, master: { gain: -6, fadeOut: 0, ...master }, tempo: { bpm: 120, t0: 0 } });

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    run = cli(dir, { HOME: tmpDir('motion-band-home'), OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-band-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    root = path.join(tmpDir('motion-band-film'), 'film');
    fs.cpSync(fixture, path.join(root, 'db'), { recursive: true });
    const { url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--json']);
    browser = await launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
    page = await browser.load(new URL('index.html', publicUrl).href, { ready: PLAYING });
    const { build } = await import('esbuild');
    const bundled = await build({
      stdin: { contents: `export * from './packages/motion-audio/src/index.ts';`, resolveDir: repoRoot, loader: 'ts' },
      bundle: true,
      format: 'iife',
      globalName: 'audio',
      // A page from about:blank has no module URL of its own to resolve files against; nothing here fetches one.
      define: { 'import.meta.url': '"file:///audio/"' },
      write: false,
      logLevel: 'error',
    });
    lab = await browser.load('about:blank');
    await lab.evaluate(bundled.outputFiles[0].text + `; window.render = ${RENDER}; window.measure = ${MEASURE}; true`);
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('plays each track’s notes from samples of their own instruments', { ...T, timeout: 60_000 }, async () => {
    await page.evaluate(`(() => {
      window.__band = [];
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        const buffer = this.buffer;
        let peak = 0;
        if (buffer) for (let c = 0; c < buffer.numberOfChannels; c++) for (const v of buffer.getChannelData(c)) peak = Math.max(peak, Math.abs(v));
        window.__band.push({ seconds: buffer ? buffer.duration : 0, peak });
        return start.apply(this, args);
      };
    })()`);
    await page.evaluate(`document.querySelector('[data-video-transport] button[aria-label="Unmute"]')?.click()`);
    await page.evaluate(`document.querySelector('[data-video-transport] button[aria-label="Play"]')?.click()`);
    // Dawn: three strings on the pad, then the rhodes; Noon: two flute notes, a punch and a smack.
    assert.ok(
      await page.waitFor(`window.__band.filter((one) => one.peak > 0.05 && one.seconds > 0.2).length >= 7`, 20_000),
      JSON.stringify(await page.evaluate(`window.__band`)),
    );
    assert.ok(!page.problems.some((problem) => /error|NaN/i.test(problem)), page.problems.join('\n'));
    await page.evaluate(`document.querySelector('[data-video-transport] button[aria-label="Pause"]')?.click()`);
  });

  it('halts a track at a tape stop and plays its next note whole', T, async () => {
    const level = await lab.evaluate(`(async () => {
      const out = await render(${JSON.stringify(score([note(0, 'bass', 'synbass', { dur: 3, midi: 45 }), note(1, 'bass', 'stop', { dur: 0.4 }), note(2, 'bass', 'synbass', { dur: 1, midi: 45 })]))}, 3.5);
      return [measure(out, 0.4, 0.9).rms, measure(out, 1.5, 1.95).rms, measure(out, 2.2, 2.7).rms];
    })()`);
    const [before, stopped, next] = level;
    assert.ok(before > 0.01, `before the stop: ${level}`);
    assert.ok(stopped < before / 300, `after the stop: ${level}`);
    assert.ok(next > before / 3, `the next note: ${level}`);
  });

  it('darkens a track under a filter move', T, async () => {
    const [open, shut] = await lab.evaluate(`(async () => {
      const chord = [48, 55, 60, 64].map((midi) => (${JSON.stringify(note(0, 'keys', 'saw', { dur: 4 }))} && { ...${JSON.stringify(note(0, 'keys', 'saw', { dur: 4 }))}, midi }));
      const open = await render({ ...${JSON.stringify(score([]))}, events: chord }, 4);
      const shut = await render({ ...${JSON.stringify(score([]))}, events: [...chord, ${JSON.stringify(note(1, 'keys', 'filter', { vel: 10, dur: 0.2 }))}] }, 4);
      return [measure(open, 2.5, 3.5), measure(shut, 2.5, 3.5)];
    })()`);
    assert.ok(shut.bright < open.bright / 3, `brightness ${open.bright} → ${shut.bright}`);
    assert.ok(shut.rms > 0.0005, `still heard: ${shut.rms}`);
  });

  it('pumps the other tracks at each kick when the master asks', T, async () => {
    const events = [note(0, 'pad', 'strings', { dur: 4, midi: 57 }), note(0, 'pad', 'strings', { dur: 4, midi: 64 }), ...[1, 2, 3].map((t) => note(t, 'drums', 'kick', { midi: 0, vel: 120 }))];
    const [still, after] = await lab.evaluate(`(async () => {
      const off = await render(${JSON.stringify(score(events))}, 4);
      const on = await render(${JSON.stringify(score(events, { pump: 9 }))}, 4);
      return [measure(on, 0.3, 0.95, off).rms, measure(on, 1, 1.25, off).rms];
    })()`);
    assert.ok(after > 0.002, `the pump: ${after}`);
    assert.ok(still < after / 20, `before the first kick: ${still} vs ${after}`);
  });

  it('renders the same band twice to the same sound', T, async () => {
    const events = [note(0, 'keys', 'piano', { dur: 1 }), note(0.5, 'drums', 'snare', { midi: 0 }), note(0, 'fx', 'whoosh', { midi: 0, dur: 1 }), note(0, 'air', 'rain', { midi: 0, dur: 3 }), note(0.2, 'lead', 'brass', { params: { bend: -200 } })];
    const difference = await lab.evaluate(`(async () => {
      const data = ${JSON.stringify(score(events, { pump: 4 }))};
      const [first, second] = [await render(data, 3), await render(data, 3)];
      let most = 0, peak = 0;
      for (let c = 0; c < 2; c++) for (let i = 0; i < first[c].length; i++) { most = Math.max(most, Math.abs(first[c][i] - second[c][i])); peak = Math.max(peak, Math.abs(first[c][i])); }
      return { most, peak };
    })()`);
    assert.ok(difference.peak > 0.05, JSON.stringify(difference));
    // Within a step of 16-bit sound: the browser's own compressor is all that may differ.
    assert.ok(difference.most <= 1 / 32768, JSON.stringify(difference));
  });

  // A film's sound as an export renders it: a 30 s score with a line said over it, under a loudness target. Each call
  // makes a score of its own (`key` changes a note), so no gain kept from another render is used.
  const FILM_SOUND = `(key) => {
    const { playScore, identityTimeline } = window.audio;
    const seconds = 30;
    const events = [];
    for (let t = 0; t < seconds; t += 0.5) events.push({ t, dur: 0.4, kind: 'note', patch: 'piano', track: 'keys', midi: 60 + ((t * 2 + key) % 12), vel: 90 });
    const score = playScore({ events, master: { gain: -6, fadeOut: 0, loudness: -16 }, tempo: { bpm: 120, t0: 0 } }, identityTimeline(seconds));
    const line = new AudioBuffer({ numberOfChannels: 1, length: 48000, sampleRate: 48000 });
    const samples = line.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = 0.3 * Math.sin(i / 20);
    return { score, speech: { clips: [{ at: 2, buffer: line }], gain: 1, duck: [] }, footage: null };
  }`;
  // Counts the offline renders begun from here on, in window.__renders.
  const COUNT_RENDERS = `(() => {
    const Base = window.__OfflineBase ??= OfflineAudioContext;
    window.__renders = 0;
    window.OfflineAudioContext = class extends Base {
      constructor(...args) {
        super(...args);
        window.__renders++;
      }
    };
    return true;
  })()`;

  it('renders a film’s sound saying how far it has come, the score measured first', { ...T, timeout: 60_000 }, async () => {
    const result = await lab.evaluate(`(async () => {
      ${COUNT_RENDERS};
      const told = [];
      const render = await window.audio.renderFilmAudio((${FILM_SOUND})(1), { onProgress: (fraction) => told.push(fraction) });
      return { told, renders: window.__renders, seconds: render.buffer.duration };
    })()`);
    const { told } = result;
    assert.equal(result.renders, 2, 'the score alone, then the film');
    assert.ok(Math.abs(result.seconds - 30) < 0.01, JSON.stringify(result.seconds));
    assert.ok(told.length >= 20, `told at every stretch's stop: ${told.length}`);
    assert.ok(told.every((fraction, i) => i === 0 || fraction >= told[i - 1]), `never back: ${told}`);
    assert.equal(told[0], 0);
    assert.equal(told.at(-1), 1);
    assert.ok(told.some((fraction) => fraction > 0.1 && fraction < 0.45), `the measure's half: ${told}`);
    assert.ok(told.some((fraction) => fraction > 0.55 && fraction < 0.9), `the film's half: ${told}`);
  });

  it('stops rendering a film’s sound at once when it is cancelled', { ...T, timeout: 60_000 }, async () => {
    const result = await lab.evaluate(`(async () => {
      const sound = (${FILM_SOUND})(2);
      // Measured first: the render is then the film's one pass, the one a cancel stops.
      await window.audio.measureScoreGain(sound.score);
      ${COUNT_RENDERS};
      const controller = new AbortController();
      let cancelledAt = 0;
      const rendering = window.audio.renderFilmAudio(sound, {
        signal: controller.signal,
        onProgress: (fraction) => {
          if (fraction > 0.2 && cancelledAt === 0) {
            cancelledAt = performance.now();
            controller.abort();
          }
        },
      });
      const outcome = await rendering.then(() => 'made', (error) => error.name);
      return { outcome, stoppedAfter: performance.now() - cancelledAt, renders: window.__renders };
    })()`);
    assert.equal(result.outcome, 'AbortError');
    assert.equal(result.renders, 1, 'the film’s one pass, no measure');
    // Without the cancel the pass runs on for the rest of the film's 30 s of sound, seconds more.
    assert.ok(result.stoppedAfter < 1000, `stopped ${Math.round(result.stoppedAfter)} ms after the cancel`);
  });

  it('measures a score once when the export asks while the player is measuring it', { ...T, timeout: 60_000 }, async () => {
    const result = await lab.evaluate(`(async () => {
      const sound = (${FILM_SOUND})(3);
      ${COUNT_RENDERS};
      const told = [];
      // The player measures the score of a film as it loads it; the export asks for the film's sound meanwhile.
      const measuring = window.audio.measureScoreGain(sound.score);
      const render = await window.audio.renderFilmAudio(sound, { onProgress: (fraction) => told.push(fraction) });
      return { renders: window.__renders, measured: await measuring, gain: render.gain, half: told.filter((fraction) => fraction > 0 && fraction < 0.5).length };
    })()`);
    assert.equal(result.renders, 2, 'one measure, shared, then the film');
    assert.equal(result.gain, result.measured, 'the film takes the gain the player measured');
    assert.ok(result.half > 0, 'the shared measure is told as the first half');
  });

  it('prints the band\'s levels for each scene in stills, as lines and in --json', { ...T, timeout: 180_000 }, async () => {
    const out = tmpDir('motion-band-stills');
    const stills = await run.run(['stills', root, '--at', '1', '--out', out], { timeout: 150_000 });
    assert.equal(stills.code, 0, stills.stdout + stills.stderr);
    const lines = stills.stdout.split('\n').filter((line) => line.startsWith('levels '));
    assert.deepEqual(lines.map((line) => line.split(' ')[1]), ['dawn', 'noon', 'dusk', 'night', 'end'], stills.stdout);
    for (const line of lines) assert.match(line, /^levels \w+ [\d.]+-[\d.]+s: all [+-]?\d+ dB; \w+ [+-]?\d+ \(loudest [+-]?\d+\)/, line);
    // Noon is where the drums play: they are heard there and nowhere else.
    assert.match(lines[1], / drums -?\d+ \(loudest/);
    for (const line of [lines[0], lines[2], lines[3], lines[4]]) assert.doesNotMatch(line, /drums/);
    const json = await run.run(['stills', root, '--at', '1', '--out', out, '--json'], { timeout: 150_000 });
    assert.equal(json.code, 0, json.stdout + json.stderr);
    assert.deepEqual(json.json.levels.map((scene) => [scene.scene, scene.at, scene.dur]), [['dawn', 0, 2.5], ['noon', 2.5, 2.5], ['dusk', 5, 2.5], ['night', 7.5, 2.5], ['end', 10, 2.5]]);
    assert.equal(json.json.levels[1].tracks.drums.length, 2);
    assert.equal(json.json.stills[0].file, path.join(out, 't_1.000.png'));
  });
});

// Tuned scene effects are discovered by the stage. Keys on another scene remain reachable from the timeline.
describe(`${TYPE} scene controls`, { skip: skip() || (browserSkip && 'no Chrome') }, () => {
  let run, root, browser, page;
  const marks = '[data-timeline-lane="keyframes"] button[data-key-id]';
  const first = `document.querySelector('[data-key-id="side-a/rpm/0"]')`;
  const arm = `document.querySelector('[data-key-id="side-b/tilt/0"]')`;
  const undo = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
  const value = () => {
    const doc = 'modules/tuned.json';
    if (!fs.existsSync(docPath(root, doc))) return null;
    const text = readDoc(root, doc)?.text;
    return text ? JSON.parse(text).values.find((row) => row.scene === 'side-a' && row.id === 'rpm') : null;
  };

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    run = cli(dir, { HOME: tmpDir('motion-knobs-home'), OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-knobs-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    root = path.join(tmpDir('motion-knobs-film'), 'film');
    fs.cpSync(path.join(repoRoot, 'test-artifacts', 'motion', 'turntable', 'db'), path.join(root, 'db'), { recursive: true });
    const { url } = await run.json(['open', root, '--type', TYPE, '--json']);
    browser = await launch();
    page = await browser.load(new URL('index.html', url).href, { ready: `document.querySelector('[data-play-row] button')` });
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
    await page.evaluate(`if (!document.querySelector('[data-video-panel]')) document.querySelector('button[aria-label="Properties"]').click()`);
    const tweaks = `[...document.querySelectorAll('[data-video-panel] [role="tab"]')].find((button) => button.textContent.trim() === 'Tweaks')`;
    assert.ok(await page.waitFor(tweaks, 10_000));
    await page.evaluate(`${tweaks}.click()`);
    assert.ok(await page.waitFor(arm, 15_000));
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('offers effects the scene draws, with no unedited values to apply to other scenes', T, async () => {
    assert.ok(await page.waitFor(`document.querySelector('[data-control="_ease"]')`));
    assert.equal(await page.evaluate(`[...document.querySelectorAll('[data-control^="_"]')].map((n) => n.dataset.control).sort().join()`), '_ease,_push,_shake');
    assert.equal(await page.evaluate(`document.querySelector('[data-scene-controls]').innerText.includes('Use in every scene')`), false);
    assert.equal(await page.evaluate(`document.querySelectorAll('${marks}').length`), 3);
  });

  it('navigates across scenes, nudges a key, then undoes the nudge and the new key separately', T, async () => {
    await page.evaluate(`document.querySelector('button[aria-label="Add keyframe, Speed"]').click()`);
    assert.ok(await page.waitFor(first, 10_000));
    assert.ok(await until(() => value()?.keys?.v[0]?.[1] === 45, 10_000));
    assert.equal(await page.evaluate(`document.querySelectorAll('${marks}[tabindex="0"]').length`), 1);
    await page.evaluate(`${first}.focus()`);
    await page.press('ArrowRight');
    assert.ok(await page.waitFor(`document.activeElement === ${arm}`));
    await page.press('ArrowLeft');
    assert.ok(await page.waitFor(`document.activeElement === ${first}`));
    await page.press('ArrowRight', { shift: true });
    assert.ok(await until(() => value()?.keys?.v[0]?.[0] === 0.1, 10_000));
    await page.press('z', undo);
    assert.ok(await until(() => value()?.keys?.v[0]?.[0] === 0, 10_000));
    await page.press('z', undo);
    assert.ok(await until(() => !value(), 10_000));
    assert.ok(await page.waitFor(`document.querySelectorAll('${marks}').length === 3`));
  });
});

// The timeline in film mode: the ruler and filmstrip, zoom, the transition row writing what the entrance was and is
// to recut.json, hiding a scene and bringing it back, and (with ffmpeg) moving and deleting video scenes, each one
// undo step.
describe(`${TYPE} timeline`, { skip: skip() || (browserSkip && 'no Chrome') }, () => {
  let run, root, url, browser, page;
  const fixture = path.join(repoRoot, 'test-artifacts', 'motion', 'entrances', 'db');
  const READY = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;
  const UNDO = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
  const recut = () => (fs.existsSync(docPath(root, 'modules/recut.json')) ? JSON.parse(readDoc(root, 'modules/recut.json').text) : null);
  const recutScenes = () => recut()?.scenes ?? [];
  const blur = () => page.evaluate(`document.activeElement?.blur?.()`);
  const shot = screenshots();

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    run = cli(dir, { HOME: tmpDir('motion-rows-home'), OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-rows-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    root = path.join(tmpDir('motion-rows-film'), 'film');
    fs.cpSync(fixture, path.join(root, 'db'), { recursive: true });
    const { url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--json']);
    url = new URL('index.html', publicUrl).href;
    browser = await launch();
    page = await browser.load(url, { ready: READY });
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
    assert.ok(await page.waitFor(`document.querySelectorAll('[data-transition]').length === 4`, 20_000), 'the transition row has the four entrances');
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('keeps cut, zoom and editing controls available with just scene names', { ...T, skip: browserSkip }, async () => {
    const layout = JSON.parse(await page.evaluate(`JSON.stringify({
      tools: [...document.querySelectorAll('[data-edit-tools] button[aria-label]')].map((b) => b.getAttribute('aria-label')),
      row: [...document.querySelectorAll('[data-play-row] button[aria-label]')].map((b) => b.getAttribute('aria-label')),
      ruler: Boolean(document.querySelector('[data-timeline-ruler]')),
      strips: document.querySelectorAll('[data-filmstrip]').length,
      bars: [...document.querySelectorAll('[data-video-transport]')].map((bar) => bar.getAttribute('aria-label')),
    })`));
    assert.deepEqual(layout.tools, ['Media', 'Add title', 'Add shape', 'Split at playhead', 'Delete scene']);
    assert.deepEqual(layout.row.slice(0, 3), ['Previous cut', 'Play', 'Next cut']);
    assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('[data-edit-tools-place] [data-timeline-zoom] button')].map(b => b.getAttribute('aria-label'))`), ['Zoom out', 'Zoom in']);
    assert.equal(layout.ruler, false);
    assert.equal(layout.strips, 0);
    assert.equal(await page.evaluate(`document.querySelectorAll('[data-scene-button]').length`), 5);
    assert.deepEqual(layout.bars, ['Playback', 'Actions']);
  });

  it('zooms the timeline in to half again its width and back to the whole film', { ...T, skip: browserSkip }, async () => {
    const ROWS = `document.querySelector('[data-timeline-rows]')`;
    const ratio = `${ROWS}.getBoundingClientRect().width / document.querySelector('[data-timeline-window]').getBoundingClientRect().width`;
    assert.equal(await page.evaluate(`${ROWS}.style.width`), '100%');
    await page.evaluate(`document.querySelector('button[aria-label="Zoom in"]').click()`);
    assert.ok(await page.waitFor(`${ROWS}.style.width === '150%'`, 5_000));
    assert.ok(Math.abs((await page.evaluate(ratio)) - 1.5) < 0.01);
    await page.evaluate(`document.querySelector('button[aria-label="Zoom out"]').click()`);
    assert.ok(await page.waitFor(`${ROWS}.style.width === '100%'`, 5_000));
    assert.equal(await page.evaluate(`document.querySelector('button[aria-label="Zoom out"]').getAttribute('aria-disabled')`), 'true');
  });

  it('keeps trackpad pinches on the timeline over its zoom buttons, rows and overview', T, async () => {
    const zoom = () => page.evaluate(`parseFloat(document.querySelector('[data-timeline-rows]').style.width) / 100`);
    const control = `document.querySelector('[data-timeline-zoom] button')`;
    const rows = `document.querySelector('[data-timeline-window]')`;
    const bar = `document.querySelector('[data-timeline-overview]')`;
    for (const target of [control, rows]) {
      await pinchOver(page, target);
      assert.equal(await page.evaluate('visualViewport.scale'), 1, `page zoomed over ${target}`);
      // A timeline pinch zooms 0.012 per pixel, at 100 pixels per natural log of the scale.
      assert.ok(await until(async () => Math.abs(await zoom() - 1.2 ** 1.2) < 0.005), `timeline zoom over ${target}: ${await zoom()}`);
      const before = await zoom();
      const { x, y } = await middleOf(page, bar);
      assert.ok(await safariPinch(page, x, y, { to: 1.1, wheel: true }), 'Safari pinch escaped the overview');
      assert.ok(Math.abs(await zoom() / before - 1.1) < 0.005, 'the accompanying wheel zoomed twice');
      await clickOn(page, control);
      assert.ok(await until(async () => (await zoom()) === 1));
    }
  });

  // 2026-12-02: zoomed in, a bar over the timeline shows the whole film with the part in view; its keys move that part.
  it('shows the whole film over the zoomed timeline, and moves the part in view from it', { ...T, skip: browserSkip }, async () => {
    const BAR = `document.querySelector('[data-timeline-overview]')`;
    const WINDOW = `document.querySelector('[data-overview-window]')`;
    const ROWS = `document.querySelector('[data-timeline-rows]')`;
    const WIN = `document.querySelector('[data-timeline-window]')`;
    assert.equal(await page.evaluate(`Boolean(${BAR})`), false, 'not while the whole film shows');
    await page.evaluate(`document.querySelector('button[aria-label="Zoom in"]').click()`);
    await page.evaluate(`document.querySelector('button[aria-label="Zoom in"]').click()`);
    assert.ok(await page.waitFor(`${BAR} && ${WINDOW}?.getAttribute('aria-label') === 'Part in view'`, 5_000), 'the bar shows once zoomed in');
    const before = JSON.parse(await page.evaluate(`JSON.stringify({ now: Number(${WINDOW}.getAttribute('aria-valuenow')), max: Number(${WINDOW}.getAttribute('aria-valuemax')), share: ${WINDOW}.getBoundingClientRect().width / ${BAR}.getBoundingClientRect().width, zoom: ${ROWS}.getBoundingClientRect().width / ${WIN}.getBoundingClientRect().width })`));
    assert.equal(before.now, 0);
    assert.ok(before.max > 0);
    assert.ok(Math.abs(before.share - 1 / before.zoom) < 0.02, JSON.stringify(before));
    await page.evaluate(`${WINDOW}.focus()`);
    await page.press('End');
    assert.ok(await page.waitFor(`Number(${WINDOW}?.getAttribute('aria-valuenow')) === ${before.max}`, 5_000), 'End shows the end of the film');
    const scrolled = await page.evaluate(`Math.round(${ROWS}.getBoundingClientRect().right - ${WIN}.getBoundingClientRect().right)`);
    assert.ok(Math.abs(scrolled) <= 1, `the rows end at the window's edge (${scrolled})`);
    await shot(page, 'timeline-overview.png');
    await page.press('Home');
    assert.ok(await page.waitFor(`Number(${WINDOW}?.getAttribute('aria-valuenow')) === 0`, 5_000), 'Home goes back to the start');
    await blur();
    for (let i = 0; i < 6 && (await page.evaluate(`document.querySelector('button[aria-label="Zoom out"]').getAttribute('aria-disabled')`)) !== 'true'; i++) {
      await page.evaluate(`document.querySelector('button[aria-label="Zoom out"]').click()`);
    }
    assert.ok(await until(async () => !(await page.evaluate(`Boolean(${BAR})`)), 5_000), 'the bar goes once the whole film shows again');
  });

  it('changes an entrance from the transition row, keeping what it was, and undoes it', { ...T, skip: browserSkip }, async () => {
    const NOON = `document.querySelector('[data-transition][aria-label^="Noon "]')`;
    assert.equal(await page.evaluate(`${NOON}.getAttribute('aria-label')`), 'Noon fades in over 0.6 seconds');
    await page.evaluate(`${NOON}.click()`);
    const WIPE = `[...document.querySelectorAll('[role="menuitemcheckbox"]')].find((item) => item.textContent.startsWith('Wipe'))`;
    assert.ok(await page.waitFor(WIPE, 5_000), 'the row offers the kinds');
    await page.evaluate(`${WIPE}.click()`);
    assert.ok(await until(() => recutScenes().length === 1, 10_000), 'recut.json is written');
    assert.deepEqual(recutScenes(), [{ id: 'noon', enter: { was: 'fade', v: 'wipe' } }]);
    assert.ok(await page.waitFor(`${NOON}?.getAttribute('aria-label') === 'Noon wipes in over 0.6 seconds'`, 20_000), 'the stage plays the pick');

    await blur();
    await page.press('z', UNDO);
    assert.ok(await until(() => recutScenes().length === 0, 10_000), 'undo takes the pick away');
    assert.ok(await page.waitFor(`${NOON}?.getAttribute('aria-label') === 'Noon fades in over 0.6 seconds'`, 20_000));
  });

  it('hides a scene from the properties panel, and the note’s Undo brings it back', { ...T, skip: browserSkip }, async () => {
    const NEXT = `document.querySelector('[data-play-row] button[aria-label="Next cut"]')`;
    await page.evaluate(`${NEXT}.click()`);
    await page.evaluate(`${NEXT}.click()`);
    assert.ok(await page.waitFor(`Number(document.querySelector('[role="slider"][aria-label="Playhead"]')?.getAttribute('aria-valuenow')) === 5`, 5_000), 'Next cut goes to the third scene');
    if (!(await page.evaluate(`Boolean(document.querySelector('[data-video-panel]'))`))) await page.evaluate(`document.querySelector('button[aria-label="Properties"]').click()`);
    const HIDE = `[...document.querySelectorAll('[data-video-panel] button')].find((b) => b.textContent.trim() === 'Hide scene')`;
    assert.ok(await page.waitFor(HIDE, 10_000), 'the scene can be hidden');
    await page.evaluate(`${HIDE}.click()`);
    assert.ok(await until(() => recutScenes().some((entry) => entry.gone !== undefined), 10_000), 'recut.json hides the scene');
    assert.deepEqual(recutScenes(), [{ id: 'dusk', gone: { was: 2.5 } }]);
    assert.ok(await page.waitFor(`document.querySelectorAll('[aria-label="Scenes"] > [role="listitem"]').length === 4`, 20_000), 'four scenes play');
    assert.ok(await page.waitFor(`document.querySelector('[data-toolbar-note]')?.textContent.startsWith('Dusk hidden')`, 5_000));
    assert.ok(await page.evaluate(`Boolean(document.querySelector('[data-hidden-mark="dusk"][aria-label="Show Dusk"]'))`), 'the timeline marks where it was');
    assert.ok(await page.evaluate(`Boolean(document.querySelector('[data-hidden-scenes] button[aria-label="Show Dusk"]'))`), 'the panel lists it');

    await page.evaluate(`[...document.querySelectorAll('[data-toolbar-note] button')].find((b) => b.textContent === 'Undo').click()`);
    assert.ok(await until(() => recutScenes().length === 0, 10_000), 'undo shows it again');
    assert.ok(await page.waitFor(`document.querySelectorAll('[aria-label="Scenes"] > [role="listitem"]').length === 5`, 20_000));
  });

  // The playhead `seconds` into the 12.5 s film, by a click on its bar; the panel open on the scene there.
  const playheadAt = async (seconds) => {
    const PLAYHEAD = `document.querySelector('[role="slider"][aria-label="Playhead"]')`;
    const bar = await page.evaluate(`(() => { const r = ${PLAYHEAD}.getBoundingClientRect(); return { x: r.x + r.width * ${seconds / 12.5}, y: r.y + r.height / 2 }; })()`);
    await page.click(bar.x, bar.y);
    // The slider gives whole seconds.
    assert.ok(await page.waitFor(`Number(${PLAYHEAD}?.getAttribute('aria-valuenow')) === ${Math.floor(seconds)}`, 5_000), 'the playhead is where it was put');
    if (!(await page.evaluate(`Boolean(document.querySelector('[data-video-panel]'))`))) await page.evaluate(`document.querySelector('button[aria-label="Properties"]').click()`);
  };
  const typeInto = async (field, text) => {
    assert.ok(await page.waitFor(`document.querySelector('${field}')`, 10_000), `${field} is there`);
    await page.evaluate(`(() => { const f = document.querySelector('${field}'); f.focus(); f.select(); })()`);
    await page.cdp('Input.insertText', { text });
    await page.press('Enter');
  };
  const SCENES = `document.querySelectorAll('[aria-label="Scenes"] > [role="listitem"]').length`;

  // 2026-12-02: a set length comes off again with Reset, and the record is gone.
  it('resets a length set in the properties panel', { ...T, skip: browserSkip }, async () => {
    await playheadAt(6.25);
    await typeInto('[data-video-panel] input[aria-label="Length"]', '3');
    assert.ok(await until(() => recutScenes().length === 1, 10_000), 'recut.json is written');
    assert.deepEqual(recutScenes(), [{ id: 'dusk', dur: { was: 2.5, v: 3 } }]);
    const RESET = `document.querySelector('[data-video-panel] button[aria-label="Reset length"]')`;
    assert.ok(await page.waitFor(RESET, 20_000), 'the length has a Reset');
    await page.evaluate(`${RESET}.click()`);
    assert.ok(await until(() => recutScenes().length === 0, 10_000), 'Reset takes it back');
    assert.ok(await page.waitFor(`!${RESET}`, 20_000));
    await blur();
  });

  // 2026-12-02: drawn scenes trim and split through recut.json; parts cut from one scene join again from its menu.
  it('trims a drawn scene from the properties panel, splits it at the playhead, joins the parts, and undoes each', { ...T, skip: browserSkip }, async () => {
    await playheadAt(6.25);
    await typeInto('[data-video-panel] input[aria-label="Start"]', '0.5');
    assert.ok(await until(() => recutScenes().length === 1, 10_000), 'recut.json trims the scene');
    assert.deepEqual(recutScenes(), [{ id: 'dusk', trim: { was: 2.5, from: 0.5, to: 2.5 } }]);
    assert.ok(await page.waitFor(`document.querySelector('[data-video-panel] input[aria-label="Length"]')?.value === '2'`, 20_000), 'the scene plays 2 seconds');
    await blur();
    await page.press('z', UNDO);
    assert.ok(await until(() => recutScenes().length === 0, 10_000), 'undo takes the trim back');
    assert.ok(await page.waitFor(`document.querySelector('[data-video-panel] input[aria-label="Length"]')?.value === '2.5'`, 20_000));

    await playheadAt(6.25);
    const SPLIT = `document.querySelector('[data-edit-tools] button[aria-label="Split at playhead"]')`;
    assert.ok(await page.waitFor(`${SPLIT}?.getAttribute('aria-disabled') !== 'true'`, 10_000), 'a drawn scene can be split');
    await page.evaluate(`${SPLIT}.click()`);
    assert.ok(await until(() => recutScenes().length === 1, 10_000), 'recut.json splits the scene');
    const [part] = recutScenes();
    assert.equal(part.id, 'dusk-part2');
    assert.equal(part.split.of, 'dusk');
    assert.equal(part.split.was, 2.5);
    assert.ok(Math.abs(part.split.at - 1.25) < 0.15, JSON.stringify(part));
    assert.ok(await page.waitFor(`${SCENES} === 6`, 20_000), 'six scenes play');

    const MENU = `document.querySelector('[data-scene-menu="3"]')`;
    assert.ok(await page.waitFor(MENU, 10_000));
    const at = await page.evaluate(`(() => { const r = ${MENU}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await page.click(at.x, at.y);
    const JOIN = `[...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent.trim() === 'Join with previous part')`;
    assert.ok(await page.waitFor(JOIN, 10_000), 'the second part joins the first');
    assert.equal(await page.evaluate(`[...document.querySelectorAll('[role="menuitem"]')].some((item) => item.textContent.trim() === 'Join with next part')`), false);
    await page.evaluate(`${JOIN}.click()`);
    assert.ok(await until(() => recutScenes().length === 0, 10_000), 'joined: nothing left to record');
    assert.ok(await page.waitFor(`${SCENES} === 5`, 20_000));

    await blur();
    await page.press('z', UNDO);
    assert.ok(await until(() => recutScenes().length === 1, 10_000), 'undo cuts it again');
    assert.ok(await page.waitFor(`${SCENES} === 6`, 20_000));
    await page.press('z', UNDO);
    assert.ok(await until(() => recutScenes().length === 0, 10_000), 'undo takes the split back');
    assert.ok(await page.waitFor(`${SCENES} === 5`, 20_000));
  });

  // 2026-12-02: a trimmed Start or End has a Reset that puts back what was cut from that end.
  it('puts back what a trim cut from either end with its Reset', { ...T, skip: browserSkip }, async () => {
    await playheadAt(6.25);
    const START = `document.querySelector('[data-video-panel] button[aria-label="Reset Start"]')`;
    const END = `document.querySelector('[data-video-panel] button[aria-label="Reset End"]')`;
    assert.ok(await page.waitFor(`document.querySelector('[data-video-panel] input[aria-label="Start"]')`, 10_000));
    assert.equal(await page.evaluate(`!!${START} || !!${END}`), false, 'nothing is cut, so no Reset');
    await typeInto('[data-video-panel] input[aria-label="Start"]', '0.5');
    assert.ok(await until(() => recutScenes().length === 1, 10_000));
    assert.ok(await page.waitFor(START, 20_000), 'the trimmed start has a Reset');
    assert.equal(await page.evaluate(`!!${END}`), false);
    await typeInto('[data-video-panel] input[aria-label="End"]', '2');
    assert.ok(await until(() => recutScenes()[0]?.trim?.to === 2, 10_000), JSON.stringify(recutScenes()));
    assert.ok(await page.waitFor(END, 20_000), 'the trimmed end has a Reset');
    await shot(page, 'trim-resets.png');
    await page.evaluate(`${START}.click()`);
    assert.ok(await until(() => recutScenes()[0]?.trim?.from === 0, 10_000), JSON.stringify(recutScenes()));
    assert.ok(await page.waitFor(`!${START} && ${END}`, 20_000));
    await page.evaluate(`${END}.click()`);
    assert.ok(await until(() => recutScenes().length === 0, 10_000), 'both ends back: nothing to record');
    assert.ok(await page.waitFor(`!${START} && !${END}`, 20_000));
    await blur();
  });

  // 2026-12-02: a speed typed in the panel sets the scene's length to match, and Reset length takes it off.
  it('plays a scene at a speed typed in the properties panel', { ...T, skip: browserSkip }, async () => {
    await playheadAt(6.25);
    await typeInto('[data-video-panel] input[aria-label="Speed"]', '1.25');
    assert.ok(await until(() => recutScenes().length === 1, 10_000), 'recut.json is written');
    assert.deepEqual(recutScenes(), [{ id: 'dusk', dur: { was: 2.5, v: 2 } }]);
    assert.ok(await page.waitFor(`document.querySelector('[data-video-panel] input[aria-label="Length"]')?.value === '2'`, 20_000), 'the length follows');
    await shot(page, 'speed-typed.png');
    const RESET = `document.querySelector('[data-video-panel] button[aria-label="Reset length"]')`;
    assert.ok(await page.waitFor(RESET, 20_000));
    await page.evaluate(`${RESET}.click()`);
    assert.ok(await until(() => recutScenes().length === 0, 10_000), 'Reset takes the speed off with the length');
    assert.ok(await page.waitFor(`document.querySelector('[data-video-panel] input[aria-label="Speed"]')?.value.startsWith('1')`, 20_000));
    await blur();
  });

  // 2026-12-02: a later part of a split scene comes on with a cut of its own; a pick in the panel brings it on another way.
  it('brings the second part of a split scene on with a transition picked for it, and undoes the pick', { ...T, skip: browserSkip }, async () => {
    await playheadAt(6.25);
    const SPLIT = `document.querySelector('[data-edit-tools] button[aria-label="Split at playhead"]')`;
    assert.ok(await page.waitFor(`${SPLIT}?.getAttribute('aria-disabled') !== 'true'`, 10_000));
    await page.evaluate(`${SPLIT}.click()`);
    assert.ok(await until(() => recutScenes().length === 1, 10_000), 'recut.json splits the scene');
    assert.ok(await page.waitFor(`${SCENES} === 6`, 20_000));

    await playheadAt(7);
    const PICK = `document.querySelector('[data-video-panel] [aria-label="Transition"]')`;
    assert.ok(await page.waitFor(`${PICK}?.textContent.includes('Cut')`, 20_000), 'the second part has a transition, a cut of its own');
    const box = await page.evaluate(`(() => { const r = ${PICK}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await page.click(box.x, box.y);
    const FADE = `[...document.querySelectorAll('[role="option"]')].find((option) => option.textContent.trim().startsWith('Fade'))`;
    assert.ok(await page.waitFor(FADE, 5_000), 'the kinds are offered');
    await page.evaluate(`${FADE}.click()`);
    assert.ok(await until(() => recutScenes()[0]?.enter?.v === 'fade', 10_000), JSON.stringify(recutScenes()));
    assert.deepEqual(recutScenes()[0].enter, { was: 'cut', v: 'fade' });
    assert.ok(await page.waitFor(`document.querySelectorAll('[data-transition]').length === 5`, 20_000), 'the stage plays the part’s entrance');
    assert.ok(await page.waitFor(`[...document.querySelectorAll('[data-transition]')].some((b) => /^Dusk fades in over /.test(b.getAttribute('aria-label')))`, 5_000));
    await shot(page, 'piece-entrance.png');

    await blur();
    await page.press('z', UNDO);
    assert.ok(await until(() => recutScenes().length === 1 && recutScenes()[0].enter === undefined, 10_000), 'undo takes the pick away');
    assert.ok(await page.waitFor(`document.querySelectorAll('[data-transition]').length === 4`, 20_000));
    await page.press('z', UNDO);
    assert.ok(await until(() => recutScenes().length === 0, 10_000), 'undo takes the split back');
    assert.ok(await page.waitFor(`${SCENES} === 5`, 20_000));
  });

  // 2026-12-02: a scene's edge dragged near the length of a plain speed stops there; with Cmd or Ctrl held it does not.
  it('draws a dragged scene edge to the length of half speed, unless Cmd or Ctrl is held', { ...T, skip: browserSkip }, async () => {
    const EDGE = `document.querySelector('[role="slider"][aria-label="Length of scene 3"]')`;
    assert.ok(await page.waitFor(EDGE, 20_000), 'Dusk has an edge');
    const modifiers = process.platform === 'darwin' ? 4 : 2;
    const dragEdge = async (to, held, name) => {
      const edge = await page.evaluate(`(() => { const r = ${EDGE}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      const pps = await page.evaluate(`(() => { const r = document.querySelector('[aria-label="Scenes"]').getBoundingClientRect(); return r.width / 12.5; })()`);
      const toX = edge.x - (2.5 - to) * pps;
      const mods = held ? modifiers : 0;
      await page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: edge.x, y: edge.y });
      await page.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: edge.x, y: edge.y, button: 'left', buttons: 1, clickCount: 1, modifiers: mods });
      for (let n = 1; n <= 12; n++) await page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: edge.x + ((toX - edge.x) * n) / 12, y: edge.y, button: 'left', buttons: 1, modifiers: mods });
      const shown = Number(await page.evaluate(`${EDGE}.getAttribute('aria-valuenow')`));
      await shot(page, name);
      await page.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: toX, y: edge.y, button: 'left', buttons: 0, clickCount: 1, modifiers: mods });
      return shown;
    };
    // 4.94 s is a few pixels short of 5 s, Dusk's length at half speed (double speed, 1.25 s, is under its shortest).
    assert.equal(await dragEdge(4.94, false, 'edge-snaps.png'), 5, 'the edge sits on 5 s');
    assert.ok(await until(() => recutScenes().length === 1, 10_000), 'recut.json is written');
    assert.deepEqual(recutScenes(), [{ id: 'dusk', dur: { was: 2.5, v: 5 } }]);
    await blur();
    await page.press('z', UNDO);
    assert.ok(await until(() => recutScenes().length === 0, 10_000));
    assert.ok(await page.waitFor(`${EDGE}?.getAttribute('aria-valuenow') === '2.5'`, 20_000));

    await dragEdge(4.94, true, 'edge-free.png');
    assert.ok(await until(() => recutScenes().length === 1, 10_000), 'recut.json is written');
    const v = recutScenes()[0].dur.v;
    assert.ok(v !== 5 && Math.abs(v - 4.94) < 0.06, JSON.stringify(recutScenes()));
    await blur();
    await page.press('z', UNDO);
    assert.ok(await until(() => recutScenes().length === 0, 10_000));
  });
});

// Video scenes on the timeline: moving one a place later from its menu and back with undo, and deleting one from the
// tools under the stage with the note's Undo. The clip is made with ffmpeg; without it these are skipped.
describe(`${TYPE} timeline video scenes`, { skip: skip() || (browserSkip && 'no Chrome') || ffmpegSkip }, () => {
  let run, root, url, browser, page;
  const READY = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;
  const UNDO = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
  const A = 'video-aaaaaa';
  const B = 'video-bbbbbb';
  const added = (id) => `const FROM = 0;
kit.scene("${id}", {
  init(kit) {
    kit.stage.append(kit.video("${id}.mp4", { sound: true, from: FROM, style: 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain' }));
  },
  render() {},
});
`;
  const sceneIds = () => JSON.parse(readDoc(root, 'modules/scenes.json').text).scenes.map(({ id }) => id);
  const blur = () => page.evaluate(`document.activeElement?.blur?.()`);
  const shot = screenshots();
  // The stage has loaded the film as written now: the play row's Play can be pressed.
  const settled = () => page.waitFor(`document.querySelector('[data-play-row] button[aria-label="Play"]:not([disabled]), [data-play-row] button[aria-label="Pause"]:not([disabled])')`, 20_000);

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    run = cli(dir, { HOME: tmpDir('motion-moves-home'), OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-moves-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    const clip = path.join(tmpDir('motion-moves-media'), 'clip.mp4');
    const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30', '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-y', clip], { encoding: 'utf8' });
    assert.equal(made.status, 0, made.stderr);
    root = path.join(tmpDir('motion-moves-film'), 'film');
    const { url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--title', 'Moves', '--json']);
    url = new URL('index.html', publicUrl).href;
    const uploaded = await run.run(['upload', root, clip]);
    assert.equal(uploaded.code, 0, uploaded.stdout + uploaded.stderr);
    const [ref] = uploaded.stdout.trim().split('\n')[0].split('\t');
    const scenes = { ...SCENES_JSON, fonts: {}, palettes: [], scenes: [
      { id: A, name: 'Alpha', dur: 2 },
      { id: B, name: 'Beta', dur: 2 },
      { id: 'outro', name: 'Outro', dur: 2 },
    ] };
    const asset = { ref, mime: 'video/mp4', w: 320, h: 180 };
    const wrote = await run.run(['write-db', root, JSON.stringify([
      { op: 'set', path: 'film/meta', data: { v: 1, title: 'Moves', updatedAt: Date.now() } },
      { op: 'set', path: `assets/${A}.mp4`, data: asset },
      { op: 'set', path: `assets/${B}.mp4`, data: asset },
      { op: 'set', path: 'modules/scenes.json', data: { kind: 'json', text: JSON.stringify(scenes) } },
      { op: 'set', path: 'modules/base.css', data: { kind: 'css', text: BASE_CSS } },
      { op: 'set', path: `modules/scene-${A}.js`, data: { kind: 'js', text: added(A) } },
      { op: 'set', path: `modules/scene-${B}.js`, data: { kind: 'js', text: added(B) } },
      { op: 'set', path: 'modules/scene-outro.js', data: { kind: 'js', text: OUTRO_SCENE } },
      { op: 'set', path: 'film/script', data: { code: 'window.CUT = kit.scenes();' } },
    ])]);
    assert.equal(wrote.code, 0, wrote.stdout + wrote.stderr);
    browser = await launch();
    page = await browser.load(url, { ready: READY });
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
    assert.ok(await page.waitFor(`document.querySelector('[data-trim="start"][aria-label^="Start of Beta"]')`, 20_000), 'the page has read the video scenes');
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('moves a video scene a place later from its menu, and undoes the move', { ...T, skip: browserSkip }, async () => {
    const was = readDoc(root, 'modules/scenes.json').text;
    const center = (expression) => page.evaluate(`(() => { const r = ${expression}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const ITEM = (label) => `[...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent.trim().startsWith('${label}'))`;
    // The last scene can move one place earlier even when it is drawn.
    const outro = await center(`document.querySelector('button[aria-label="Outro, scene 3, scene options"]')`);
    await page.click(outro.x, outro.y);
    assert.ok(await page.waitFor(`document.querySelector('[role="menu"]')`, 10_000));
    assert.equal(await page.evaluate(`Boolean(${ITEM('Move earlier')})`), true);
    assert.equal(await page.evaluate(`Boolean(${ITEM('Move later')})`), false, 'the last scene cannot move later');
    await page.press('Escape');
    assert.ok(await page.waitFor(`!document.querySelector('[role="menu"]')`, 5_000));
    const at = await center(`document.querySelector('button[aria-label="Alpha, scene 1, scene options"]')`);
    await page.click(at.x, at.y);
    assert.ok(await page.waitFor(ITEM('Move later'), 10_000), 'a video scene can move');
    assert.equal(await page.evaluate(`Boolean(${ITEM('Move earlier')})`), false, 'the first scene cannot go earlier');
    const later = await center(ITEM('Move later'));
    await page.click(later.x, later.y);
    assert.ok(await until(() => sceneIds()[0] === B, 10_000), 'scenes.json has the new order');
    assert.deepEqual(sceneIds(), [B, A, 'outro']);
    assert.ok(await page.waitFor(`document.querySelector('[data-toolbar-note]')?.textContent === 'Alpha moved before Outro'`, 5_000));

    await blur();
    await page.press('z', UNDO);
    assert.ok(await until(() => readDoc(root, 'modules/scenes.json').text === was, 10_000), 'undo puts it back byte for byte');
    assert.ok(await page.waitFor(`document.querySelector('button[aria-label="Alpha, scene 1, scene options"]')`, 20_000), 'the timeline has the old order again');
    assert.ok(await settled());
  });

  // 2026-12-02: Alt+Shift+Left / Right move the scene at the playhead, and undo takes each move back. It runs while the
  // last test's undo toast still shows: a toast does not hold the page's keys.
  it('moves the video scene at the playhead later and back with Alt+Shift and the arrow keys', { ...T, skip: browserSkip }, async () => {
    const was = readDoc(root, 'modules/scenes.json').text;
    await blur();
    const PLAYHEAD = `Number(document.querySelector('[role="slider"][aria-label="Playhead"]')?.getAttribute('aria-valuenow'))`;
    let home = false;
    for (let i = 0; i < 10 && !home; i++) {
      await page.press('Home');
      home = await page.waitFor(`${PLAYHEAD} === 0`, 1_000);
    }
    assert.ok(home, 'the playhead is in Alpha');
    await page.press('ArrowRight', { alt: true, shift: true });
    assert.ok(await until(() => sceneIds()[1] === A, 10_000), 'Alpha moved a place later');
    assert.deepEqual(sceneIds(), [B, A, 'outro']);
    assert.ok(await settled());
    assert.ok(await page.waitFor(`${PLAYHEAD} >= 2 && ${PLAYHEAD} < 4`, 5_000), 'the playhead went with it');
    await page.press('ArrowLeft', { alt: true, shift: true });
    assert.ok(await until(() => readDoc(root, 'modules/scenes.json').text === was, 10_000), 'and back');
    assert.ok(await settled());
    await page.press('z', UNDO);
    assert.ok(await until(() => sceneIds()[1] === A, 10_000), 'undo takes the second move back');
    await page.press('z', UNDO);
    assert.ok(await until(() => readDoc(root, 'modules/scenes.json').text === was, 10_000), 'and the first');
    assert.ok(await settled());
  });

  // 2026-12-02: a card dragged along the strip moves its scene where the line shows, as one undo step.
  it('drags a video scene’s card past the next one, showing where it lands, and undoes the move', { ...T, skip: browserSkip }, async () => {
    const was = readDoc(root, 'modules/scenes.json').text;
    const CARD = (id) => `document.querySelector('[data-scene-drag="${id}"]')`;
    assert.ok(await page.waitFor(CARD(A), 20_000), 'a video scene’s card can be dragged');
    assert.equal(await page.evaluate(`Boolean(document.querySelector('[data-scene-drag="outro"]'))`), true, 'a drawn scene can move on the same strip');
    const box = await page.evaluate(`(() => { const r = ${CARD(A)}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 - 8, w: r.width }; })()`);
    const mouse = (type, x) => page.cdp('Input.dispatchMouseEvent', { type, x, y: box.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    await mouse('mousePressed', box.x);
    for (let step = 1; step <= 8; step++) await mouse('mouseMoved', box.x + (box.w * 1.2 * step) / 8);
    assert.ok(await page.waitFor(`document.querySelector('[data-move-line]') && document.querySelector('[data-lifted]')`, 5_000), 'the card is lifted and a line shows where it lands');
    await shot(page, 'scene-drag-mid.png');
    await mouse('mouseReleased', box.x + box.w * 1.2);
    assert.ok(await until(() => sceneIds()[1] === A, 10_000), 'scenes.json has the new order');
    assert.deepEqual(sceneIds(), [B, A, 'outro']);
    assert.ok(await page.waitFor(`document.querySelector('[data-toolbar-note]')?.textContent === 'Alpha moved before Outro'`, 5_000));
    assert.equal(await page.evaluate(`Boolean(document.querySelector('[data-move-line]'))`), false);
    assert.ok(await settled());
    await blur();
    await page.press('z', UNDO);
    assert.ok(await until(() => readDoc(root, 'modules/scenes.json').text === was, 10_000), 'one undo puts it back');
    assert.ok(await settled());
  });

  it('deletes the scene at the playhead from the tools under the stage, and the note’s Undo puts it back', { ...T, skip: browserSkip }, async () => {
    const was = readDoc(root, 'modules/scenes.json').text;
    await page.waitFor(`!document.querySelector('[role="menu"]')`, 5_000);
    await blur();
    assert.ok(await settled());
    const PLAYHEAD = `Number(document.querySelector('[role="slider"][aria-label="Playhead"]')?.getAttribute('aria-valuenow'))`;
    // The stage may still be taking the film back after the last test's undo: press Home until it lands.
    let home = false;
    for (let i = 0; i < 10 && !home; i++) {
      await page.press('Home');
      home = await page.waitFor(`${PLAYHEAD} === 0`, 1_000);
    }
    assert.ok(home, await page.evaluate(`JSON.stringify({ now: ${PLAYHEAD}, focus: document.activeElement?.outerHTML.slice(0, 120) })`));
    await page.evaluate(`document.querySelector('[data-play-row] button[aria-label="Next cut"]').click()`);
    assert.ok(await page.waitFor(`(() => { const t = Number(document.querySelector('[role="slider"][aria-label="Playhead"]')?.getAttribute('aria-valuenow')); return t >= 2 && t < 4; })()`, 5_000), await page.evaluate(`JSON.stringify({ now: document.querySelector('[role="slider"][aria-label="Playhead"]')?.getAttribute('aria-valuenow'), row: document.querySelector('[data-play-row]')?.innerText, focus: document.activeElement?.outerHTML.slice(0, 120) })`));
    const DELETE = `document.querySelector('[data-edit-tools] button[aria-label="Delete scene"]')`;
    assert.ok(await page.waitFor(`${DELETE} && ${DELETE}.getAttribute('aria-disabled') !== 'true'`, 10_000), 'Beta can be deleted');
    await page.evaluate(`${DELETE}.click()`);
    assert.ok(await until(() => !fs.existsSync(docPath(root, `modules/scene-${B}.js`)), 10_000), 'its module is gone');
    assert.deepEqual(sceneIds(), [A, 'outro']);
    assert.ok(await page.waitFor(`document.querySelector('[data-toolbar-note]')?.textContent.startsWith('Scene deleted')`, 5_000));
    await page.evaluate(`[...document.querySelectorAll('[data-toolbar-note] button')].find((b) => b.textContent === 'Undo').click()`);
    assert.ok(await until(() => readDoc(root, 'modules/scenes.json').text === was, 10_000), 'the scene is back in its place');
    assert.ok(fs.existsSync(docPath(root, `modules/scene-${B}.js`)));
  });

  const laidItems = () => (fs.existsSync(docPath(root, 'modules/laid.json')) ? JSON.parse(readDoc(root, 'modules/laid.json').text).items : []);
  const centerOf = (expression) => page.evaluate(`(() => { const r = ${expression}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);

  // 2026-12-02: Move to its own row lays the scene's video at the start of the scene after it; undo puts it back.
  // The laid video keeps the scene it was and the one after it.
  it('moves a video scene to its own row from its menu, and undo puts it back in the row of scenes', { ...T, skip: browserSkip }, async () => {
    const was = readDoc(root, 'modules/scenes.json').text;
    assert.ok(await settled());
    await blur();
    const ITEM = `[...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent.trim() === 'Move to its own row')`;
    const at = await centerOf(`document.querySelector('button[aria-label="Alpha, scene 1, scene options"]')`);
    await page.click(at.x, at.y);
    assert.ok(await page.waitFor(ITEM, 10_000), 'a video scene with a scene after it can go');
    await page.evaluate(`${ITEM}.click()`);
    assert.ok(await until(() => sceneIds().length === 2, 10_000), 'scenes.json no longer has it');
    assert.deepEqual(sceneIds(), [B, 'outro']);
    assert.ok(!fs.existsSync(docPath(root, `modules/scene-${A}.js`)), 'its module is gone');
    const [item] = laidItems();
    assert.deepEqual({ kind: item.kind, asset: item.asset, scene: item.scene, at: item.at, dur: item.dur, fit: item.fit, name: item.name }, { kind: 'video', asset: `${A}.mp4`, scene: B, at: 0, dur: 2, fit: 'contain', name: 'Alpha' });
    assert.deepEqual([item.was, item.next], [A, B], 'it keeps the scene it was and the one after it');
    assert.ok(await page.waitFor(`document.querySelector('[data-laid-id="${item.id}"]')`, 20_000), 'its bar shows in a row of its own');
    assert.ok(await page.waitFor(`document.activeElement?.getAttribute('data-laid-id') === '${item.id}'`, 10_000), 'focus goes to its bar');
    await shot(page, 'own-row.png');
    await blur();
    await page.press('z', UNDO);
    assert.ok(await until(() => readDoc(root, 'modules/scenes.json').text === was, 10_000), 'undo puts it back byte for byte');
    assert.ok(await until(() => laidItems().length === 0, 10_000), 'and takes the laid video away');
    assert.ok(fs.existsSync(docPath(root, `modules/scene-${A}.js`)));
    assert.ok(await settled());
  });

  // 2026-12-02: a card dragged down off the strip goes to a row of its own when let go.
  it('drags a video scene’s card below the strip to its own row', { ...T, skip: browserSkip }, async () => {
    const was = readDoc(root, 'modules/scenes.json').text;
    assert.ok(await settled());
    const CARD = `document.querySelector('[data-scene-drag="${A}"]')`;
    assert.ok(await page.waitFor(CARD, 20_000));
    const box = await page.evaluate(`(() => { const r = ${CARD}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 - 8, bottom: r.bottom }; })()`);
    const mouse = (type, y) => page.cdp('Input.dispatchMouseEvent', { type, x: box.x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    await mouse('mousePressed', box.y);
    for (let step = 1; step <= 6; step++) await mouse('mouseMoved', box.y + ((box.bottom + 30 - box.y) * step) / 6);
    assert.ok(await page.waitFor(`document.querySelector('[data-own-row-tip]')?.textContent === 'Own row'`, 5_000), 'the card says where it goes');
    assert.equal(await page.evaluate(`Boolean(document.querySelector('[data-move-line]'))`), false, 'no place among the scenes is marked');
    await shot(page, 'own-row-drag.png');
    await mouse('mouseReleased', box.bottom + 30);
    assert.ok(await until(() => sceneIds().length === 2, 10_000), 'scenes.json no longer has it');
    assert.equal(laidItems().length, 1);
    await blur();
    await page.press('z', UNDO);
    assert.ok(await until(() => readDoc(root, 'modules/scenes.json').text === was, 10_000), 'one undo puts it back');
    assert.ok(await settled());
  });

  // 2026-12-02: footage a clip leaves out shows as a fold on the strip, whose card puts it back as one undo step.
  it('shows what a clip leaves out at its end as a fold, and puts it back from the fold', { ...T, skip: browserSkip }, async () => {
    const length = () => JSON.parse(readDoc(root, 'modules/scenes.json').text).scenes.find(({ id }) => id === A)?.dur;
    const was = readDoc(root, 'modules/scenes.json').text;
    assert.ok(await settled());
    assert.equal(length(), 2, 'Alpha plays 2 s of its 3 s clip');
    const FOLD = `document.querySelector('[data-fold="end"][data-fold-scene="${A}"]')`;
    assert.ok(await page.waitFor(`${FOLD}?.getAttribute('aria-label') === '1s cut from the end of Alpha'`, 20_000), 'the second left out shows as a fold');
    assert.equal(await page.evaluate(`Boolean(document.querySelector('[data-fold="start"]'))`), false, 'both scenes start the same video at its first frame: nothing left out there');
    const tab = await centerOf(FOLD);
    await page.click(tab.x, tab.y);
    assert.ok(await page.waitFor(`document.querySelector('[data-fold-card="end"]')?.checkVisibility({ opacityProperty: true })`, 5_000), 'its card opens');
    await shot(page, 'fold-card.png');
    await page.evaluate(`document.querySelector('[data-fold-back]').click()`);
    assert.ok(await until(() => length() === 3, 10_000), 'Put back plays the clip to its end');
    assert.ok(await page.waitFor(`!${FOLD}`, 20_000), 'the fold is gone');
    assert.ok(await settled());
    await blur();
    await page.press('z', UNDO);
    assert.ok(await until(() => readDoc(root, 'modules/scenes.json').text === was, 10_000), 'undo cuts it again');
    assert.ok(await page.waitFor(FOLD, 20_000));
    assert.ok(await settled());
  });

  // 2026-12-02: the Scene deleted note stays while the person does something else; its Undo takes back the delete and
  // focus goes back to Delete scene. Anything done or undone since closes it.
  it('keeps the Scene deleted note while the playhead moves, and its Undo takes back the delete with focus back on Delete scene', { ...T, skip: browserSkip }, async () => {
    const was = readDoc(root, 'modules/scenes.json').text;
    const NOTE = `document.querySelector('[data-toolbar-note]')`;
    const DELETE = `document.querySelector('[data-edit-tools] button[aria-label="Delete scene"]')`;
    const PLAYHEAD = `Number(document.querySelector('[role="slider"][aria-label="Playhead"]')?.getAttribute('aria-valuenow'))`;
    const toBeta = async () => {
      assert.ok(await settled());
      await blur();
      await page.evaluate(`document.querySelector('[data-play-row] button[aria-label="Previous cut"]').click()`);
      await page.evaluate(`document.querySelector('[data-play-row] button[aria-label="Previous cut"]').click()`);
      await page.evaluate(`document.querySelector('[data-play-row] button[aria-label="Next cut"]').click()`);
      assert.ok(await page.waitFor(`${PLAYHEAD} >= 2 && ${PLAYHEAD} < 4`, 5_000), 'the playhead is in Beta');
      assert.ok(await page.waitFor(`${DELETE} && ${DELETE}.getAttribute('aria-disabled') !== 'true'`, 10_000));
      const at = await centerOf(DELETE);
      await page.click(at.x, at.y);
      assert.ok(await until(() => !sceneIds().includes(B), 10_000), 'Beta is deleted');
      assert.ok(await page.waitFor(`${NOTE}?.textContent.startsWith('Scene deleted')`, 5_000));
    };
    await toBeta();
    // Something else, not an edit: the playhead goes back to the start.
    await page.evaluate(`document.querySelector('[data-play-row] button[aria-label="Previous cut"]').click()`);
    assert.ok(await page.waitFor(`${PLAYHEAD} === 0`, 5_000));
    assert.ok(await page.evaluate(`${NOTE}?.textContent.startsWith('Scene deleted')`), 'the note stays');
    await shot(page, 'deleted-note-kept.png');
    const undo = await centerOf(`[...document.querySelectorAll('[data-toolbar-note] button')].find((b) => b.textContent === 'Undo')`);
    await page.click(undo.x, undo.y);
    assert.ok(await until(() => readDoc(root, 'modules/scenes.json').text === was, 10_000), 'the delete is taken back');
    assert.ok(await page.waitFor(`!${NOTE}`, 5_000), 'the note goes');
    assert.ok(await page.waitFor(`document.activeElement === ${DELETE}`, 5_000), await page.evaluate(`document.activeElement?.outerHTML.slice(0, 160)`));
    await shot(page, 'deleted-note-undone.png');

    // A step undone since closes the note: its Undo would take back something else.
    await toBeta();
    await blur();
    await page.press('z', UNDO);
    assert.ok(await until(() => readDoc(root, 'modules/scenes.json').text === was, 10_000));
    assert.ok(await page.waitFor(`!${NOTE}`, 5_000), 'the note goes once anything is undone');
    assert.ok(await settled());
  });
});

describe(`${TYPE} comment pins`, { skip: skip() || (browserSkip && 'no Chrome') }, () => {
  let run, publicUrl, url, browser, page;
  const fixture = path.join(repoRoot, 'test-artifacts', 'motion', 'playback');
  const READY = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;
  // Pins and cards are drawn in the comment layers' shadow roots.
  const IN_LAYERS = (pick) => `[...document.querySelectorAll('[data-comment-layer]')].map((layer) => layer.shadowRoot ?? layer).flatMap((root) => [...root.querySelectorAll('*')]).${pick}`;
  const PIN = IN_LAYERS(`find((e) => e.matches('button[aria-label^="Comment: "]'))`);
  const centre = (on) => on.evaluate(`(() => { const r = ${PIN}?.getBoundingClientRect(); return r ? [r.x + r.width / 2, r.y + r.height / 2] : null; })()`);
  const thread = async () => (await (await fetch(new URL('_api/comments', publicUrl))).json()).threads.find((t) => t.messages.some((m) => m.text === 'Move me'));
  const point = (anchor) => {
    const match = /x(\d{4})-y(\d{4})/.exec(anchor);
    return match ? [Number(match[1]) / 1e4, Number(match[2]) / 1e4] : null;
  };

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    run = cli(dir, { HOME: tmpDir('motion-pins-home'), OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-pins-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    const root = path.join(tmpDir('motion-pins-film'), 'film');
    fs.cpSync(fixture, root, { recursive: true });
    ({ url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--json']));
    url = new URL('index.html', publicUrl).href;
    browser = await launch();
    page = await browser.load(url, { ready: READY });
    const anchor = 'animation-v1:nth-of-type(1) > at-0ms:nth-of-type(1) > x3000-y4000:nth-of-type(1)';
    const status = await page.evaluate(
      `fetch(new URL('_api/comments/create', location.href), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ input: { anchor: ${JSON.stringify(anchor)}, label: 'Intro', text: 'Move me' } }) }).then((r) => r.status)`,
    );
    assert.equal(status, 200);
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  // 2026-12-02: a point comment's pin is dragged to another spot of the frame; the place is kept and a click still opens it.
  it('moves a point comment by dragging its pin, keeps the place on reload, and still opens on a click', T, async () => {
    await page.close();
    page = await browser.load(url, { ready: READY });
    assert.ok(await page.waitFor(PIN, 15_000), 'the pin shows at its moment');
    const from = await centre(page);
    const stage = await page.evaluate(`(() => { const r = document.querySelector('[data-film-stage], [data-video-stage]')?.getBoundingClientRect(); return r ? r.width : null; })()`);
    await page.dragMouse(from, [from[0] + 45, from[1] + 30]);
    assert.ok(await until(async () => point((await thread()).anchor)?.[0] !== 0.3, 10_000), 'the comment moved');
    const [x, y] = point((await thread()).anchor);
    assert.ok(x > 0.3 && y > 0.4, `moved right and down: ${x}, ${y} (stage ${stage} px wide)`);
    assert.match((await thread()).anchor, /^animation-v1:nth-of-type\(1\) > at-0ms:nth-of-type\(1\) > x\d{4}-y\d{4}:nth-of-type\(1\)$/, 'the same moment');

    await page.close();
    page = await browser.load(url, { ready: READY });
    assert.ok(await page.waitFor(PIN, 15_000));
    const moved = await centre(page);
    assert.ok(Math.abs(moved[0] - from[0] - 45) <= 3 && Math.abs(moved[1] - from[1] - 30) <= 3, `the pin is where it was dropped: ${moved} from ${from}`);
    await page.click(...moved);
    assert.ok(await page.waitFor(IN_LAYERS(`some((e) => e.textContent === 'Move me')`), 5_000), 'a click opens the thread');
    assert.deepEqual(page.problems.filter((p) => !p.includes('/favicon.ico')), []);
  });

  // 2026-12-02: a drag the browser takes away (a cancelled touch) leaves the pin and the comment where they were; Enter still opens it.
  it('puts a pin back when its drag is cancelled, and Enter on the pin opens its thread', T, async () => {
    await page.close();
    page = await browser.load(url, { ready: READY });
    assert.ok(await page.waitFor(PIN, 15_000));
    const anchor = (await thread()).anchor;
    const from = await centre(page);
    await page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0], y: from[1] });
    await page.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: from[0], y: from[1], button: 'left', buttons: 1, clickCount: 1 });
    for (let n = 1; n <= 6; n++) await page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0] + n * 8, y: from[1] + n * 5, button: 'left', buttons: 1 });
    const dragged = await centre(page);
    assert.ok(dragged[0] - from[0] > 20, `the pin follows the drag: ${dragged} from ${from}`);
    await page.evaluate(`${PIN}.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 1, pointerType: 'mouse' }))`);
    await page.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: from[0] + 48, y: from[1] + 30, button: 'left', buttons: 0, clickCount: 1 });
    assert.ok(await page.waitFor(`(() => { const r = ${PIN}?.getBoundingClientRect(); return r && Math.abs(r.x + r.width / 2 - ${from[0]}) <= 2 && Math.abs(r.y + r.height / 2 - ${from[1]}) <= 2; })()`, 5_000), 'the pin is back');
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal((await thread()).anchor, anchor, 'the comment did not move');
    assert.ok(!(await page.evaluate(IN_LAYERS(`some((e) => e.textContent === 'Move me')`))), 'the cancelled drag opened nothing');
    await page.evaluate(`${PIN}.focus()`);
    await page.press('Enter');
    assert.ok(await page.waitFor(IN_LAYERS(`some((e) => e.textContent === 'Move me')`), 5_000), 'Enter opens the thread');
    assert.deepEqual(page.problems.filter((p) => !p.includes('/favicon.ico')), []);
  });

  // 2026-12-13: the pen this page had before the shared annotation tools kept its drawing in the anchor (`ink`). Such a
  // comment still shows its drawing at its moment, after a reload too, and keeps the words the agent reads; no new
  // comment writes one (see "comment marks").
  it('still shows the drawing of a comment made with the old pen, and keeps its words', T, async () => {
    const { encodeAnimationAnchor, encodeInk, filmSeconds, makePointCommentAnchor } = await import('../packages/motion-core/src/index.ts');
    const box = { x: 0.48, y: 0.41, w: 0.24, h: 0.28 };
    const ring = Array.from({ length: 49 }, (_, n) => ({ x: 0.6 + 0.12 * Math.cos((n / 48) * 2 * Math.PI), y: 0.55 + 0.14 * Math.sin((n / 48) * 2 * Math.PI) }));
    const ink = encodeInk([ring], box, 6, { width: 640, height: 360 });
    const anchor = encodeAnimationAnchor({ ...makePointCommentAnchor(filmSeconds(0), box), ink });
    assert.match(anchor, /> w\d{4}-h\d{4}:nth-of-type\(1\) > id[0-9a-z]{22}:nth-of-type\(1\)/, 'a box and the drawing');
    const detail = 'drawing: oval at 60% across, 55% down; at 0 s, a box from 48% across, 41% down';
    const status = await page.evaluate(
      `fetch(new URL('_api/comments/create', location.href), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ input: { anchor: ${JSON.stringify(anchor)}, label: 'Intro', text: 'Ring this', detail: ${JSON.stringify(detail)} } }) }).then((r) => r.status)`,
    );
    assert.equal(status, 200);
    await page.close();
    page = await browser.load(url, { ready: READY });
    assert.ok(await page.waitFor(`document.querySelector('[data-comment-drawings] path')?.getAttribute('d')?.length > 20`, 10_000), 'the old drawing shows at its moment');
    const ringed = (await (await fetch(new URL('_api/comments', publicUrl))).json()).threads.find((t) => t.messages.some((m) => m.text === 'Ring this'));
    assert.equal(ringed.anchor, anchor, 'the anchor is kept as it was');
    assert.equal(ringed.detail, detail, 'the words the agent reads are kept');
    assert.deepEqual(page.problems.filter((p) => !p.includes('/favicon.ico')), []);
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

/**
 * Marks on a film with the shared annotation tools, with real pointer and key events, the film framed as the Shell frames
 * it (a stand-in page on the server's origin sends the Shell's commands: comment mode, a moment, the list). A mark names one
 * frame: drawing pauses the film on the start of the frame on show, and while marks wait to be posted the film stays
 * there (Play and seeking say why and offer to clear them). The comment keeps the frame exactly (film second, frame
 * number, fps, timecode, scene), the things on the picture then with their boxes in film pixels, and a picture of that
 * frame from the export renderer; its marks show again only on that frame, and opening it from the list goes there,
 * paused. An orange runner crosses the frame 10 px a frame, so a picture taken on the wrong frame shows it elsewhere.
 */
describe(`${TYPE} comment marks`, { skip: skip() || (browserSkip && 'no Chrome') }, () => {
  const FRAME = `document.querySelector('iframe[name="open-artifacts-shell"]')`;
  const DOC = `${FRAME}.contentDocument`;
  const PICTURE = `${DOC}.querySelector('[data-video-stage]')`;
  const TOOLS = `${DOC}.querySelector('[data-annotate-toolbar]')?.shadowRoot`;
  /** Everything matching a selector in the film's page, inside open shadow roots too. */
  const deep = (sel) => `((sel) => { const out = []; const walk = r => { for (const el of r.querySelectorAll('*')) { if (el.matches(sel)) out.push(el); if (el.shadowRoot) walk(el.shadowRoot); } }; walk(${DOC}); return out; })(${JSON.stringify(sel)})`;
  const named = (label, sel = 'button') => `${deep(sel)}.find(b => (b.getAttribute('aria-label') || b.textContent.trim()) === ${JSON.stringify(label)})`;
  const toolNames = `[...(${TOOLS}?.querySelectorAll('button') ?? [])].map(b => b.getAttribute('aria-label') || b.textContent.trim())`;
  const toolPressed = `[...(${TOOLS}?.querySelectorAll('[data-annotate-tools] button[aria-pressed="true"]') ?? [])].map(b => (b.dataset.annotateMenu ? b.getAttribute('aria-description') : b.getAttribute('aria-label'))).join()`;
  const toolButton = (label) => `[...(${TOOLS}?.querySelectorAll('button') ?? [])].find(b => (b.getAttribute('aria-label') || b.textContent.trim()) === ${JSON.stringify(label)})`;
  const report = `(window.__messages.filter(m => m?.openArtifacts === 'chrome_report' && m.report?.comments).at(-1)?.report.comments ?? {})`;
  const commentsOn = `(${report}.on === true && !!${DOC}?.documentElement.hasAttribute('data-video-commenting'))`;
  /** Sends the film a command as the Shell does. */
  const command = (cmd) => shell.evaluate(`${FRAME}.contentWindow.postMessage(${JSON.stringify({ openArtifacts: 'chrome_cmd', ...cmd })}, location.origin)`);
  const markButton = `${deep('[data-comment-mark]')}[0]?.textContent.trim()`;
  /** The timecode on show (`mm:ss:ff`: Show timecode is on). */
  const shownTime = `${DOC}?.querySelector('[data-time-display] > span')?.textContent`;
  const playing = `!!${DOC}?.querySelector('[data-video-transport] button[aria-label="Pause"]')`;
  const READY = `${DOC}?.querySelector('[data-video-transport] button[aria-label="Play"]') && ${PICTURE}?.getBoundingClientRect().width > 0 && ${report}.available === true`;
  const RUNNER = '#d98a3d';
  let run, root, publicUrl, browser, shell, waiter;
  const shots = screenshots();

  // A 1280×720 film at 30 fps: a headline, and an orange runner whose left edge is at 100 + 300 t film px.
  const MARKS_SCENES = { v: 1, stage: 'final', width: 1280, height: 720, fps: 30, background: '#f5efe6', scenes: [{ id: 'intro', name: 'Intro', dur: 3 }, { id: 'outro', name: 'Outro', dur: 2 }] };
  const MARKS_CSS = `.wrap { position: relative; width: 100%; height: 100%; background: #f5efe6; }
.headline { position: absolute; left: 0; right: 0; top: 120px; margin: 0; text-align: center; font: 700 72px sans-serif; color: #1c2430; }
.runner { position: absolute; left: 100px; top: 480px; width: 120px; height: 80px; background: ${RUNNER}; }`;
  const INTRO = `kit.scene('intro', {
  init(kit) {
    kit.stage.append(kit.h('<div class="wrap"><h1 class="headline">Hello marks</h1><div class="runner"></div></div>'));
    this.runner = kit.stage.querySelector('.runner');
  },
  render(t) { this.runner.style.left = (100 + 300 * t) + 'px'; },
});`;
  const OUTRO = `kit.scene('outro', { init(kit) { kit.stage.append(kit.h('<div class="wrap"><h1 class="headline">Bye</h1></div>')); }, render() {} });`;

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    run = cli(dir, { HOME: tmpDir('motion-marks-home'), OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-marks-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    root = path.join(tmpDir('motion-marks-film'), 'film');
    ({ url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--title', 'Marked film', '--json']));
    const wrote = await run.run(['write-db', root, JSON.stringify([
      { op: 'set', path: 'film/meta', data: { v: 1, title: 'Marked film', updatedAt: Date.now() } },
      { op: 'set', path: 'modules/scenes.json', data: { kind: 'json', text: JSON.stringify(MARKS_SCENES) } },
      { op: 'set', path: 'modules/base.css', data: { kind: 'css', text: MARKS_CSS } },
      { op: 'set', path: 'modules/scene-intro.js', data: { kind: 'js', text: INTRO } },
      { op: 'set', path: 'modules/scene-outro.js', data: { kind: 'js', text: OUTRO } },
      { op: 'set', path: 'film/script', data: { code: 'window.CUT = kit.scenes();' } },
    ])]);
    assert.equal(wrote.code, 0, wrote.stdout + wrote.stderr);
    const origin = new URL(publicUrl).origin;
    const opened = await run.json(['open', root, '--shell', origin, '--json']);
    browser = await launchBrowser({ width: 1440, height: 900, initialStorage: { 'open-artifacts.video.flags': JSON.stringify(tools), 'motion-timecode': 'on' } });
    // The server's own root (plain text, no CSP) stands in for the Shell's page, on the same origin.
    shell = await browser.load(origin + '/', { ready: 'document.readyState === "complete"', ignore: [/\/favicon\.ico$/] });
    await shell.evaluate(`(() => {
      window.__messages = [];
      addEventListener('message', e => window.__messages.push(e.data));
      document.body.innerHTML = '';
      document.body.style.margin = '0';
      const f = document.createElement('iframe');
      f.name = 'open-artifacts-shell';
      f.src = ${JSON.stringify(opened.url)};
      f.style.cssText = 'border:0;display:block;width:100vw;height:100vh';
      document.body.append(f);
    })()`);
    assert.ok(await shell.waitFor(READY, 60_000), 'the film did not get ready in its frame');
  });

  after(async () => {
    waiter?.child.kill();
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  const threads = () => {
    const file = path.join(root, 'comments.json');
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).threads : [];
  };
  const threadWith = (text) => threads().find((t) => t.messages.some((m) => m.text === text));
  /** A point of the film (film px) in the window. */
  const onFilm = (x, y) => shell.evaluate(`(() => { const o = ${FRAME}.getBoundingClientRect(); const r = ${PICTURE}.getBoundingClientRect(); const k = r.width / 1280; return [o.left + r.left + ${x} * k, o.top + r.top + ${y} * k]; })()`);
  /** A point in the window, in film px. */
  const toFilm = ([x, y]) => shell.evaluate(`(() => { const o = ${FRAME}.getBoundingClientRect(); const r = ${PICTURE}.getBoundingClientRect(); const k = r.width / 1280; return [(${x} - o.left - r.left) / k, (${y} - o.top - r.top) / k]; })()`);
  const centre = (el) => shell.evaluate(`(() => { const o = ${FRAME}.getBoundingClientRect(); const r = (${el}).getBoundingClientRect(); return [o.left + r.left + r.width / 2, o.top + r.top + r.height / 2]; })()`);
  /** Clicks an element once it stays put: a card opening slides beside the marks, and a click on its way lands elsewhere. */
  const clickOn = async (el) => {
    assert.ok(await shell.waitFor(`!!(${el})`, 4000), `nothing to click: ${el.slice(0, 160)}`);
    const end = Date.now() + 4000;
    let at = await centre(el);
    while (Date.now() <= end) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const now = await shell.evaluate(`!!(${el})`) ? await centre(el) : at;
      if (now[0] === at[0] && now[1] === at[1]) break;
      at = now;
    }
    await shell.click(...at);
  };
  const drag = async (from, to) => {
    await shell.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0], y: from[1] });
    await shell.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: from[0], y: from[1], button: 'left', buttons: 1, clickCount: 1 });
    for (let n = 1; n <= 8; n++) await shell.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0] + ((to[0] - from[0]) * n) / 8, y: from[1] + ((to[1] - from[1]) * n) / 8, button: 'left', buttons: 1 });
    await shell.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to[0], y: to[1], button: 'left', buttons: 0, clickCount: 1 });
  };
  const dragOnFilm = async (from, to) => drag(await onFilm(...from), await onFilm(...to));
  /** Whether a canvas of the comment layers shows the mark red within a few pixels of a film point. */
  const inkAt = (x, y) => shell.evaluate(`(() => {
    const s = ${PICTURE}.getBoundingClientRect(), k = s.width / 1280, cx = s.left + ${x} * k, cy = s.top + ${y} * k;
    for (const canvas of ${deep('canvas')}) {
      const r = canvas.getBoundingClientRect();
      if (!r.width || cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) continue;
      const fx = canvas.width / r.width, fy = canvas.height / r.height;
      const px = Math.round((cx - r.left) * fx), py = Math.round((cy - r.top) * fy), reach = Math.ceil(4 * fx);
      const d = canvas.getContext('2d').getImageData(Math.max(0, px - reach), Math.max(0, py - reach), reach * 2 + 1, reach * 2 + 1).data;
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128 && d[i] > 180 && d[i + 1] < 110 && d[i + 2] < 110) return true;
    }
    return false;
  })()`);
  const key = (k, options) => shell.press(k, options);
  /** Turns comment mode on or off as the Shell's button does. */
  const setComments = async (on) => {
    if ((await shell.evaluate(commentsOn)) !== on) await command({ cmd: 'comments_mode', on });
    assert.ok(await shell.waitFor(on ? `${commentsOn} && !!${TOOLS}` : `!(${commentsOn})`, 5000), `comment mode did not turn ${on ? 'on' : 'off'}`);
  };
  /** Goes to a moment as a moment link does. */
  const goTo = async (seconds, timecode) => {
    await command({ cmd: 'goto_moment', hash: `#t${seconds}` });
    assert.ok(await shell.waitFor(`${shownTime} === '${timecode}'`, 6000), `not at ${timecode}: ${await shell.evaluate(shownTime)}`);
  };
  /**
   * Closes the open comment card. `n`: a thread just posted. The film opens its card once the post's answer is back, a
   * moment after `comments.json` has the thread: its card is waited for and closed, so it does not open later.
   */
  const closeCard = async n => {
    const close = `${deep('button')}.find(b => b.getAttribute('aria-label') === 'Close' && b.getRootNode() !== ${TOOLS})`;
    if (n !== undefined) assert.ok(await shell.waitFor(`${deep('[data-comment-card]')}.some(card => /#${n}(?!\\d)/.test(card.textContent))`, 6000), `the card of #${n} did not open after its post`);
    if (await shell.evaluate(`!!${close}`)) await clickOn(close);
    assert.ok(await shell.waitFor(`!${close}`, 3000), 'the card stayed open');
  };
  const near = (actual, expected, slack, what) => assert.ok(Math.abs(actual - expected) <= slack, `${what}: ${actual} is not within ${slack} of ${expected}`);
  /**
   * Where the runner's left edge is in a comment's picture, in film px, measured from the box drawn round it (a red
   * rectangle from `x1` to `x2`, its stroke `width` wide), which the picture shows too.
   */
  const runnerInPicture = (message) => {
    const { annotation } = message;
    const [rect] = annotation.marks;
    const png = readPng(fs.readFileSync(path.join(root, '_comments', message.id, annotation.picture.file)));
    const red = pixelsLike(png, [0xe0, 0x31, 0x31], 30);
    const orange = pixelsLike(png, [0xd9, 0x8a, 0x3d], 30);
    assert.ok(red && red.n > 100, 'no box in the picture');
    assert.ok(orange && orange.n > 100, 'no runner in the picture');
    const scale = (red.x2 + 1 - red.x1) / (rect.x2 - rect.x1 + rect.width);
    return rect.x1 - rect.width / 2 + (orange.x1 - red.x1) / scale;
  };

  let first;
  it('draws on the frame on show, holds the film on it, and keeps the frame exactly with the comment', async () => {
    // Frame 37 at 30 fps starts at 1.2333 s: the link names the first millisecond in it.
    await goTo(1.234, '00:01:07');
    await setComments(true);
    const names = await shell.evaluate(toolNames);
    for (const name of ['Comment', 'Pen', 'Shapes', 'Text', 'Close']) assert.ok(names.includes(name), `${name} missing from ${names}`);
    assert.equal(await shell.evaluate(toolPressed), 'Comment');
    // The marks belong to the picture. Pinching them must not zoom the page or the timeline below it.
    const timelineWidth = () => shell.evaluate(`${DOC}.querySelector('[data-timeline-rows]')?.getBoundingClientRect().width`);
    const before = await timelineWidth();
    const { x, y } = await pinchOver(shell, toolButton('Pen'));
    assert.equal(await shell.evaluate('visualViewport.scale'), 1);
    assert.ok(await safariPinch(shell, x, y, { wheel: true }));
    assert.equal(await timelineWidth(), before);
    if (shots.dir) await shots(shell, 'motion-marks-toolbar-light.png');
    // R stays this page's key (a stretch of time), on the picture and on the toolbar alike: the film reserves it.
    await shell.evaluate(`${DOC}.querySelector('[data-comment-surface]').focus()`);
    await key('r');
    assert.equal(await shell.evaluate(toolPressed), 'Comment', 'R took the rectangle');
    const stretchNote = `[...${DOC}.querySelectorAll('[role="status"]')].some(el => /^Stretch from 0:01/.test(el.textContent.trim()))`;
    assert.ok(await shell.waitFor(stretchNote, 3000), `R did not start a stretch: ${await shell.evaluate(`[${DOC}.activeElement?.outerHTML.slice(0, 120), [...${DOC}.querySelectorAll('[role="status"]')].map(el => el.textContent)]`)}`);
    await key('r');
    assert.ok(await shell.waitFor(`!(${stretchNote})`, 3000), 'R again did not go back');
    await clickOn(toolButton('Shapes'));
    await clickOn(`${deep('[role="menuitemcheckbox"]')}.find(item => item.textContent.includes('Rectangle'))`);
    assert.equal(await shell.evaluate(toolPressed), 'Rectangle');
    // A box round the runner, which is at 470 px on this frame (460 on the one before, 480 after).
    await dragOnFilm([450, 460], [610, 580]);
    if (shots.dir) await shots(shell, 'motion-marks-drawing-light.png');
    assert.ok(await inkAt(610, 550), 'no box drawn');
    assert.equal(await shell.evaluate(shownTime), '00:01:07');
    assert.equal(await shell.evaluate(playing), false);
    // The marks hold the film: Play and the next-frame key say so and offer to clear them.
    await clickOn(`${DOC}.querySelector('[data-video-transport] button[aria-label="Play"]')`);
    assert.ok(await shell.waitFor(`!!${named('Clear marks')}`, 4000), 'Play gave no reason');
    assert.equal(await shell.evaluate(playing), false, 'the film played away from the marks');
    await key('.');
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(await shell.evaluate(shownTime), '00:01:07', 'the next-frame key moved the film');
    assert.ok(await inkAt(610, 550), 'the marks went');
    await clickOn(toolButton('Write comment'));
    assert.ok(await shell.waitFor(`${markButton} === 'Marks · 1'`, 4000), `Mark button: ${await shell.evaluate(markButton)}`);
    if (shots.dir) await shots(shell, 'motion-marks-composer-light.png');
    await shell.type('Slow the runner here');
    await key('Enter');
    assert.ok(await until(() => threadWith('Slow the runner here')?.messages[0].annotation, 10000), 'not posted');
    first = threadWith('Slow the runner here');
    // Headed by its frame as the transport shows it, not by the second it is in (0:01).
    assert.equal(first.label, '00:01:07');
    if (process.env.E2E_SHOW_MARKS) console.log(JSON.stringify(first, null, 1));
    const { annotation } = first.messages[0];
    assert.deepEqual(annotation.space, { kind: 'frame', unit: 'px', width: 1280, height: 720, at: { t: 1.234, frame: 37, fps: 30, timecode: '00:01:07', scene: 'intro' } });
    const [rect] = annotation.marks;
    assert.equal(rect.kind, 'rect');
    near(rect.x1, 450, 2, 'left');
    near(rect.y2, 580, 2, 'bottom');
    // The things on the picture at that frame, in film px: the runner where it was then.
    const runner = annotation.targets.find((t) => Array.isArray(t.bounds) && Math.abs(t.bounds[2] - 120) < 2 && Math.abs(t.bounds[3] - 80) < 2);
    assert.ok(runner, JSON.stringify(annotation.targets));
    near(runner.bounds[0], 470, 1, 'the runner on frame 37');
    assert.equal(runner.label, 'Runner');
    // Only what is near the marks is named: the headline, far above, is not.
    assert.equal(annotation.targets.some((t) => t.label === 'Hello marks'), false, JSON.stringify(annotation.targets));
    // The comment is at that frame, on the runner; no drawing goes in the anchor.
    assert.match(first.anchor, /> at-1234ms:nth-of-type\(1\) > x\d{4}-y\d{4}:nth-of-type\(1\) > w\d{4}-h\d{4}:nth-of-type\(1\)$/, first.anchor);
    assert.equal(first.location?.space?.at?.frame, 37);
    near(first.location?.target?.bounds?.[0], 470, 1, 'the place is the runner');
    // The picture is frame 37 itself, not one beside it.
    near(runnerInPicture(first.messages[0]), 470, 3, 'the runner in the picture');
    await closeCard();
  });

  it('shows the marks only on their frame, and opening the comment from the list goes there, paused', async () => {
    await setComments(false);
    assert.ok(await until(async () => !(await inkAt(610, 550)), 3000), 'marks show with no thread open');
    const pin = `${deep('[data-comment-number]')}.find(p => p.getAttribute('data-comment-number') === '${first.n}')`;
    await clickOn(pin);
    assert.ok(await until(() => inkAt(610, 550), 4000), 'the open thread shows no marks');
    // A frame on, the marks are not there; back, they are.
    await shell.evaluate(`${FRAME}.contentWindow.focus()`);
    await shell.evaluate(`${DOC}.activeElement?.blur()`);
    await key('.');
    assert.ok(await shell.waitFor(`${shownTime} === '00:01:08'`, 4000), `not a frame on: ${await shell.evaluate(shownTime)}`);
    assert.ok(await until(async () => !(await inkAt(610, 550)), 4000), 'the marks show on the next frame');
    await key(',');
    assert.ok(await shell.waitFor(`${shownTime} === '00:01:07'`, 4000));
    assert.ok(await until(() => inkAt(610, 550), 4000), 'the marks did not come back on their frame');
    await closeCard();
    // From the list, a second and a half away: the film goes to frame 37 and stays there.
    await goTo(2.8, '00:02:24');
    await command({ cmd: 'comments_list', open: true });
    const item = `${deep('[data-comments-panel] .line-clamp-3')}.find(el => el.textContent.trim() === 'Slow the runner here')`;
    assert.ok(await shell.waitFor(`!!${item}`, 6000), 'the comment is not in the list');
    await clickOn(item);
    assert.ok(await shell.waitFor(`${shownTime} === '00:01:07'`, 6000), `the list did not go to the frame: ${await shell.evaluate(shownTime)}`);
    assert.equal(await shell.evaluate(playing), false, 'the film plays');
    assert.ok(await until(() => inkAt(610, 550), 4000), 'no marks on the frame from the list');
    assert.equal(await shell.evaluate(`!!${named('Clear marks')}`), false, 'the note on held marks outlived them');
    if (shots.dir) await shots(shell, 'motion-marks-thread-light.png');
    await key('Escape');
    await closeCard();
  });

  it('shows a marked thread\'s pin only near its moment, and leaves the marks where they were drawn when the pin moves', async () => {
    const pin = `${deep('[data-comment-number]')}.find(p => p.getAttribute('data-comment-number') === '${first.n}')`;
    await setComments(true);
    // Far from its moment, with no card open, the pin is not on the picture.
    await goTo(2.8, '00:02:24');
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal(await shell.evaluate(`!!${pin}`), false, 'the pin shows far from its moment');
    await goTo(1.234, '00:01:07');
    assert.ok(await shell.waitFor(`!!${pin}`, 4000), 'no pin on its frame');
    await clickOn(pin);
    assert.ok(await until(() => inkAt(610, 550), 4000), 'the open thread shows no marks');
    // The pin is at the runner's top-left (470, 480): dragged 300 px right and 200 up.
    const before = first.anchor;
    const [from, a, b] = [await centre(pin), await onFilm(470, 480), await onFilm(770, 280)];
    await drag(from, [from[0] + b[0] - a[0], from[1] + b[1] - a[1]]);
    assert.ok(await until(() => threadWith('Slow the runner here')?.anchor !== before, 6000), 'the pin did not move');
    // The marks stay round the runner, where they were drawn; the pin alone moved.
    assert.ok(await until(async () => (await inkAt(610, 550)) && !(await inkAt(910, 350)), 4000), 'the marks went with the pin');
    first = threadWith('Slow the runner here');
    const card = `${deep('[data-comment-card]')}.some(card => /#${first.n}(?!\\d)/.test(card.textContent))`;
    assert.ok(await shell.evaluate(`!!${pin} && ${card}`), 'the pin or its card went when the pin moved');
    // With its card open, leaving its moment closes the card and takes the pin away.
    await goTo(2.8, '00:02:24');
    assert.ok(await shell.waitFor(`!(${card}) && !${pin}`, 4000), 'the open card stayed off its moment');
    // Back on its frame the pin is there, the card shut.
    await goTo(1.234, '00:01:07');
    assert.ok(await shell.waitFor(`!!${pin}`, 4000), 'no pin back on its frame');
    assert.equal(await shell.evaluate(card), false, 'the card opened again by itself');
    await setComments(false);
  });

  it('lets the film go once the marks are cleared, and puts an idle pen down to play', async () => {
    await setComments(true);
    await clickOn(toolButton('Comment'));
    await key('o');
    assert.equal(await shell.evaluate(toolPressed), 'Ellipse');
    await dragOnFilm([700, 200], [900, 300]);
    assert.ok(await until(() => inkAt(700, 250), 3000), 'no ellipse drawn');
    // J, K and L stay the film's: L is refused while the marks wait, not taken for the line.
    await shell.evaluate(`${DOC}.querySelector('[data-comment-surface]').focus()`);
    await key('l');
    assert.notEqual(await shell.evaluate(toolPressed), 'Line', 'L took the line');
    assert.equal(await shell.evaluate(playing), false, 'L played away from the marks');
    await new Promise((resolve) => setTimeout(resolve, 1600));
    await clickOn(`${DOC}.querySelector('[data-video-transport] button[aria-label="Play"]')`);
    assert.ok(await shell.waitFor(`!!${named('Clear marks')}`, 4000), 'no Clear marks');
    await clickOn(named('Clear marks'));
    assert.ok(await until(async () => !(await inkAt(700, 250)), 4000), 'Clear marks left the marks');
    await clickOn(`${DOC}.querySelector('[data-video-transport] button[aria-label="Play"]')`);
    assert.ok(await shell.waitFor(playing, 4000), 'the film did not play once the marks were cleared');
    assert.equal(await shell.evaluate(toolPressed), 'Comment', 'the tool stayed in hand while playing');
    await clickOn(`${DOC}.querySelector('[data-video-transport] button[aria-label="Pause"]')`);
    await setComments(false);
  });

  it('keeps a mark drawn on a sharper screen and a smaller picture where the pointer was', async () => {
    await shell.cdp('Emulation.setDeviceMetricsOverride', { width: 1000, height: 760, deviceScaleFactor: 2, mobile: false });
    try {
      assert.ok(await shell.waitFor(`devicePixelRatio === 2 && ${READY}`, 8000), 'the page is not ready at 2×');
      await goTo(0.5, '00:00:15');
      await setComments(true);
      // No card open and no marks left by a case before.
      await closeCard();
      await clickOn(toolButton('Comment'));
      assert.equal(await shell.evaluate(`(${toolButton('Write comment')})?.getAttribute('aria-disabled') === null`), false, 'marks from an earlier case are still drawn and not posted');
      // On the toolbar R is still the film's: it starts a stretch, and the rectangle comes from Shapes.
      await key('r');
      assert.equal(await shell.evaluate(toolPressed), 'Comment', 'R on the toolbar took the rectangle');
      const stretch = `[...${DOC}.querySelectorAll('[role="status"]')].some(el => /^Stretch from /.test(el.textContent.trim()))`;
      assert.ok(await shell.waitFor(stretch, 3000), 'R on the toolbar did not reach the film');
      await key('r');
      assert.ok(await shell.waitFor(`!(${stretch})`, 3000), 'R again did not go back');
      await clickOn(toolButton('Shapes'));
      await clickOn(`${deep('[role="menuitemcheckbox"]')}.find(item => item.textContent.includes('Rectangle'))`);
      assert.ok(await shell.waitFor(`${toolPressed} === 'Rectangle'`, 3000), `the menu took ${await shell.evaluate(toolPressed)}, not the box`);
      const picture = await shell.evaluate(`${PICTURE}.getBoundingClientRect().width`);
      assert.ok(picture < 1000, `the picture did not get smaller: ${picture}`);
      // Round the runner, at 250 px on frame 15, with points that fall between the screen's pixels.
      const from = await onFilm(230.3, 460.6);
      const to = await onFilm(390.7, 580.2);
      // A press on a pin or a card (an earlier case's thread) opens that thread rather than drawing.
      await assertClearStart(shell, from);
      await drag(from, to);
      await drawnAt(shell, deep('[data-comment-capture] canvas'), 2, async () => `tool ${await shell.evaluate(toolPressed)}, at the start ${await pressLandsOn(shell, from)}`);
      const [x1, y1] = await toFilm(from);
      const [x2, y2] = await toFilm(to);
      await clickOn(toolButton('Write comment'));
      await shell.type('Drawn small and sharp');
      await key('Enter');
      assert.ok(await until(() => threadWith('Drawn small and sharp')?.messages[0].annotation, 10000), 'not posted');
      const { annotation } = threadWith('Drawn small and sharp').messages[0];
      const [rect] = annotation.marks;
      near(rect.x1, x1, 1, 'x1');
      near(rect.y1, y1, 1, 'y1');
      near(rect.x2, x2, 1, 'x2');
      near(rect.y2, y2, 1, 'y2');
      assert.deepEqual(annotation.space.at, { t: 0.5, frame: 15, fps: 30, timecode: '00:00:15', scene: 'intro' });
      // The picture is frame 15: the runner at 250 px.
      near(runnerInPicture(threadWith('Drawn small and sharp').messages[0]), 250, 3, 'the runner in the picture');
      if (shots.dir) await shots(shell, 'motion-marks-narrow-light.png');
      await closeCard(threadWith('Drawn small and sharp').n);
      await setComments(false);
    } finally {
      await shell.cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    }
  });

  it('tells the agent the second, the frame, the fps and the timecode, the box and the marks', async () => {
    waiter = await run.start(['wait', root, '--timeout', '60'], { firstLine: false });
    assert.ok(await until(() => fs.existsSync(path.join(root, '_agent', 'waiting')), 10000), 'the agent is not waiting');
    await goTo(1.234, '00:01:07');
    await setComments(true);
    await clickOn(toolButton('Shapes'));
    await clickOn(`${deep('[role="menuitemcheckbox"]')}.find(item => item.textContent.includes('Rectangle'))`);
    await dragOnFilm([450, 460], [610, 580]);
    await clickOn(toolButton('Write comment'));
    const box = `${deep('[role="checkbox"]')}[0]`;
    assert.ok(await shell.waitFor(`!!${box}`, 6000), 'no Send to Agent');
    if ((await shell.evaluate(`${box}.getAttribute('aria-checked')`)) !== 'true') await clickOn(box);
    await shell.type('Agent, look at the runner');
    await key('Enter');
    const { code } = await Promise.race([waiter.exited, new Promise((resolve) => setTimeout(() => resolve({ code: 'timeout' }), 20000))]);
    const text = waiter.stdout();
    assert.equal(code, 0, text + waiter.stderr());
    const thread = threadWith('Agent, look at the runner');
    assert.match(text, new RegExp(`Comment: #${thread.n}\\b`));
    assert.match(text, /Where: 00:01:07 \(second 1\.234 of the film, frame 37 at 30 fps, timecode 00:01:07, scene intro; shape "Runner"/, text);
    assert.match(text, /Target box: x 470, y 480, w 120, h 80, in frame pixels 1280×720/, text);
    assert.match(text, /Marks \(1\), same units:\n {2}1\. red box \(450,460\)–\(610,580\) around shape "Runner"/, text);
    const picture = /Picture: (.+)/.exec(text)?.[1]?.trim();
    assert.ok(picture && fs.existsSync(picture), `no picture file: ${picture}`);
    await closeCard();
    await setComments(false);
  });

  it('looks right in the dark', { skip: !shots.dir && 'screenshots only (OA_E2E_SHOTS)' }, async () => {
    await shell.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    try {
      await goTo(1.234, '00:01:07');
      await setComments(true);
      await clickOn(toolButton('Comment'));
      await key('o');
      await dragOnFilm([640, 160], [900, 330]);
      // The toolbar fades back in after a drag.
      await new Promise((resolve) => setTimeout(resolve, 400));
      await shots(shell, 'motion-marks-toolbar-dark.png');
      await clickOn(toolButton('Write comment'));
      await shots(shell, 'motion-marks-composer-dark.png');
      await shell.cdp('Emulation.setDeviceMetricsOverride', { width: 760, height: 820, deviceScaleFactor: 1, mobile: false });
      await new Promise((resolve) => setTimeout(resolve, 600));
      await shots(shell, 'motion-marks-narrow-dark.png');
    } finally {
      await shell.cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await shell.cdp('Emulation.setEmulatedMedia', { features: [] });
    }
  });
  it('reaches the annotation tools, Write comment and the comment field with the keyboard, and goes back', async () => {
    await setComments(true);
    const doc = `document.querySelector('iframe[name="open-artifacts-shell"]').contentDocument`;
    const seen = await walkAnnotateKeys(shell, { doc, frame: `document.querySelector('iframe[name="open-artifacts-shell"]')`, artifact: `${doc}.querySelector('[data-comment-surface]')` });
    if (process.env.E2E_ANNOTATE_KEYS) console.log('annotate keys', JSON.stringify(seen));
  });
});

// Titles a person writes on a scene (modules/hand-titles.json): added from the tools under the stage, moved on the
// picture and along the lane under the scenes, each change a step to undo; and Theme's Colors, a row for each color
// base.css names, whose change shows as an edited palette.
describe(`${TYPE} titles`, { skip: skip() || (browserSkip && 'no Chrome') }, () => {
  let run, root, url, browser, page;
  const shots = screenshots();
  const fixture = path.join(repoRoot, 'test-artifacts', 'motion', 'titles', 'db');
  const READY = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;
  const UNDO = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
  const PLAYHEAD = `Number(document.querySelector('[role="slider"][aria-label="Playhead"]')?.getAttribute('aria-valuenow'))`;
  const titles = () => (fs.existsSync(docPath(root, 'modules/hand-titles.json')) ? JSON.parse(readDoc(root, 'modules/hand-titles.json').text).titles : []);
  const title = (id) => titles().find((each) => each.id === id);
  const recolored = () => (fs.existsSync(docPath(root, 'modules/recolored.json')) ? JSON.parse(readDoc(root, 'modules/recolored.json').text).colors : null);
  const blur = () => page.evaluate(`document.activeElement?.blur?.()`);
  const openProperties = async () => {
    if (!(await page.evaluate(`Boolean(document.querySelector('[data-video-panel]'))`))) await page.evaluate(`document.querySelector('button[aria-label="Properties"]').click()`);
    const TAB = `[...document.querySelectorAll('[data-video-panel] [role="tab"]')].find((t) => t.textContent?.trim() === 'Properties')`;
    if (await page.evaluate(`Boolean(${TAB}) && ${TAB}.getAttribute('aria-selected') !== 'true'`)) await page.evaluate(`${TAB}.click()`);
    assert.ok(await page.waitFor(`document.querySelector('[data-testid="animation-titles-section"]')`, 10_000), 'Properties has Titles');
  };
  const home = async () => {
    await blur();
    let there = false;
    for (let i = 0; i < 10 && !there; i++) {
      await page.press('Home');
      there = await page.waitFor(`${PLAYHEAD} === 0`, 1_000);
    }
    assert.ok(there, 'the playhead goes to the start');
  };

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    run = cli(dir, { HOME: tmpDir('motion-titles-home'), OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-titles-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    root = path.join(tmpDir('motion-titles-film'), 'film');
    fs.cpSync(fixture, path.join(root, 'db'), { recursive: true });
    const { url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--json']);
    url = new URL('index.html', publicUrl).href;
    browser = await launch();
    page = await browser.load(url, { ready: READY });
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
    assert.ok(await page.waitFor(`document.querySelector('[data-title-handle="hello"]')`, 20_000), 'the first scene’s title has a handle');
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('adds a title from the tools at the playhead, takes its words, and undoes both', { ...T, skip: browserSkip }, async () => {
    await shots(page, 'motion-titles-handles.png');
    await page.evaluate(`document.querySelector('[data-play-row] button[aria-label="Next cut"]').click()`);
    await page.evaluate(`document.querySelector('[data-play-row] button[aria-label="Next cut"]').click()`);
    assert.ok(await page.waitFor(`${PLAYHEAD} >= 6`, 5_000), 'the playhead is on the closing scene');
    const ADD = `document.querySelector('[data-edit-tools] button[aria-label="Add title"]')`;
    assert.ok(await page.waitFor(`${ADD} && ${ADD}.getAttribute('aria-disabled') !== 'true'`, 10_000), 'Add title is offered');
    await page.evaluate(`${ADD}.click()`);
    assert.ok(await until(() => titles().length === 3, 10_000), 'hand-titles.json has the new title');
    const added = titles().find((each) => each.scene === 'close');
    assert.equal(added?.text, 'Title');
    // With the side panel shut and the agent idle, the words are typed right on the picture.
    assert.ok(await page.waitFor(`document.activeElement?.matches('[data-type-on-picture] textarea')`, 10_000), 'its words are in focus');
    await page.press('a', UNDO);
    await page.type('Goodbye');
    await page.press('Enter');
    assert.ok(await until(() => title(added.id)?.text === 'Goodbye', 10_000), 'the words are written');
    assert.ok(await page.waitFor(`document.querySelector('[data-title-handle="${added.id}"]')`, 10_000), 'the new title has a handle');
    await shots(page, 'motion-titles-added.png');

    await blur();
    await page.press('z', UNDO);
    assert.ok(await until(() => title(added.id)?.text === 'Title', 10_000), 'undo takes the words back');
    await page.press('z', UNDO);
    assert.ok(await until(() => titles().length === 2, 10_000), 'undo takes the title away');
  });

  it('moves a title on the picture with the arrow keys, as one step to undo', { ...T, skip: browserSkip }, async () => {
    await home();
    await openProperties();
    const HANDLE = `document.querySelector('[data-title-handle="hello"]')`;
    assert.ok(await page.waitFor(HANDLE, 10_000));
    await page.evaluate(`${HANDLE}.focus()`);
    await page.press('ArrowRight');
    await page.press('ArrowDown', { shift: true });
    assert.ok(await until(() => title('hello')?.x === 0.51 && title('hello')?.y === 0.32, 10_000), JSON.stringify(title('hello')));
    assert.ok(await page.waitFor(`document.querySelector('[data-title-row="hello"] input')?.value === 'Hello there'`, 5_000), 'Properties shows the picked title');
    await shots(page, 'motion-titles-moved.png');
    await blur();
    await page.press('z', UNDO);
    assert.ok(await until(() => title('hello')?.x === 0.5 && title('hello')?.y === 0.22, 10_000), 'undo puts it back');
  });

  it('shows each title on the lane under the scenes, and Shift and an arrow move one later', { ...T, skip: browserSkip }, async () => {
    assert.ok(await page.waitFor(`document.querySelectorAll('[data-title-lane] [data-title-chip]').length === 2`, 10_000), 'two chips on the lane');
    const CHIP = `document.querySelector('[data-title-chip="bars"] button')`;
    await page.evaluate(`${CHIP}.focus()`);
    await page.press('ArrowRight', { shift: true });
    assert.ok(await until(() => title('bars')?.from === 1.5 && title('bars')?.to === 3, 10_000), JSON.stringify(title('bars')));
    await shots(page, 'motion-titles-lane.png');
    await blur();
    await page.press('z', UNDO);
    assert.ok(await until(() => title('bars')?.from === 0.5 && title('bars')?.to === 2, 10_000), 'undo puts it back');
  });

  it('lists the film’s colors under Theme, changes one as an edited palette, and resets it', { ...T, skip: browserSkip }, async () => {
    if (!(await page.evaluate(`Boolean(document.querySelector('[data-video-panel]'))`))) await page.evaluate(`document.querySelector('button[aria-label="Properties"]').click()`);
    const THEME = `[...document.querySelectorAll('[data-video-panel] [role="tab"]')].find((t) => t.textContent?.trim() === 'Theme')`;
    assert.ok(await page.waitFor(THEME, 20_000), 'the Theme tab is offered');
    await page.evaluate(`${THEME}.click()`);
    assert.ok(await page.waitFor(`document.querySelector('[data-animation-colors]')`, 10_000), 'Theme has Colors');
    const ROWS = `[...document.querySelectorAll('[data-animation-colors] [data-animation-color]')].map((row) => row.getAttribute('data-animation-color')).join()`;
    assert.equal(await page.evaluate(ROWS), 'ground,ink,main,second,accent', 'the colors with a part show');
    // The others are under More colors, closed while none of them is changed.
    await page.evaluate(`document.querySelector('[data-animation-more-colors] [data-ui-section-head] button').click()`);
    assert.ok(await page.waitFor(`${ROWS} === 'ground,ink,main,second,accent,brand-teal,brand-sand,shadow'`, 5_000), await page.evaluate(ROWS));
    await shots(page, 'motion-colors-section.png');

    await page.evaluate(`document.querySelector('[data-animation-color="main"] button').click()`);
    const VALUE = `document.querySelector('[aria-label="Main color"] input[aria-label="Color value"]')`;
    assert.ok(await page.waitFor(VALUE, 10_000), 'the picker opens');
    await page.evaluate(`${VALUE}.focus(); ${VALUE}.select()`);
    await page.type('#00aa55');
    await page.press('Enter');
    assert.ok(await until(() => recolored()?.some((pair) => pair.was === '#fca311' && pair.v === '#00aa55') === true, 10_000), JSON.stringify(recolored()));
    assert.ok(await page.waitFor(`document.querySelector('[data-video-panel] button[role="radio"][aria-label="Edited palette"]')?.getAttribute('aria-checked') === 'true'`, 20_000), 'the palette shows the edited card');
    await page.press('Escape');
    assert.ok(await page.waitFor(`!document.querySelector('[aria-label="Main color"]')`, 5_000), 'the picker closes');
    await shots(page, 'motion-colors-edited.png');

    assert.ok(await page.waitFor(`document.querySelector('[data-animation-color="main"] [data-video-reset] button:not([disabled])')`, 10_000), 'the row can be reset');
    await page.evaluate(`document.querySelector('[data-animation-color="main"] [data-video-reset] button').click()`);
    assert.ok(await until(() => recolored() === null, 10_000), 'reset takes the change away');
  });
});

describe(`${TYPE} versions and aspect ratios`, { skip: skip() || (browserSkip && 'no Chrome') }, () => {
  let run, root, url, browser, page;
  const shots = screenshots();
  const fixture = path.join(repoRoot, 'test-artifacts', 'motion', 'bakery', 'db');
  const READY = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;
  const tile = (label) => `document.querySelector('[data-ratio-strip] [role="radio"][aria-label=${JSON.stringify(label)}]')`;
  const menuItem = (text) => `[...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent.trim() === ${JSON.stringify(text)})`;
  // What the main stage's film says it plays, by the ratios module's W.aspect.
  const ASPECT = `document.querySelector('iframe[title="Animation"]')?.contentWindow?.W?.aspect`;
  const STAGE_SHAPE = `(() => { const r = document.querySelector('iframe[title="Animation"]').getBoundingClientRect(); return Math.round((r.width / r.height) * 100) / 100; })()`;
  const records = () => (fs.existsSync(path.join(root, 'db', 'versions')) ? fs.readdirSync(path.join(root, 'db', 'versions')).sort() : []);

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    const home = tmpDir('motion-versions-home');
    run = cli(dir, { HOME: home, OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-versions-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    root = path.join(tmpDir('motion-versions-film'), 'film');
    fs.cpSync(fixture, path.join(root, 'db'), { recursive: true });
    const { url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--json']);
    url = new URL('index.html', publicUrl).href;
    browser = await launch();
    page = await browser.load(url, { ready: READY });
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('checks clean, each version through the film rules', T, async () => {
    const checked = await run.run(['check', root, '--json']);
    assert.equal(checked.code, 0, checked.stdout + checked.stderr);
    assert.deepEqual(checked.json.findings, []);
  });

  it('shows each version in each aspect ratio from the strip above the stage, the film laying out each frame', T, async () => {
    assert.ok(await page.waitFor(`document.querySelectorAll('[data-ratio-strip] [data-version-group]').length === 2`, 10_000), 'a group per version');
    const labels = await page.evaluate(`[...document.querySelectorAll('[data-ratio-strip] [role="radio"]')].map((tile) => tile.getAttribute('aria-label'))`);
    assert.deepEqual(labels.slice(0, 4), ['Original, Wide, 16:9', 'Original, Tall, 9:16', 'Original, Square, 1:1', 'Original, Portrait, 4:5']);
    assert.equal(labels[4], 'Night bake, Wide, 16:9');
    // The strip is a row of its own between the toolbar and the stage.
    const rows = await page.evaluate(`(() => { const strip = document.querySelector('[data-ratio-strip]').getBoundingClientRect(); const stage = document.querySelector('iframe[title="Animation"]').getBoundingClientRect(); return { height: strip.height, above: strip.bottom <= stage.top + 1 }; })()`);
    assert.deepEqual(rows, { height: 48, above: true });
    assert.ok(await page.waitFor(`${ASPECT} === '16:9'`, 10_000), 'the own frame');
    for (const [label, aspect, shape, file] of [
      ['Original, Tall, 9:16', '9:16', 0.56, 'versions-tall.png'],
      ['Original, Square, 1:1', '1:1', 1, 'versions-square.png'],
      ['Original, Portrait, 4:5', '4:5', 0.8, 'versions-portrait.png'],
    ]) {
      await clickOn(page, tile(label));
      assert.ok(await page.waitFor(`${tile(label)}?.getAttribute('aria-checked') === 'true' && ${ASPECT} === ${JSON.stringify(aspect)}`, 15_000), `${label} plays as ${aspect}`);
      assert.equal(await page.evaluate(STAGE_SHAPE), shape, `${label}: the stage's shape`);
      await shots(page, file);
    }
    await clickOn(page, tile('Night bake, Wide, 16:9'));
    assert.ok(await page.waitFor(`${ASPECT} === '16:9' && getComputedStyle(document.querySelector('iframe[title="Animation"]').contentDocument.querySelector('.ground')).backgroundColor === 'rgb(29, 35, 51)'`, 15_000), 'the night version');
    assert.deepEqual(page.problems.filter((p) => !p.includes('/favicon.ico')), []);
  });

  it('duplicates the open version, renames it, deletes it, and Undo brings it back', T, async () => {
    await clickOn(page, `document.querySelector('[data-ratio-add] button')`);
    await clickOn(page, menuItem('Duplicate'));
    assert.ok(await until(() => records().length === 2, 10_000), 'a second record');
    assert.ok(await page.waitFor(`document.querySelectorAll('[data-ratio-strip] [data-version-group]').length === 3`, 10_000));
    const copy = records().find((name) => name !== 'vnight1.json');
    assert.equal(readDoc(root, `versions/${copy.slice(0, -5)}`).name, 'Copy of Night bake');
    // The copy opens; its tile's own menu comes from a click on it, as from Enter.
    const open = `document.querySelector('[data-ratio-strip] [data-version-tile="${copy.slice(0, -5)}"][aria-checked="true"]')`;
    assert.ok(await page.waitFor(open, 10_000), 'the copy is open');
    await clickOn(page, open);
    await clickOn(page, menuItem('Rename'));
    assert.ok(await page.waitFor(`document.querySelector('[role="dialog"] input[aria-label="Name"]')`, 5_000));
    await page.evaluate(`(() => { const input = document.querySelector('[role="dialog"] input[aria-label="Name"]'); input.focus(); input.select(); })()`);
    await page.type('Sunday loaf');
    await page.press('Enter');
    assert.ok(await until(() => readDoc(root, `versions/${copy.slice(0, -5)}`).name === 'Sunday loaf', 10_000), 'renamed');
    assert.ok(await page.waitFor(`!document.querySelector('[role="dialog"]') && document.activeElement === ${open}`, 5_000), 'the focus is back on the tile');
    await clickOn(page, open);
    await clickOn(page, menuItem('Delete'));
    assert.ok(await until(() => records().length === 1, 10_000), 'deleted');
    assert.ok(await page.waitFor(textIn('Sunday loaf deleted'), 5_000));
    await clickOn(page, buttonNamed('Undo'));
    assert.ok(await until(() => records().length === 2, 10_000), 'Undo put it back');
    assert.equal(readDoc(root, `versions/${copy.slice(0, -5)}`).name, 'Sunday loaf');
  });

  it('lays every version and aspect ratio side by side, each board on its own rail, and Escape goes back', T, async () => {
    await clickOn(page, buttonNamed('Side by side'));
    assert.ok(await page.waitFor(`document.querySelectorAll('[data-film-grid] [data-grid-board]').length === 12`, 10_000), 'twelve boards');
    assert.ok(await page.waitFor(`document.querySelectorAll('[data-film-grid] iframe').length >= 6`, 20_000), 'the open board and those nearest it play');
    await shots(page, 'versions-grid.png');
    const before = await page.evaluate(`document.querySelector('[data-film-grid] [role="group"][aria-label="Zoom"]')?.textContent`);
    await clickOn(page, buttonNamed('Zoom in'));
    assert.ok(await page.waitFor(`document.querySelector('[data-film-grid] [role="group"][aria-label="Zoom"]')?.textContent !== ${JSON.stringify(before)}`, 5_000), 'zoomed');
    // Closed and opened again soon, the boards take back their players as they were: no frame loads again.
    await page.evaluate(`(() => {
      window.__gridFrames = [...document.querySelectorAll('[data-film-grid] iframe')];
      for (const frame of window.__gridFrames) frame.addEventListener('load', () => { frame.dataset.loadedAgain = ''; });
    })()`);
    await page.press('Escape');
    assert.ok(await page.waitFor(`!document.querySelector('[data-film-grid]')`, 5_000), 'back to one at a time');
    await clickOn(page, buttonNamed('Side by side'));
    assert.ok(
      await page.waitFor(`(() => {
        const frames = [...document.querySelectorAll('[data-film-grid] iframe')];
        return frames.length >= 6 && frames.every((frame) => window.__gridFrames.includes(frame) && !('loadedAgain' in frame.dataset));
      })()`, 10_000),
      'the boards came back without loading again',
    );
    await page.press('Escape');
    assert.ok(await page.waitFor(`!document.querySelector('[data-film-grid]')`, 5_000));
  });

  it('draws stills of another version in another aspect ratio', { ...T, timeout: 180_000 }, async () => {
    const out = tmpDir('motion-versions-stills');
    const stills = await run.run(['stills', root, '--at', '2.5', '--version', 'vnight1', '--ratio', '9:16', '--scale', '0.25', '--out', out], { timeout: 150_000 });
    assert.equal(stills.code, 0, stills.stdout + stills.stderr);
    assert.match(stills.stdout, /"width":1080,"height":1920/);
    assert.ok(fs.existsSync(path.join(out, 't_2.500.png')));
    const unknown = await run.run(['stills', root, '--at', '1', '--version', 'vday']);
    assert.notEqual(unknown.code, 0);
    assert.match(unknown.stdout + unknown.stderr, /No version vday/);
  });

  it('asks for an aspect ratio the film lacks, copying the ask when no agent waits', T, async () => {
    const scenes = JSON.parse(readDoc(root, 'modules/scenes.json').text);
    const wrote = await run.run(['write-db', root, JSON.stringify([{ op: 'set', path: 'modules/scenes.json', data: { kind: 'json', text: JSON.stringify({ ...scenes, ratios: ['9:16'] }) } }])]);
    assert.equal(wrote.code, 0, wrote.stdout + wrote.stderr);
    // A click on the tile already open opens its menu instead.
    if ((await page.evaluate(`${tile('Original, Wide, 16:9')}.getAttribute('aria-checked')`)) !== 'true') await clickOn(page, tile('Original, Wide, 16:9'));
    // The animation frames have no strip at all, so only the editor can confirm that the change arrived.
    assert.ok(await page.waitFor(`${tile('Original, Wide, 16:9')}?.getAttribute('aria-checked') === 'true' && !${tile('Original, Square, 1:1')}`, 10_000), 'square is no longer listed');
    await clickOn(page, `document.querySelector('[data-ratio-add] button')`);
    assert.ok(await page.waitFor(`document.querySelectorAll('[role="menuitem"]').length > 3`, 5_000), 'the menu opens');
    const rows = await page.evaluate(`[...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent.trim())`);
    assert.ok(rows.some((row) => row.startsWith('Square')), `the menu offers Square: ${rows.join(' | ')}`);
    await clickOn(page, `[...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent.trim().startsWith('Square'))`);
    assert.ok(await page.waitFor(textIn('Go back to the chat'), 5_000), 'the ask is copied for the chat');
    await shots(page, 'versions-ask-ratio.png');
  });
});

// The agent's change taken back from the page, and what the views do around it: on the bakery film, with a waiting agent
// (`wait`) whose writes (`write-db`) are the host's sign it is at work. A first write outside the film starts the turn,
// so the page has read the film before the agent changes it; the turn ends 8 s after the last write, and 2 s more.
// Then the strip over the stage in both layouts, the boards of another view held while an export runs, the grid
// panned by drag and wheel, and an MP4 of another version in another aspect ratio exported from its board.
describe(`${TYPE} the agent's undo, held views and the grid's export`, { skip: skip() || (browserSkip && 'no Chrome') }, () => {
  let run, root, url, browser, page, downloads, waiter;
  const shots = screenshots();
  const fixture = path.join(repoRoot, 'test-artifacts', 'motion', 'bakery', 'db');
  const READY = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;
  const REDO = process.platform === 'darwin' ? { meta: true, shift: true } : { ctrl: true, shift: true };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const write = async (writes) => {
    const wrote = await run.run(['write-db', root, JSON.stringify(writes)]);
    assert.equal(wrote.code, 0, wrote.stdout + wrote.stderr);
  };
  // The toast's own button: the one in the toast that says `text`.
  const toastButton = (text, name) =>
    `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(name)} && [1, 2, 3, 4].some((up) => { let at = b; for (let i = 0; i < up; i++) at = at?.parentElement; return at?.textContent.includes(${JSON.stringify(text)}); }))`;
  const GRID = `document.querySelector('[data-film-grid] [data-grid-pan]')`;
  const board = (label) => `document.querySelector('[data-film-grid] [data-grid-board][aria-label=${JSON.stringify(label)}]')`;
  const tile = (label) => `document.querySelector('[data-ratio-strip] [role="radio"][aria-label=${JSON.stringify(label)}]')`;

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    const home = tmpDir('motion-undo-home');
    downloads = path.join(home, 'Downloads');
    run = cli(dir, { HOME: home, OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-undo-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    root = path.join(tmpDir('motion-undo-film'), 'film');
    fs.cpSync(fixture, path.join(root, 'db'), { recursive: true });
    const { url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--json']);
    url = new URL('index.html', publicUrl).href;
    browser = await launch();
    page = await browser.load(url, { ready: READY });
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
  });

  after(async () => {
    waiter?.child.kill();
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('offers to undo the agent’s change once its turn ends, and Undo puts the scene back exactly', { ...T, timeout: 120_000 }, async () => {
    waiter = await run.start(['wait', root, '--timeout', '110'], { firstLine: false });
    const was = readDoc(root, 'modules/scene-oven.js');
    // Idle a while first: a turn that starts right after another may have begun unseen.
    await sleep(4_000);
    await write([{ op: 'set', path: 'notes/turn', data: { v: 1, n: 1 } }]);
    await sleep(2_000);
    await write([{ op: 'set', path: 'modules/scene-oven.js', data: { ...was, text: `${was.text}\n// the agent was here` } }]);
    assert.ok(await page.waitFor(`${toastButton('The agent changed the edit', 'Undo')}`, 40_000), 'the toast offers Undo once the turn ends');
    await shots(page, 'agent-undo-toast.png');
    await clickOn(page, toastButton('The agent changed the edit', 'Undo'));
    assert.ok(await until(() => JSON.stringify(readDoc(root, 'modules/scene-oven.js')) === JSON.stringify(was), 15_000), 'the scene is back as it was');
    assert.deepEqual(readDoc(root, 'modules/scene-oven.js'), was);
    assert.ok(await page.waitFor(`!${toastButton('The agent changed the edit', 'Undo')}`, 10_000), 'the toast is gone');
    assert.ok(await page.waitFor(`document.activeElement?.matches('button[data-video-play]')`, 5_000), 'the focus is on Play');
  });

  it('won’t redo the change while the agent is at work again, and writes nothing', { ...T, timeout: 60_000 }, async () => {
    const was = readDoc(root, 'modules/scene-oven.js');
    await write([{ op: 'set', path: 'notes/turn', data: { v: 1, n: 2 } }]);
    await sleep(2_000);
    await page.evaluate(`document.activeElement?.blur?.()`);
    await page.press('z', REDO);
    assert.ok(await page.waitFor(textIn('The agent is working. Try again when it’s done.'), 10_000), 'says the agent is working');
    await sleep(1_000);
    assert.deepEqual(readDoc(root, 'modules/scene-oven.js'), was);
    waiter.child.kill();
    await waiter.exited;
    waiter = null;
  });

  it('keeps the strip over the stage in film mode and with the one bar at the bottom', T, async () => {
    const where = `JSON.stringify((() => { const strip = document.querySelector('[data-ratio-strip]').getBoundingClientRect(); const stage = document.querySelector('iframe[title="Animation"]').getBoundingClientRect(); return { film: Boolean(document.querySelector('[data-edit-tools]')), above: strip.bottom <= stage.top + 1, height: strip.height }; })())`;
    // The layout settles once the bars are measured at the new width.
    const settled = async (film) => {
      const want = JSON.stringify({ film, above: true, height: 48 });
      assert.ok(await until(async () => (await page.evaluate(where)) === want && (await sleep(400), (await page.evaluate(where)) === want), 10_000), `${want}: ${await page.evaluate(where)}`);
    };
    try {
      await settled(true);
      await shots(page, 'strip-film-mode.png');
      await page.cdp('Emulation.setDeviceMetricsOverride', { width: 560, height: 860, deviceScaleFactor: 1, mobile: false });
      await settled(false);
      await shots(page, 'strip-one-bar.png');
    } finally {
      await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
    }
    await settled(true);
  });

  it('keeps trackpad pinches on the version grid over its floating zoom controls', T, async () => {
    await clickOn(page, buttonNamed('Side by side'));
    const control = `document.querySelector('[data-film-grid] [role="group"][aria-label="Zoom"] button')`;
    const picture = `${GRID}?.querySelector('[data-grid-board]')`;
    try {
      assert.ok(await page.waitFor(`${picture}?.getBoundingClientRect().height > 0`));
      await checkCanvasPinch(page, control, async () => ({ zoom: await page.evaluate(`${picture}.getBoundingClientRect().height`) }));
    } finally {
      await page.press('Escape');
      assert.ok(await goneFromPage(page, '[data-film-grid]'));
    }
  });

  it('pans the grid by dragging the space between boards and by the wheel; the zoom’s own button fits it back', T, async () => {
    await clickOn(page, buttonNamed('Side by side'));
    assert.ok(await page.waitFor(`document.querySelectorAll('[data-film-grid] [data-grid-board]').length > 4`, 10_000));
    for (let i = 0; i < 4; i++) await clickOn(page, buttonNamed('Zoom in'));
    assert.ok(await page.waitFor(`${GRID}.scrollWidth > ${GRID}.clientWidth + 200 && ${GRID}.scrollHeight > ${GRID}.clientHeight + 200`, 5_000), 'zoomed past the room');
    const scroll = async () => JSON.parse(await page.evaluate(`JSON.stringify([${GRID}.scrollLeft, ${GRID}.scrollTop])`));
    const box = JSON.parse(await page.evaluate(`JSON.stringify(${GRID}.getBoundingClientRect())`));
    const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
    await page.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: 120 });
    assert.ok(await until(async () => (await scroll())[1] >= 100, 3_000), `the wheel moves it down: ${await scroll()}`);
    await page.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: 120, modifiers: 8 });
    assert.ok(await until(async () => (await scroll())[0] >= 100, 3_000), `Shift turns it sideways: ${await scroll()}`);
    // A point on the grid's own background (not a board) to drag from.
    const spot = JSON.parse(await page.evaluate(`JSON.stringify((() => {
      const grid = ${GRID}; const r = grid.getBoundingClientRect();
      for (let sy = r.top + 6; sy < r.bottom - 60; sy += 8) for (let sx = r.left + 6; sx < r.right - 6; sx += 8) {
        const hit = document.elementFromPoint(sx, sy);
        if (hit && grid.contains(hit) && !hit.closest('[data-grid-cell]')) return [sx, sy];
      }
      return null;
    })())`));
    assert.ok(spot, 'the grid has background to drag');
    const [left, top] = await scroll();
    await page.dragMouse(spot, [spot[0] - 60, spot[1] - 40]);
    const [afterLeft, afterTop] = await scroll();
    assert.ok(afterLeft - left >= 50 && afterTop - top >= 30, `the drag pans it: ${left},${top} → ${afterLeft},${afterTop}`);
    await clickOn(page, `[...document.querySelectorAll('[data-film-grid] [role="group"][aria-label="Zoom"] button')].find((b) => /fit all/.test(b.getAttribute('aria-label') ?? ''))`);
    assert.ok(await until(async () => (await scroll()).every((at) => at === 0), 3_000), 'fit puts it back');
  });

  it('exports another version in another aspect ratio from its board, holding the other boards while it runs', { ...T, timeout: 300_000, skip: ffmpegSkip }, async (t) => {
    const label = 'Night bake, Tall, 9:16';
    assert.ok(await page.waitFor(board(label), 10_000), JSON.stringify(await page.evaluate(`[...document.querySelectorAll('[data-grid-board]')].map((b) => b.getAttribute('aria-label'))`)));
    const more = `${board(label)}.parentElement.querySelector('button[aria-label^="Options for"]')`;
    await page.evaluate(`${board(label)}.scrollIntoView({ block: 'center', inline: 'center' })`);
    await clickOn(page, more);
    assert.ok(await page.waitFor(`document.querySelectorAll('[role="menuitem"]').length > 0`, 5_000), 'the board’s menu opens');
    const rows = await page.evaluate(`[...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent.trim())`);
    // A whole version that isn't a variation offers variations; the last one in the strip can only move left.
    assert.deepEqual(rows, ['Export', 'Ask the agent for variations', 'Rename', 'Duplicate', 'Move to page', 'Move left', 'Delete']);
    await clickOn(page, `[...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent.trim() === 'Export')`);
    // The board is shown first; the export opens once the stage has it.
    assert.ok(await page.waitFor(`${board(label)}?.getAttribute('aria-current') === 'true' && document.querySelector('[role="dialog"]') && !document.querySelector('[role="dialog"]').textContent.includes('Checking this browser')`, 20_000), 'the export opens on the night version, tall');
    // The film is laid out in other ratios: the export makes it in this shape only, without asking for another.
    assert.equal(await page.evaluate(`document.querySelectorAll('[role="dialog"] [aria-label="Shape"]').length`), 0);
    const MP4 = `document.querySelector('[role="dialog"] button[aria-label="An MP4 video with its sound"]')`;
    if (!(await page.waitFor(`!!${MP4}`, 10_000))) {
      t.skip('this browser cannot make an MP4');
      return;
    }
    await page.evaluate(`${MP4}.click()`);
    await shots(page, 'grid-export-dialog.png');
    const actions = '[role="dialog"]:not([data-toast]) button:enabled';
    const exportButton = `Array.from(document.querySelectorAll('${actions}')).find(action => action.innerText.trim() === 'Export')`;
    assert.ok(await page.waitFor(exportButton, 20_000), 'the tall cut is ready to export');
    // A short export can finish between DevTools polls. Observe the other board before clicking.
    const held = await page.evaluate(`new Promise(resolve => {
      const check = () => {
        const other = ${board('Original, Wide, 16:9')};
        if (other?.getAttribute('aria-disabled') === 'true' && other.title === 'Exporting. Playback returns when it\u2019s done.') finish(true);
      };
      const observer = new MutationObserver(check);
      const finish = result => { observer.disconnect(); clearTimeout(timer); resolve(result); };
      const timer = setTimeout(() => finish(false), 20000);
      observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['aria-disabled', 'title'] });
      ${exportButton}.click();
    })`);
    assert.ok(held, 'the other boards are held');
    assert.ok(await until(() => fs.existsSync(downloads) && fs.readdirSync(downloads).some((file) => file.endsWith('.mp4')), 240_000, 500), 'an MP4 file is saved');
    const file = path.join(downloads, fs.readdirSync(downloads).find((one) => one.endsWith('.mp4')));
    let size = -1;
    await until(() => {
      const now = fs.statSync(file).size;
      const still = now > 0 && now === size;
      size = now;
      return still;
    }, 20_000, 1000);
    const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]);
    const [width, height] = String(probe.stdout).trim().split(',').map(Number);
    assert.equal(Math.round((width / height) * 100), 56, `a tall video: ${width}×${height}`);
    // The night version's ground, in the corner.
    const made = spawnSync('ffmpeg', ['-v', 'error', '-ss', '1', '-i', file, '-frames:v', '1', '-vf', 'scale=9:16:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    assert.equal(made.status, 0, String(made.stderr));
    const corner = [...made.stdout.subarray(0, 3)];
    assert.ok([0x1d, 0x23, 0x33].every((v, i) => Math.abs(corner[i] - v) <= 16), `the night ground ${corner}`);
    t.diagnostic(`${path.basename(file)}: ${width}×${height}, corner ${corner}`);
    assert.ok(await page.waitFor(`${board('Original, Wide, 16:9')}?.getAttribute('aria-disabled') !== 'true'`, 30_000), 'the boards come back once it is done');
  });
});

// Captions of a video scene typed on the page (the scene's menu, What’s said, a caption's own field and its Start, an
// SRT or VTT file, the caption on the paused picture, the Captions row of the timeline), and photos and several files
// added at once. The clip, the picture and the caption files are made here; without ffmpeg these are skipped.
describe(`${TYPE} captions and photos`, { skip: skip() || (browserSkip && 'no Chrome') || ffmpegSkip }, () => {
  let run, root, url, browser, page, media, downloads;

  const READY = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;
  const sceneCode = `const FROM = 0;
kit.scene('talk', {
  init(kit) {
    kit.stage.append(kit.video('talk.mp4', { sound: true, from: FROM, style: 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain' }));
  },
  render() {},
});
`;
  const endCode = `kit.scene('end', {
  init(kit) {
    kit.stage.append(kit.h('<div style="position:absolute;inset:0;display:grid;place-content:center;font:600 40px system-ui">The end</div>'));
  },
  render() {},
});
`;
  const moduleText = () => readDoc(root, 'modules/scene-talk.js').text;
  const said = () => {
    const line = /^const SAID = (.*);$/m.exec(moduleText());
    return line === null ? null : JSON.parse(line[1]);
  };
  const ITEM = (label) => `[...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent.trim() === '${label}')`;
  const FIELD = (label) => `document.querySelector('textarea[aria-label="${label}"]')`;
  const center = (target, expression) => target.evaluate(`(() => { const r = ${expression}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const setFiles = async (target, selector, files) => {
    const { root: doc } = await target.cdp('DOM.getDocument', { depth: 0 });
    const { nodeId } = await target.cdp('DOM.querySelector', { nodeId: doc.nodeId, selector });
    await target.cdp('DOM.setFileInputFiles', { nodeId, files });
  };

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    const home = tmpDir('motion-said-home');
    downloads = path.join(home, 'Downloads');
    run = cli(dir, { HOME: home, OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-said-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    media = tmpDir('motion-said-media');
    const clip = path.join(media, 'talk.mp4');
    const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=330',
      '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', '-y', clip], { encoding: 'utf8' });
    assert.equal(made.status, 0, made.stderr);
    const short = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=550',
      '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', '-y', path.join(media, 'short.mp4')], { encoding: 'utf8' });
    assert.equal(short.status, 0, short.stderr);
    const picture = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x90', '-frames:v', '1', '-y', path.join(media, 'shop.png')], { encoding: 'utf8' });
    assert.equal(picture.status, 0, picture.stderr);
    fs.writeFileSync(path.join(media, 'talk.vtt'), 'WEBVTT\n\n00:00.200 --> 00:01.400\n<v Ana>From the file</v>\n\n00:02.000 --> 00:03.000\nSecond &amp; last\n');
    const srt = '1\r\n00:00:00,500 --> 00:00:01,500\r\n<i>你好</i>\r\n';
    fs.writeFileSync(path.join(media, 'talk.srt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(srt, 'utf16le')]));

    root = path.join(tmpDir('motion-said-film'), 'film');
    const { url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--title', 'Said film', '--json']);
    url = new URL('index.html', publicUrl).href;
    const uploaded = await run.run(['upload', root, clip]);
    assert.equal(uploaded.code, 0, uploaded.stdout + uploaded.stderr);
    const [ref] = uploaded.stdout.trim().split('\n')[0].split('\t');
    const scenes = { ...SCENES_JSON, fonts: {}, palettes: [], scenes: [
      { id: 'talk', name: 'Talk', dur: 4, desc: 'Someone talks.' },
      { id: 'end', name: 'End', dur: 2, desc: 'A closing card.' },
    ] };
    const wrote = await run.run(['write-db', root, JSON.stringify([
      { op: 'set', path: 'film/meta', data: { v: 1, title: 'Said film', updatedAt: Date.now() } },
      { op: 'set', path: 'assets/talk.mp4', data: { ref, mime: 'video/mp4', w: 320, h: 180, note: 'a test pattern with a tone, 0–4 s' } },
      { op: 'set', path: 'modules/scenes.json', data: { kind: 'json', text: JSON.stringify(scenes) } },
      { op: 'set', path: 'modules/scene-talk.js', data: { kind: 'js', text: sceneCode } },
      { op: 'set', path: 'modules/scene-end.js', data: { kind: 'js', text: endCode } },
      { op: 'set', path: 'film/script', data: { code: 'window.CUT = kit.scenes();' } },
    ])]);
    assert.equal(wrote.code, 0, wrote.stdout + wrote.stderr);
    browser = await launch();
    page = await browser.load(url, { ready: READY });
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('types what is said from the scene’s menu, then changes, moves and reads captions from files', { ...T, timeout: 120_000, skip: browserSkip }, async () => {
    const OPTIONS = `document.querySelector('button[aria-label="Talk, scene 1, scene options"]')`;
    assert.ok(await page.waitFor(OPTIONS, 20_000), 'the scene is on the timeline');
    assert.ok(await page.waitFor(`document.querySelector('[data-trim="start"][aria-label^="Start of Talk"]')`, 10_000), 'the page has read the scene');
    const options = await center(page, OPTIONS);
    await page.click(options.x, options.y);
    assert.ok(await page.waitFor(ITEM('Add captions'), 10_000), 'a clip with sound offers captions');
    const item = await center(page, ITEM('Add captions'));
    await page.click(item.x, item.y);
    assert.ok(await page.waitFor(`document.activeElement === ${FIELD('What’s said')}`, 10_000), 'the words field has the caret');
    await page.type('Hello there. How are you?');
    await page.press('Enter');
    assert.ok(await until(() => said() !== null, 10_000), 'the scene has a SAID line');
    assert.deepEqual(said().map(({ text }) => text), ['Hello there.', 'How are you?']);
    assert.match(moduleText(), /from: FROM, captions: SAID/);
    assert.equal(said().at(-1).at + said().at(-1).dur, 4, 'spread over the whole scene');

    assert.ok(await page.waitFor(`document.querySelectorAll('[data-caption-lane] button').length === 2`, 10_000), 'the Captions row of the timeline shows both');
    await page.evaluate(`document.querySelector('[data-caption-lane] button[tabindex="0"]').focus()`);
    await page.press('End');
    assert.match(await page.evaluate(`document.activeElement?.getAttribute('aria-label') ?? ''`), /^How are you\? \(/, 'End goes to the last caption');

    await page.evaluate(`${FIELD('Caption 1')}.focus(); ${FIELD('Caption 1')}.select()`);
    await page.type('Hi');
    await page.press('Enter');
    assert.ok(await until(() => said()?.[0]?.text === 'Hi', 10_000), 'a caption’s words change');

    await page.evaluate(`${FIELD('Caption 2')}.focus()`);
    assert.ok(await page.waitFor(`document.querySelector('input[aria-label="Start of caption 2, in seconds"]')`, 10_000), 'the picked caption shows its Start');
    const startWas = said()[1].at;
    await page.evaluate(`document.querySelector('input[aria-label="Start of caption 2, in seconds"]').focus()`);
    await page.press('ArrowUp');
    assert.ok(await until(() => said()[1].at > startWas, 10_000), 'the Start field moves the caption');

    const FILE = `[data-captions-of="talk"] input[type="file"]`;
    await setFiles(page, FILE, [path.join(media, 'talk.vtt')]);
    assert.ok(await until(() => said()?.[0]?.text === 'Ana: From the file', 10_000), 'a VTT file replaces them');
    assert.deepEqual(said(), [
      { at: 0.2, dur: 1.2, text: 'Ana: From the file' },
      { at: 2, dur: 1, text: 'Second & last' },
    ]);
    await setFiles(page, FILE, [path.join(media, 'talk.srt')]);
    assert.ok(await until(() => said()?.[0]?.text === '你好', 10_000), 'a UTF-16 SRT file is read too');
  });

  it('changes the caption on the paused picture, and focus goes back to Play', { ...T, skip: browserSkip }, async () => {
    assert.ok(await page.waitFor(`document.querySelector('[data-caption-lane] button')`, 10_000));
    const chip = await center(page, `document.querySelector('[data-caption-lane] button')`);
    await page.click(chip.x, chip.y);
    assert.ok(await page.waitFor(`document.querySelector('[data-caption-spot]')`, 15_000), 'the caption on the picture can be pressed');
    await page.evaluate(`document.querySelector('[data-caption-spot]').click()`);
    assert.ok(await page.waitFor(`document.activeElement === ${FIELD('Caption 1 on the picture')}`, 10_000), 'its field opens with the caret');
    assert.equal(await page.evaluate(`(() => { const f = document.activeElement; return f.selectionStart === f.value.length; })()`), true);
    await page.type('!');
    await page.press('Enter');
    assert.ok(await until(() => said()?.[0]?.text === '你好!', 10_000), 'Enter keeps the words');
    assert.ok(await page.waitFor(`document.activeElement?.getAttribute('aria-label') === 'Play'`, 10_000), 'focus is back on Play');
  });

  it('opens the row’s card from the keyboard: Redo with the agent, and Edit captions with the caret in them', { ...T, skip: browserSkip }, async () => {
    await page.evaluate(`document.querySelector('[data-caption-track]').focus()`);
    await page.press('Enter');
    assert.ok(await page.waitFor(`document.querySelector('[data-caption-card]')`, 10_000), 'Enter opens the card');
    const buttons = JSON.parse(await page.evaluate(`JSON.stringify([...document.querySelectorAll('[data-caption-card] button')].map((button) => button.textContent.trim() || button.getAttribute('aria-label')))`));
    assert.deepEqual(buttons, ['Close', 'Redo with the agent', 'Hide captions', 'Edit captions']);
    await page.press('Escape');
    assert.ok(await page.waitFor(`!document.querySelector('[data-caption-card]') && document.activeElement?.hasAttribute('data-caption-track')`, 10_000), 'Escape closes it, back on the row');
    await page.press('Enter');
    assert.ok(await page.waitFor(`document.querySelector('[data-caption-type]')`, 10_000));
    await page.evaluate(`document.querySelector('[data-caption-type]').click()`);
    const inCaptions = await page.waitFor(`document.activeElement?.closest('[data-captions-of="talk"]') && document.activeElement.tagName === 'TEXTAREA'`, 10_000);
    assert.ok(inCaptions, await page.evaluate(`(document.activeElement?.outerHTML ?? '').slice(0, 160) + ' | ' + [...document.querySelectorAll('[data-captions-of]')].map((one) => one.getAttribute('data-captions-of')).join(',')`));
  });

  it('keeps a viewer\u2019s caption switch separate from the film setting, without losing the words', { ...T, skip: browserSkip }, async () => {
    const editorSwitch = `document.querySelector('[data-caption-card] [data-film-captions]')`;
    const viewerSwitch = (verb) => `document.querySelector('[data-video-transport] button[aria-label="${verb} captions in player"]')`;
    const hidden = () => fs.existsSync(docPath(root, 'modules/laid.json')) && JSON.parse(readDoc(root, 'modules/laid.json').text).captions?.off === true;
    const original = said();
    await page.press('Escape');
    assert.ok(await page.waitFor(viewerSwitch('Hide'), 10_000));
    await page.evaluate(`${viewerSwitch('Hide')}.click()`);
    assert.ok(await page.waitFor(viewerSwitch('Show'), 10_000));
    assert.equal(hidden(), false);
    await page.evaluate(`${viewerSwitch('Show')}.click()`);
    for (const hide of [true, false]) {
      await page.evaluate(`document.querySelector('[data-caption-track]').focus()`);
      await page.press('Enter');
      assert.ok(await page.waitFor(editorSwitch, 10_000));
      assert.equal(await page.evaluate(`${editorSwitch}.textContent.trim()`), hide ? 'Hide captions' : 'Show captions');
      await page.evaluate(`${editorSwitch}.click()`);
      assert.ok(await until(() => hidden() === hide, 10_000));
      assert.ok(await page.waitFor(viewerSwitch(hide ? 'Show' : 'Hide'), 10_000));
      assert.deepEqual(said(), original);
    }
  });

  it('lists the captions in Read as text and saves them as a subtitles file', { ...T, skip: browserSkip }, async () => {
    const MENU = (name) => `[...document.querySelectorAll('[role="menu"] [role^="menuitem"]')].find((item) => item.textContent.trim() === ${JSON.stringify(name)})`;
    await page.evaluate(`document.querySelector('[data-video-more]').click()`);
    assert.ok(await page.waitFor(MENU('Read as text'), 10_000));
    await page.evaluate(`${MENU('Read as text')}.click()`);
    assert.ok(await page.waitFor(`(document.querySelector('[data-video-read]')?.textContent ?? '').includes('你好!')`, 20_000), 'what the video says is read out');
    const SAVE = `document.querySelector('[data-video-read] [data-save-subtitles]')`;
    assert.ok(await page.waitFor(`${SAVE} && !${SAVE}.disabled`, 10_000), 'captions can be saved');
    await page.evaluate(`${SAVE}.click()`);
    const file = path.join(downloads, 'Said film subtitles.zip');
    assert.ok(await until(() => fs.existsSync(file) && fs.statSync(file).size > 0, 10_000), 'the subtitles are saved');
    const listed = spawnSync('unzip', ['-Z1', file], { encoding: 'utf8' });
    if (listed.status === 0) {
      assert.deepEqual(listed.stdout.trim().split('\n'), ['Said film.srt']);
      const srt = spawnSync('unzip', ['-p', file, 'Said film.srt'], { encoding: 'utf8' }).stdout;
      assert.match(srt, /^1\n00:00:00,500 --> 00:00:01,500\n你好!\n/);
    }
  });

  it('adds a video on its own row at the playhead while the rows show, shown whole', { ...T, timeout: 180_000, skip: browserSkip }, async (t) => {
    // A shape laid first puts the rows on the timeline.
    const SHAPES = `document.querySelector('[data-laid-add]')`;
    assert.ok(await page.waitFor(SHAPES, 20_000), 'shapes can be laid');
    const shapes = await center(page, SHAPES);
    await page.click(shapes.x, shapes.y);
    const RECTANGLE = `document.querySelector('[role="menuitem"][data-add-shape="rect"]')`;
    assert.ok(await page.waitFor(RECTANGLE, 10_000), 'the shapes menu offers Rectangle');
    await page.evaluate(`${RECTANGLE}.click()`);
    assert.ok(await page.waitFor(`document.querySelector('[data-laid-rows] [data-laid-id]')`, 20_000), 'the rows show');
    await page.press('Escape');
    const TOOL = `document.querySelector('button[aria-label="Media"], button[aria-label="Add video or photo"]')`;
    assert.ok(await page.waitFor(TOOL, 20_000));
    await page.evaluate(`${TOOL}.click()`);
    assert.ok(await page.waitFor(ITEM('Video'), 10_000), 'the add menu offers Video');
    await page.evaluate(`${ITEM('Video')}.click()`);
    assert.ok(await page.waitFor(`document.querySelector('[role="dialog"] input[type="file"]')`, 10_000));
    await setFiles(page, '[role="dialog"] input[type="file"]', [path.join(media, 'short.mp4')]);
    const ADD = `[...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === 'Add')`;
    assert.ok(await page.waitFor(`${ADD} && !${ADD}.disabled`, 30_000), 'the part can be added');
    assert.equal(await page.evaluate(`document.querySelector('[role="dialog"] [data-add-row]') === null`), true, 'added from the toolbar, it goes on a row anyway');
    await page.evaluate(`${ADD}.click()`);
    // The new item's card opens beside the stage too, so every open dialog is read.
    const DIALOGS = `[...document.querySelectorAll('[role="dialog"]')].map((one) => one.textContent).join(' | ')`;
    const OUTCOME = `(() => { const text = ${DIALOGS}; return text.includes('Added on its own row at the playhead.') ? 'added' : text.includes('can’t prepare videos') ? 'no-encoder' : ''; })()`;
    await page.waitFor(OUTCOME, 120_000);
    const outcome = await page.evaluate(OUTCOME);
    if (outcome === 'no-encoder') {
      await page.press('Escape');
      return t.skip('this Chrome has no H.264 encoder');
    }
    assert.equal(outcome, 'added', await page.evaluate(DIALOGS));
    const laid = () => (fs.existsSync(docPath(root, 'modules/laid.json')) ? JSON.parse(readDoc(root, 'modules/laid.json').text) : { items: [] });
    assert.ok(await until(() => laid().items.some((item) => item.kind === 'video'), 10_000), 'laid.json has the video');
    const video = laid().items.find((item) => item.kind === 'video');
    assert.equal(video.fit, 'contain');
    assert.equal(video.box, undefined, 'it fills the frame');
    assert.ok(Math.abs(video.dur - 2) < 0.2, String(video.dur));
    assert.equal(readDoc(root, `assets/${video.asset}`).mime, 'video/mp4');
    assert.equal(JSON.parse(readDoc(root, 'modules/scenes.json').text).scenes.length, 2, 'no scene is added');
    const DONE = `[...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === 'Done')`;
    assert.equal(await page.evaluate(`document.activeElement === ${DONE}`), true, 'focus goes to Done');
    await page.evaluate(`${DONE}.click()`);
    assert.ok(await page.waitFor(`!document.querySelector('[role="dialog"]')`, 10_000));
  });

  it('adds a photo with its length and description, and several files at once', { ...T, timeout: 240_000, skip: browserSkip }, async (t) => {
    const blank = path.join(tmpDir('motion-said-blank'), 'film');
    const { url: blankUrl } = await run.json(['open', blank, '--type', TYPE, '--title', 'Photo film', '--json']);
    const other = await browser.load(new URL('index.html', blankUrl).href, { ready: READY });
    try {
      const ADD = `document.querySelector('button[aria-label="Add video or photo"]')`;
      assert.ok(await other.waitFor(ADD, 20_000), 'an empty film offers Add video or photo');
      await other.evaluate(`${ADD}.click()`);
      assert.ok(await other.waitFor(ITEM('Image'), 10_000), 'its menu offers Image');
      await other.evaluate(`${ITEM('Image')}.click()`);
      assert.ok(await other.waitFor(`document.querySelector('[role="dialog"] input[type="file"]')`, 10_000));
      await setFiles(other, '[role="dialog"] input[type="file"]', [path.join(media, 'shop.png')]);
      assert.ok(await other.waitFor(`document.querySelector('[role="dialog"] [data-add-photo] img')`, 20_000), 'the photo shows');
      await other.evaluate(`document.querySelector('[role="dialog"] [data-add-photo] input[maxlength]').focus()`);
      await other.type('Our shop at night');
      const BUTTON = (label) => `[...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === '${label}')`;
      await other.evaluate(`${BUTTON('Add')}.click()`);
      assert.ok(await other.waitFor(`(document.querySelector('[role="dialog"]')?.textContent ?? '').includes('Your photo is in')`, 30_000), 'the photo is added');
      assert.ok(await until(() => fs.existsSync(docPath(blank, 'modules/scenes.json')), 10_000), 'the film has its scene list');
      const first = JSON.parse(readDoc(blank, 'modules/scenes.json').text).scenes;
      assert.equal(first.length, 1);
      assert.match(first[0].id, /^photo-[a-z0-9]{6}$/);
      assert.equal(first[0].desc, 'Our shop at night');
      assert.equal(first[0].dur, 4);
      assert.equal(readDoc(blank, `assets/${first[0].id}.webp`).mime, 'image/webp');
      await other.evaluate(`${BUTTON('Done')}.click()`);

      const TOOL = `document.querySelector('button[aria-label="Media"], button[aria-label="Add video or photo"]')`;
      assert.ok(await other.waitFor(`${TOOL} && !document.querySelector('[role="dialog"]')`, 20_000));
      await other.evaluate(`${TOOL}.click()`);
      assert.ok(await other.waitFor(ITEM('Video'), 10_000));
      await other.evaluate(`${ITEM('Video')}.click()`);
      assert.ok(await other.waitFor(`document.querySelector('[role="dialog"] input[type="file"][multiple]')`, 10_000), 'the dialog takes several files');
      await setFiles(other, '[role="dialog"] input[type="file"]', [path.join(media, 'short.mp4'), path.join(media, 'shop.png')]);
      assert.ok(await other.waitFor(`document.querySelectorAll('[role="dialog"] [aria-label="Files to add"] li').length === 2 && ${BUTTON('Add 2')} && !${BUTTON('Add 2')}.disabled`, 30_000), 'both files are listed');
      const ROWS = `[...document.querySelectorAll('[role="dialog"] [aria-label="Files to add"] li')]`;
      assert.match(await other.evaluate(`${ROWS}[1].textContent`), /No description/, 'a photo without words says so');
      assert.equal(await other.evaluate(`${ROWS}[0].querySelector('[data-batch-up]').getAttribute('aria-disabled')`), 'true', 'the first row cannot go up');
      await other.evaluate(`${ROWS}[1].querySelector('[data-batch-up]').click()`);
      assert.ok(await other.waitFor(`${ROWS}[0].textContent.includes('shop.png')`, 10_000), 'Move up puts the photo first');
      await other.evaluate(`${BUTTON('Add 2')}.click()`);
      const OUTCOME = `(() => { const text = document.querySelector('[role="dialog"]')?.textContent ?? ''; return text.includes('Added as scenes 2 to 3') ? 'added' : text.includes('can’t prepare videos') ? 'no-encoder' : ''; })()`;
      await other.waitFor(OUTCOME, 120_000);
      const outcome = await other.evaluate(OUTCOME);
      if (outcome === 'no-encoder') return t.skip('this Chrome has no H.264 encoder');
      assert.equal(outcome, 'added', await other.evaluate(`document.querySelector('[role="dialog"]')?.textContent`));
      assert.equal(await other.evaluate(`document.activeElement?.textContent`), 'Done', 'focus goes to Done');
      assert.ok(await until(() => JSON.parse(readDoc(blank, 'modules/scenes.json').text).scenes.length === 3, 10_000), 'both are written');
      const all = JSON.parse(readDoc(blank, 'modules/scenes.json').text).scenes.map(({ id }) => id);
      assert.match(all[1], /^photo-[a-z0-9]{6}$/, 'in the order of the list');
      assert.match(all[2], /^video-[a-z0-9]{6}$/);
      await other.evaluate(`${BUTTON('Done')}.click()`);
      const options = `document.querySelector('button[aria-label$=", scene 1, scene options"]')`;
      assert.ok(await other.waitFor(options, 20_000));
      const at = await center(other, options);
      await other.click(at.x, at.y);
      assert.ok(await other.waitFor(ITEM('Add photo after this scene'), 10_000), 'a scene’s menu adds photos');
      assert.ok(await other.evaluate(`Boolean(${ITEM('Remove photo')})`), 'a photo scene’s menu removes it as a photo');
      await other.press('Escape');

      // A photo scene's description can be changed later, in the scene's Properties.
      await other.evaluate(`(() => {
        document.querySelector('[data-video-transport] button[aria-label="Pause"]')?.click();
        document.querySelector('[data-video-transport] button[aria-label="Back to start"]')?.click();
        if (!document.querySelector('[data-video-panel]')) document.querySelector('button[aria-label="Properties"]').click();
      })()`);
      const PROPERTIES_TAB = `[...document.querySelectorAll('[data-video-panel] [role="tab"]')].find((tab) => tab.textContent?.trim() === 'Properties')`;
      assert.ok(await other.waitFor(PROPERTIES_TAB, 10_000));
      await other.evaluate(`${PROPERTIES_TAB}.click()`);
      const DESC = `document.querySelector('[data-video-panel] [data-photo-desc]')`;
      assert.ok(await other.waitFor(`${DESC}?.value === 'Our shop at night'`, 15_000), 'the photo scene shows its description');
      await other.evaluate(`${DESC}.focus(); ${DESC}.select()`);
      await other.type('Our shop by day');
      await other.press('Enter');
      assert.ok(await until(() => JSON.parse(readDoc(blank, 'modules/scenes.json').text).scenes[0].desc === 'Our shop by day', 10_000), 'Enter keeps the new description');
      // 2026-12-05 (#128): the Enter and Escape an input method takes while it composes were the field's own: Enter kept
      // the half-composed words, Escape put back the stored description over what had been typed.
      const descOnDisk = () => JSON.parse(readDoc(blank, 'modules/scenes.json').text).scenes[0].desc;
      const composingKey = async (key) => {
        await other.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key, windowsVirtualKeyCode: 229 });
        await other.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: 229 });
      };
      await other.evaluate(`${DESC}.focus(); ${DESC}.setSelectionRange(${DESC}.value.length, ${DESC}.value.length)`);
      await other.type(' and night');
      await other.cdp('Input.imeSetComposition', { text: 'ye', selectionStart: 2, selectionEnd: 2 });
      assert.ok(await other.waitFor(`${DESC}?.value === 'Our shop by day and nightye'`, 5_000), 'the composed letters show');
      await composingKey('Enter');
      await composingKey('Escape');
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      await screenshots()(other, 'motion-photo-desc-composing-keys.png');
      assert.equal(descOnDisk(), 'Our shop by day', 'an Enter the input method takes keeps nothing');
      assert.equal(await other.evaluate(`${DESC}.value`), 'Our shop by day and nightye', 'an Escape the input method takes leaves what was typed');
      await other.cdp('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
      await other.press('Enter');
      assert.ok(await until(() => descOnDisk() === 'Our shop by day and night', 10_000), 'Enter after the composition keeps what was typed');
      const checked = await run.run(['check', blank, '--json']);
      assert.equal(checked.json.findings.filter((f) => f.level === 'error').length, 0, JSON.stringify(checked.json.findings));
    } finally {
      await other.close();
    }
  });
});

// What a person lays over the picture by hand (modules/laid.json): the rows on the timeline, a shape added from the
// tools, moved and retimed with the keys, undone, still there on a new page; a clip's sound detached into its own row
// and put back; and, without the tools under the stage, Add shape on the toolbar. test-artifacts/motion/laid is the film.
describe(`${TYPE} layers`, { skip: skip() || (browserSkip && 'no Chrome') }, () => {
  let run, root, url, browser, page;
  const shots = screenshots();
  const fixture = path.join(repoRoot, 'test-artifacts', 'motion', 'laid');
  const READY = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;
  const UNDO = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
  const laid = () => (fs.existsSync(docPath(root, 'modules/laid.json')) ? JSON.parse(readDoc(root, 'modules/laid.json').text) : { items: [], mutes: [] });
  const item = (id) => laid().items.find((entry) => entry.id === id);
  const blur = () => page.evaluate(`document.activeElement?.blur?.()`);
  const pressItem = async (label) => {
    // A row is named by its label; its key, when single-key shortcuts are on, is a part of its own.
    const ITEM = `[...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent.trim() === '${label}' || item.getAttribute('aria-label') === '${label}' || [...item.children].some((part) => part.textContent.trim() === '${label}'))`;
    assert.ok(await page.waitFor(ITEM, 10_000), `the menu offers ${label}`);
    const at = await page.evaluate(`(() => { const r = ${ITEM}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    // On a narrow page the notes of earlier steps can lie over the menu: then the item is chosen where it is.
    const open = await page.evaluate(`${ITEM}.contains(document.elementFromPoint(${at.x}, ${at.y}))`);
    if (open) await page.click(at.x, at.y);
    else await page.evaluate(`${ITEM}.click()`);
  };
  // Pressed where it shows; a page still settling after a resize can let the first press go by, so it is pressed again.
  const openMenu = async (selector) => {
    for (let tries = 0; tries < 3; tries += 1) {
      const at = await page.evaluate(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      await page.click(at.x, at.y);
      if (!selector.endsWith('[data-laid-add]') || (await page.waitFor(`document.querySelector('[role="menu"]')`, 3_000))) return;
    }
  };

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    run = cli(dir, { HOME: tmpDir('motion-laid-home'), OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-laid-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    root = path.join(tmpDir('motion-laid-film'), 'film');
    for (const part of ['db', '_blobs']) fs.cpSync(path.join(fixture, part), path.join(root, part), { recursive: true });
    const { url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--json']);
    url = new URL('index.html', publicUrl).href;
    browser = await launch();
    page = await browser.load(url, { ready: READY });
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
    assert.ok(await page.waitFor(`document.querySelectorAll('[data-laid-id]').length === 4`, 20_000), 'the rows show the four things laid');
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('shows what is laid in rows by layer, and the clip’s sound in a row of its own', { ...T, skip: browserSkip }, async () => {
    const rows = JSON.parse(await page.evaluate(`JSON.stringify(Object.fromEntries([...document.querySelectorAll('[data-laid-row]')].map((row) => [row.dataset.laidRow, [...row.querySelectorAll('[data-laid-id], [data-clip-sound]')].map((bar) => bar.getAttribute('aria-label'))])))`));
    assert.deepEqual(rows, {
      front: ['Pointer, 0.5 s to 3.5 s'],
      // The pattern is a video laid with its sound off.
      back: ['Fractal, 1 s to 3.5 s', 'Ellipse 1, 4 s to 6 s', 'Pattern, 4.5 s to 6.5 s, muted'],
      'clip-sound': ['Sound of Intro, 0 s to 4 s'],
    });
    assert.ok(await page.waitFor(`document.querySelector('[data-clip-sound] [data-laid-wave]')`, 20_000), 'the clip’s sound shows its wave');
    await shots(page, 'laid-rows.png');
  });

  it('opens the shapes as a list from Add shape, marks the one picked last, and picks one by its letter', { ...T, skip: browserSkip }, async () => {
    const before = laid().items.length;
    const count = (shape) => laid().items.filter((entry) => entry.shape === shape).length;
    const [rects, ovals] = [count('rect'), count('oval')];
    const ADD = '[data-edit-tools] [data-laid-add]';
    assert.equal(await page.evaluate(`document.querySelector('${ADD}')?.getAttribute('aria-label')`), 'Add shape', 'one Add shape button');
    await openMenu(ADD);
    assert.ok(await page.waitFor(`document.querySelectorAll('[role="menu"] [data-add-shape]').length === 4`, 10_000), 'it lists the four shapes');
    await page.evaluate(`document.querySelector('[role="menu"] [data-add-shape="rect"]').click()`);
    assert.ok(await until(() => laid().items.length === before + 1 && count('rect') === rects + 1, 10_000), 'Rectangle lays a rectangle');
    await page.press('Escape');
    await openMenu(ADD);
    assert.ok(await page.waitFor(`document.querySelector('[role="menu"] [data-add-shape="rect"]')?.getAttribute('aria-current') === 'true'`, 10_000), 'the one picked last is marked');
    await page.press('o');
    assert.ok(await until(() => laid().items.length === before + 2 && count('oval') === ovals + 1, 10_000), 'O lays an ellipse');
    assert.ok(await page.waitFor(`!document.querySelector('[role="menu"]')`, 10_000), 'the menu closes');
    await page.press('Escape');
    await page.press('z', UNDO);
    await page.press('z', UNDO);
    assert.ok(await until(() => laid().items.length === before, 10_000), 'both undo');
  });

  it('adds a rectangle from the tools, moves and retimes it with the keys, and undoes the move', { ...T, skip: browserSkip }, async () => {
    await openMenu('[data-edit-tools] [data-laid-add]');
    await pressItem('Rectangle');
    assert.ok(await until(() => laid().items.some((entry) => entry.kind === 'shape' && entry.shape === 'rect'), 10_000), 'laid.json has the rectangle');
    const added = laid().items.find((entry) => entry.kind === 'shape' && entry.shape === 'rect');
    assert.equal(added.kind, 'shape');
    assert.equal(added.layer, undefined, 'a new shape goes behind the titles');
    assert.ok(await page.waitFor(`document.querySelector('[data-laid-box="${added.id}"]') && !document.querySelector('[data-laid-card]')`, 20_000), 'it is picked: its frame shows, and no card over the picture');
    await shots(page, 'laid-added.png');

    await page.evaluate(`document.querySelector('[data-laid-box="${added.id}"]').focus()`);
    await page.press('ArrowRight');
    assert.ok(await until(() => Math.abs(item(added.id).box.x - added.box.x - 0.01) < 1e-6, 10_000), 'ArrowRight moves it a hundredth');
    assert.ok(await page.waitFor(`document.querySelector('[data-laid-id="${added.id}"]')`, 20_000));
    await page.evaluate(`document.querySelector('[data-laid-id="${added.id}"]').focus()`);
    await page.press('ArrowRight');
    assert.ok(await until(() => Math.abs(item(added.id).at - added.at - 0.1) < 1e-6, 10_000), 'ArrowRight on its bar starts it a tenth later');
    await blur();
    await page.press('z', UNDO);
    assert.ok(await until(() => item(added.id).at === added.at, 10_000), 'undo takes the retime back');
    await page.press('z', UNDO);
    assert.ok(await until(() => item(added.id).box.x === added.box.x, 10_000), 'undo takes the move back');
    await page.press('z', { ...UNDO, shift: true });
    assert.ok(await until(() => Math.abs(item(added.id).box.x - added.box.x - 0.01) < 1e-6, 10_000), 'redo moves it again');
  });

  it('keeps what was laid on a new page', { ...T, skip: browserSkip }, async () => {
    const rect = laid().items.find((entry) => entry.kind === 'shape' && entry.shape === 'rect');
    const again = await browser.load(url, { ready: READY });
    try {
      await again.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
      assert.ok(await again.waitFor(`document.querySelector('[data-laid-id="${rect.id}"]')?.getAttribute('aria-label')?.startsWith('Rectangle 1, ')`, 20_000), 'the new page has the rectangle');
    } finally {
      await again.close?.();
    }
  });

  it('detaches the clip’s sound into the sound row, silences the clip, and restores it', { ...T, skip: browserSkip }, async () => {
    await blur();
    await openMenu('[data-clip-sound] [data-laid-detach]');
    assert.ok(await until(() => laid().mutes.length === 1, 10_000), 'the clip is silenced in its scene');
    assert.deepEqual(laid().mutes, [{ scene: 'intro', asset: 'clip' }]);
    const sound = laid().items.find((entry) => entry.kind === 'sound');
    assert.equal(sound.of, 'intro');
    assert.equal(sound.asset, 'clip');
    assert.ok(await page.waitFor(`document.querySelector('[data-laid-row="sound"] [data-laid-id="${sound.id}"]') && document.querySelector('[data-clip-sound][data-off]')`, 20_000), 'the sound row has it, the clip’s row says it is off');
    assert.ok(await page.waitFor(`document.querySelector('[data-laid-row="sound"] [data-laid-wave]')`, 20_000), 'the detached sound shows its wave');
    await shots(page, 'laid-detached.png');

    await openMenu('[data-clip-sound][data-off] [data-laid-restore]');
    assert.ok(await until(() => laid().mutes.length === 0 && !laid().items.some((entry) => entry.kind === 'sound'), 10_000), 'restore hears the clip again');
    assert.ok(await page.waitFor(`!document.querySelector('[data-laid-row="sound"]') && !document.querySelector('[data-clip-sound][data-off]')`, 20_000));
  });

  it('deletes the picked thing with Delete', { ...T, skip: browserSkip }, async () => {
    const rect = laid().items.find((entry) => entry.kind === 'shape' && entry.shape === 'rect');
    await page.evaluate(`document.querySelector('[data-laid-id="${rect.id}"]').focus()`);
    await page.press('Delete');
    assert.ok(await until(() => item(rect.id) === undefined, 10_000), 'laid.json lets it go');
    assert.ok(await page.waitFor(`!document.querySelector('[data-laid-id="${rect.id}"]')`, 20_000));
  });

  it('changes a bar\'s length with Alt, its start with Alt and Shift, and its order with Up and Down, a step for each run', { ...T, skip: browserSkip }, async () => {
    const was = item('video1');
    const order = () => {
      const items = laid().items.filter((entry) => entry.kind !== 'sound');
      return [...items.filter((entry) => entry.layer === 'front'), ...items.filter((entry) => entry.layer !== 'front')].map((entry) => entry.id);
    };
    const before = order();
    await page.evaluate(`document.querySelector('[data-laid-id="video1"]').focus()`);
    await page.press('ArrowRight', { alt: true });
    await page.press('ArrowRight', { alt: true });
    assert.ok(await until(() => Math.abs(item('video1').dur - was.dur - 0.2) < 1e-6, 10_000), 'Alt+ArrowRight twice: two tenths longer');
    assert.equal(item('video1').at, was.at, 'its start stays');
    await page.press('ArrowLeft', { alt: true, shift: true });
    assert.ok(await until(() => Math.abs(item('video1').at - was.at + 0.1) < 1e-6, 10_000), 'Alt+Shift+ArrowLeft starts it a tenth sooner');
    assert.ok(Math.abs(item('video1').from - was.from + 0.1) < 1e-6, 'and from a tenth sooner in its file');
    await page.press('ArrowUp');
    assert.ok(await until(() => order().indexOf('video1') === before.indexOf('video1') - 1, 10_000), 'ArrowUp draws it over the one above');
    await blur();
    await page.press('z', UNDO);
    assert.ok(await until(() => JSON.stringify(order()) === JSON.stringify(before), 10_000), 'one undo takes the order back');
    await page.press('z', UNDO);
    assert.ok(await until(() => item('video1').at === was.at, 10_000), 'the next takes the start back');
    await page.press('z', UNDO);
    assert.ok(await until(() => item('video1').dur === was.dur, 10_000), 'and the next both presses of the length');
  });

  it('brings a picture to the front and sends it to the back from the card over its row', { ...T, skip: browserSkip }, async () => {
    await page.evaluate(`document.querySelector('[data-laid-id="photo1"]').click()`);
    assert.ok(await page.waitFor(`document.querySelector('[data-laid-card="photo1"] [data-laid-front]')`, 10_000), 'pressing its row opens its card, which offers Bring to front');
    assert.ok(await page.waitFor(`document.querySelector('[data-laid-panel="photo1"]')`, 10_000), 'and the Properties panel, which is the picture now');
    assert.equal(await page.evaluate(`document.querySelector('[data-laid-card="photo1"] fieldset').hidden`), true, 'the card holds its actions alone while the panel has its fields');
    await page.evaluate(`document.querySelector('[data-laid-card="photo1"] [data-laid-front]').click()`);
    assert.ok(await until(() => laid().items[0].id === 'photo1' && item('photo1').layer === 'front', 10_000), 'it is drawn over everything');
    assert.ok(await page.waitFor(`document.querySelector('[data-laid-card="photo1"] [data-laid-front]').getAttribute('aria-disabled') === 'true'`, 10_000), 'Bring to front is off once it is there');
    assert.ok(await page.waitFor(`document.querySelector('[data-laid-row="front"] [data-laid-id="photo1"]')`, 10_000), 'its bar moves to the front row');
    await page.evaluate(`document.querySelector('[data-laid-card="photo1"] [data-laid-back]').click()`);
    const pictures = () => laid().items.filter((entry) => entry.kind !== 'sound');
    assert.ok(await until(() => pictures().at(-1).id === 'photo1' && item('photo1').layer === undefined, 10_000), 'Send to back draws it under everything');
    await shots(page, 'laid-order.png');
  });

  it('moves the end of an arrow from the Ends fields', { ...T, skip: browserSkip }, async () => {
    await page.evaluate(`document.querySelector('[data-laid-id="arrow1"]').click()`);
    const FIELD = `document.querySelector('[data-laid-panel="arrow1"] input[aria-label="End X"]')`;
    assert.ok(await page.waitFor(`${FIELD} && !document.querySelector('[data-laid-panel="arrow1"] input[aria-label="Left"]')`, 10_000), 'an arrow shows its ends in place of its frame');
    await page.evaluate(`(() => { const input = ${FIELD}; input.focus(); input.select(); })()`);
    await page.type('50');
    await page.press('Enter');
    const end = () => {
      const { box, points } = item('arrow1');
      const at = points[1];
      return { x: box.x + (at.includes('w') ? 0 : at.includes('e') ? box.w : box.w / 2), y: box.y + (at.includes('n') ? 0 : at.includes('s') ? box.h : box.h / 2) };
    };
    assert.ok(await until(() => Math.abs(end().x - 0.5) < 0.002, 10_000), 'the end is at half the width');
    assert.ok(Math.abs(end().y - 0.32) < 0.002, 'and as high as it was');
  });

  it('makes the Properties panel the picked thing, where it can be renamed', { ...T, skip: browserSkip }, async () => {
    if (!(await page.evaluate(`!!document.querySelector('[data-laid-card="arrow1"]')`))) await page.evaluate(`document.querySelector('[data-laid-id="arrow1"]').click()`);
    assert.ok(await page.waitFor(`document.querySelector('[data-laid-card="arrow1"] [data-laid-on-panel]')`, 10_000), 'its card offers Edit in panel');
    await page.evaluate(`document.querySelector('[data-laid-card="arrow1"] [data-laid-on-panel]').click()`);
    assert.ok(await page.waitFor(`document.querySelector('[data-laid-panel="arrow1"]') && !document.querySelector('[data-laid-card]')`, 10_000), 'the panel has it, the card is gone');
    assert.equal(await page.evaluate(`document.querySelector('[data-laid-panel="arrow1"] [data-laid-head]').textContent`), 'Row 1 of 4', 'its head says which row');
    assert.equal(await page.evaluate(`!!document.querySelector('[data-video-tweaks] [data-scene-section], [data-video-tweaks] [aria-label="Next scene"]')`), false, 'the scene is not shown with it');
    const NAME = `document.querySelector('[data-laid-panel="arrow1"] input[aria-label="Name"]')`;
    await page.evaluate(`(() => { const input = ${NAME}; input.focus(); input.select(); })()`);
    await page.type('Hero');
    await page.press('Enter');
    assert.ok(await until(() => item('arrow1').name === 'Hero', 10_000), 'laid.json has the new name');
    assert.ok(await page.waitFor(`document.querySelector('[data-laid-id="arrow1"]').getAttribute('aria-label').startsWith('Hero, ')`, 10_000), 'its bar says it');
    await shots(page, 'laid-panel.png');
    await page.evaluate(`document.querySelector('[data-laid-panel="arrow1"] [data-laid-back-out]').click()`);
    assert.ok(await page.waitFor(`!document.querySelector('[data-laid-panel]')`, 10_000), 'Back lets it go');
  });

  it('shows frames of a laid video along its bar', { ...T, skip: browserSkip }, async () => {
    assert.ok(await page.waitFor(`[...document.querySelectorAll('[data-laid-id="video1"] [data-laid-tiles] canvas')].some((canvas) => canvas.width > 1)`, 20_000), 'a frame is drawn');
  });

  it('splits the clip\'s sound off when it is dragged, and moves it there', { ...T, skip: browserSkip }, async () => {
    await blur();
    const at = await page.evaluate(`(() => { const r = document.querySelector('[data-clip-sound]').getBoundingClientRect(); return { x: r.x + 20, y: r.y + r.height / 2, w: r.width }; })()`);
    await page.dragMouse([at.x, at.y], [at.x + at.w / 8, at.y]);
    assert.ok(await until(() => laid().mutes.length === 1, 10_000), 'the clip is silenced in its scene');
    const sound = laid().items.find((entry) => entry.kind === 'sound');
    assert.equal(sound.of, 'intro');
    assert.ok(sound.at > 0.2, `it starts later than the clip's sound: ${sound.at}`);
    await page.press('z', UNDO);
    assert.ok(await until(() => laid().mutes.length === 0 && !laid().items.some((entry) => entry.kind === 'sound'), 10_000), 'one undo puts it back');
  });

  it('keeps what lost its scene waiting, to be placed at the playhead or removed, and brings it back with the scene', { ...T, skip: browserSkip }, async () => {
    const PLAYHEAD = `Number(document.querySelector('[role="slider"][aria-label="Playhead"]')?.getAttribute('aria-valuenow'))`;
    await blur();
    let home = false;
    for (let i = 0; i < 10 && !home; i++) {
      await page.press('Home');
      home = await page.waitFor(`${PLAYHEAD} === 0`, 1_000);
    }
    assert.ok(home, 'the playhead is at the start');
    await page.evaluate(`document.querySelector('[data-play-row] button[aria-label="Next cut"]').click()`);
    assert.ok(await page.waitFor(`${PLAYHEAD} >= 4`, 10_000), 'the playhead is in the outro');
    if (!(await page.evaluate(`Boolean(document.querySelector('[data-video-panel]'))`))) await page.evaluate(`document.querySelector('button[aria-label="Properties"]').click()`);
    const HIDE = `[...document.querySelectorAll('[data-video-panel] button')].find((b) => b.textContent.trim() === 'Hide scene')`;
    assert.ok(await page.waitFor(HIDE, 10_000), 'the outro can be hidden');
    await page.evaluate(`${HIDE}.click()`);
    assert.ok(await page.waitFor(`document.querySelectorAll('[data-laid-waiting]').length === 2`, 20_000), 'the shape and the video on it wait in rows of their own');
    assert.match(await page.evaluate(`document.querySelector('[data-laid-waiting="oval1"]').textContent`), /^Ellipse 1 lost its scene/);
    assert.equal(item('oval1').scene, 'outro', 'laid.json is not changed');
    await shots(page, 'laid-lost.png');
    await page.evaluate(`[...document.querySelectorAll('[data-laid-waiting="video1"] button')].find((b) => b.textContent === 'Place at playhead').click()`);
    assert.ok(await until(() => item('video1').scene === 'intro', 10_000), 'Place at playhead puts it on the scene there');
    assert.ok(await page.waitFor(`document.querySelector('[data-laid-id="video1"]') && !document.querySelector('[data-laid-waiting="video1"]')`, 10_000));
    await page.evaluate(`[...document.querySelectorAll('[data-laid-waiting="oval1"] button')].find((b) => b.textContent === 'Remove').click()`);
    assert.ok(await until(() => item('oval1') === undefined, 10_000), 'Remove lets it go');
    await blur();
    await page.press('z', UNDO);
    assert.ok(await until(() => item('oval1') !== undefined, 10_000), 'undo brings it back');
    await page.press('z', UNDO);
    assert.ok(await until(() => item('video1').scene === 'outro', 10_000), 'and the video to where it was');
    await page.press('z', UNDO);
    assert.ok(await page.waitFor(`document.querySelector('[data-laid-id="oval1"]') && document.querySelector('[data-laid-id="video1"]') && !document.querySelector('[data-laid-waiting]')`, 20_000), 'undoing the hide brings them back with the scene');
  });

  it('offers Add shape on the toolbar when there are no tools under the stage', { ...T, skip: browserSkip }, async () => {
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 560, height: 860, deviceScaleFactor: 1, mobile: false });
    assert.ok(await page.waitFor(`!document.querySelector('[data-edit-tools]') && document.querySelector('[data-video-transport] [data-laid-add]')`, 10_000), 'the toolbar has it');
    // On a page this narrow an open panel is a sheet over the bottom of the page, the toolbar under it: it is closed first.
    await page.evaluate(`document.querySelector('[data-video-panel-sheet] [data-video-panel-head] button[aria-label="Close panel"], [data-video-panel-sheet] button[aria-label="Close panel"]')?.click()`);
    assert.ok(await page.waitFor(`!document.querySelector('[data-video-panel-sheet]')`, 5_000), 'the sheet closes');
    // The notes of the steps before cover much of a narrow page.
    await page.evaluate(`document.querySelectorAll('[aria-label="Notifications"] button[aria-label="Dismiss"]').forEach((b) => b.click())`);
    assert.ok(await page.waitFor(`!document.querySelector('[data-toast]')`, 10_000), 'the notes are gone');
    await openMenu('[data-video-transport] [data-laid-add]');
    await pressItem('Line');
    assert.ok(await until(() => laid().items.some((entry) => entry.kind === 'shape' && entry.shape === 'line'), 10_000), 'laid.json has the line');
    const line = laid().items.find((entry) => entry.kind === 'shape' && entry.shape === 'line');
    assert.deepEqual(line.points, ['w', 'e']);
    assert.ok(await page.waitFor(`document.querySelectorAll('[data-laid-end]').length === 2`, 20_000), 'a line is picked by its two ends');
    await shots(page, 'laid-toolbar-line.png');
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
  });
});

// The filmstrip's cards, its height handle and the form it takes as the player gets shorter, the play row's cuts, and
// the More menu's playback rows.
describe(`${TYPE} filmstrip and play row`, { skip: skip() || (browserSkip && 'no Chrome') }, () => {
  let run, browser, page;
  const shots = screenshots();
  const fixture = path.join(repoRoot, 'test-artifacts', 'motion', 'playback');
  const READY = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;
  const SAID = (pattern) => `[...document.querySelectorAll('[role="status"][aria-live]')].some((el) => ${pattern}.test(el.textContent || ''))`;
  const size = (width, height) => page.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const menuItem = (name) => `[...document.querySelectorAll('[role="menu"] [role^="menuitem"]')].find((item) => item.textContent.trim() === ${JSON.stringify(name)})`;

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    // Build only this installation with pictures. The regular build can omit the unused filmstrip code.
    const { build } = await import('vite');
    await build({
      configFile: path.join(repoRoot, 'packages', 'motion-editor', 'vite.config.ts'),
      logLevel: 'error',
      build: { outDir: path.join(dir, 'scripts', 'editors', TYPE) },
      plugins: [{
        name: 'test-filmstrip',
        enforce: 'pre',
        transform(code, id) {
          if (id.endsWith('/motion-core/src/settings.ts')) return code + "\nTIMELINE_SETTINGS.cards = 'thumbs';";
        },
      }],
    });
    run = cli(dir, { HOME: tmpDir('motion-strip-home'), OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-strip-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    const root = path.join(tmpDir('motion-strip-film'), 'film');
    fs.cpSync(fixture, root, { recursive: true });
    const { url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--json']);
    browser = await launch();
    page = await browser.load(new URL('index.html', publicUrl).href, { ready: READY });
    await size(1280, 900);
    assert.ok(await page.waitFor(`document.querySelectorAll('[data-scene-button]').length === 2`, 20_000), 'the strip shows a card for each scene');
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('shows the film mode: tools under the stage, the play row, the ruler and the filmstrip', { ...T, skip: browserSkip }, async () => {
    const layout = JSON.parse(await page.evaluate(`JSON.stringify({
      tools: [...document.querySelectorAll('[data-edit-tools] button[aria-label]')].map((b) => b.getAttribute('aria-label')),
      row: [...document.querySelectorAll('[data-play-row] button[aria-label]')].map((b) => b.getAttribute('aria-label')),
      ruler: Boolean(document.querySelector('[data-timeline-ruler]')),
      strips: document.querySelectorAll('[data-filmstrip]').length,
      bars: [...document.querySelectorAll('[data-video-transport]')].map((bar) => bar.getAttribute('aria-label')),
    })`));
    assert.deepEqual(layout.tools, ['Media', 'Add title', 'Add shape', 'Split at playhead', 'Delete scene']);
    assert.deepEqual(layout.row.slice(0, 3), ['Previous cut', 'Play', 'Next cut']);
    assert.ok(layout.row.includes('Zoom in') && layout.row.includes('Zoom out'), JSON.stringify(layout.row));
    assert.ok(layout.ruler, 'the ruler is drawn');
    assert.equal(layout.strips, 2);
    assert.deepEqual(layout.bars, ['Actions', 'Playback']);

    // The timeline's top edge: the arrow keys make the filmstrip taller, a step at a time.
    const HANDLE = `document.querySelector('[role="separator"][aria-label="Timeline height"]')`;
    const height = Number(await page.evaluate(`${HANDLE}.getAttribute('aria-valuenow')`));
    await page.evaluate(`${HANDLE}.focus()`);
    await page.press('ArrowUp');
    assert.ok(await page.waitFor(`Number(${HANDLE}.getAttribute('aria-valuenow')) === ${height + 8}`, 5_000));
    await page.press('ArrowDown');
    assert.ok(await page.waitFor(`Number(${HANDLE}.getAttribute('aria-valuenow')) === ${height}`, 5_000));
    await page.evaluate(`document.activeElement?.blur?.()`);
  });

  it('makes each card a button that says its scene and opens its options from the keyboard', { ...T, skip: browserSkip }, async () => {
    const cards = JSON.parse(await page.evaluate(`JSON.stringify([...document.querySelectorAll('[data-scene-button]')].map((card) => [card.getAttribute('role'), card.tabIndex, card.getAttribute('aria-label')]))`));
    assert.deepEqual(cards, [
      ['button', 0, 'Intro, scene 1 of 2, 3 seconds. Scene options'],
      ['button', 0, 'Outro, scene 2 of 2, 2 seconds. Scene options'],
    ]);
    await page.evaluate(`document.querySelector('[data-scene-button="1"]').focus()`);
    await page.press('Enter');
    assert.ok(await page.waitFor(`document.querySelector('[role="menu"]')`, 10_000), 'Enter opens the scene’s options');
    await shots(page, 'strip-card-menu.png');
    await page.press('Escape');
    assert.ok(await page.waitFor(`document.querySelector('main') && !document.querySelector('[role="menu"]')`, 10_000));
  });

  it('jumps to the next cut and says where it landed', { ...T, skip: browserSkip }, async () => {
    await page.evaluate(`document.activeElement?.blur?.()`);
    await page.press('Home');
    await clickOn(page, `document.querySelector('button[aria-label="Next cut"]')`, 'Next cut');
    assert.ok(await page.waitFor(SAID(/3 seconds of 5 seconds, Outro/), 10_000), 'the jump is said aloud');
  });

  it('steps the strip height on a click of its handle', { ...T, skip: browserSkip }, async () => {
    assert.ok(await page.waitFor(`document.querySelector('[data-timeline-height]')`, 10_000));
    await clickOn(page, `document.querySelector('[data-timeline-height]')`, 'the timeline height handle');
    assert.ok(await page.waitFor(SAID(/Scenes \d+ pixels high/), 10_000), 'the new height is said aloud');
  });

  it('keeps timeline height out of More, and lists the single keys with what they do', { ...T, skip: browserSkip }, async () => {
    await clickOn(page, `document.querySelector('[data-video-more]')`, 'More');
    assert.ok(await page.waitFor(`document.querySelector('[role="menu"]')`, 10_000), 'More opens');
    assert.ok(!(await page.evaluate(`Boolean(${menuItem('Taller timeline')})`)), 'no Taller timeline row');
    assert.match(await page.evaluate(`document.querySelector('[role="menu"] [data-letter-keys-description]')?.textContent ?? ''`), /^F for full screen/);
    await shots(page, 'strip-more.png');
    await page.press('Escape');
    assert.ok(await page.waitFor(`document.querySelector('main') && !document.querySelector('[role="menu"]')`, 10_000));
  });

  it('gives way to the plain timeline on a short player and comes back on a tall one', { ...T, skip: browserSkip }, async () => {
    await page.evaluate(`document.activeElement?.blur?.()`);
    await page.hover(5, 5);
    await size(1280, 480);
    assert.ok(await page.waitFor(`document.querySelector('main [data-video-timeline]') && !document.querySelector('[data-timeline-height]') && !document.querySelector('[data-edit-tools]')`, 10_000), 'a short player shows the plain timeline: no strip handle, no tools under the stage');
    await shots(page, 'strip-plain.png');
    await size(1280, 900);
    assert.ok(await page.waitFor(`document.querySelector('[data-timeline-height]') && document.querySelector('[data-edit-tools]')`, 10_000), 'a tall one shows the strip again');
    assert.deepEqual(page.problems.filter((p) => !p.includes('/favicon.ico')), []);
  });
});

// The stage keeps a film to its picture (no keys, frames, windows or rewrites), the Properties panel takes a laid
// item only with room for it, and the frames' holder says while the film plays.
// The score's two parts as rows under the timeline: a second take of the music picked in the Music card, the
// effects removed with Delete and brought back with Undo, and the row's menu. test-artifacts/motion/playback with a
// score of notes and effects and a score-2.js written into the copy.
describe(`${TYPE} music and effects rows`, { skip: skip() || (browserSkip && 'no Chrome') }, () => {
  let run, root, browser, page;
  const shots = screenshots();
  const fixture = path.join(repoRoot, 'test-artifacts', 'motion', 'playback');
  const READY = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;
  const UNDO = process.platform === 'darwin' ? { meta: true } : { ctrl: true };
  const laid = () => (fs.existsSync(docPath(root, 'modules/laid.json')) ? JSON.parse(readDoc(root, 'modules/laid.json').text) : {});
  const rows = async () => JSON.parse(await page.evaluate(`JSON.stringify([...document.querySelectorAll('[data-score-part]')].map((row) => row.getAttribute('aria-label')))`));
  const centre = (selector) => page.evaluate(`(() => { const r = ${selector}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const writeModule = (name, text) => fs.writeFileSync(docPath(root, `modules/${name}`), JSON.stringify({ kind: 'js', text }));

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    run = cli(dir, { HOME: tmpDir('motion-bands-home'), OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-bands-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    root = path.join(tmpDir('motion-bands-film'), 'film');
    fs.cpSync(fixture, root, { recursive: true });
    writeModule(
      'score.js',
      `kit.score((S, T) => {\n  S.tempo(120);\n  for (const scene of [T.intro, T.outro]) S.scene(scene, (n) => {\n    n('keys', 0, 1, 72, 0.5, 'marimba');\n    n('fx', 0.5, 0.5, null, 0.4, 'whoosh');\n  });\n});`,
    );
    writeModule('score-2.js', `kit.score((S, T) => {\n  S.tempo(120);\n  for (const scene of [T.intro, T.outro]) S.scene(scene, (n) => {\n    n('pad', 0, 2, 60, 0.5, 'strings');\n  });\n});`);
    const { url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--json']);
    browser = await launch();
    page = await browser.load(new URL('index.html', publicUrl).href, { ready: READY });
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
    assert.ok(await page.waitFor(`document.querySelectorAll('[data-score-part]').length === 2`, 20_000), 'a row for the music and one for the effects');
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('names each part and its span, the music by the take on show', { ...T, skip: browserSkip }, async () => {
    assert.deepEqual(await rows(), ['Music 1, 0:00 to 0:05', 'Sound effects, 0:00 to 0:05']);
  });

  it('plays the second take once it is picked in the Music card', { ...T, skip: browserSkip }, async () => {
    const at = await centre(`document.querySelector('[data-score-part="music"]')`);
    await page.click(at.x, at.y);
    assert.ok(await page.waitFor(`document.querySelector('[data-score-card="music"]')`, 10_000), 'the card opens');
    await shots(page, 'music-card.png');
    const select = await centre(`document.querySelector('[data-score-card] [aria-label="Variation"]')`);
    await page.click(select.x, select.y);
    const OPTION = `[...document.querySelectorAll('[role="option"]')].find((option) => option.textContent.trim() === '2')`;
    assert.ok(await page.waitFor(OPTION, 10_000), 'the variations are listed');
    const option = await centre(OPTION);
    await page.click(option.x, option.y);
    assert.ok(await until(() => laid().music?.take === 2, 10_000), 'laid.json plays take 2');
    assert.ok(await page.waitFor(`document.querySelector('[data-score-part="music"]')?.textContent === 'Music 2'`, 20_000), 'the row says take 2');
    assert.ok(await page.waitFor(`document.querySelector('[data-score-card] button[aria-label="Delete variation 2"]')`, 10_000), 'a taken variation can be deleted');
    await page.press('Escape');
    assert.ok(await page.waitFor(`!document.querySelector('[data-score-card]')`, 10_000), 'Escape closes the card');
  });

  it('removes the effects with Delete, with a note to undo it', { ...T, skip: browserSkip }, async () => {
    await page.evaluate(`document.querySelector('[data-score-part="effects"]').focus()`);
    await page.press('Delete');
    assert.ok(await until(() => laid().effects?.off === true, 10_000), 'laid.json has the effects off');
    assert.ok(await page.waitFor(`document.querySelector('[data-score-part="effects"]')?.textContent === 'Sound effects removed'`, 20_000), 'the row says so');
    assert.ok(await page.waitFor(`document.body.textContent.includes('Sound effects removed')`, 10_000));
    await page.press('z', UNDO);
    assert.ok(await until(() => laid().effects === undefined, 10_000), 'Undo brings them back');
  });

  it('offers Mute, Properties and Remove on a right click', { ...T, skip: browserSkip }, async () => {
    assert.ok(await page.waitFor(`document.querySelector('[data-score-part="music"]')`, 20_000));
    const at = await centre(`document.querySelector('[data-score-part="music"]')`);
    await page.rightClick(at.x, at.y);
    assert.ok(await page.waitFor(`document.querySelector('[data-score-menu="music"]')`, 10_000), 'the menu opens');
    const items = JSON.parse(await page.evaluate(`JSON.stringify([...document.querySelectorAll('[role="menu"] [role^="menuitem"]')].map((item) => item.textContent.trim()))`));
    assert.deepEqual(items, ['Mute', 'Properties', 'Remove⌫Delete']);
    await page.press('Escape');
  });
});

describe(`${TYPE} the stage's guard and the laid panel's room`, { skip: skip() || (browserSkip && 'no Chrome') }, () => {
  let run, url, browser, page;
  const shots = screenshots();
  const fixture = path.join(repoRoot, 'test-artifacts', 'motion', 'laid');
  const READY = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;
  // The film tries what the stage refuses, and counts the keys and pastes it hears.
  const PROBE = [
    'window.__heard = 0;',
    "for (const kind of ['keydown', 'keyup', 'input', 'paste', 'copy']) window.addEventListener(kind, () => { window.__heard += 1; }, true);",
    // Making the frame at all is refused with an error the film can catch.
    "window.__nestedDoc = null; window.__frameRefused = false;",
    "try { const nested = document.createElement('iframe'); nested.srcdoc = '<p>inside</p>'; kit.stage.append(nested); window.__nestedDoc = nested.contentDocument; } catch (error) { window.__frameRefused = /can’t make an <iframe>/.test(String(error)); }",
    "window.__opened = window.open('about:blank');",
    "document.write('<p>gone</p>');",
    "window.__exec = document.execCommand('selectAll');",
    "document.designMode = 'on';",
  ].join('\n');
  const STAGE = `typeof window.__heard === 'number' ? JSON.stringify({ heard: window.__heard, frames: document.querySelectorAll('iframe, embed, object').length, nestedDoc: window.__nestedDoc, opened: window.__opened, exec: window.__exec, design: document.designMode, title: document.querySelector('h1')?.textContent ?? null, frameRefused: window.__frameRefused }) : null`;
  const REFUSED = /is not available to a film/;

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    run = cli(dir, { HOME: tmpDir('motion-guard-home'), OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-guard-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    const root = path.join(tmpDir('motion-guard-film'), 'film');
    for (const part of ['db', '_blobs']) fs.cpSync(path.join(fixture, part), path.join(root, part), { recursive: true });
    const intro = path.join(root, 'db', 'modules', 'scene-intro.js.json');
    const module = JSON.parse(fs.readFileSync(intro, 'utf8'));
    module.text = module.text.replace('kit.stage.append(wrap);', `kit.stage.append(wrap);\n${PROBE}`);
    fs.writeFileSync(intro, JSON.stringify(module));
    const { url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--json']);
    url = new URL('index.html', publicUrl).href;
    browser = await launch();
    page = await browser.load(url, { ready: READY, ignore: [REFUSED] });
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  // 2026-12-02: a film's code could hear what a person typed into the stage, add frames and rewrite the stage.
  it('gives the film no keys, nested frames, windows, rewrites or editing', { ...T, skip: browserSkip }, async () => {
    assert.ok(await page.waitFor(`document.querySelectorAll('[data-laid-id]').length === 4`, 20_000), 'the film is up');
    const stageState = async () => (await page.evaluateAll(STAGE)).filter((value) => typeof value === 'string').map((value) => JSON.parse(value))[0];
    assert.ok(await until(async () => (await stageState()) !== undefined, 10_000), 'the probe ran');
    const at = await page.evaluate(`(() => { const r = document.querySelector('iframe[title="Animation"]').getBoundingClientRect(); return [r.x + 24, r.y + r.height - 24]; })()`);
    // On the picture away from its words, so the page's own word editing does not take the keys.
    await page.click(...at);
    await page.type('xq');
    const state = await stageState();
    assert.deepEqual(state, { heard: 0, frames: 0, nestedDoc: null, opened: null, exec: false, design: 'off', title: 'Laid layers', frameRefused: true });
    assert.ok(await page.evaluate(`document.hasFocus()`), 'the page keeps the keyboard');
    await shots(page, 'stage-guard.png');
  });

  it('keeps the fields on the row’s card when the window has no room for the panel', { ...T, skip: browserSkip }, async () => {
    await page.evaluate(`document.querySelector('[data-laid-id="arrow1"]').click()`);
    assert.ok(await page.waitFor(`document.querySelector('[data-laid-panel="arrow1"] input[aria-label="End X"]') && document.querySelector('[data-laid-card="arrow1"] fieldset')?.hidden === true`, 10_000), 'a wide window: the fields in the panel, the actions on the card');
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 560, height: 860, deviceScaleFactor: 1, mobile: false });
    assert.ok(await page.waitFor(`!document.querySelector('[data-laid-panel]') && document.querySelector('[data-laid-card="arrow1"] fieldset')?.hidden === false`, 10_000), 'a narrow one: the card has the fields too');
    await shots(page, 'laid-card-narrow.png');
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
    assert.ok(await page.waitFor(`document.querySelector('[data-laid-panel="arrow1"]')`, 10_000), 'wide again: the panel has it again');
    await page.evaluate(`document.querySelector('[data-laid-panel="arrow1"] [data-laid-back-out]')?.click()`);
  });

  it('marks the frames’ holder while the film plays', { ...T, skip: browserSkip }, async () => {
    const HOLDER = `document.querySelector('iframe[title="Animation"]').parentElement`;
    assert.equal(await page.evaluate(`${HOLDER}.hasAttribute('data-animation-playing')`), false);
    await page.evaluate(`document.querySelector('[data-video-transport] button[aria-label="Play"]').click()`);
    assert.ok(await page.waitFor(`${HOLDER}.hasAttribute('data-animation-playing')`, 5_000), 'marked while it plays');
    await page.evaluate(`document.querySelector('[data-video-transport] button[aria-label="Pause"]')?.click()`);
    assert.ok(await page.waitFor(`!${HOLDER}.hasAttribute('data-animation-playing')`, 5_000), 'not once paused');
    assert.deepEqual(page.problems.filter((p) => !p.includes('/favicon.ico')), []);
  });
});

// A version's options open where it was right-clicked, and the wheel over them closes them and scrolls on.
describe(`${TYPE} the version strip's menu`, { skip: skip() || (browserSkip && 'no Chrome') }, () => {
  let run, url, browser, page;
  const shots = screenshots();
  const fixture = path.join(repoRoot, 'test-artifacts', 'motion', 'bakery', 'db');
  const READY = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;
  const TILE = `document.querySelector('[data-ratio-strip] [role="radio"][aria-label="Night bake, Wide, 16:9"]')`;
  const POPUP = `document.querySelector('[role="menu"]')`;

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    run = cli(dir, { HOME: tmpDir('motion-strip-home'), OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-strip-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    const root = path.join(tmpDir('motion-strip-film'), 'film');
    fs.cpSync(fixture, path.join(root, 'db'), { recursive: true });
    const { url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--json']);
    url = new URL('index.html', publicUrl).href;
    browser = await launch();
    page = await browser.load(url, { ready: READY });
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('opens a version’s options at the pointer on a right-click, and the wheel over them closes them', { ...T, skip: browserSkip }, async () => {
    assert.ok(await page.waitFor(TILE, 15_000), 'the night version has a tile');
    const [x, y] = await page.evaluate(`(() => { const r = ${TILE}.getBoundingClientRect(); return [r.x + r.width * 0.75, r.y + r.height * 0.75]; })()`);
    await page.rightClick(x, y);
    assert.ok(await page.waitFor(`${POPUP} && [...${POPUP}.querySelectorAll('[role="menuitem"]')].some((item) => item.textContent.trim() === 'Rename')`, 5_000), 'its options open');
    const box = await page.evaluate(`(() => { const r = ${POPUP}.getBoundingClientRect(); return [r.x, r.y]; })()`);
    assert.ok(Math.abs(box[0] - x) <= 12 && box[1] >= y && box[1] - y <= 12, `the menu opens at the pointer: ${box} for ${x},${y}`);
    await shots(page, 'version-menu-at-pointer.png');
    const inside = await page.evaluate(`(() => { const r = ${POPUP}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    await page.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: inside[0], y: inside[1], deltaX: 0, deltaY: 120 });
    assert.ok(await page.waitFor(`!${POPUP}`, 5_000), 'the wheel closes the menu');
    assert.deepEqual(page.problems.filter((p) => !p.includes('/favicon.ico')), []);
  });
});

// Framed by a host with a sidebar (an app's own, beside the Shell), Mod+\ hides the side panel and asks the host to hide
// its sidebar; the next press brings both back.
describe(`${TYPE} a picked drawing's colours`, { skip: skip() || (browserSkip && 'no Chrome') }, () => {
  let run, browser, page;
  const fixture = path.join(repoRoot, 'test-artifacts', 'motion', 'bakery', 'db');
  const READY = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    run = cli(dir, { HOME: tmpDir('motion-swatch-home'), OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-swatch-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    const root = path.join(tmpDir('motion-swatch-film'), 'film');
    fs.cpSync(fixture, path.join(root, 'db'), { recursive: true });
    const { url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--json']);
    browser = await launch();
    page = await browser.load(new URL('index.html', publicUrl).href, { ready: READY });
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('shows a picked drawing’s colours over it, and names what it is after Appearance', { ...T, skip: browserSkip }, async () => {
    await page.evaluate(`document.querySelector('button[aria-label="Properties"]').click()`);
    const ROW = `[...document.querySelectorAll('[data-layers-tree] [role="treeitem"]')].find((row) => row.getAttribute('aria-label') === 'Loaf')`;
    assert.ok(await page.waitFor(ROW, 20_000), 'the loaf is listed');
    await page.evaluate(`${ROW}.click()`);
    assert.ok(await page.waitFor(`document.querySelectorAll('[data-picture-swatches] button').length > 0`, 15_000), 'its colours show over it');
    assert.equal(await page.evaluate(`document.querySelector('[data-appearance-kind]')?.textContent`), 'Loaf');
    await page.press('Escape');
    assert.ok(await page.waitFor(`!document.querySelector('[data-picture-swatches]')`, 10_000), 'they go with the pick');
  });
});

describe(`${TYPE} the host's sidebar and film links`, { skip: skip() || (browserSkip && 'no Chrome') }, () => {
  async function withHost(action) {
    const overrides = {
      OPEN_ARTIFACTS_HOME: tmpDir('motion-sidebar-daemon'),
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-sidebar-state'),
      OPEN_ARTIFACTS_USER_TYPES: tmpDir('motion-sidebar-types'),
      OPEN_ARTIFACTS_BROWSER: 'none',
    };
    const previous = Object.fromEntries(Object.keys(overrides).map((key) => [key, process.env[key]]));
    Object.assign(process.env, overrides);
    let daemon, browser, hostServer;
    try {
      const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
      const { api, readDaemon } = await import('../packages/daemon/src/client.ts');
      daemon = await startDaemon({ port: 0, idleMs: 0, quiet: true, builtinTypesDir: path.dirname(typePath(TYPE)) });
      const state = await readDaemon();
      const made = await api(state, 'tools.call', {
        name: 'Artifact',
        arguments: { action: 'publish', type_url: `open-artifacts://type/${TYPE}`, title: 'Sidebar film' },
        caller: { harness: 'e2e', session: 'motion-sidebar', workspace: tmpDir('motion-sidebar-workspace') },
      });
      assert.equal(made.error, undefined, JSON.stringify(made.error));
      const id = made.url.split('/').at(-1);
      fs.cpSync(path.join(repoRoot, 'test-artifacts', 'motion', 'bakery', 'db'), path.join(daemon.store.require(id).root, 'db'), { recursive: true });
      const entry = path.join(daemon.store.require(id).root, 'db/versions/vnight1.json');
      const version = JSON.parse(fs.readFileSync(entry, 'utf8'));
      version.page = { id: 'evening', name: 'Evening', n: 2 };
      fs.writeFileSync(entry, JSON.stringify(version));
      // The host answers hello with its sidebar shown, does what the page asks and tells its sidebar again.
      const script = `window.asked = []; window.places = []; window.sidebar = true;
        addEventListener('message', (event) => {
          const message = event.data;
          const tell = () => event.source.postMessage({ openArtifacts: 'host_hello', caps: {}, sidebar: window.sidebar }, event.origin);
          if (message?.openArtifacts === 'shell_hello') tell();
          if (message?.openArtifacts === 'place') places.push(message.hash);
          if (message?.openArtifacts === 'sidebar') { asked.push(message.show); window.sidebar = message.show; tell(); }
        });`;
      hostServer = createServer((_req, res) => {
        res.setHeader('content-type', 'text/html');
        res.end(`<!doctype html><script>${script}</script><iframe id="framed" src="${state.url}/a/${id}" style="width:1200px;height:800px;border:0"></iframe>`);
      });
      await new Promise((resolve) => hostServer.listen(0, '127.0.0.1', resolve));
      browser = await launchBrowser();
      const READY = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;
      const page = await browser.load(`http://127.0.0.1:${hostServer.address().port}/`, { ready: READY, timeout: 60_000 });
      await action(page);
    } finally {
      await browser?.close();
      await new Promise((resolve) => (hostServer ? (hostServer.closeAllConnections(), hostServer.close(resolve)) : resolve()));
      await daemon?.close();
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  }

  it('hides the panel and the host\u2019s sidebar together, then brings both back', { ...T, timeout: 120_000 }, () => withHost(async (page) => {
      const PANEL = `document.querySelector('button[aria-label="Properties"]')?.getAttribute('aria-pressed')`;
      const panel = async () => (await page.evaluateAll(PANEL)).find((value) => value === 'true' || value === 'false');
      const press = () =>
        page.evaluateAll(`(() => {
          if (!document.querySelector('[data-video-transport]')) return false;
          const mac = /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
          document.dispatchEvent(new KeyboardEvent('keydown', { key: '\\\\', code: 'Backslash', metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true }));
          return true;
        })()`);
      if ((await panel()) !== 'true') {
        await page.evaluateAll(`document.querySelector('button[aria-label="Properties"]')?.click()`);
        assert.ok(await until(async () => (await panel()) === 'true', 5_000), 'the side panel opens');
      }
      await press();
      assert.ok(await until(async () => (await page.evaluate('asked.join()')) === 'false', 5_000), 'the host is asked to hide its sidebar');
      assert.ok(await until(async () => (await panel()) === 'false', 5_000), 'the side panel hides');
      await new Promise((resolve) => setTimeout(resolve, 600));
      await press();
      assert.ok(await until(async () => (await page.evaluate('asked.join()')) === 'false,true', 5_000), 'the next press asks to show it again');
      assert.ok(await until(async () => (await panel()) === 'true', 5_000), 'and the side panel comes back');
  }));

  it('opens a page at a specified frame and reports the cut to the embedding app', { ...T, timeout: 90_000 }, () => withHost(async (page) => {
    await enableMotionTools(page, { versions: true, pages: true });
    const go = (hash) => page.evaluate(`document.querySelector('#framed').contentWindow.postMessage({ openArtifacts: 'goto', hash: ${JSON.stringify(hash)} }, '*')`);
    const last = () => page.evaluate('places.at(-1)');
    const at = (time) => page.waitFor(`Number(document.querySelector('[aria-label="Playhead"]')?.getAttribute('aria-valuenow')) === ${time}`, 10_000);
    await go('#page-evening-t2');
    assert.ok(await until(async () => (await last()) === '#version-vnight1', 8_000), 'page selects the night cut');
    assert.ok(await at(2), 'the requested moment belongs to the new cut');
    await go('#version-vnight1-watch-t3');
    assert.ok(await until(async () => (await last()) === '#version-vnight1-watch', 8_000), 'watch mode keeps its version');
    assert.ok(await at(3), 'a later moment in the same cut');
    await go('#page-first-t1');
    assert.ok(await until(async () => (await last()) === '', 8_000), 'return to the original, with tools');
    assert.ok(await at(1));
    assert.deepEqual(page.problems, []);
  }));
});

// A MOV has no size limit: the dialog says how big a second is and nothing about stopping, and a MOV the browser
// cannot hold stops with a plain reason and no file, the page still there; then the same MOV is saved.
describe(`${TYPE} MOV export`, { skip: skip() || (browserSkip && 'no Chrome') }, () => {
  let run, browser, page, downloads;
  const shots = screenshots();
  const READY = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;
  const DIALOG = `document.querySelector('[role="dialog"]')`;
  const MOV = `document.querySelector('[role="dialog"] button[aria-label="A MOV that keeps the transparent background, for a video editor"]')`;
  const pressExport = `[...document.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.trim() === 'Export').click()`;
  const movFiles = () => (fs.existsSync(downloads) ? fs.readdirSync(downloads).filter((file) => file.endsWith('.mov')) : []);

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    const home = tmpDir('motion-mov-home');
    downloads = path.join(home, 'Downloads');
    run = cli(dir, { HOME: home, OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-mov-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    const root = path.join(tmpDir('motion-mov-film'), 'film');
    const { url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--title', 'Clear overlay', '--json']);
    const scenes = { ...SCENES_JSON, background: 'transparent', scenes: [{ id: 'outro', name: 'Outro', dur: 2, desc: 'A line over clear ground.' }] };
    const writes = [
      { op: 'set', path: 'film/meta', data: { v: 1, title: 'Clear overlay', updatedAt: Date.now() } },
      { op: 'set', path: 'modules/scenes.json', data: { kind: 'json', text: JSON.stringify(scenes) } },
      { op: 'set', path: 'modules/base.css', data: { kind: 'css', text: '.wrap { width: 100%; height: 100%; display: grid; place-items: center; } .headline { font-size: 72px; color: #d98a3d; margin: 0; }' } },
      { op: 'set', path: 'modules/scene-outro.js', data: { kind: 'js', text: OUTRO_SCENE } },
      { op: 'set', path: 'modules/score.js', data: { kind: 'js', text: `kit.score((S) => {
        S.program('keys', 'marimba');
        S.note('keys', 'E5', { t: 0, dur: 0.5, vel: 60 });
      });` } },
      { op: 'set', path: 'film/script', data: { code: 'window.CUT = kit.scenes();' } },
    ];
    const wrote = await run.run(['write-db', root, JSON.stringify(writes)]);
    assert.equal(wrote.code, 0, wrote.stdout + wrote.stderr);
    browser = await launch();
    page = await browser.load(new URL('index.html', publicUrl).href, { ready: READY });
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('says a MOV’s size per second with no limit, stops plainly when the browser cannot hold it, then saves it', { ...T, timeout: 240_000 }, async () => {
    await page.evaluate(`document.querySelector('button[aria-label="Export"]').click()`);
    assert.ok(await page.waitFor(`${DIALOG} && !${DIALOG}.textContent.includes('Checking this browser')`, 15_000), 'the export dialog opens');
    assert.ok(await page.waitFor(`!!${MOV}`, 5_000), 'MOV is offered');
    await page.evaluate(`${MOV}.click()`);
    assert.ok(await page.waitFor(`${DIALOG}.textContent.includes('per second')`, 60_000), 'the MOV estimate is said per second');
    const said = await page.evaluate(`${DIALOG}.textContent`);
    assert.doesNotMatch(said, /limit|stops at|would fit/i, said);
    await shots(page, 'mov-export-options.png');

    // The browser has no room for the file: the export stops with a reason, saves nothing, and the page goes on.
    await page.evaluate(`(() => {
      const Kept = window.Blob;
      window.__keptBlob = Kept;
      window.Blob = class extends Kept {
        constructor(parts, options) {
          if (options?.type === 'video/quicktime') throw new RangeError('Array buffer allocation failed');
          super(parts, options);
        }
      };
    })()`);
    await page.evaluate(pressExport);
    assert.ok(await page.waitFor(`${DIALOG}?.textContent.includes('This browser couldn’t hold a MOV this large')`, 120_000), 'the export stops with a plain reason');
    const failed = await page.evaluate(`${DIALOG}.textContent`);
    assert.match(failed, /Try .*shorter animation\./, failed);
    assert.doesNotMatch(failed, /\d+ MB/, failed);
    await shots(page, 'mov-export-out-of-memory.png');
    assert.deepEqual(movFiles(), [], 'no part of a MOV is saved');
    assert.ok(await page.evaluate(`!!${READY}`), 'the page is still there');

    await page.evaluate(`window.Blob = window.__keptBlob`);
    await page.evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.trim() === 'Try again').click()`);
    assert.ok(await page.waitFor(`!!${MOV} && ${MOV}.getAttribute('aria-pressed') === 'true'`, 10_000), 'back to the options, MOV still picked');
    await page.evaluate(pressExport);
    assert.ok(await until(() => movFiles().length === 1, 180_000, 500), 'a MOV file is saved');
    const file = path.join(downloads, movFiles()[0]);
    let size = -1;
    await until(() => {
      const now = fs.statSync(file).size;
      const still = now > 0 && now === size;
      size = now;
      return still;
    }, 20_000, 1000);
    const head = fs.readFileSync(file).subarray(0, 12);
    assert.equal(head.subarray(4, 12).toString('latin1'), 'ftypqt  ', 'a QuickTime movie');
  });
});

// Each line of each frame of this scene is a pixel of each of five colors in turn, and the stripes move a pixel a
// frame: a MOV keeps about four bytes a pixel of every frame, 3.7 MB at 720p.
const STRIPES_SCENE = `kit.scene('stripes', {
  init(kit) {
    kit.stage.append(kit.h('<div class="stripes"></div>'));
    this.stripes = kit.stage.querySelector('.stripes');
  },
  render(t) {
    this.stripes.style.translate = (Math.round(t * 30) % 5) + 'px 0';
  },
});`;

/** The MOV frames waiting in the page's origin private file system: each movie's folder and the bytes in it. */
const DISK_FRAMES = `(async () => {
  let all;
  try {
    all = await (await navigator.storage.getDirectory()).getDirectoryHandle('open-artifacts-mov-frames');
  } catch {
    return '[]';
  }
  const found = [];
  // What is removed while it is looked at is gone.
  const size = (file) => file.getFile().then((read) => read.size, () => 0);
  try {
    for await (const [name, folder] of all.entries()) {
      let bytes = 0;
      if (folder.kind === 'directory') for await (const [, file] of folder.entries()) if (file.kind === 'file') bytes += await size(file);
      found.push({ name, bytes });
    }
  } catch {}
  return JSON.stringify(found.filter((folder) => folder.bytes > 0));
})()`;

// A MOV's frames wait on disk as they are written, so the page's own memory stays about where it was however big the
// movie (what it grows by is frames not yet collected, about 70 MB here): it grew by the whole movie when every frame
// stayed in the page until the end (2.8 GB for a 7-minute film at 720p). Once the page is gone, the next one removes
// the frames.
describe(`${TYPE} long MOV`, { skip: skip() || (browserSkip && 'no Chrome') }, () => {
  let run, browser, page, downloads, url;
  const READY = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;
  const DIALOG = `document.querySelector('[role="dialog"]')`;
  const MOV = `document.querySelector('[role="dialog"] button[aria-label="A MOV that keeps the transparent background, for a video editor"]')`;
  const movFiles = () => (fs.existsSync(downloads) ? fs.readdirSync(downloads).filter((file) => file.endsWith('.mov')) : []);
  const MB = 1_048_576;

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    const home = tmpDir('motion-long-mov-home');
    downloads = path.join(home, 'Downloads');
    run = cli(dir, { HOME: home, OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-long-mov-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    const root = path.join(tmpDir('motion-long-mov-film'), 'film');
    const { url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--title', 'Stripes', '--json']);
    const scenes = { ...SCENES_JSON, scenes: [{ id: 'stripes', name: 'Stripes', dur: 4, desc: 'Stripes a pixel wide that move a pixel a frame.' }] };
    const writes = [
      { op: 'set', path: 'film/meta', data: { v: 1, title: 'Stripes', updatedAt: Date.now() } },
      { op: 'set', path: 'modules/scenes.json', data: { kind: 'json', text: JSON.stringify(scenes) } },
      { op: 'set', path: 'modules/base.css', data: { kind: 'css', text: '.stripes { width: calc(100% + 10px); height: 100%; margin-left: -10px; background: repeating-linear-gradient(90deg, #e4572e 0 1px, #29335c 1px 2px, #f3a712 2px 3px, #669bbc 3px 4px, #a8c686 4px 5px); }' } },
      { op: 'set', path: 'modules/scene-stripes.js', data: { kind: 'js', text: STRIPES_SCENE } },
      { op: 'set', path: 'film/script', data: { code: 'window.CUT = kit.scenes();' } },
    ];
    const wrote = await run.run(['write-db', root, JSON.stringify(writes)]);
    assert.equal(wrote.code, 0, wrote.stdout + wrote.stderr);
    url = new URL('index.html', publicUrl).href;
    browser = await launch({ args: ['--enable-precise-memory-info'] });
    page = await browser.load(url, { ready: READY });
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('writes a MOV of hundreds of megabytes with its frames on disk, the page’s memory staying about where it was', { ...T, timeout: 240_000 }, async (t) => {
    await page.evaluate(`document.querySelector('button[aria-label="Export"]').click()`);
    assert.ok(await page.waitFor(`${DIALOG} && !${DIALOG}.textContent.includes('Checking this browser')`, 15_000), 'the export dialog opens');
    assert.ok(await page.waitFor(`!!${MOV}`, 5_000), 'MOV is offered');
    await page.evaluate(`${MOV}.click()`);
    assert.ok(await page.waitFor(`${DIALOG}.textContent.includes('per second')`, 60_000), 'the MOV estimate is said per second');
    const used = async () => Number(await page.evaluate('performance.memory.usedJSHeapSize'));
    await page.cdp('HeapProfiler.collectGarbage').catch(() => {});
    const before = await used();
    let most = before;
    await page.evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.trim() === 'Export').click()`);
    // Until the file is saved: the frames are drawn and written, the file made and handed on.
    assert.ok(
      await until(async () => {
        most = Math.max(most, await used().catch(() => most));
        return movFiles().length === 1;
      }, 180_000, 100),
      'a MOV file is saved',
    );
    const file = path.join(downloads, movFiles()[0]);
    let size = -1;
    await until(() => {
      const now = fs.statSync(file).size;
      const still = now > 0 && now === size;
      size = now;
      return still;
    }, 60_000, 1000);
    assert.ok(size > 300 * MB, `120 frames of stripes come to ${Math.round(size / MB)} MB`);
    assert.equal(fs.readFileSync(file).subarray(4, 12).toString('latin1'), 'ftypqt  ', 'a QuickTime movie');
    const grew = most - before;
    t.diagnostic(`the page's memory grew by ${Math.round(grew / MB)} MB at most while a ${Math.round(size / MB)} MB MOV was written`);
    assert.ok(grew < size / 3, `the page’s memory grew by ${Math.round(grew / MB)} MB while a ${Math.round(size / MB)} MB MOV was written`);
    const waiting = JSON.parse(await page.evaluate(DISK_FRAMES));
    assert.equal(waiting.length, 1, 'the movie’s frames wait in a folder of its own');
    assert.ok(waiting[0].bytes > size * 0.9, `${Math.round(waiting[0].bytes / MB)} MB of frames on disk, while the movie may still be read`);

    // The page goes: the next one removes what it left, a little after it opens.
    await page.close();
    page = await browser.load(url, { ready: READY });
    assert.ok(await until(async () => (await page.evaluate(DISK_FRAMES)) === '[]', 30_000, 500), 'the frames left are removed');
  });
});

// Going to a moment of this scene takes a quarter of a second (its render waits that long, as one that fetches or
// works out what the moment needs would), and the next frame almost nothing: an export draws one moment after another,
// so it is quick. The dialog's estimate must say about as long; it said about five minutes when it timed only the
// first frame at each moment it went to. (The stage's performance.now() keeps film time, so the wait is a timer.)
const SLOW_SEEK_SCENE = `kit.scene('long', {
  init(kit) {
    kit.stage.append(kit.h('<div class="wrap"><h1 class="headline">Long take</h1></div>'));
    this.headline = kit.stage.querySelector('.headline');
    this.last = -1;
  },
  render(t) {
    const jumped = !(t >= this.last && t - this.last < 0.25);
    this.last = t;
    this.headline.style.translate = Math.round(Math.sin(t) * 40) + 'px 0';
    if (jumped) return new Promise((resolve) => setTimeout(resolve, 250));
  },
});`;

/** The dialog's "under a minute" or "about N minutes" as the seconds it may mean: [least, most]. */
function saidSeconds(text) {
  if (/under a minute/.test(text)) return [0, 60];
  const minutes = Number(text.match(/about (\d+) minutes?/)?.[1]);
  return Number.isFinite(minutes) ? [(minutes - 0.5) * 60, (minutes + 0.5) * 60] : null;
}

describe(`${TYPE} export estimate`, { skip: skip() || (browserSkip && 'no Chrome') }, () => {
  let run, browser, page, downloads;
  const READY = `document.querySelector('[data-video-transport] button[aria-label="Play"], [data-video-transport] button[aria-label="Pause"]')`;
  const DIALOG = `document.querySelector('[role="dialog"]')`;
  const MP4 = `document.querySelector('[role="dialog"] button[aria-label="An MP4 video with its sound"]')`;
  const mp4Files = () => (fs.existsSync(downloads) ? fs.readdirSync(downloads).filter((file) => file.endsWith('.mp4')) : []);

  before(async () => {
    const { dir } = install(typePath(TYPE), TYPE);
    const home = tmpDir('motion-estimate-home');
    downloads = path.join(home, 'Downloads');
    run = cli(dir, { HOME: home, OPEN_ARTIFACTS_TYPE_SERVER_HOME: tmpDir('motion-estimate-state'), OPEN_ARTIFACTS_USER: 'E2E' });
    const root = path.join(tmpDir('motion-estimate-film'), 'film');
    const { url: publicUrl } = await run.json(['open', root, '--type', TYPE, '--title', 'Long take', '--json']);
    const scenes = { ...SCENES_JSON, scenes: [{ id: 'long', name: 'Long take', dur: 40, desc: 'A headline that sways for forty seconds.' }] };
    const writes = [
      { op: 'set', path: 'film/meta', data: { v: 1, title: 'Long take', updatedAt: Date.now() } },
      { op: 'set', path: 'modules/scenes.json', data: { kind: 'json', text: JSON.stringify(scenes) } },
      { op: 'set', path: 'modules/base.css', data: { kind: 'css', text: BASE_CSS } },
      { op: 'set', path: 'modules/scene-long.js', data: { kind: 'js', text: SLOW_SEEK_SCENE } },
      { op: 'set', path: 'film/script', data: { code: 'window.CUT = kit.scenes();' } },
    ];
    const wrote = await run.run(['write-db', root, JSON.stringify(writes)]);
    assert.equal(wrote.code, 0, wrote.stdout + wrote.stderr);
    browser = await launch();
    page = await browser.load(new URL('index.html', publicUrl).href, { ready: READY });
  });

  after(async () => {
    await browser?.close();
    await run?.run(['stop']).catch(() => {});
    removeTmp();
  });

  it('says about as long as the MP4 then takes, and how many frames a second it draws as it goes', { ...T, timeout: 300_000 }, async (t) => {
    await page.evaluate(`document.querySelector('button[aria-label="Export"]').click()`);
    assert.ok(await page.waitFor(`${DIALOG} && !${DIALOG}.textContent.includes('Checking this browser')`, 15_000), 'the export dialog opens');
    if (!(await page.evaluate(`!!${MP4}`))) {
      await page.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      t.skip('this browser cannot make an MP4');
      return;
    }
    await page.evaluate(`${MP4}.click()`);
    assert.ok(await page.waitFor(`!!${MP4} && ${MP4}.getAttribute('aria-pressed') === 'true'`, 10_000), 'MP4 is picked');
    assert.ok(
      await page.waitFor(`!${DIALOG}.textContent.includes('Estimating') && /under a minute|about \\d+ minutes?/.test(${DIALOG}.textContent)`, 60_000),
      'the dialog says how long the export takes',
    );
    const text = String(await page.evaluate(`${DIALOG}.textContent`));
    const said = saidSeconds(text);
    assert.ok(said !== null, text);
    await page.evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.trim() === 'Export').click()`);
    const began = Date.now();
    // While the frames are drawn, the progress says how many a second.
    let rate = null;
    const watching = (async () => {
      while (rate === null && mp4Files().length === 0 && Date.now() - began < 240_000) {
        const now = String(await page.evaluate(`${DIALOG}?.textContent ?? ''`).catch(() => ''));
        rate = now.match(/\d+ \/ 1200 frames · \d+% · ([\d.]+) fps/)?.[1] ?? null;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    })();
    assert.ok(await until(() => mp4Files().length === 1, 240_000, 250), 'an MP4 file is saved');
    const took = (Date.now() - began) / 1000;
    await watching;
    assert.ok(rate !== null && Number(rate) > 0, 'the progress said how many frames a second it drew');
    // The same order as the export: at most twice as long, and at least half as long, as it took.
    assert.ok(said[0] <= took * 2 + 10, `the estimate (${text.match(/under a minute|about \d+ minutes?/)?.[0]}) is too long for an export of ${took.toFixed(1)} s`);
    assert.ok(said[1] >= took / 2, `the estimate (${text.match(/under a minute|about \d+ minutes?/)?.[0]}) is too short for an export of ${took.toFixed(1)} s`);
  });
});
