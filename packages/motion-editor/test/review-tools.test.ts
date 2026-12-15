import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { foldRows, rowsToFold } from '../src/transport/more.ts';
import { frameFileName, frameToSave } from '../src/review/frame-file.ts';
import { isMomentLinkKey } from '../src/review/link-key.ts';

const row = (id: string, extra: { rows?: number; fold?: number; holder?: boolean } = {}) => ({
  id,
  ...(extra.rows === undefined ? {} : { rows: extra.rows }),
  ...(extra.fold === undefined ? {} : { fold: extra.fold }),
  ...(extra.holder ? { renderFolded: () => null } : {}),
});

describe('review tools in the More menu', () => {
  it('takes Loop, then Watch, then Playback speed into the Review tools once the menu runs to twelve rows', () => {
    assert.equal(rowsToFold(11, 3), 0);
    assert.equal(rowsToFold(12, 3), 1);
    assert.equal(rowsToFold(13, 3), 2);
    assert.equal(rowsToFold(30, 3), 3);
    const short = [row('speed', { fold: 2 }), row('loop', { fold: 0 }), row('review', { holder: true })];
    assert.deepEqual(foldRows(short).folded, []);
    const long = [row('speed', { fold: 2 }), row('loop', { fold: 0 }), row('review', { holder: true }), row('height', { rows: 2 }), ...Array.from({ length: 8 }, (_, i) => row(`r${i}`))];
    const { rows, folded } = foldRows(long);
    assert.deepEqual(folded.map((item) => item.id), ['loop']);
    assert.ok(!rows.some((item) => item.id === 'loop'));
    assert.deepEqual(foldRows(long.filter((item) => item.id !== 'review')).folded, [], 'nothing to fold into');
  });
});

describe('saving a frame', () => {
  it('saves the frame the playhead is in, never past the last one', () => {
    assert.deepEqual(frameToSave(3.519, 30, 10), { at: 3.5, fps: 30 });
    assert.deepEqual(frameToSave(10, 30, 10), { at: 299 / 30, fps: 30 });
    assert.deepEqual(frameToSave(-1, 0, 2), { at: 0, fps: 60 });
  });

  it('names the file after the film and the frame’s timecode', () => {
    assert.equal(frameFileName('Bakery: open', 3.5, 30), 'Bakery open - 00-03-15.png');
    assert.equal(frameFileName('  ', 0, 30), 'motion - 00-00-00.png');
  });
});

describe('moment links', () => {
  const key = (over: Partial<Parameters<typeof isMomentLinkKey>[0]>) => ({ altKey: true, metaKey: true, ctrlKey: false, shiftKey: false, code: 'KeyL', key: '¬', ...over });
  it('copies with ⌥⌘L or Ctrl+Alt+L, whatever letter the layout gives', () => {
    assert.equal(isMomentLinkKey(key({})), true);
    assert.equal(isMomentLinkKey(key({ metaKey: false, ctrlKey: true, key: 'l' })), true);
    assert.equal(isMomentLinkKey(key({ ctrlKey: true })), false);
    assert.equal(isMomentLinkKey(key({ altKey: false })), false);
    assert.equal(isMomentLinkKey(key({ shiftKey: true })), false);
    assert.equal(isMomentLinkKey(key({ code: 'KeyK', key: 'k' })), false);
  });
});
