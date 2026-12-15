import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeFilm } from '@openartifactsai/motion-core';
import { filmScan, sceneOwnSites } from '../src/text/text-model.ts';

test('a paused scene lists its words apart from the same words in other scenes', () => {
  const film = decodeFilm([
    ['film/script', { code: 'window.CUT = kit.scenes();' }],
    ['modules/scenes.json', { kind: 'json', text: JSON.stringify({ scenes: [{ id: 'a', dur: 2 }, { id: 'b', dur: 2 }] }) }],
    ['modules/scene-a.js', { kind: 'js', text: "kit.scene(function (s) { s.add('<h1>Hello there</h1>'); });" }],
    ['modules/scene-b.js', { kind: 'js', text: "kit.scene(function (s) { s.add('<h1>Hello there</h1>'); });" }],
  ]);
  const sites = filmScan(film)?.sites ?? [];
  const hello = (list: readonly { was: string }[]): number => list.filter((site) => site.was === 'Hello there').length;
  assert.equal(hello(sites), 2);
  assert.equal(hello(sceneOwnSites(film, sites, 'a')), 1);
  assert.equal(hello(sceneOwnSites(film, sites, null)), 2);
});
