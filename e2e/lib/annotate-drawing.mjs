// Drawing a mark with the pointer in comment mode, the same in every editor: where a press lands (a pin left by an
// earlier case takes the press and opens its thread instead of drawing), and waiting for the drawn box's canvas at the
// screen's pixels rather than reading it straight after the drag. Pins are measured once they have come to rest.
import assert from 'node:assert/strict';

/**
 * What a press at a window point lands on, through open shadow roots and same-origin frames: `pin #n`, `card`,
 * `toolbar`, `menu`, `dialog`, or null when it reaches the artifact (and the marks layer over it).
 */
export function pressLandsOn(page, [x, y]) {
  return page.evaluate(`(() => {
    let doc = document, px = ${x}, py = ${y}, el = null;
    for (let depth = 0; depth < 8; depth++) {
      el = doc.elementFromPoint(px, py);
      while (el?.shadowRoot) {
        const inner = el.shadowRoot.elementFromPoint(px, py);
        if (!inner || inner === el) break;
        el = inner;
      }
      if (el?.tagName !== 'IFRAME' || !el.contentDocument) break;
      const r = el.getBoundingClientRect();
      px -= r.left + el.clientLeft;
      py -= r.top + el.clientTop;
      doc = el.contentDocument;
    }
    const over = el?.closest('[data-comment-number], [data-comment-card], [role="toolbar"], [role="menu"], [role="dialog"]');
    if (!over) return null;
    const n = over.getAttribute('data-comment-number');
    return n ? 'pin #' + n : over.hasAttribute('data-comment-card') ? 'card' : over.getAttribute('role');
  })()`);
}

/**
 * Where every pin is now, through open shadow roots and same-origin frames, after two animation frames (or 100 ms
 * each, in a tab that draws no frames).
 */
const PINS = `(async () => {
  const frame = () => new Promise(next => { requestAnimationFrame(() => next()); setTimeout(next, 100); });
  await frame();
  await frame();
  const out = [];
  const walk = (root, dx, dy) => {
    for (const el of root.querySelectorAll('*')) {
      if (el.hasAttribute('data-comment-number')) { const r = el.getBoundingClientRect(); out.push(el.getAttribute('data-comment-number') + '@' + Math.round(r.left + dx) + ',' + Math.round(r.top + dy)); }
      if (el.shadowRoot) walk(el.shadowRoot, dx, dy);
      if (el.tagName === 'IFRAME' && el.contentDocument) { const r = el.getBoundingClientRect(); walk(el.contentDocument, dx + r.left + el.clientLeft, dy + r.top + el.clientTop); }
    }
  };
  walk(document, 0, 0);
  return out.join(' ');
})()`;

/**
 * Waits until the pins have come to rest: a pin follows its place a frame or more after a scroll, a zoom or a new
 * pixel ratio, so a point measured clear of them before then may be under one by the press.
 */
export async function pinsAtRest(page) {
  let last = await page.evaluate(PINS);
  for (let n = 0; n < 40; n++) {
    const now = await page.evaluate(PINS);
    if (now === last) return;
    last = now;
  }
  assert.fail(`the pins kept moving: ${last}`);
}

/** Fails unless a press at `from` reaches the artifact (not a pin, a card or the toolbar) once the pins are at rest. */
export async function assertClearStart(page, from) {
  await pinsAtRest(page);
  const over = await pressLandsOn(page, from);
  assert.equal(over, null, `the box would start on ${over} at ${from}`);
}

/**
 * The first point from `from` moved down `step` px at a time (at most `reach`) where a press reaches the artifact, not
 * a pin, a card or the toolbar; `to` moves with it. Fails naming what is in the way.
 */
export async function clearDrag(page, from, to, { step = 12, reach = 240 } = {}) {
  await pinsAtRest(page);
  let dy = 0;
  while (dy < reach && await pressLandsOn(page, [from[0], from[1] + dy])) dy += step;
  const start = [from[0], from[1] + dy];
  const over = await pressLandsOn(page, start);
  assert.equal(over, null, `the box would start on ${over} at ${start}`);
  return [start, [to[0], to[1] + dy]];
}

/**
 * Waits for a drag to have drawn: `canvases` (an expression for the marks layer's canvases) has one, and every one has
 * a backing store at `ratio` × its size on the page. `why` resolves what the page shows, for the failure.
 */
export async function drawnAt(page, canvases, ratio, why = async () => '') {
  const backing = `(${canvases}).map(c => [c.width, c.getBoundingClientRect().width])`;
  if (!await page.waitFor(`${backing}.length > 0`, 4000)) assert.fail(`the drag drew no box: ${await why()}`);
  if (!await page.waitFor(`${backing}.every(([w, css]) => Math.abs(w - ${ratio} * css) <= 2)`, 4000)) {
    assert.fail(`canvas not at ${ratio}× its size: ${JSON.stringify(await page.evaluate(backing))}`);
  }
}

/**
 * The open card of a comment with marks shows its picture as an attachment: the thumbnail is there (and, while the marks
 * are drawn on the artifact, no line saying the place changed); a press on it opens the full picture over the page, and
 * `close` (Escape) closes it and leaves the card open. `deep(selector)` is the test's own query through the comment
 * layers; `viewer` the selector of the open picture (the shared comments UI's, by default). `run(expression)` evaluates
 * in the page that has the card; `wait(expression, ms)` waits for it there.
 */
export async function assertCardPicture({ run, wait, deep, close, viewer = '[data-annotation-viewer] img', viewerDeep = true, drawn = true }) {
  const thumb = `${deep('[data-annotation-picture] [data-annotation-open] img')}`;
  assert.ok(await wait(`${thumb}.some(img => img.complete && img.naturalWidth > 0)`, 8000), 'no picture in the card');
  if (drawn) assert.equal(await run(`${deep('[data-annotation-picture] figcaption')}.length`), 0, 'the card says the place changed');
  const opener = `${deep('[data-annotation-open]')}[0]`;
  const box = await run(`(() => { const r = ${opener}.getBoundingClientRect(); return [r.width, r.height]; })()`);
  assert.ok(box[0] > 16 && box[1] > 16, `the picture is too small: ${box}`);
  await run(`${opener}.click(), 1`);
  const big = viewerDeep ? `${deep(viewer)}[0]` : `document.querySelector(${JSON.stringify(viewer)})`;
  assert.ok(await wait(`${big}?.complete && ${big}.naturalWidth > 0`, 8000), 'the full picture did not open');
  await close();
  assert.ok(await wait(`!${big}`, 4000), 'the full picture did not close');
  assert.ok(await run(`${deep('[data-annotation-picture]')}.length > 0`), 'closing the picture closed the card');
}

/**
 * The composer's "Add marks" button sits at the right of its header row (`header`: the row's selector), on the line of what
 * the comment is on, with the pen icon; there is no separate line counting the marks.
 */
export async function assertMarkInHeader({ run, deep, header = '[data-cds-part="context"]' }) {
  const where = await run(`(() => {
    const button = ${deep(`${header} [data-comment-mark]`)}[0];
    if (!button) return null;
    const row = button.closest(${JSON.stringify(header)}).getBoundingClientRect();
    const b = button.getBoundingClientRect();
    return { right: row.right - b.right, middle: Math.abs((b.top + b.bottom) / 2 - (row.top + row.bottom) / 2), pen: !!button.querySelector('svg'), counts: ${deep('[data-comment-marks-count]')}.length };
  })()`);
  assert.ok(where, 'the Mark button is not in the composer\'s header');
  assert.ok(where.right <= 2, `the Mark button is not at the right of the header: ${JSON.stringify(where)}`);
  assert.ok(where.middle <= 4, `the Mark button is not on the header's line: ${JSON.stringify(where)}`);
  assert.ok(where.pen, 'the Mark button has no pen icon');
  assert.equal(where.counts, 0, 'a separate count of the marks');
}
