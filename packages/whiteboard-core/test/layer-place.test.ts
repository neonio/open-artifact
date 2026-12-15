import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { layerTextEdit } from '../src/drawn-svg/layer-edits.ts';
import { cornerFactor, layerBoxAt, layerFactorWithin, placeLayer, type HeldLayer } from '../src/drawn-svg/layer-place.ts';
import { drawingLayerMatrix, drawingLayerShapesOf, findDrawingLayer, layerMatrixText, moveDrawingLayer, setDrawingLayerMatrix } from '../src/drawn-svg/layers.ts';

const TREE = "<g id='tree'><rect x='76' y='130' width='12' height='50' fill='#8f5a3c'/><circle cx='82' cy='118' r='30' fill='#2f7d4a'/></g>";
const SUN = "<g id='sun'><circle cx='240' cy='60' r='30' fill='#f2c94c'/></g>";
const SCENE = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 300 240'>${TREE}${SUN}</svg>`;

function svgOf(value: string): string {
  assert.ok(!['gone', 'long', 'unread'].includes(value), `refused: ${value}`);
  return value;
}

function held(svg: string, n: number, id: string): HeldLayer {
  const place = drawingLayerMatrix(svg, { n, id });
  const shapes = drawingLayerShapesOf(svg);
  const box = shapes?.layers.find((layer) => layer.n === n)?.box;
  assert.ok(place !== undefined && shapes !== undefined && box !== undefined);
  return { place, box, size: shapes.size };
}

describe('moving and resizing a layer by hand', () => {
  it('writes a move as the layer’s matrix, first among its attributes, and drops it when it comes back', () => {
    const tree = held(SCENE, 0, 'tree');
    const moved = svgOf(setDrawingLayerMatrix(SCENE, { n: 0, id: 'tree' }, placeLayer(tree, { by: [20, 0] })));
    assert.match(moved, /<g transform='matrix\(1 0 0 1 20 0\)' id='tree'>/);
    const back = held(moved, 0, 'tree');
    assert.deepEqual([...back.box], [tree.box[0] + 20, tree.box[1], tree.box[2] + 20, tree.box[3]]);
    assert.equal(svgOf(setDrawingLayerMatrix(moved, { n: 0, id: 'tree' }, placeLayer(back, { by: [-20, 0] }))), SCENE);
  });

  it('lets a layer go one drawing past the edge and no further', () => {
    const tree = held(SCENE, 0, 'tree');
    const far = placeLayer(tree, { by: [-5000, 9000] });
    const box = layerBoxAt(tree, far);
    assert.equal(Math.round(box[0]), -300);
    assert.equal(Math.round(box[3]), 480);
  });

  it('resizes from the corner across from the one pulled, keeping the shape', () => {
    const tree = held(SCENE, 0, 'tree');
    const times = cornerFactor(tree.box, 'se', [30, 10]);
    const next = placeLayer(tree, { times, corner: 'se' });
    assert.equal(next[0], next[3]);
    assert.equal(next[1], 0);
    const box = layerBoxAt(tree, next);
    assert.ok(Math.abs(box[0] - tree.box[0]) < 0.02 && Math.abs(box[1] - tree.box[1]) < 0.02, 'the top left corner stays');
    assert.ok(box[2] > tree.box[2] + 29);
  });

  it('takes the side that changes more and grows at most three times its own units', () => {
    const tree = held(SCENE, 0, 'tree');
    assert.equal(cornerFactor([0, 0, 100, 50], 'nw', [-10, -20]), 1.4);
    assert.equal(layerFactorWithin(tree, 10, 'se'), 3);
    assert.ok(layerFactorWithin(tree, 0.01, 'se') >= 1 / 3);
  });

  it('does not shrink a layer whose short side is under the least', () => {
    const dot: HeldLayer = { place: [1, 0, 0, 1, 0, 0], box: [10, 10, 16, 40], size: [100, 100] };
    assert.equal(layerFactorWithin(dot, 0.5, 'se'), 1);
  });

  it('returns the same matrix for a gesture that changes nothing', () => {
    const tree = held(SCENE, 0, 'tree');
    assert.equal(placeLayer(tree, { by: [0.001, 0] }), tree.place);
    assert.equal(placeLayer(tree, { times: 1.00001, corner: 'ne' }), tree.place);
  });

  it('reads a transform list as one matrix and refuses entries too large to write', () => {
    const listed = SCENE.replace("<g id='sun'>", "<g id='sun' transform='translate(10 5) scale(2)'>");
    assert.deepEqual(drawingLayerMatrix(listed, { n: 1, id: 'sun' }), [2, 0, 0, 2, 10, 5]);
    assert.equal(setDrawingLayerMatrix(listed, { n: 1, id: 'sun' }, [1, 0, 0, 1, 2e6, 0]), 'unread');
    assert.equal(layerMatrixText([1, 0, 0, 1, 0.004, -0.001]), '');
    assert.equal(layerMatrixText([1.57501, 0, 0, 1.57501, -9.904, 3]), 'matrix(1.575 0 0 1.575 -9.9 3)');
  });

  it('undoes a move made in several writes as one change, after others moved another layer', () => {
    const ref = { n: 0, id: 'tree' };
    let svg = SCENE;
    for (const step of [10, 10, 10]) svg = svgOf(setDrawingLayerMatrix(svg, ref, placeLayer(held(svg, 0, 'tree'), { by: [step, 0] })));
    const before = TREE;
    const layer = findDrawingLayer(svg, ref);
    assert.ok(layer !== undefined);
    const edit = layerTextEdit(ref, before, svg.slice(layer.from, layer.to));
    const elsewhere = svgOf(moveDrawingLayer(svg, { n: 1, id: 'sun' }, 0));
    const undone = svgOf(edit.revert(elsewhere));
    assert.ok(undone.includes(TREE));
    assert.ok(undone.indexOf("id='sun'") < undone.indexOf("id='tree'"));
    assert.match(svgOf(edit.apply(undone)), /matrix\(1 0 0 1 30 0\)/);
    assert.equal(edit.revert(SCENE), 'gone');
  });
});
