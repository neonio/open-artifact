import { uiText } from '../i18n/labels.ts';
import { isPlainObject } from '@openartifactsai/motion-core';
import type { DbCapability, JsonRecord } from '@openartifactsai/runtime';
import type { Tile } from './sheet.ts';

const record = 'look/notes';
const finishAfter = 12000;

/** Measure the actual picture, before labels are added to the contact sheet. No image leaves the artifact. */
export function visualSummary(frames: Tile[], times: number[]): JsonRecord | null {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 54;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const colors = new Map<number, number>();
  const blank: number[] = [];
  for (const [i, frame] of frames.entries()) {
    ctx.clearRect(0, 0, 96, 54);
    ctx.drawImage(frame.image, 0, 0, 96, 54);
    const pixels = ctx.getImageData(0, 0, 96, 54).data;
    let different = 0;
    for (let j = 0; j < pixels.length; j += 4) {
      const [r, g, b] = [pixels[j]!, pixels[j + 1]!, pixels[j + 2]!];
      const bucket = (r >> 4) * 256 + (g >> 4) * 16 + (b >> 4);
      colors.set(bucket, (colors.get(bucket) ?? 0) + 1);
      if (Math.abs(r - pixels[0]!) > 12 || Math.abs(g - pixels[1]!) > 12 || Math.abs(b - pixels[2]!) > 12) different++;
    }
    if (different < 4) blank.push(times[i]!);
  }
  return {
    colors: [...colors]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 96)
      .map(([color]) => color),
    blank,
  };
}

/** A brief is data. Only explicit swatches and aspect ratios have a measurable interpretation here. */
export function localNotes(seen: JsonRecord, summary: unknown, brief: JsonRecord | null): string[] {
  const result: string[] = [];
  const errors = Array.isArray(seen.errors) ? seen.errors.filter((x): x is string => typeof x === 'string') : [];
  if (isPlainObject(summary)) {
    const blank = Array.isArray(summary.blank) ? summary.blank.filter((t) => typeof t === 'number') : [];
    if (blank.length >= 2)
      result.push(uiText('The picture is nearly uniform at {0}s. Check the timing of the reveal.', blank.slice(0, 5).join(', ')));
    const text = [brief?.brand, brief?.brief].map((s) => (typeof s === 'string' ? s.slice(0, 600) : '')).join(' ');
    const colors = Array.isArray(summary.colors) ? summary.colors.filter((c): c is number => typeof c === 'number') : [];
    const absent = [...new Set(text.match(/#[a-f\d]{6}\b/gi))].slice(0, 8).filter((code) => {
      const key = parseInt(code.slice(1), 16);
      return !colors.some((value) => [0, 4, 8].every((shift) => Math.abs(((value >> shift) & 15) - ((key >> (shift * 2 + 4)) & 15)) <= 1));
    });
    if (absent.length && colors.length)
      result.push(uiText('The sampled pictures show little or none of {0}. Check the requested colors at full size.', absent.join(', ')));
    const shape = /(?:^|\s)([1-9]\d?)\s*[:\uff1a]\s*([1-9]\d?)(?:\s|$|[.,])/u.exec(text);
    if (
      shape &&
      typeof seen.width === 'number' &&
      typeof seen.height === 'number' &&
      Math.abs(seen.width / seen.height - Number(shape[1]) / Number(shape[2])) > 0.02
    ) {
      result.push(
        uiText(
          'The brief mentions {0}:{1}. The pictures use {2} \u00d7 {3}. Check the intended layout.',
          shape[1],
          shape[2],
          seen.width,
          seen.height,
        ),
      );
    }
  }
  return [...new Set([...errors, ...result])].slice(0, 8);
}

export function noteWriter(db: DbCapability) {
  let pending: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  async function finish(): Promise<void> {
    clearTimeout(pending);
    const [seen, draft, brief] = await Promise.all([db.get('look/seen'), db.get(record), db.get('look/brief')]);
    if (stopped || !draft || draft.state !== 'writing' || draft.source !== 'local' || !seen) return;
    const n = draft.n;
    if (typeof n !== 'number' && typeof n !== 'string') return;
    const applies = seen.n === n && seen.state === 'drawn';
    const due = typeof draft.until === 'number' ? Math.min(draft.until - Date.now(), finishAfter) : 0;
    if (applies && brief?.n !== n && due > 0) {
      pending = setTimeout(start, due + 1);
      return;
    }
    const notes = applies ? localNotes(seen, draft.summary, brief?.n === n ? brief : null) : [];
    const current = await db.get(record);
    if (stopped || current?.n !== n || current.state !== 'writing' || current.source !== 'local') return;
    await db.write([{ op: 'set', path: record, data: { n, state: notes.length ? 'ready' : 'none', source: 'local', notes } }]);
  }
  function start(): void {
    void finish().catch(() => {});
  }
  async function publish(seen: JsonRecord, summary: JsonRecord): Promise<void> {
    if (stopped) return;
    const n = seen.n;
    if (typeof n !== 'number' && typeof n !== 'string') return;
    const data = { n, state: 'writing', source: 'local', until: Date.now() + finishAfter, summary };
    await db.write([
      { op: 'set', path: record, data },
      { op: 'set', path: 'look/seen', data: { ...seen, notes: 'writing' } },
    ]);
    start();
  }
  return {
    publish,
    start,
    dispose: () => {
      stopped = true;
      clearTimeout(pending);
    },
  };
}
