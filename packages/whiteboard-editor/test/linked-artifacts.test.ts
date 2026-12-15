import assert from 'node:assert/strict';
import { it } from 'node:test';
import { linkCardSize, normalizeElement, type LinkElement } from '@openartifactsai/whiteboard-core';
import { cardSource } from '../src/services/linked-artifacts.ts';

const origin = 'http://localhost:9000';
const host = { origin, artifactId: 'art_9876543210' };
const info = { title: 'Report', type: 'data' };
const link: LinkElement = {
  type: 'link', id: 'link1', x: 3, y: 4, href: 'open-artifacts://artifact/art_1234567890',
  preview: { editable: true, w: 570, h: 390 },
};

it('only displays a frame for a different known artifact on the same host', () => {
  assert.equal(cardSource(link, info, null, true), undefined);
  assert.equal(cardSource(link, undefined, host, true), undefined);
  assert.equal(cardSource(link, { ...info, type: 'whiteboard' }, host, true), undefined);
  assert.equal(cardSource(link, info, { ...host, artifactId: 'art_1234567890' }, true), undefined);
  assert.equal(cardSource({ ...link, href: 'https://example.com/test' }, info, host, true), undefined);
  const view = cardSource(link, info, host, false)!;
  const url = new URL(view.url);
  assert.equal(view.editing, false);
  assert.equal(url.origin, origin);
  assert.equal(url.pathname, '/a/art_1234567890');
  assert.equal(url.hash, '#view-inline');
  assert.equal(url.searchParams.get('open_artifacts_card'), 'read');
  const edit = cardSource({ ...link, href: link.href + '#results' }, info, host, true)!;
  assert.equal(edit.editing, true);
  assert.equal(new URL(edit.url).hash, '#results');
  assert.equal(new URL(edit.url).searchParams.has('open_artifacts_card'), false);
});

it('preserves preview size on disk, defaults to viewing, and keeps ordinary addresses as cards', () => {
  const normalized = normalizeElement(link) as LinkElement;
  assert.deepEqual(linkCardSize(normalized), { w: 570, h: 390 });
  const blank = normalizeElement({ ...link, preview: {} }) as LinkElement;
  assert.deepEqual(blank.preview, { w: 560, h: 360, editable: false });
  const plain = normalizeElement({ ...link, href: 'https://example.org/' }) as LinkElement;
  assert.equal(plain.preview, undefined);
  assert.equal(linkCardSize(plain).h, 56);
});
