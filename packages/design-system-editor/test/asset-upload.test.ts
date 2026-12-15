import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isSavedMessage, mediaTypeOf } from '@openartifactsai/runtime';
import { storeAsset } from '../src/lib/asset-upload.ts';

const file = new File(['hello'], 'card.png', { type: 'image/png' });
const id = '23'.repeat(16);
const receipt = { id, url: `/_blob/${id}`, sizeBytes: 0, contentType: '' };

describe('upload receipts and retries', () => {
  it('looks up a new capability after a wait, once per kind of failure', async () => {
    const waits: number[] = [];
    const responses = ['store_unavailable', 'rate_limited', ''];
    const saved = await storeAsset(file, async () => {
      const code = responses.shift();
      return { async upload() {
        if (code) throw { code };
        return receipt;
      } };
    }, async (ms) => { waits.push(ms); });
    assert.deepEqual(waits, [1500, 3000]);
    assert.deepEqual(saved, { ...receipt, contentType: 'image/png', sizeBytes: 5 });
    assert.deepEqual(responses, []);
  });

  it('stops if the host stays busy, refuses the write or revokes the capability', async () => {
    for (const code of ['rate_limited', 'unavailable', 'not_granted', 'not_writer']) {
      let attempts = 0;
      await assert.rejects(storeAsset(file, async () => ({ async upload() {
        if (++attempts > 2) throw new Error('unexpected retry');
        throw { code };
      } }), async () => {}), { code });
      assert.equal(attempts, code.startsWith('not_') ? 1 : 2);
    }
    let available = true;
    await assert.rejects(storeAsset(file, async () => available ? {
      async upload() { throw { code: 'store_unavailable' }; },
    } : null, async () => { available = false; }), /unavailable/);
  });

  it('respects the size limit and refuses invalid or mismatched identifiers', async () => {
    await assert.rejects(storeAsset(file, async () => ({ maxBytes: 4, upload: async () => receipt }), async () => {}), /limit/);
    for (const change of [{ id: '../../file' }, { url: 'https://example.org/file' }, { url: '' }]) {
      await assert.rejects(storeAsset(file, async () => ({ upload: async () => ({ ...receipt, ...change }) }), async () => {}), /invalid/);
    }
  });
});

describe('saved messages', () => {
  it('distinguishes compound documents, shifted directories and truncated files', () => {
    for (const [version, shift] of [[3, 9], [4, 12]] as const) {
      const at = 3 * (1 << shift);
      const bytes = new Uint8Array(at + 128);
      bytes.set(Buffer.from('d0cf11e0a1b11ae1', 'hex'));
      bytes.set([version, 0, 254, 255, shift, 0], 26);
      bytes[48] = 2;
      bytes[at + 66] = 5;
      bytes.set(Buffer.from('0b0d020000000000c000000000000046', 'hex'), at + 80);
      assert.equal(isSavedMessage(bytes), true);
      assert.equal(mediaTypeOf('Brief', bytes), 'application/vnd.ms-outlook');
      assert.equal(mediaTypeOf('Brief.zip', bytes), 'application/octet-stream');
      assert.equal(mediaTypeOf('Brief.xlsx', bytes), mediaTypeOf('Brief.xlsx'));
      assert.equal(isSavedMessage(bytes.slice(0, -1)), false);
      bytes[at + 83] = 7;
      assert.equal(isSavedMessage(bytes), false);
    }
  });
});
