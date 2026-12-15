// The keyboard's way through comment mode's annotation toolbar, the same in every editor: F6 from the artifact to the
// toolbar, the tools' keys there, the arrows to Write comment, Return to the comment field, Escape back to the toolbar,
// F6 back to the artifact, and Close with the question answered by keys. Only the one mark it needs is drawn with the
// pointer (a pen stroke across the artifact).
import assert from 'node:assert/strict';

/** The element with focus in `doc`, through open shadow roots. */
const active = doc => `(() => { let a = ${doc}.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a; })()`;
const TOOLBAR = doc => `${doc}.querySelector('[data-annotate-toolbar]')?.shadowRoot?.querySelector('[role=toolbar]')`;
const inToolbar = doc => `(() => { const a = ${active(doc)}; const bar = ${TOOLBAR(doc)}; return !!a && !!bar && bar.contains(a); })()`;
const nameOf = doc => `(() => { const a = ${active(doc)}; return a ? (a.getAttribute('aria-label') || a.textContent.trim()) : ''; })()`;

/**
 * Walks the keyboard path; resolves what it saw. `doc` is an expression for the editor's document (its frame's
 * `contentDocument`, or `document`), `frame` one for the frame it is in (or null), `artifact` one for the element the
 * person starts on.
 */
export async function walkAnnotateKeys(page, { doc = 'document', frame = null, artifact, tab = false }) {
  const seen = {};
  const focusArtifact = () => page.evaluate(`(() => { const el = ${artifact}; el.ownerDocument.defaultView.focus(); el.focus({ preventScroll: true }); return ${doc}.activeElement === el || el.contains(${doc}.activeElement); })()`);
  /** F6 until the toolbar has focus (at most 8). */
  const f6In = async () => {
    for (let n = 1; n <= 8; n++) {
      await page.press('F6');
      if (await page.waitFor(inToolbar(doc), 400)) return n;
    }
    return 0;
  };
  // Tab from the artifact: how many presses reach the toolbar (0: not within 16). Required where `tab` says so.
  assert.ok(await focusArtifact(), 'the artifact did not take focus');
  seen.tab = 0;
  for (let n = 1; n <= 16 && !seen.tab; n++) {
    await page.press('Tab');
    if (await page.evaluate(inToolbar(doc))) seen.tab = n;
  }
  if (tab) assert.ok(seen.tab > 0, 'Tab from the artifact never reached the annotation toolbar');
  assert.ok(await focusArtifact(), 'the artifact did not take focus');
  seen.f6 = await f6In();
  assert.ok(seen.f6 > 0, 'F6 from the artifact never reached the annotation toolbar');
  // What a screen reader hears of the toolbar and its controls.
  seen.names = JSON.parse(await page.evaluate(`JSON.stringify((() => {
    const bar = ${TOOLBAR(doc)};
    const role = el => el.getAttribute('role') || el.tagName.toLowerCase();
    const controls = [...bar.querySelectorAll('button, [role=button]')].filter(b => b.getClientRects().length > 0);
    return { toolbar: [role(bar), bar.getAttribute('aria-label')], stops: controls.filter(b => b.tabIndex === 0).length,
      controls: controls.map(b => [role(b), b.getAttribute('aria-label') || b.textContent.trim(), b.getAttribute('aria-pressed'), b.getAttribute('aria-disabled') || (b.disabled ? 'true' : null)]) };
  })())`));
  assert.deepEqual(seen.names.toolbar, ['toolbar', 'Marking tools'], 'the toolbar is not named');
  assert.equal(seen.names.stops, 1, 'the toolbar is not one Tab stop');
  for (const [role, name] of seen.names.controls) assert.ok(role === 'button' && name, `a control without a name: ${role}`);
  // A tool's key on the toolbar takes the tool.
  await page.press('p');
  const pen = `[...${TOOLBAR(doc)}.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'Pen')`;
  assert.ok(await page.waitFor(`${pen}?.getAttribute('aria-pressed') === 'true'`, 2000), 'P on the toolbar did not take the pen');
  // One mark: a pen stroke across the middle of the artifact's part in view.
  const [x, y] = JSON.parse(await page.evaluate(`JSON.stringify((() => {
    const o = ${frame ? `${frame}.getBoundingClientRect()` : '{ left: 0, top: 0 }'};
    const r = (${artifact}).getBoundingClientRect();
    const w = ${doc}.defaultView;
    const top = Math.max(r.top, 0), bottom = Math.min(r.bottom, w.innerHeight);
    return [o.left + r.left + r.width / 2, o.top + (top + bottom) / 2 - 15];
  })())`));
  await page.dragMouse([x - 50, y], [x + 50, y + 30]);
  const write = `[...${TOOLBAR(doc)}.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.textContent.trim()) === 'Write comment')`;
  assert.ok(await page.waitFor(`!!${write} && ${write}.getAttribute('aria-disabled') !== 'true'`, 4000), 'the stroke made no mark');
  // Back on the toolbar with F6 (the stroke left focus on the artifact or nowhere), then the arrows to Write comment.
  if (!(await page.evaluate(inToolbar(doc)))) {
    if (!(await page.evaluate(`!!${active(doc)} && ${active(doc)} !== ${doc}.body`))) await focusArtifact();
    assert.ok((await f6In()) > 0, 'F6 did not reach the toolbar again');
  }
  await page.press('Home');
  let steps = 0;
  while ((await page.evaluate(nameOf(doc))) !== 'Write comment' && steps < 16) {
    await page.press('ArrowRight');
    steps++;
  }
  assert.equal(await page.evaluate(nameOf(doc)), 'Write comment', 'the arrows did not reach Write comment');
  seen.arrows = steps;
  await page.press('Enter');
  const field = `(() => { const a = ${active(doc)}; return !!a && (a.matches('textarea, input') || a.isContentEditable); })()`;
  assert.ok(await page.waitFor(field, 4000), 'Write comment did not put the keyboard in the comment field');
  await page.type('kb');
  await page.press('Backspace');
  await page.press('Backspace');
  // Escape closes the (empty) composer, and the keyboard is back on the toolbar.
  await page.press('Escape');
  assert.ok(await page.waitFor(inToolbar(doc), 4000), `Escape in the comment field did not bring the keyboard back to the toolbar: ${await page.evaluate(nameOf(doc))}`);
  // F6 on the toolbar goes back to the artifact.
  await page.press('F6');
  assert.ok(await page.waitFor(`!${inToolbar(doc)} && !!${active(doc)} && ${active(doc)} !== ${doc}.body`, 3000), 'F6 on the toolbar did not go back to the artifact');
  seen.back = await page.evaluate(`(() => { const a = ${active(doc)}; return a.tagName.toLowerCase() + (a.getAttribute('aria-label') ? '[' + a.getAttribute('aria-label') + ']' : ''); })()`);
  // Close by keys: the question takes the keyboard on Keep editing; Tab to Discard; Return ends comment mode.
  assert.ok((await f6In()) > 0, 'F6 did not reach the toolbar a third time');
  await page.press('End');
  assert.equal(await page.evaluate(nameOf(doc)), 'Close', 'End did not reach Close');
  await page.press('Enter');
  assert.ok(await page.waitFor(`(${nameOf(doc)}) === 'Keep editing'`, 3000), 'the question did not take the keyboard');
  await page.press('Tab');
  assert.equal(await page.evaluate(nameOf(doc)), 'Discard');
  await page.press('Enter');
  assert.ok(await page.waitFor(`!${doc}.querySelector('[data-annotate-toolbar]')`, 4000), 'Discard did not end comment mode');
  return seen;
}
