import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decodeFilm } from '@openartifactsai/motion-core';
import { filmWash, washColors, washStyle } from '../src/blank/wash.ts';

const scenes = { v: 1, stage: 'rough', prompt: '2', width: 1920, height: 1080, fps: 30, scenes: [{ id: 'one', dur: 3 }, { id: 'two', dur: 3 }, { id: 'clip', dur: 4 }] };

describe('blank film wash', () => {
  it('washes a light film in its main, second and accent colours', () => {
    assert.deepEqual(washColors(['#f5efe6', '#1f6f8b', '#e0a040', '#c0392b']), ['#1f6f8b', '#e0a040', '#c0392b']);
  });

  it('washes a dark film from its ground, with the liveliest colour', () => {
    assert.deepEqual(washColors(['#111418', '#888888', '#5a8fbf', '#e0a040']), ['#111418', '#e0a040', '#e0a040']);
  });

  it('reads the palette base.css names, recoloured, and the scenes still to write or playing a video', () => {
    const film = decodeFilm([
      ['film/script', { code: 'window.CUT = kit.scenes();' }],
      ['modules/scenes.json', { kind: 'json', text: JSON.stringify(scenes) }],
      ['modules/base.css', { kind: 'css', text: ':root { --ground: #f5efe6; --main: #1f6f8b; --second: #e0a040; --accent: #c0392b; }' }],
      ['modules/recolored.json', { kind: 'json', text: JSON.stringify({ v: 1, colors: [{ was: '#1f6f8b', v: '#2e7d32' }] }) }],
      ['modules/scene-one.js', { kind: 'js', text: "kit.scene('one', {});" }],
      ['modules/scene-clip.js', { kind: 'js', text: "kit.scene('clip', { init(kit) { kit.video('a'); } });" }],
    ]);
    assert.deepEqual(filmWash(film), { colors: ['#2e7d32', '#e0a040', '#c0392b'], todo: ['two'], videos: ['clip'] });
  });

  it('falls back on the first palette scenes.json offers, and to none', () => {
    const offered = decodeFilm([['modules/scenes.json', { kind: 'json', text: JSON.stringify({ ...scenes, palettes: [['#F5EFE6', '#1F6F8B', '#E0A040', '#C0392B']] }) }]]);
    assert.deepEqual(filmWash(offered).colors, ['#1f6f8b', '#e0a040', '#c0392b']);
    assert.equal(filmWash(decodeFilm([['modules/scenes.json', { kind: 'json', text: JSON.stringify(scenes) }]])).colors, null);
  });

  it('moves the glow card by card', () => {
    assert.match(washStyle(['#111111', '#222222', '#333333'], 1).background!, /at 70% 80%.*at 30% 20%.*#111111$/);
    assert.match(washStyle(null, 0).background!, /var\(--vid-fg\) 32%/);
  });
});
