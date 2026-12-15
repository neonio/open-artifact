import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  compileSlide, bendHandle, connectorBounds, groupNodes, pinnedRectOf, setNodeRect, ungroupNode, connectorBend, duplicateNodes, parseTarget, serializeSlide, targetValue, translateConnector,
} from '../src/index.ts';

const item = '<x-shape kind="rounded" id="Target" style="position:absolute;left:900px;top:240px;width:280px;height:150px"></x-shape>';
const pinned = 'x1="25%" y1="100" x2="900" y2="315"';
const read = (attrs: string, targets = item) =>
  compileSlide(`<section id="s"><x-connector ${attrs}></x-connector>${targets}</section>`, { id: 's', lints: false });

describe('connector spelling and edits', () => {
  it('paints the curve with the declared stroke and applies later overrides', () => {
    const { slide } = read(`${pinned} bend="0.5 0.25" style="border:9px dashed #1e7368"`);
    const stroke = slide.children[0]!.style;
    assert.equal(stroke['border-width'], '9px');
    assert.equal(stroke['border-style'], 'dashed');
    assert.equal(stroke.color, '#1e7368');
    assert.equal(stroke.border, undefined);
    assert.deepEqual(compileSlide(serializeSlide(slide)).slide.children[0]!.style, stroke);
    const changed = read('style="border:9px dashed;border-width:4px;color:#f1f1f1"').slide.children[0]!.style;
    assert.equal(changed.color, '#f1f1f1');
    assert.equal(changed['border-width'], '4px');
    assert.equal(changed['border-style'], 'dashed');
    assert.equal(read('style="border:3px solid #197861;color:red"').slide.children[0]!.style.color, '#197861');
  });

  it('keeps a curve through a read and write, including line provenance and case-sensitive ids', () => {
    const { slide, diagnostics } = read(`${pinned} bend="0.38549 -0.23" was="line" to="Target LEFT"`);
    assert.deepEqual(diagnostics, []);
    const saved = serializeSlide(slide);
    assert.match(saved, /bend="0.385 -0.23"/);
    assert.match(saved, /was="line"/);
    assert.match(saved, /to="Target left"/);
    assert.equal(serializeSlide(compileSlide(saved).slide), saved);
    assert.match(serializeSlide(read('style="width:156px" from="br" bend="0.2 0.4"').slide), /from="br" bend="0.2 0.4"/);
  });

  it('ignores a bend on right angles, invalid numbers and negligible heights', () => {
    assert.doesNotMatch(serializeSlide(read(`${pinned} route="hv" bend="0.5 1"`).slide), /bend=/);
    for (const raw of ['0.4', 'a b', 'NaN -1', '1 2 3', '2 -0.0001']) {
      assert.equal(serializeSlide(read(`${pinned} bend="${raw}"`).slide).includes('bend='), false, raw);
    }
    assert.deepEqual(connectorBend(-100, 100), { along: -10, across: 10 });
  });

  it('supports equal keywords, reversed axes, percentages and unnamed sides', () => {
    for (const [key, canonical] of [
      ['Target', 'Target'], ['Target bottom 24.227%', 'Target 24.23% bottom'],
      ['a center', 'a 50% 50%'], ['a left top', 'a left 0%'], ['a 0 right', 'a right 0%'],
      ['a 22.5% left', 'a left 22.5%'], ['a 100% 50%', 'a right'], ['a 50% 100%', 'a bottom'],
    ] as const) {
      const target = parseTarget(key);
      assert.ok(target);
      assert.equal(targetValue(target), canonical);
      assert.deepEqual(parseTarget(canonical), target);
    }
    for (const bad of ['#x', '', 'a -2%', 'a 120%', 'a red', 'a 3px', 'b top left center']) {
      assert.equal(parseTarget(bad), undefined, bad);
    }
  });

  it('falls back to coordinates when ids are missing or ambiguous', () => {
    const missing = read(`${pinned} from="Missing" to="Target"`, item + item);
    const html = serializeSlide(missing.slide);
    assert.match(html, /from="Missing"/);
    assert.doesNotMatch(html, /to="Target"/);
    assert.ok(missing.diagnostics.some((d) => d.message.includes('Missing')));
    assert.ok(missing.diagnostics.some((d) => d.message.includes('Ambiguous')));
    assert.doesNotMatch(serializeSlide(read(`${pinned} from="br"`).slide), /from=/);
    assert.match(serializeSlide(read(`${pinned} from="br"`, item.replace('Target', 'br')).slide), /from="br"/);
  });

  it('sizes a group to the path and preserves the curve under uneven resizing and ungrouping', () => {
    const { slide } = read('x1="20%" y1="300" x2="900" y2="300" bend="0.5 -0.25"');
    const edge = slide.children[0];
    assert.ok(edge?.kind === 'connector');
    assert.deepEqual(connectorBounds(edge), { x: 384, y: 171, w: 516, h: 129 });
    const grouped = groupNodes(slide, [[0], [1]], { group: true })!;
    assert.deepEqual(pinnedRectOf(grouped.slide.children[0]!), { x: 384, y: 171, w: 796, h: 219 });
    const resized = setNodeRect(grouped.slide, grouped.path, { x: 45, y: 125, w: 398, h: 438 });
    const release = ungroupNode(resized, grouped.path).slide;
    const output = release.children[0];
    assert.ok(output?.kind === 'connector' && output.points && output.bend);
    assert.equal(output.points.x1.value, 45);
    assert.equal(output.points.y2.value, 383);
    assert.deepEqual(bendHandle([45, 383], [303, 383], output.bend), [174, 125]);
    assert.deepEqual(pinnedRectOf(release.children[1]!), { x: 303, y: 263, w: 140, h: 300 });
    assert.equal(serializeSlide(compileSlide(serializeSlide(release)).slide), serializeSlide(release));
  });

  it('copies links between siblings but releases external ends, and moves only the free end', () => {
    const { slide } = read(`${pinned} from="Missing" to="Target left" bend="0.5 0.25"`);
    const result = duplicateNodes(slide, [[0], [1]]);
    const copy = result.slide.children[2];
    const orig = slide.children[0];
    assert.ok(copy?.kind === 'connector' && orig?.kind === 'connector');
    assert.equal(copy.endTarget?.id, 'Target-2');
    assert.equal(copy.startTarget, undefined);
    assert.equal(orig.endTarget?.id, 'Target');
    assert.equal(copy.points?.y2.value, 339);
    const moved = translateConnector(copy, 30, -10);
    assert.equal(moved.points?.y1.value, 114);
    assert.equal(moved.points?.y2.value, 339);
    assert.deepEqual(moved.bend, orig.bend);
  });
});
