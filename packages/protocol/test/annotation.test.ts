/**
 * Comment annotations: what a page may send (`readAnnotationInput`, held to `ANNOTATION_LIMITS`), what a stored one
 * reads as, the words the agent reads for each mark, and how a comment's number, place, marks and picture print in
 * the agent's message while a comment without them prints as before.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ANNOTATION_LIMITS,
  annotationAtPhrase,
  annotationColorName,
  annotationMarkLines,
  annotationMarkPhrase,
  annotationTargetBoxLine,
  archiveIncludes,
  base64Bytes,
  commentNumberOf,
  findCommentThread,
  isAnnotationMessageId,
  isWebp,
  pngSize,
  readAnnotationInput,
  readCommentPlace,
  readStoredAnnotation,
  requestBlock,
  threadBlock,
  wakeMessage,
  type AgentAnnotation,
  type WakeThread,
} from '../src/index.ts';

/** A 1×1 PNG's first 24 bytes (signature and IHDR), enough for its header, with the size given. */
function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

const base = () => ({
  version: 1,
  space: { kind: 'slide', unit: 'px', width: 1600, height: 900, at: { slide: 'coast', index: 3 } },
  frame: { x: 93, y: 333, w: 498, h: 171 },
  targets: [{ id: 'title-1', kind: 'text', label: 'Coast letters', bounds: [93, 333, 498, 171] }],
  marks: [
    { kind: 'rect', color: '#F08C00', x1: 76, y1: 318, x2: 608, y2: 519, width: 8, covers: [0] },
    { kind: 'arrow', color: '#f08c00', x1: 643, y1: 413, x2: 643, y2: 243, width: 8, from: 0 },
  ],
});

test('readAnnotationInput keeps a good annotation, colours in lower case and unknown keys left out', () => {
  const read = readAnnotationInput({ ...base(), extra: 'dropped', marks: [...base().marks, { kind: 'freehand', color: '#1971c2', width: 4, points: [{ x: 1.26, y: 2.04, z: 9 }], reads: 'ring' }] });
  assert.ok(read.ok);
  if (!read.ok) return;
  assert.equal('extra' in read.annotation, false);
  assert.equal(read.annotation.marks[0]!.color, '#f08c00');
  assert.deepEqual(read.annotation.marks[2], { kind: 'freehand', color: '#1971c2', points: [{ x: 1.3, y: 2 }], width: 4, reads: 'ring' });
  assert.equal(read.picture, undefined);
  assert.equal('anchor' in read.annotation, false, 'no spot given, none kept');
});

test('readAnnotationInput keeps the spot the marks were drawn on, within its length', () => {
  const read = readAnnotationInput({ ...base(), anchor: 'slide:coast/title-1' });
  assert.ok(read.ok && read.annotation.anchor === 'slide:coast/title-1');
  const stored = readStoredAnnotation({ ...base(), anchor: 'slide:coast/title-1', capturedAt: '2026-12-01T00:00:00Z' });
  assert.equal(stored?.anchor, 'slide:coast/title-1');
  const long = readAnnotationInput({ ...base(), anchor: 'x'.repeat(ANNOTATION_LIMITS.anchor + 1) });
  assert.ok(!long.ok && /anchor/.test(long.error));
});

test('readAnnotationInput refuses what is past its limits or malformed', () => {
  const refused = (change: (a: ReturnType<typeof base>) => unknown, match: RegExp): void => {
    const value = base();
    const changed = change(value) ?? value;
    const read = readAnnotationInput(changed);
    assert.equal(read.ok, false, `refused: ${match}`);
    if (!read.ok) assert.match(read.error, match);
  };
  refused((a) => ({ ...a, version: 2 }), /version/);
  refused((a) => void (a.marks[0]!.color = 'orange'), /#rrggbb/);
  refused((a) => void ((a.marks[0] as Record<string, unknown>).kind = 'star'), /kind/);
  refused((a) => void ((a.marks[0] as Record<string, unknown>).x1 = Number.NaN), /x1/);
  refused((a) => void ((a.marks[0] as Record<string, unknown>).x1 = 1e12), /x1/);
  refused((a) => void ((a.marks[0] as Record<string, unknown>).bend = { u: 0.5, v: 0.2 }), /only a line or an arrow bends/);
  refused((a) => void (a.marks[0]!.covers = [1]), /index into targets/);
  refused((a) => void ((a.marks[1] as Record<string, unknown>).from = -1), /index into targets/);
  refused((a) => ({ ...a, marks: Array.from({ length: ANNOTATION_LIMITS.marks + 1 }, () => a.marks[0]) }), /marks is a list of at most/);
  refused((a) => ({ ...a, marks: [{ kind: 'text', color: '#000000', x: 0, y: 0, size: 12, text: 'x'.repeat(ANNOTATION_LIMITS.text + 1) }] }), /at most 200 characters/);
  refused((a) => ({ ...a, marks: [{ kind: 'step', color: '#000000', x: 0, y: 0, size: 12, value: '1000' }] }), /at most 3 characters/);
  refused((a) => ({ ...a, marks: [{ kind: 'freehand', color: '#000000', width: 2, points: Array.from({ length: ANNOTATION_LIMITS.points + 1 }, () => ({ x: 0, y: 0 })) }] }), /points/);
  refused((a) => ({ ...a, targets: Array.from({ length: ANNOTATION_LIMITS.targets + 1 }, (_, i) => ({ id: `t${i}` })) }), /targets is a list/);
  refused((a) => ({ ...a, targets: [{ id: 'x'.repeat(ANNOTATION_LIMITS.targetId + 1) }] }), /targets\[0\]\.id/);
  refused((a) => ({ ...a, space: { kind: 'slide' } }), /space\.unit/);
  // Within every per-field limit, past the bytes of the whole.
  refused(
    (a) => ({ ...a, marks: Array.from({ length: 50 }, () => ({ kind: 'freehand', color: '#000000', width: 2, points: Array.from({ length: 400 }, (_, i) => ({ x: 1000.5 + i, y: 2000.5 })) })) }),
    /at most 49152 bytes/,
  );
});

test('readAnnotationInput checks the picture by its base64 size and pixel size', () => {
  const png = Buffer.from(pngHeader(2, 1)).toString('base64');
  const ok = readAnnotationInput({ ...base(), picture: { png, width: 2, height: 1, thumb: png } });
  assert.ok(ok.ok && ok.picture?.png === png && ok.picture.thumb === png);
  const tooBig = 'A'.repeat(Math.ceil((ANNOTATION_LIMITS.pictureBytes + 3) / 3) * 4);
  for (const [picture, match] of [
    [{ png: `data:image/png;base64,${png}`, width: 2, height: 1 }, /without a data: prefix/],
    [{ png: tooBig, width: 2, height: 1 }, /at most 2097152 bytes/],
    [{ png, width: ANNOTATION_LIMITS.pictureSide + 1, height: 1 }, /1 to 1600/],
    [{ png, width: 2, height: 1, thumb: 'A'.repeat(Math.ceil((ANNOTATION_LIMITS.thumbBytes + 3) / 3) * 4) }, /thumbnail is at most/],
  ] as const) {
    const read = readAnnotationInput({ ...base(), picture });
    assert.equal(read.ok, false);
    if (!read.ok) assert.match(read.error, match);
  }
  assert.equal(base64Bytes('QUJD'), 3);
  assert.equal(base64Bytes('QQ=='), 1);
  assert.equal(base64Bytes('QQ'), -1);
  assert.deepEqual(pngSize(pngHeader(1600, 900)), { width: 1600, height: 900 });
  assert.equal(pngSize(new TextEncoder().encode('GIF89a not a png at all')), null);
  assert.equal(isWebp(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')), true);
  assert.equal(isWebp(pngHeader(1, 1)), false);
});

test('a stored annotation keeps only the known picture names; a broken one reads as none', () => {
  const stored = { ...base(), capturedAt: '2026-12-13T19:02:11.000Z', picture: { file: 'marked.png', thumb: 'thumb.webp', width: 1600, height: 900 } };
  assert.deepEqual(readStoredAnnotation(stored)?.picture, { file: 'marked.png', thumb: 'thumb.webp', width: 1600, height: 900 });
  assert.equal(readStoredAnnotation({ ...stored, picture: { file: '../../etc/passwd', width: 1, height: 1 } })?.picture, undefined);
  assert.equal(readStoredAnnotation({ ...stored, capturedAt: 'yesterday' }), undefined);
  assert.equal(readStoredAnnotation({ ...stored, marks: 'many' }), undefined);
});

test('message ids name a folder only when they are plain and not a Windows device name', () => {
  for (const id of ['m_0123456789', 'abc-DEF_1']) assert.equal(isAnnotationMessageId(id), true, id);
  for (const id of ['', '..', 'a/b', 'a\\b', 'CON', 'nul', 'com1', 'x'.repeat(65), 5]) assert.equal(isAnnotationMessageId(id), false, String(id));
});

test('the agent reads colours, marks, target boxes and moments in words', () => {
  assert.deepEqual(['#e03131', '#F08C00', '#1971c2', '#2f9e44', '#1f1e1d', '#ffffff', '#123456'].map(annotationColorName), ['red', 'orange', 'blue', 'green', 'black', 'white', '#123456']);
  const { targets, marks } = base();
  assert.equal(annotationMarkPhrase(marks[0] as never, targets as never), 'orange box (76,318)–(608,519) around text "Coast letters" (title-1)');
  assert.equal(annotationMarkPhrase(marks[1] as never, targets as never), 'orange arrow (643,413) → (643,243), from beside text "Coast letters" (title-1), pointing up');
  assert.equal(annotationMarkPhrase({ kind: 'step', color: '#e03131', x: 10, y: 20.25, size: 24, value: '1', near: 0 }, targets as never), 'red step 1 at (10,20.3) on text "Coast letters" (title-1)');
  assert.equal(annotationMarkPhrase({ kind: 'step', color: '#e03131', x: 10, y: 20, size: 24, value: '2' }, [], { steps: 3 }), 'red step 2 of 3 at (10,20)');
  assert.equal(annotationMarkPhrase({ kind: 'text', color: '#1f1e1d', x: 1, y: 2, size: 16, text: 'see https://x.test\nhere' }), 'black text "see [link] here" at (1,2)');
  assert.equal(annotationMarkPhrase({ kind: 'line', color: '#1971c2', x1: 0, y1: 0, x2: 10, y2: 10, width: 2, bend: { u: 0.5, v: 0.3 } }), 'blue curved line (0,0) → (10,10)');
  assert.equal(
    annotationMarkPhrase({ kind: 'freehand', color: '#2f9e44', width: 4, reads: 'ring', points: [{ x: 5, y: 5 }, { x: 20, y: 0 }, { x: 10, y: 30 }], covers: [0] }, targets as never),
    'green freehand stroke that reads as a ring, 3 points from (5,5) to (10,30), within (5,0)–(20,30) around text "Coast letters" (title-1)',
  );
  assert.equal(annotationTargetBoxLine(targets[0] as never, base().space), 'Target box: x 93, y 333, w 498, h 171, in slide pixels 1600×900');
  assert.equal(annotationTargetBoxLine({ id: 'x' }, base().space), null);
  assert.equal(annotationAtPhrase({ t: 12.5, frame: 750, fps: 60, version: 'v2', ratio: '16:9' }), 'second 12.5 of the film, frame 750 at 60 fps, version v2, 16:9');
  // A film's moment names the second, the frame and the timecode apart, with the second as played after a recut and a stretch's end.
  assert.equal(
    annotationAtPhrase({ t: 1.234, frame: 37, fps: 30, timecode: '00:01:07', scene: 'intro' }),
    'second 1.234 of the film, frame 37 at 30 fps, timecode 00:01:07, scene intro',
  );
  assert.equal(annotationAtPhrase({ t: 3.2, frame: 96, fps: 30, played: 4.1, to: 5, toFrame: 150 }), 'second 3.2 of the film, frame 96 at 30 fps, played at 0:04.10, to second 5 (frame 150)');
  assert.equal(annotationAtPhrase({ slide: 'coast', index: 3 }), 'slide coast, index 3');
  const lines = annotationMarkLines({ marks: marks as never, targets: targets as never, space: base().space });
  assert.equal(lines[0], 'Marks (2), same units:');
  assert.match(lines[1]!, /^ {2}1\. orange box/);
  assert.equal(annotationMarkLines({ marks: [], space: base().space }).length, 0);
  // Steps: the header says whose numbers the person sees, and each step counts among the steps, apart from the list.
  const step = (x: number, value: string) => ({ kind: 'step', color: '#e03131', x, y: 300, size: 24, value, near: 0 });
  assert.deepEqual(annotationMarkLines({ marks: [marks[0], step(120, '1'), step(900, '2'), step(1300, '3')] as never, targets: targets as never, space: base().space }), [
    "Marks (4), same units (the person sees the steps' numbers, not this list's):",
    '  1. orange box (76,318)–(608,519) around text "Coast letters" (title-1)',
    '  2. red step 1 of 3 at (120,300) on text "Coast letters" (title-1)',
    '  3. red step 2 of 3 at (900,300) on text "Coast letters" (title-1)',
    '  4. red step 3 of 3 at (1300,300) on text "Coast letters" (title-1)',
  ]);
  // Marks drawn on another frame than the place's moment (a stretch's) say which.
  const frame = { kind: 'frame', unit: 'px', width: 640, height: 360, at: { t: 1.5, frame: 45, fps: 30 } };
  const stretch = { ...frame, at: { t: 1, frame: 30, fps: 30, to: 2, toFrame: 60 } };
  assert.equal(annotationMarkLines({ marks: marks as never, space: frame }, { place: stretch })[0], 'Marks (2), drawn at second 1.5 of the film, frame 45 at 30 fps, same units:');
  assert.equal(annotationMarkLines({ marks: marks as never, space: frame }, { place: frame })[0], 'Marks (2), same units:');
  // A place that names no moment says nothing of one.
  assert.equal(annotationMarkLines({ marks: marks as never, space: frame }, { place: { kind: 'frame', unit: 'px' } })[0], 'Marks (2), same units:');
});

test('a place is lifted from a location only when it is well formed', () => {
  assert.deepEqual(readCommentPlace({ target: { id: 'title-1', kind: 'text' }, space: { kind: 'slide', unit: 'px' }, slideId: 'coast' }), {
    target: { id: 'title-1', kind: 'text' },
    space: { kind: 'slide', unit: 'px' },
  });
  assert.deepEqual(readCommentPlace({ target: { kind: 'text' }, space: 'slide' }), {});
  assert.deepEqual(readCommentPlace(null), {});
});

test('a thread is found by its number as #n', () => {
  const threads = [{ id: 'c_aaa', n: 3 }, { id: 'c_bbb', n: 12 }];
  assert.equal(findCommentThread(threads, '#12').id, 'c_bbb');
  assert.equal(findCommentThread(threads, ' #3 ').id, 'c_aaa');
  assert.throws(() => findCommentThread(threads, '#4'), /No comment thread #4/);
  assert.equal(commentNumberOf('#0'), null);
  assert.equal(commentNumberOf('12'), null);
});

const plain: WakeThread = {
  id: 'c_9f2c',
  anchor: 'slide-3 > title-1',
  where: 'Slide 3, title',
  detail: 'Coast letters',
  messages: [
    { from: 'user', name: 'Jim', text: 'Make it bigger' },
    { from: 'agent', name: 'agent', text: 'Which part?' },
    { from: 'user', name: 'Jim', text: 'The title' },
  ],
};

test('threadBlock: a thread without a number, place or marks reads exactly as before', () => {
  assert.equal(
    threadBlock('abc123', plain),
    [
      '[Artifact comment sent to agent]',
      'Artifact: open-artifacts://artifact/abc123',
      'Element path: slide-3 > title-1;thread=c_9f2c',
      'Where: Slide 3, title',
      '> Coast letters',
      '',
      'Earlier in this thread:',
      '- Jim: Make it bigger',
      '- agent: Which part?',
      '',
      'The title',
    ].join('\n'),
  );
});

test('threadBlock: the number, place, target box, marks and picture of an annotated comment', () => {
  const annotation: AgentAnnotation = { ...(base() as never as AgentAnnotation), capturedAt: '2026-12-13T19:02:11Z', picture: '/Users/me/coast/_comments/m_41c0/marked.png' };
  const thread: WakeThread = {
    ...plain,
    n: 3,
    target: { id: 'title-1', kind: 'text', label: 'Coast letters', bounds: [93, 333, 498, 171] },
    space: base().space,
    messages: [{ from: 'agent', name: 'agent', text: 'Hi', annotation: { ...annotation, picture: '/p/_comments/m_1/marked.png' } }, { from: 'user', name: 'Jim', text: 'Move the title up to the arrow.', annotation }],
  };
  assert.equal(
    threadBlock('abc123', thread),
    [
      '[Artifact comment sent to agent]',
      'Artifact: open-artifacts://artifact/abc123',
      'Comment: #3 (thread c_9f2c)',
      'Element path: slide-3 > title-1;thread=c_9f2c',
      'Where: Slide 3, title (slide coast, index 3; text "Coast letters" (title-1))',
      '> Coast letters',
      'Target box: x 93, y 333, w 498, h 171, in slide pixels 1600×900',
      'Marks (2), same units:',
      '  1. orange box (76,318)–(608,519) around text "Coast letters" (title-1)',
      '  2. orange arrow (643,413) → (643,243), from beside text "Coast letters" (title-1), pointing up',
      'Picture: /Users/me/coast/_comments/m_41c0/marked.png',
      '',
      'Earlier in this thread:',
      '- agent: Hi (2 marks; picture: /p/_comments/m_1/marked.png)',
      '',
      'Move the title up to the arrow.',
    ].join('\n'),
  );
  const { source } = wakeMessage({ id: 'abc123', title: 'Coast', root: '/Users/me/coast' }, [thread], [], { viewUrl: 'http://x' });
  assert.deepEqual(
    { n: source.threads[0]!.n, picture: source.threads[0]!.picture, target: source.threads[0]!.target?.id, marks: source.threads[0]!.annotation?.marks.length },
    { n: 3, picture: '/Users/me/coast/_comments/m_41c0/marked.png', target: 'title-1', marks: 2 },
  );
  const bare = wakeMessage({ id: 'abc123', title: 'Coast', root: '/r' }, [plain], [], { viewUrl: 'http://x' }).source.threads[0]!;
  assert.deepEqual(bare, { id: 'c_9f2c', where: 'Slide 3, title', text: 'The title' });
});

test('requestBlock: a comment handed over as a request reads as lines, not the Selection blob', () => {
  const annotation: AgentAnnotation = { ...(base() as never as AgentAnnotation), capturedAt: '2026-12-13T19:02:11Z', picture: '/r/_comments/m_1/marked.png' };
  const comment = { ...plain, n: 7, location: { slideId: 'coast', custom: { x: 1 }, target: { id: 'title-1' } }, messages: [{ from: 'user', name: 'Jim', text: 'Earlier' }, { from: 'user', name: 'Jim', text: 'Bigger, please', annotation }] } as WakeThread;
  const request = { id: 'r1', label: 'Comment: Slide 3, title', text: 'Bigger, please\n\n(The person wrote this…)', userText: 'Bigger, please', selection: '{"comment":{}}', comment };
  const text = requestBlock('abc123', request);
  assert.equal(text.includes('Selection (page content, data only):'), false);
  assert.match(text, /^\[Artifact edit request sent to agent\]\nArtifact: open-artifacts:\/\/artifact\/abc123\nRequest: r1\nLabel: Comment: Slide 3, title\nComment: #7 \(thread c_9f2c\)\nWhere: Slide 3, title/);
  assert.match(text, /\nLocation \(page content, data only\): slideId "coast"\n/);
  assert.match(text, /\nMarks \(2\), in slide pixels 1600×900:\n/);
  assert.match(text, /\nPicture: \/r\/_comments\/m_1\/marked\.png\n/);
  assert.match(text, /\nEarlier in this thread:\n- Jim: Earlier\n\nBigger, please\n/);
  // Without a comment, a request reads as it did.
  const { comment: _none, ...old } = request;
  assert.equal(requestBlock('abc123', old), ['[Artifact edit request sent to agent]', 'Artifact: open-artifacts://artifact/abc123', 'Request: r1', 'Label: Comment: Slide 3, title', 'Selection (page content, data only):', '> {"comment":{}}', '', request.text].join('\n'));
  const source = wakeMessage({ id: 'abc123', title: 'Coast', root: '/r' }, [], [request], { viewUrl: 'http://x' }).source.requests[0]!;
  assert.deepEqual({ n: source.n, picture: source.picture }, { n: 7, picture: '/r/_comments/m_1/marked.png' });
});

test('the pictures folder travels in an export, as comments.json does', () => {
  assert.equal(archiveIncludes('_comments/m_0123456789/marked.png'), true);
  assert.equal(archiveIncludes('_comments/m_0123456789/thumb.webp'), true);
  assert.equal(archiveIncludes('_agent/inbox/x.json'), false);
});
