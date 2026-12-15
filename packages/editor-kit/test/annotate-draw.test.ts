import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { drawMark, LIGHT_MARK_OUTLINE, markOutline, type Paint } from '../src/annotate/draw.ts';
import { stepSize } from '../src/annotate/model.ts';
import { ANNOTATE_WIDTHS, type AnnotationMark } from '../src/annotate/types.ts';

/** A stand-in context that records each stroke, fill and text call with the style it was made in. */
function recorder(): { ctx: Paint; calls: string[] } {
  const calls: string[] = [];
  const state = { lineWidth: 1, strokeStyle: '', fillStyle: '' };
  const noop = (): void => {};
  const ctx = {
    ...state,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '',
    textBaseline: 'alphabetic',
    textAlign: 'left',
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    closePath: noop,
    arc: noop,
    ellipse: noop,
    rect: noop,
    save: noop,
    restore: noop,
    setLineDash: noop,
    strokeRect: noop,
    measureText: () => ({ width: 10 }) as TextMetrics,
    stroke(this: typeof state) {
      calls.push(`stroke ${this.strokeStyle} ${this.lineWidth}`);
    },
    fill(this: typeof state) {
      calls.push(`fill ${this.fillStyle}`);
    },
    fillText(this: typeof state) {
      calls.push(`fillText ${this.fillStyle}`);
    },
    strokeText(this: typeof state) {
      calls.push(`strokeText ${this.strokeStyle} ${this.lineWidth}`);
    },
  };
  return { ctx: ctx as unknown as Paint, calls };
}

describe('light marks on a light ground', () => {
  it('gives white and near-white an outline, and no other colour', () => {
    assert.equal(markOutline('#ffffff'), LIGHT_MARK_OUTLINE);
    assert.equal(markOutline('#FFF'), LIGHT_MARK_OUTLINE);
    assert.equal(markOutline('#f8f9fa'), LIGHT_MARK_OUTLINE);
    for (const color of ['#e03131', '#1971c2', '#2f9e44', '#1f1e1d', '#f08c00', '#fab005', 'red']) assert.equal(markOutline(color), null, color);
  });

  it('draws a white box twice: the outline two pixels wider, then the white', () => {
    const { ctx, calls } = recorder();
    drawMark(ctx, { kind: 'rect', color: '#ffffff', x1: 0, y1: 0, x2: 10, y2: 10, width: 4 } as AnnotationMark);
    assert.deepEqual(calls, [`stroke ${LIGHT_MARK_OUTLINE} 6`, 'stroke #ffffff 4']);
  });

  it('outlines a white arrow head by a pixel and a white label by its letters', () => {
    const arrow = recorder();
    drawMark(arrow.ctx, { kind: 'arrow', color: '#ffffff', x1: 0, y1: 0, x2: 100, y2: 0, width: 4 } as AnnotationMark);
    assert.deepEqual(arrow.calls, [`stroke ${LIGHT_MARK_OUTLINE} 6`, `fill ${LIGHT_MARK_OUTLINE}`, `stroke ${LIGHT_MARK_OUTLINE} 2`, 'stroke #ffffff 4', 'fill #ffffff']);
    const label = recorder();
    drawMark(label.ctx, { kind: 'text', color: '#ffffff', x: 0, y: 0, size: 20, text: 'Here' } as AnnotationMark);
    assert.deepEqual(label.calls, [`strokeText ${LIGHT_MARK_OUTLINE} 2`, 'fillText #ffffff']);
  });

  it('leaves coloured marks and stamps as they were', () => {
    const red = recorder();
    drawMark(red.ctx, { kind: 'rect', color: '#e03131', x1: 0, y1: 0, x2: 10, y2: 10, width: 4 } as AnnotationMark);
    assert.deepEqual(red.calls, ['stroke #e03131 4']);
    const stamp = recorder();
    drawMark(stamp.ctx, { kind: 'step', color: '#ffffff', x: 5, y: 5, size: 20, value: '1' } as AnnotationMark);
    assert.equal(stamp.calls.some((call) => call.includes(LIGHT_MARK_OUTLINE)), false, 'a stamp keeps its own rim');
  });
});

describe('a numbered stamp', () => {
  /** Draws a stamp with digits about 0.6 of the font size wide at weight 600, their ink rising 0.72 of it. */
  function drawnStamp(value: string, size: number): { font: number; width: number; ascent: number; x: number; y: number } {
    const drawn: { font: number; width: number; ascent: number; x: number; y: number }[] = [];
    let font = 0;
    const measure = (text: string): TextMetrics => ({ width: [...text].length * 0.6 * font, actualBoundingBoxAscent: 0.72 * font, actualBoundingBoxDescent: 0 }) as TextMetrics;
    const { ctx } = recorder();
    Object.defineProperty(ctx, 'font', {
      get: () => `${font}px`,
      set: (next: string) => {
        font = Number.parseFloat(next.replace(/^\d+ /, ''));
      },
    });
    Object.assign(ctx, {
      measureText: measure,
      fillText: (text: string, x: number, y: number) => drawn.push({ font, width: measure(text).width, ascent: 0.72 * font, x, y }),
    });
    drawMark(ctx, { kind: 'step', color: '#e03131', x: 50, y: 50, size, value } as AnnotationMark);
    assert.equal(drawn.length, 1, `${value} is drawn once`);
    return drawn[0]!;
  }

  /** Every corner of the number's ink is inside the rim (radius less half its 1.5px line). */
  function inside(text: { width: number; ascent: number; y: number }, size: number, what: string): void {
    const inner = size / 2 - 0.75;
    for (const dx of [-text.width / 2, text.width / 2]) {
      for (const top of [text.y - text.ascent, text.y]) assert.ok(Math.hypot(dx, top - 50) < inner, `${what}: corner ${dx}, ${top - 50} is inside ${inner}`);
    }
  }

  it('keeps one and two digits inside the badge, at full size, at every width', () => {
    assert.equal(stepSize(ANNOTATE_WIDTHS[0]), 20);
    for (const width of ANNOTATE_WIDTHS) {
      const size = stepSize(width);
      for (const value of ['1', '9', '10', '60']) {
        const text = drawnStamp(value, size);
        assert.ok(text.width <= 0.72 * size + 1e-9, `${value} is ${text.width}px wide in a ${size}px badge`);
        assert.equal(text.font, 0.55 * size, `${value} is not shrunk in a ${size}px badge`);
        inside(text, size, `${value} at ${size}px`);
      }
    }
    assert.ok(drawnStamp('60', 20).font >= 10, 'two digits are legible at the thinnest width');
  });

  it('shrinks a longer stored label to fit', () => {
    const size = stepSize(ANNOTATE_WIDTHS[0]);
    const text = drawnStamp('999', size);
    assert.ok(text.width <= 0.72 * size + 1e-9, `999 is ${text.width}px wide in a ${size}px badge`);
    assert.ok(text.font < 0.55 * size, 'it is shrunk');
    inside(text, size, '999');
  });
});
