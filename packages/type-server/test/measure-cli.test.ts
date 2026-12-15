import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { MeasureError, cmdMeasure, cmdMeasureCompare, measureRequest } from '../src/measure-cli.ts';

const flags = (entries: [string, string | true][] = []): Map<string, string | true> => new Map(entries);
const hasFfmpeg = !spawnSync('ffmpeg', ['-version']).error && !spawnSync('ffprobe', ['-version']).error;

test('measure takes a recording on this computer and a folder for what it finds', () => {
  const dir = mkdtempSync(join(tmpdir(), 'measure-'));
  try {
    const video = join(dir, 'clip.mov');
    writeFileSync(video, '');
    assert.deepEqual(measureRequest([video, 'out'], flags([['from', '2'], ['to', '9.5']])), { video, out: resolve('out'), from: 2, to: 9.5, density: null });
    assert.equal(measureRequest([video, 'out'], flags([['density', '2']])).density, 2);
    assert.throws(() => measureRequest([video], flags()), MeasureError);
    assert.throws(() => measureRequest(['https://example.com/clip.mov', 'out'], flags()), /a file on this computer/);
    assert.throws(() => measureRequest([join(dir, 'missing.mov'), 'out'], flags()), /is not a file/);
    assert.throws(() => measureRequest([video, 'out'], flags([['density', '9']])), /--density/);
    assert.throws(() => measureRequest([video, 'out'], flags([['from', 'soon']])), /--from takes seconds/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('measure reads a recording into a report, pictures of each screen and recording.json', { skip: !hasFfmpeg && 'ffmpeg is not on this computer' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'measure-'));
  try {
    // Two and a half seconds at 10 fps: a pointer crosses the screen, rests, and a blue box appears under it.
    const w = 320;
    const h = 200;
    const frames: Uint8Array[] = [];
    for (let i = 0; i < 25; i++) {
      const px = new Uint8Array(w * h * 3).fill(250);
      const [ax, ay] = i <= 10 ? [40 + i * 16, 40 + i * 8] : [200, 120];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const k = (y * w + x) * 3;
          if (x < 40) px.set([236, 236, 240], k);
          if (i >= 15 && x >= 100 && x < 180 && y >= 150 && y < 180) px.set([59, 78, 240], k);
          const r = y - ay;
          const c = x - ax;
          if (r >= 0 && r <= 17 && c >= 0 && c <= Math.floor(r * 0.6)) px.set(c === Math.floor(r * 0.6) ? [255, 255, 255] : [20, 20, 20], k);
        }
      }
      frames.push(px);
    }
    const video = join(dir, 'clip.mkv');
    const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${h}`, '-r', '10', '-i', 'pipe:0', '-c:v', 'ffv1', '-pix_fmt', 'bgr0', video], { input: Buffer.concat(frames) });
    assert.equal(made.status, 0, String(made.stderr));
    const out = join(dir, 'm');
    const logged: string[] = [];
    const log = console.log;
    console.log = (line: string) => logged.push(line);
    try {
      assert.equal(await cmdMeasure([video, out], flags()), 0);
    } finally {
      console.log = log;
    }
    assert.match(logged.join('\n'), /^Wrote in .*: report\.txt \(\d+ characters\), recording\.json, sheet-1\.jpg, .*screen-NN\.jpg/);
    const report = readFileSync(join(out, 'report.txt'), 'utf8');
    assert.match(report, /^SIZE build it at 320 x 200 px;/m);
    assert.match(report, /^POINTER arrow /m);
    assert.match(report, /^1\.4(-1\.5)? cut \d+,\d+,\d+,\d+, pointer at rest at /m);
    assert.match(report, /^PART 2, 1\.4 to /m);
    assert.match(report, /^ {2}box 100,150,80,30 fill #3b4ef0$/m);
    for (const file of ['recording.json', 'screen-01.jpg', 'screen-02.jpg', 'type.jpg', 'parts-1.jpg']) assert.ok(existsSync(join(out, file)), file);
    const json: unknown = JSON.parse(readFileSync(join(out, 'recording.json'), 'utf8'));
    assert.equal(typeof json === 'object' && json !== null && 'states' in json && Array.isArray(json.states) ? json.states.length : 0, 2);

    // The recording's own frame as the still: everything sits where it was.
    const still = join(dir, 'still.png');
    assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-ss', '2', '-i', video, '-frames:v', '1', still]).status, 0);
    const said: string[] = [];
    console.log = (line: string) => said.push(line);
    try {
      assert.equal(await cmdMeasureCompare([out, still, '2'], flags()), 0);
    } finally {
      console.log = log;
    }
    assert.match(said.join('\n'), /^Against part 2 \(from 1\.4 s\), at 320 x 200:\n\d+ of \d+ lines and 2 of 2 boxes sit within 2 px of the recording\./);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
