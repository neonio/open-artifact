import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { unhushedSpans } from '@openartifactsai/motion-audio';
import { mergeLaid, parseLaidRecord, setLaidVoice } from '@openartifactsai/motion-core';
import { READ_ALONG_LEAD, readAlongAt, readAlongLines, readAlongTail, splitSaidWords } from '../src/recording/read-along.ts';

describe('reading along while a voiceover records', () => {
  it('reads the spoken lines in order, leaving out empty ones', () => {
    const lines = readAlongLines(
      [
        { at: 4, dur: 2, text: ' Second line ' },
        { at: 1, dur: 2, text: 'First line' },
        { at: 2, dur: 1, text: '   ' },
      ],
      [{ key: 'a', start: 0, dur: 10, label: 'Intro' }],
    );
    assert.deepEqual(
      lines.map((line) => line.text),
      ['First line', 'Second line'],
    );
  });

  it('falls back to the scenes as cues when nothing is spoken', () => {
    const lines = readAlongLines(null, [
      { key: 'a', start: 0, dur: 3, label: 'Intro' },
      { key: 'b', start: 3, dur: 4 },
    ]);
    assert.deepEqual(lines, [
      { at: 0, dur: 3, text: 'Intro', cue: true },
      { at: 3, dur: 4, text: 'Scene 2', cue: true },
    ]);
  });

  it('shows a spoken line a little before it starts, and how much is said', () => {
    const lines = [
      { at: 1, dur: 2, text: 'one two three' },
      { at: 5, dur: 2, text: 'four five' },
    ];
    assert.equal(readAlongAt(lines, 0.5).now, null);
    assert.equal(readAlongAt(lines, 1 - READ_ALONG_LEAD).now?.text, 'one two three');
    const half = readAlongAt(lines, 2);
    assert.equal(half.said, 0.5);
    assert.equal(half.next?.text, 'four five');
    assert.equal(readAlongAt(lines, 9).said, 1);
  });

  it('cuts at the last whole word said', () => {
    assert.deepEqual(splitSaidWords('one two three', 0.5), ['one two', ' three']);
    assert.deepEqual(splitSaidWords('one two three', 1), ['one two three', '']);
    assert.deepEqual(splitSaidWords('one', 0.2), ['', 'one']);
  });

  it('keeps only the end of a long said part, from a whole word', () => {
    assert.equal(readAlongTail('short words'), 'short words');
    const long = 'alpha bravo charlie delta echo foxtrot golf hotel india';
    const tail = readAlongTail(long);
    assert.ok(tail.startsWith('…'));
    assert.ok(long.endsWith(tail.slice(1)));
    assert.ok(tail.length <= 41);
  });
});

describe('the agent narration under recorded takes', () => {
  it('is heard only outside the hushed spans', () => {
    assert.deepEqual(unhushedSpans(0, 10, [[2, 4]]), [
      [0, 2],
      [4, 10],
    ]);
    assert.deepEqual(unhushedSpans(0, 10, [[0, 10]]), []);
    assert.deepEqual(unhushedSpans(3, 5, [[6, 8]]), [[3, 5]]);
  });

  it('keeps a voice switched in an undo step over other changes made since', () => {
    const base = parseLaidRecord({ v: 1, items: [], mutes: [] });
    const mine = setLaidVoice(base, 'agent', false);
    const theirs = setLaidVoice(base, 'own', false);
    const merged = mergeLaid(base, mine, theirs);
    assert.deepEqual(merged.voices, { agent: 'off', own: 'off' });
    assert.deepEqual(mergeLaid(mine, base, mine).voices, undefined);
  });
});

describe('silencing what a take no longer plays', () => {
  it('finds the frames of a sample inside the owed spans', async () => {
    const { silentFrames } = await import('@openartifactsai/motion-export');
    assert.deepEqual(silentFrames(1, 48000, 48000, [[1.5, 1.75]]), [[24000, 36000]]);
    assert.deepEqual(silentFrames(1, 48000, 48000, [[0, 0.5], [3, 4]]), []);
    assert.deepEqual(silentFrames(1, 48000, 48000, [[0, 1.25]]), [[0, 12000]]);
  });

  it('swaps the silenced file in and forgets what it owed', async () => {
    const { swapTakeFile } = await import('@openartifactsai/motion-core');
    const record = parseLaidRecord({
      v: 1,
      items: [{ id: 'a1', kind: 'sound', asset: 'voice-aaaaaa.mp4', scene: 's', at: 0, dur: 2 }],
      mutes: [],
      owed: { 'voice-aaaaaa.mp4': [[2, 3]] },
    });
    const swapped = swapTakeFile(record, 'voice-aaaaaa.mp4', 'voice-bbbbbb.mp4');
    assert.equal(swapped.items[0]!.asset, 'voice-bbbbbb.mp4');
    assert.equal(swapped.owed, undefined);
  });
});
