// Driving a cloud host's pages in Chrome the way a person does (the real mouse and keyboard), and looking inside the
// framed artifact page on its own content origin. The same moves as `e2e/host.test.mjs`, for the hosts' other tests.
import assert from 'node:assert/strict';
import { until } from './http.mjs';

/** The middle of the element `selector` (an expression) finds, scrolled into view; null when there is none. */
export const centerOf = selector =>
  `(() => { const e = ${selector}; if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;

/** Click the element `selector` finds with the real mouse, once it is there. */
export async function clickOn(page, selector, what = selector) {
  assert.ok(await page.waitFor(selector, 15000), `nothing to click: ${what}`);
  const at = await page.evaluate(centerOf(selector));
  assert.ok(at, `nothing to click: ${what}`);
  await page.click(...at);
}

/** A button (or menu item, or link) by the start of its text, the last one shown. */
export const byText = (text, scope = 'document') =>
  `[...${scope}.querySelectorAll('button,[role=menuitem],[role=menuitemradio],a')].reverse().find(e => e.textContent.trim().startsWith(${JSON.stringify(text)}) && e.getClientRects().length)`;

/** Whether a frame is the artifact's page on its content origin (`<type>/<token>/`). */
export const FRAMED_PAGE = "location.hostname.endsWith('.content.localhost') && /\\/[a-z-]+\\/v1\\.[^/]+\\/$/.test(location.pathname)";

/**
 * Run `body` (an async function's source taking the page's own base URL) in the framed page: its value, or undefined
 * when no frame is the artifact's page. A framed page that went away while `body` ran (the page reloaded or navigated)
 * is looked for once more; if it goes away again, the error says so, as it does when a frame's renderer crashed.
 */
export async function inFrame(page, body) {
  const expression = `${FRAMED_PAGE} ? (${body})(location.origin + location.pathname) : undefined`;
  for (let attempt = 1; ; attempt++) {
    const { values, detached } = await page.evaluateFrames(expression);
    const value = values.find(v => v !== undefined);
    if (value === undefined && page.crashedFrames?.length) throw new Error(`no framed page to ask: ${page.crashedFrames.join('; ')}`);
    if (value !== undefined || detached.length === 0) return value;
    if (attempt === 2) throw new Error(detached[0]);
  }
}

/** What the framed page may do now: its session's role (or the status), whether a comment and an edit are taken. */
export const abilities = page =>
  inFrame(
    page,
    `async (base) => {
      const session = await fetch(base + '_api/session');
      const role = session.ok ? (await session.json()).viewer.role : 'refused ' + session.status;
      const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.status);
      const comment = await post('_api/comments/create', { input: { anchor: '{"element":"e1"}', label: 'Note', text: 'From the e2e' } });
      const edit = await post('_api/db/write', { client: 'e2e', writes: [{ op: 'set', path: 'elements/e2e-' + Date.now(), data: { type: 'note', x: 0, y: 0, text: 'Hi', color: 'yellow' } }] });
      return { role, comment, edit };
    }`,
  );

/** Writes a sticky note `id` with `text` from the framed page (its own token): the status. */
export const writeNote = (page, id, text, at = [60, 60]) =>
  inFrame(
    page,
    `async (base) => (await fetch(base + '_api/db/write', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client: 'e2e-${id}', writes: [{ op: 'set', path: 'elements/${id}', data: { type: 'note', x: ${at[0]}, y: ${at[1]}, w: 220, h: 120, text: ${JSON.stringify(text)}, color: 'yellow' } }] }) })).status`,
  );

/** The framed page's comments layer (its shadow root), where the board draws its comment composer. */
export const LAYER = "document.querySelector('[data-comment-layer]')?.shadowRoot";
/** The composer's text box has the focus. */
export const COMPOSER_TEXTAREA = `${LAYER}?.activeElement?.matches('textarea[aria-label=Comment]')`;
/** The composer's "Send to <agent>" box (`layer`: the comments layer). */
export const SEND_BOX = "[...layer.querySelectorAll('[data-comment-card] [role=checkbox]')].find(e => /^Send to /.test(e.textContent.trim()))";

/** `expression` (which may use `layer`) evaluated in the framed page that has a comments layer. */
export const inFrameLayer = (page, expression) =>
  page.evaluateAll(`(() => { const layer = ${LAYER}; return layer ? (${expression}) : undefined; })()`).then(values => values.find(v => v !== undefined));

/** Clicks, with the real mouse, the element `selector` (using `layer`) finds in the framed page's comments layer. */
export async function clickInFrame(page, selector, what) {
  const inner = await inFrameLayer(page, `(() => { const e = ${selector}; if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  assert.ok(inner, `nothing to click: ${what}`);
  const frame = await page.evaluate("(() => { const r = document.querySelector('iframe').getBoundingClientRect(); return [r.left, r.top]; })()");
  await page.click(frame[0] + inner[0], frame[1] + inner[1]);
}

/**
 * The Shell's comments button (comment mode on and off), whatever it is called: "Comments", or "Comment or mark"
 * where the page offers marks. Its menu's caret has no `aria-pressed`.
 */
export const COMMENTS_BUTTON = "document.querySelector('header [data-comments-button] button[aria-pressed]')";

/** The framed page's annotation toolbar (its shadow root), shown in comment mode where the page offers marks. */
export const ANNOTATE_TOOLBAR = "document.querySelector('[data-annotate-toolbar]')?.shadowRoot";

/** A button of the annotation toolbar by its name (`Pen`, `Write comment`, `Close`, …). */
export const annotateTool = name =>
  `[...(${ANNOTATE_TOOLBAR}?.querySelectorAll('button') ?? [])].find(b => (b.getAttribute('aria-label') || b.textContent.trim()) === ${JSON.stringify(name)})`;

/** `expression` evaluated in the framed artifact page: its value, or undefined when no frame is that page. */
export const inFramedPage = (page, expression) =>
  page.evaluateAll(`${FRAMED_PAGE} ? (${expression}) : undefined`).then(values => values.find(v => v !== undefined));

/** A point of the framed page (its own viewport) in the tab's coordinates: the frame's offset added. */
export async function tabPoint(page, [x, y]) {
  const frame = await page.evaluate("(() => { const r = document.querySelector('iframe').getBoundingClientRect(); return [r.left, r.top]; })()");
  return [frame[0] + x, frame[1] + y];
}

/** Clicks, with the real mouse, the middle of the element `selector` finds in the framed artifact page. */
export async function clickInPage(page, selector, what = selector) {
  const center = `(() => { const e = ${selector}; if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
  let inner = null;
  await until(async () => (inner = await inFramedPage(page, center)), 15000);
  assert.ok(inner, `nothing to click: ${what}`);
  await page.click(...(await tabPoint(page, inner)));
}

/**
 * Posts a comment with marks on the framed page, as a person does: comment mode on with the Shell's button, the
 * toolbar's Pen, a stroke across the element `target` (an expression in the framed page) finds, Write comment, the
 * words, "Send to <agent>" ticked (the box keeps the last choice), Send. Resolves once the composer has closed.
 */
export async function postMarks(page, text, target) {
  if (!(await page.evaluate(`${COMMENTS_BUTTON}?.getAttribute('aria-pressed') === 'true'`))) await clickOn(page, COMMENTS_BUTTON, 'Comment or mark');
  await clickInPage(page, annotateTool('Pen'), 'Pen');
  assert.ok(await page.waitFor(`${annotateTool('Pen')}?.getAttribute('aria-pressed') === 'true'`, 5000), 'the pen is not in hand');
  const box = await inFramedPage(page, `(e => e && (r => [r.left, r.top, r.width, r.height])(e.getBoundingClientRect()))(${target})`);
  assert.ok(box, `nothing to mark: ${target}`);
  await page.dragMouse(await tabPoint(page, [box[0] + box[2] * 0.2, box[1] + box[3] * 0.5]), await tabPoint(page, [box[0] + box[2] * 0.8, box[1] + box[3] * 0.6]));
  await clickInPage(page, annotateTool('Write comment'), 'Write comment');
  assert.ok(await page.waitFor(COMPOSER_TEXTAREA, 15000), 'no composer for the marks');
  await page.type(text);
  const checked = () => inFrameLayer(page, `(${SEND_BOX})?.getAttribute('aria-checked')`);
  assert.ok(await until(async () => (await checked()) !== undefined, 15000), 'no "Send to <agent>" box');
  if ((await checked()) !== 'true') await clickInFrame(page, SEND_BOX, 'Send to <agent>');
  assert.ok(await until(async () => (await checked()) === 'true', 5000), '"Send to <agent>" is not ticked');
  const send = "layer.querySelector('[data-comment-card] button[data-cds-part=send]:not(:disabled)')";
  await clickInFrame(page, send, 'Send');
  assert.ok(await until(async () => !(await inFrameLayer(page, `!!(${send})`)), 10000), 'the comment with marks was not sent');
}

/** The value of a cookie the browser holds for `url` (the page's DevTools session). */
export async function cookieOf(page, url, name) {
  const { cookies } = await page.cdp('Network.getCookies', { urls: [url] });
  return cookies.find(c => c.name === name)?.value ?? null;
}
