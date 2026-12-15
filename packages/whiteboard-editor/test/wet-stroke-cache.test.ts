import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import { describe, it, type TestContext } from 'node:test';
import type { BoardElement, DrawingStroke } from '@openartifactsai/whiteboard-core';
import { wetStrokeKey } from '../src/lib/wet-strokes.ts';
import { requestWetStroke, retainWetStroke, startWetStrokes, type WetRequest } from '../src/services/wet-strokes.ts';
import type { WetJob } from '../src/services/wet-stroke-paint.ts';
import { setBoardSnapshot, useBoard } from '../src/state/board.ts';
import { useWetStrokes } from '../src/state/wet-strokes.ts';

const marker = (id: string) => ({ id, x: 0, y: 0, type: 'stroke', brush: 'marker', color: 'ink', width: 8, points: [0, 0, 10, 0] as number[] } as const);
const drawing = { id: 'art~one', x: 0, y: 0, type: 'image', src: 'drawing', w: 80, h: 40 } as const;
const edit: DrawingStroke = { style: 'marker', tool: 'fill', size: 1, unit: 1, zoom: 1, seed: 3, color: 'ink', points: '0,0,1e,0 5k,0,0,a' };
const preview = (id: string) => ({ ...marker(drawing.id + '~' + id), edit });
const show = (...elements: BoardElement[]) => setBoardSnapshot({ title: 'Brushes', content: { elements } });
const cache = () => useWetStrokes.getState();
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Hold the worker replies until the test has changed pages, released a view or requested another scale. */
function setup(t: TestContext) {
  const replies: Array<(failed?: boolean) => void> = [];
  class HeldWorker extends EventTarget {
    postMessage(job: WetJob) {
      replies.push((failed) => {
        const painting = failed ? null : { blob: new Blob(['ink']), left: 0, top: 0, w: 10, h: 8 };
        this.dispatchEvent(new MessageEvent('message', { data: { id: job.id, painting } }));
      });
    }
    terminate() {}
  }
  const before = useBoard.getState();
  const stub = (key: string, value: unknown) => {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old);
      else Reflect.deleteProperty(globalThis, key);
    });
  };
  stub('Worker', HeldWorker);
  stub('requestAnimationFrame', queueMicrotask);
  const stop = startWetStrokes();
  t.after(() => {
    stop();
    useBoard.setState(before);
  });
  return { replies, stub };
}

function mount(stroke: WetRequest['stroke'], scale = 1) {
  const key = wetStrokeKey(stroke, 'light', scale);
  const release = retainWetStroke(key);
  requestWetStroke({ stroke, scheme: 'light', scale });
  return { key, release };
}

describe('wet stroke cache', () => {
  it('discards a worker reply that arrives after undo and releases the URL when undo follows the reply', async (t) => {
    const { replies } = setup(t);
    const stroke = marker('s');
    show(stroke);
    const first = mount(stroke);
    show();
    first.release();
    replies.shift()!();
    await flush();
    assert.equal(cache().painted.size, 0);
    assert.equal(cache().latest.size, 0);
    show(stroke);
    const second = mount(stroke);
    replies.shift()!();
    await flush();
    const url = cache().painted.get(second.key)!.url;
    show();
    second.release();
    await flush();
    assert.equal(cache().painted.size, 0);
    assert.equal(resolveObjectURL(url), undefined);
  });

  it('drops an escaped drawing preview during decode and can draw a later edit at the same key', async (t) => {
    const { replies, stub } = setup(t);
    let resume: () => void;
    let url = '';
    stub('Image', class {
      src = '';
      decode() {
        url = this.src;
        return new Promise<void>((resolve) => { resume = resolve; });
      }
    });
    show(drawing);
    const stroke = preview('0123456789ab');
    const first = mount(stroke);
    replies.shift()!();
    await flush();
    assert.ok(resolveObjectURL(url));
    first.release();
    resume!();
    await flush();
    assert.equal(resolveObjectURL(url), undefined);
    assert.equal(cache().latest.size, 0);

    const again = mount(stroke);
    show({ ...drawing, brushed: { '0123456789ab': edit } });
    replies.shift()!();
    await flush();
    resume!();
    await flush();
    again.release();
    await flush();
    const reopened = mount(stroke);
    assert.equal(replies.length, 0);
    assert.equal(cache().painted.get(reopened.key)?.url, url);
    reopened.release();
    show(drawing);
    await flush();
    assert.equal(resolveObjectURL(url), undefined);
  });

  it('keeps work shared by a remounted view and skips canceled previews still in the queue', async (t) => {
    const { replies } = setup(t);
    show(drawing);
    const requests = Array.from({ length: 8 }, (_, i) => mount(preview(String(i).padStart(12, '0'))));
    assert.equal(replies.length, 6);
    requests[0]!.release();
    const first = mount(preview('000000000000'));
    requests[6]!.release();
    requests[7]!.release();
    const last = mount(preview('000000000007'));
    await flush();
    replies.shift()!();
    await flush();
    assert.equal(replies.length, 6, 'only the remounted queued preview is sent');
    for (const reply of replies.splice(0)) reply();
    await flush();
    assert.equal(replies.length, 0);
    assert.ok(cache().painted.has(first.key));
    assert.ok(cache().painted.has(last.key));
    for (const request of [...requests.slice(1, 6), first, last]) request.release();
    await flush();
    assert.equal(cache().painted.size, 0);
  });

  it('ignores superseded scales and failed previews after the view goes away', async (t) => {
    const { replies } = setup(t);
    const stroke = marker('s');
    show(stroke);
    const old = mount(stroke);
    old.release();
    const current = mount(stroke, 2);
    replies.shift()!();
    await flush();
    assert.equal(cache().latest.has(stroke.id), false, 'the older reply cannot supply a stale image');
    replies.shift()!();
    await flush();
    assert.equal(cache().latest.get(stroke.id), current.key);
    current.release();
    const failed = mount(preview('000000000002'));
    replies.shift()!(true);
    await flush();
    assert.ok(cache().failed.has(failed.key));
    failed.release();
    await flush();
    assert.equal(cache().failed.has(failed.key), false);
  });
});
