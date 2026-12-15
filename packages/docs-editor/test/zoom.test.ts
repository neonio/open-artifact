import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { wideTipDue } from '../src/page/wide-tip.ts';
import { ZOOM_STEPS, fitFactor, zoomFactor, zoomKeyOf, zoomLabel, zoomStep } from '../src/page/zoom.ts';

describe('the page zoom', () => {
  it('offers the steps from half size to double', () => {
    assert.deepEqual(ZOOM_STEPS, [50, 75, 90, 100, 125, 150, 200]);
  });

  it('draws a step at its percent, and fit at what the room gives', () => {
    assert.equal(zoomFactor(125, 1), 1.25);
    assert.equal(zoomFactor('fit', 1.4), 1.4);
    assert.equal(zoomLabel(90, 1), '90%');
    assert.equal(zoomLabel('fit', 1.37), '137%');
  });

  it('fits the text to the room, between 50% and 200%', () => {
    assert.equal(fitFactor(1008, 672), 1.5);
    assert.equal(fitFactor(200, 672), 0.5);
    assert.equal(fitFactor(4000, 672), 2);
    assert.equal(fitFactor(0, 672), 1);
  });

  it('steps in and out from any zoom, fit included, and stops at the ends', () => {
    assert.equal(zoomStep(100, 'in'), 125);
    assert.equal(zoomStep(100, 'out'), 90);
    assert.equal(zoomStep(137, 'in'), 150);
    assert.equal(zoomStep(137, 'out'), 125);
    assert.equal(zoomStep(200, 'in'), undefined);
    assert.equal(zoomStep(50, 'out'), undefined);
  });

  it('reads ⌘= ⌘+ ⌘- ⌘0 (Ctrl elsewhere), leaving ⌘0 at 100% and ⌥ chords to the browser', () => {
    const press = (key: string, more: Partial<{ code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean }> = {}) => ({ key, metaKey: true, ctrlKey: false, altKey: false, ...more });
    assert.equal(zoomKeyOf(press('='), 100), 'in');
    assert.equal(zoomKeyOf(press('+'), 100), 'in');
    assert.equal(zoomKeyOf(press('-', { metaKey: false, ctrlKey: true }), 100), 'out');
    assert.equal(zoomKeyOf(press('0'), 125), 'reset');
    assert.equal(zoomKeyOf(press('0'), 100), null);
    assert.equal(zoomKeyOf(press('à', { code: 'Digit0' }), 90), 'reset');
    assert.equal(zoomKeyOf(press('=', { altKey: true }), 100), null);
    assert.equal(zoomKeyOf(press('=', { metaKey: false }), 100), null);
  });

  it('offers a wider page once, when there is room for it at this zoom', () => {
    const state = { done: false, wide: false, zoom: 100 as const, pane: 1300 };
    assert.equal(wideTipDue('open', state), true);
    assert.equal(wideTipDue('open', { ...state, pane: 1200 }), false);
    assert.equal(wideTipDue('room', { ...state, pane: 1200 }), true);
    assert.equal(wideTipDue('room', { ...state, pane: 1000 }), false);
    assert.equal(wideTipDue('room', { ...state, zoom: 125, pane: 1301 }), true);
    assert.equal(wideTipDue('room', { ...state, zoom: 125, pane: 1300 }), false);
    assert.equal(wideTipDue('room', { ...state, zoom: 150, pane: 1300 }), false);
    assert.equal(wideTipDue('open', { ...state, done: true }), false);
    assert.equal(wideTipDue('open', { ...state, wide: true }), false);
    assert.equal(wideTipDue('room', { ...state, zoom: 'fit' }), false);
  });
});
