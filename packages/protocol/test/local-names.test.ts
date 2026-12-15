import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  artifactHostOf,
  localArtifactOrigin,
  localTypeOrigin,
  loopbackHostPort,
  retargetLocalName,
  typeHostLabel,
  typeHostOf,
} from '../src/local-names.ts';

test('a type id that fits a host name is its own label', () => {
  for (const id of ['sheets', 'design-system', 'page', 'a', 'x1-y2']) assert.equal(typeHostLabel(id), id);
});

test('a type id that does not fit gets a stable hashed label that does', () => {
  const ids = ['My.Type', 'acme_sheets', 'Sheets', 'a.b', '-x', 'x-', 'a'.repeat(41), 'z'.repeat(64), 't-0123456789abcdef'];
  const labels = ids.map(typeHostLabel);
  for (const label of labels) {
    assert.match(label, /^t-[0-9a-f]{16}$/);
    assert.ok(typeHostOf(`${label}.type.localhost:4800`), label);
  }
  assert.equal(new Set(labels).size, labels.length);
  assert.equal(typeHostLabel('My.Type'), typeHostLabel('My.Type'));
  // A type whose id looks like a hashed label is hashed too: it never takes another type's name.
  assert.notEqual(typeHostLabel('t-0123456789abcdef'), 't-0123456789abcdef');
  // The first 16 hex digits of SHA-256("My.Type"): the same on every computer, so a page's origin stays put.
  assert.equal(typeHostLabel('My.Type'), 't-f7abc4de25f8fcd1');
});

test('the names parse with and without a port, case aside', () => {
  assert.deepEqual(typeHostOf('sheets.type.localhost:4800'), { label: 'sheets', port: '4800' });
  assert.deepEqual(typeHostOf('Sheets.Type.Localhost'), { label: 'sheets', port: '' });
  assert.deepEqual(artifactHostOf('art_abc123.frame.localhost:4801'), { id: 'art_abc123', port: '4801' });
  assert.equal(typeHostOf('sheets.type.localhost.evil.com:4800'), null);
  assert.equal(typeHostOf('a.b.type.localhost:4800'), null);
  assert.equal(typeHostOf('sheets.frame.localhost:4800'), null);
  assert.equal(artifactHostOf('x.frame.localhost:4800'), null);
  assert.equal(artifactHostOf('art_1.frame.localhost:4800:1'), null);
});

test('loopback literals on any port, and nothing else', () => {
  assert.equal(loopbackHostPort('127.0.0.1:4800'), '4800');
  assert.equal(loopbackHostPort('localhost:4801'), '4801');
  assert.equal(loopbackHostPort('[::1]:9'), '9');
  assert.equal(loopbackHostPort('LOCALHOST'), '');
  for (const host of ['127.0.0.2:4800', 'evil.com:4800', 'localhost.evil.com', 'x.localhost:4800', '100.64.0.2:4800', '', undefined]) {
    assert.equal(loopbackHostPort(host), null, String(host));
  }
});

test('origins and retargeting', () => {
  assert.equal(localTypeOrigin('sheets', '4800'), 'http://sheets.type.localhost:4800');
  assert.equal(localTypeOrigin('sheets', ''), 'http://sheets.type.localhost');
  assert.equal(localArtifactOrigin('art_1', '4801'), 'http://art_1.frame.localhost:4801');
  assert.equal(
    retargetLocalName('http://sheets.type.localhost:4800/sheets/tok/?open_artifacts_shell=http%3A%2F%2F127.0.0.1%3A4800', '4801'),
    'http://sheets.type.localhost:4801/sheets/tok/?open_artifacts_shell=http%3A%2F%2F127.0.0.1%3A4800',
  );
  assert.equal(retargetLocalName('http://art_1.frame.localhost:4800/', '80'), 'http://art_1.frame.localhost/');
  assert.equal(retargetLocalName('http://127.0.0.1:39119/sheets/tok/', '4801'), 'http://127.0.0.1:39119/sheets/tok/');
  assert.equal(retargetLocalName('https://example.com/x', '4801'), 'https://example.com/x');
  assert.equal(retargetLocalName('not a url', '4801'), 'not a url');
});
