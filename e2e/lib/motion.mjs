import assert from 'node:assert/strict';

/** Apply preferences inside a hosted editor. The outer page and the film stage have their own origins. */
export async function enableMotionTools(page, flags) {
  const player = "document.querySelector('[data-video-transport] button')";
  assert.ok(await page.waitFor(player, 60000), 'the Motion editor is ready');
  const started = await page.evaluateAll(`(() => {
    if (!${player}) return;
    localStorage.setItem('open-artifacts.video.flags', ${JSON.stringify(JSON.stringify(flags))});
    setTimeout(() => location.reload(), 0);
    return performance.timeOrigin;
  })()`);
  const first = started.find(t => typeof t === 'number');
  assert.ok(first, 'the page has a film player');
  assert.ok(await page.waitFor(`performance.timeOrigin !== ${first} && ${player}`, 60000), 'the film player reopened with optional tools');
}
