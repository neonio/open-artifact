import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { decodeSvgDataUrl, svgToBase64DataUrl, type ImageElement } from '@openartifactsai/whiteboard-core';
import { applyLookToDrawnSvg } from '../src/export/drawn-svg.ts';
import { startPeople } from '../src/services/drawing-people.ts';
import { setBoardSnapshot, useBoard } from '../src/state/board.ts';

const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 240"><g id="person" data-person="floor 80 220; who Cam; over arms; holds book both"/><g id="person-front"/></svg>';
const image: ImageElement = { id: 'cam', by: 'agent', type: 'image', x: 4, y: 2, w: 180, h: 270, src: svgToBase64DataUrl(svg) };
const load = (elements: ImageElement[]) => setBoardSnapshot({ title: 'Festival', content: { elements } }, { status: 'ready' });
const source = (id: string) => decodeSvgDataUrl((useBoard.getState().byId.get(id) as ImageElement).src);

describe('illustration jobs', () => {
  it('bakes an unlocked illustration once and leaves human and locked edits alone', async () => {
    load([image, { ...image, id: 'mine', by: undefined }, { ...image, id: 'wall', locked: true }]);
    const stop = startPeople();
    try {
      await wait(90);
      assert.match(source('cam')!, /data-drawn=/);
      assert.equal(source('mine'), svg);
      assert.equal(source('wall'), svg);
      const after = useBoard.getState().board;
      await wait(60);
      assert.equal(useBoard.getState().board, after);
    } finally { stop(); }
  });
  it('drops a queued job after a replacement or teardown', async () => {
    load([image]);
    const stop = startPeople();
    const replacement = svg.replace(/data-person="[^"]*"/, 'fill="#444444"');
    load([{ ...image, src: svgToBase64DataUrl(replacement) }]);
    await wait(50);
    assert.equal(source('cam'), replacement);
    load([image]);
    stop();
    await wait(55);
    assert.equal(source('cam'), svg);
  });
  it('shows a pose in the export path before a job runs', () => {
    for (const look of ['plain', 'draft', 'watercolor', 'comic', 'blueprint'] as const) {
      const view = applyLookToDrawnSvg(svg, look, 'chalk');
      assert.match(view, /<path/);
      assert.doesNotMatch(view, /NaN|undefined/);
    }
  });
});
