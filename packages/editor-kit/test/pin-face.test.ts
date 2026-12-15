import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CommentThread } from '@openartifactsai/runtime';
import { authorColors, pinBadgeColors, PIN_BADGE_INK, PIN_BADGE_RESOLVED, AGENT_PIN_COLOR, AGENT_PIN_INK, pinBadgeText, pinBadgeWidth, pinBox, pinColors, pinTooltip, pinWidth, PIN_BADGE_HEIGHT, PIN_BADGE_LEFT, PIN_SIZE, PIN_STACK_GAP, threadNumber } from '../src/collab/pin-face.ts';
import { inkOnPeerColor, PEER_COLOR_PALETTE, peerColorFromId } from '../src/collab/peer-colors.ts';
import { stackPins } from '../src/collab/pin-stack.ts';
import { pinsUnderBars } from '../src/collab/pins.ts';

const thread = (n: number | undefined, author: { kind: 'person' | 'agent'; name: string }, text = 'Make the title bigger'): CommentThread =>
  ({
    id: 't1',
    anchor: 'a',
    label: 'Title',
    status: 'open',
    ...(n !== undefined ? { n } : {}),
    messages: [{ id: 'm1', author, text, at: '2026-12-01T00:00:00Z' }],
  }) as unknown as CommentThread;

describe('numbered pins', () => {
  it('hang the number badge off the bottom-right corner, growing right from where a one-digit badge starts', () => {
    assert.deepEqual([1, 7, 10, 42, 128, 1024, 10000].map(pinBadgeText), ['#1', '#7', '#10', '#42', '#128', '#1024', '#10000']);
    assert.deepEqual([1, 7, 10, 42, 128, 1024, 10000].map(pinBadgeWidth), [26, 26, 34, 34, 42, 50, 58]);
    assert.equal(PIN_BADGE_HEIGHT, 18);
    // The tip (bottom-left) and the avatar's middle stay clear of the badge.
    assert.ok(PIN_BADGE_LEFT > PIN_SIZE / 2 + 4);
  });

  it('colour the number badge as an identifier: white on dark ink, a clearly lighter grey once resolved', () => {
    const lum = (hex: string): number => {
      const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    assert.deepEqual(pinBadgeColors(false), { fill: PIN_BADGE_INK, ink: '#ffffff' });
    assert.deepEqual(pinBadgeColors(true), { fill: PIN_BADGE_RESOLVED, ink: '#ffffff' });
    assert.ok(1.05 / (lum(PIN_BADGE_INK) + 0.05) >= 15, 'white digits on the ink');
    assert.ok((lum(PIN_BADGE_RESOLVED) + 0.05) / (lum(PIN_BADGE_INK) + 0.05) >= 4, 'the resolved grey clearly lighter than the ink');
  });

  it('take the room out to the badge’s rim: 36 without a number, 51 for one digit, then 8 a digit', () => {
    assert.deepEqual([undefined, 1, 7, 10, 42, 99, 100, 128, 1000, 1024, 10000].map(pinWidth), [36, 51, 51, 59, 59, 59, 67, 67, 75, 75, 83]);
    for (const n of [7, 42, 128, 1024]) assert.equal(pinWidth(n), PIN_BADGE_LEFT + pinBadgeWidth(n) + 2);
  });

  it('take the number the host gave, if any', () => {
    assert.equal(threadNumber({ n: 12 }), 12);
    assert.equal(threadNumber({}), undefined);
    assert.equal(threadNumber({ n: 0 }), undefined);
  });

  it('fill the pin with the author’s colour here, else their name’s, grey without a name, the agent avatar’s for the agent', () => {
    const ada = thread(1, { kind: 'person', name: 'Ada' });
    const fromName = peerColorFromId('Ada');
    assert.deepEqual(pinColors(ada), { fill: fromName, ink: inkOnPeerColor(fromName) });
    assert.deepEqual(pinColors(ada, () => undefined), pinColors(thread(9, { kind: 'person', name: 'Ada' })));
    assert.deepEqual(pinColors(ada, (name) => (name === 'Ada' ? '#12a594' : undefined)), { fill: '#12a594', ink: '#ffffff' });
    assert.deepEqual(pinColors(ada, () => '#fbb315'), { fill: '#fbb315', ink: '#0b0b0b' });
    assert.equal(pinColors(thread(1, { kind: 'person', name: '' })), null);
    assert.deepEqual(pinColors(thread(1, { kind: 'agent', name: 'Claude' }), () => '#12a594'), { fill: AGENT_PIN_COLOR, ink: AGENT_PIN_INK });
  });

  it('give every avatar of an author the pin’s colours: the same for a name everywhere, trimmed, grey without one', () => {
    assert.deepEqual(authorColors('Ada', false), pinColors(thread(1, { kind: 'person', name: 'Ada' })));
    assert.deepEqual(authorColors(' Ada ', false), authorColors('Ada', false));
    assert.deepEqual(authorColors('Ada', false), { fill: peerColorFromId('Ada'), ink: inkOnPeerColor(peerColorFromId('Ada')) });
    assert.deepEqual(authorColors('Ada', false, (name) => (name === 'Ada' ? '#12a594' : undefined)), { fill: '#12a594', ink: '#ffffff' });
    assert.equal(authorColors('', false), null);
    assert.equal(authorColors('   ', false, () => '#12a594'), null);
    assert.deepEqual(authorColors('', true), { fill: AGENT_PIN_COLOR, ink: AGENT_PIN_INK });
    assert.deepEqual(authorColors('Claude', true, () => '#12a594'), { fill: AGENT_PIN_COLOR, ink: AGENT_PIN_INK });
  });

  it('put the initial on every palette colour with at least 3:1 contrast, the palette’s own rule', () => {
    const lum = (hex: string): number => {
      const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: string, b: string): number => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi! + 0.05) / (lo! + 0.05); };
    for (const fill of PEER_COLOR_PALETTE) {
      const colors = pinColors(thread(1, { kind: 'person', name: 'Ada' }), () => fill)!;
      assert.ok(contrast(colors.ink, fill) >= 3, `${fill}: ${contrast(colors.ink, fill).toFixed(2)}`);
    }
  });

  it('say the number, the author and the start of the text', () => {
    assert.equal(pinTooltip(thread(12, { kind: 'person', name: 'Ada' }), 'Ada'), '#12 · Ada · Make the title bigger');
    const long = thread(3, { kind: 'person', name: 'Ada' }, 'x'.repeat(100));
    assert.equal([...pinTooltip(long, 'Ada').split(' · ')[2]!].length, 60);
  });
});

describe('pin layout by width', () => {
  it('keeps a wide pin inside the surface', () => {
    assert.deepEqual(pinBox({ x: 990, y: 10 }, { width: 1000, height: 800 }), { left: 956, top: 14, flip: true, up: false });
    assert.deepEqual(pinBox({ x: 990, y: 10 }, { width: 1000, height: 800 }, 52), { left: 940, top: 14, flip: true, up: false, width: 52 });
  });

  it('sits above and right of its point by default, its sharp corner at the bottom left', () => {
    assert.deepEqual(pinBox({ x: 100, y: 400 }, { width: 1000, height: 800 }), { left: 100, top: 360, flip: false, up: false });
    // Just room above: still above, touching the surface's top.
    assert.deepEqual(pinBox({ x: 100, y: 40 }, { width: 1000, height: 800 }), { left: 100, top: 0, flip: false, up: false });
    // Near the bottom and the right edge it stays above.
    assert.deepEqual(pinBox({ x: 990, y: 796 }, { width: 1000, height: 800 }, 44), { left: 948, top: 756, flip: false, up: true, width: 44 });
  });

  it('hangs below its point only when there is no room above', () => {
    assert.deepEqual(pinBox({ x: 100, y: 39 }, { width: 1000, height: 800 }), { left: 100, top: 43, flip: true, up: false });
    assert.deepEqual(pinBox({ x: 0, y: 0 }, { width: 1000, height: 800 }), { left: 0, top: 4, flip: true, up: false });
  });

  it('opens its card by the room below, whichever side of the point the pin is on', () => {
    // High up: the pin is above its point, the card still opens downward from the pin's top.
    assert.equal(pinBox({ x: 100, y: 120 }, { width: 1000, height: 800 }).up, false);
    // Low down: the pin is above its point too, and its card opens upward, its bottom level with the pin's.
    assert.deepEqual(pinBox({ x: 100, y: 700 }, { width: 1000, height: 800 }), { left: 100, top: 660, flip: false, up: true });
    // Flipped below the top edge of a short surface: the card still takes the bigger room, below.
    assert.deepEqual(pinBox({ x: 100, y: 10 }, { width: 1000, height: 200 }), { left: 100, top: 14, flip: true, up: false });
    // A short surface with the point at its foot: the card opens upward.
    assert.deepEqual(pinBox({ x: 100, y: 190 }, { width: 1000, height: 200 }), { left: 100, top: 150, flip: false, up: true });
  });

  it('stacks numbered pins 8 px apart, avatar pins 6 px over', () => {
    const pins = [
      { id: 'a', x: 100, y: 100, w: 44 },
      { id: 'b', x: 102, y: 101, w: 36 },
    ];
    assert.deepEqual([...stackPins(pins, 1000, 36, PIN_STACK_GAP)], [['a', 0], ['b', 44 + 8 - 2]]);
    assert.deepEqual([...stackPins(pins.map((p) => ({ ...p, w: 36 })), 1000, 36)], [['a', 0], ['b', 36 - 6 - 2]]);
  });

  it('finds a pin under a bar it now sits up into, above its point', () => {
    // A point just below a bar at the foot: the pin above it reaches under the bar and goes to the edge.
    const bar = { x: 0, y: 540, w: 400, h: 40 };
    const box = pinBox({ x: 100, y: 590 }, { width: 1000, height: 600 });
    assert.deepEqual([...pinsUnderBars([{ id: 'a', ...box }], [bar], 36, 600)], [['a', 'below']]);
    // Clear of it when the point is 40 px below the bar.
    assert.equal(pinsUnderBars([{ id: 'a', ...pinBox({ x: 100, y: 620 }, { width: 1000, height: 700 }) }], [bar], 36, 700).size, 0);
  });

  it('finds wide pins under bars', () => {
    const bar = { x: 130, y: 0, w: 100, h: 40 };
    assert.equal(pinsUnderBars([{ id: 'a', left: 90, top: 0 }], [bar], 36, 600).size, 0);
    assert.equal(pinsUnderBars([{ id: 'a', left: 90, top: 0, width: 52 }], [bar], 36, 600).size, 1);
  });
});
