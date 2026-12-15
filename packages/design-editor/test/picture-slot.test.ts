import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseDcDocument, parseTemplate, type HtmlElement, type TemplateModel } from '@openartifactsai/dc';
import { fillableSlotOf, isFillableSlot, slotPictureHtml, type SlotLook } from '../src/lib/picture-slot.ts';
import { applyOp } from '../src/lib/ops.ts';

const plain: SlotLook = { display: 'block', positioned: false, covers: false, dashed: false, classPadding: false, classBackground: false, classBorder: false };

const first = (template: string, tag = 'div'): { model: TemplateModel; element: HtmlElement } => {
  const model = parseTemplate(template);
  const element = model.elements.find((el) => el.attrs.some((attr) => attr.name === 'data-picture-slot')) ?? model.elements.find((el) => el.tag === tag)!;
  return { model, element };
};

const board = (template: string) => `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>T</title><script src="./support.js"></script></head>
<body>
<x-dc>${template}</x-dc>
<script type="text/x-dc" data-dc-script data-props='{}'>
class Component extends DCLogic {}
</script>
</body>
</html>`;

const templateOf = (source: string) => parseDcDocument(source).template?.text ?? '';

describe('picture slots', () => {
  it('take a picture while they hold only a short label', () => {
    assert.equal(isFillableSlot(first('<div data-picture-slot style="width: 100%">Team photo</div>').element), true);
    assert.equal(isFillableSlot(first('<span data-picture-slot><b>Logo</b><br><small>SVG or PNG</small></span>').element), true);
    assert.equal(isFillableSlot(first('<div data-picture-slot><svg viewBox="0 0 10 10"><path d="M0 0h10"/></svg>Photo</div>').element), true);
    assert.equal(isFillableSlot(first('<section data-picture-slot>Photo</section>').element), false);
    assert.equal(isFillableSlot(first('<div data-picture-slot><p>Photo</p></div>').element), false);
    assert.equal(isFillableSlot(first(`<div data-picture-slot>${'x'.repeat(121)}</div>`).element), false);
    assert.equal(isFillableSlot(first('<div data-picture-slot><x-import component-from-global-scope="Ui.Icon"></x-import></div>').element), false);
    assert.equal(isFillableSlot(first('<div data-picture-slot data-locked="true">Photo</div>').element), false);
    assert.equal(isFillableSlot(first('<sc-for list="{{ xs }}" as="x"><div data-picture-slot>Photo</div></sc-for>').element), false);
    assert.equal(isFillableSlot(first('<div data-picture-slot><span style="position: absolute">Other words</span>Photo</div>').element), false);
    assert.equal(isFillableSlot(first('<div>Photo</div>').element), false);
  });

  it('are found from a selected element inside them', () => {
    const { model } = first('<div data-picture-slot><b>Team</b> photo</div>');
    const bold = model.elements.find((el) => el.tag === 'b')!;
    assert.equal(fillableSlotOf(bold)?.tag, 'div');
    assert.equal(fillableSlotOf(model.elements.find((el) => el.tag === 'div')), model.elements.find((el) => el.tag === 'div'));
  });

  it('become an image that keeps their place and size', () => {
    const slot = first('<div data-picture-slot="" style="width: 100%; aspect-ratio: 4 / 1; background: #eee">Team photo</div>').element;
    assert.equal(
      slotPictureHtml(slot, { src: '/_blob/a' }, { w: 560, h: 140, hugs: false }, plain),
      '<img style="width: 100%; aspect-ratio: 4 / 1; display: block; min-width: 0; object-fit: cover" src="/_blob/a">',
    );
  });

  it('size an unsized slot from how it is drawn, and fit by the slot’s word', () => {
    const slot = first('<div class="logo" data-picture-slot="contain" role="img" aria-label="Logo goes here" style="padding: 12px; color: #999; display: flex">Logo</div>').element;
    assert.equal(
      slotPictureHtml(slot, { src: '/_blob/b', alt: 'Acme' }, { w: 120, h: 48, hugs: true }, { ...plain, display: 'flex', classBackground: true }),
      '<img class="logo" style="display: block; width: 120px; min-width: 0; aspect-ratio: 120 / 48; min-height: 0; object-fit: contain; background: none" src="/_blob/b" alt="Acme">',
    );
  });

  it('keep the size a padded or dashed slot showed, and fill a pinned one', () => {
    const padded = first('<div data-picture-slot style="width: 200px; height: 100px; padding: 10px; border: 1px dashed #aaa">Photo</div>').element;
    assert.equal(
      slotPictureHtml(padded, { src: '/_blob/c' }, { w: 222, h: 122, hugs: false }, { ...plain, dashed: true }),
      '<img style="width: 222px; height: 122px; display: block; box-sizing: border-box; min-width: 0; object-fit: cover" src="/_blob/c">',
    );
    const pinned = first('<div data-picture-slot style="position: absolute; inset: 0">Photo</div>').element;
    assert.equal(
      slotPictureHtml(pinned, { src: '/_blob/d' }, { w: 400, h: 300, hugs: false }, { ...plain, positioned: true, covers: true }),
      '<img style="position: absolute; inset: 0; display: block; width: 100%; min-width: 0; height: 100%; min-height: 0; object-fit: cover" src="/_blob/d">',
    );
  });

  it('stop being slots once other content goes in', () => {
    const source = board('<div><div data-picture-slot style="width: 100%">Photo</div><p>Caption</p></div>');
    const inserted = applyOp(source, { kind: 'insert', target: { tid: 1, path: [0, 0] }, position: 'last-child', html: '<span>Hi</span>' });
    assert.ok(inserted);
    assert.equal(templateOf(inserted.source), '<div><div style="width: 100%">Photo<span>Hi</span></div><p>Caption</p></div>');
    const moved = applyOp(source, { kind: 'move', targets: [{ tid: 2, path: [0, 1] }], target: { tid: 1, path: [0, 0] }, position: 'first-child' });
    assert.ok(moved);
    assert.doesNotMatch(templateOf(moved.source), /data-picture-slot/);
    assert.match(templateOf(moved.source), /<div style="width: 100%">[^]*<p>Caption<\/p>[^]*<\/div><\/div>$/);
    const beside = applyOp(source, { kind: 'insert', target: { tid: 2, path: [0, 1] }, position: 'after', html: '<p>More</p>' });
    assert.ok(beside);
    assert.match(templateOf(beside.source), /data-picture-slot/);
  });
});
