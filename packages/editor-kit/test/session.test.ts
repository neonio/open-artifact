import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRuntime, createShellProvider, type CapabilityMap, type CapabilityProvider, type DownloadsCapability, type Viewer } from '@openartifactsai/runtime';
import { assertMayExport, saveFile } from '../src/downloads.ts';
import { connectHost, viewerInCard } from '../src/session.ts';

const local: Viewer = { id: 'v', name: 'Viewer', role: 'viewer' };
const site: Viewer = { ...local, kind: 'guest' };
const disk: DownloadsCapability = { save: async () => ({ savedTo: 'disk' }) };

async function connect(viewer: Viewer, downloads?: DownloadsCapability, timeout = false) {
  const caps: Partial<CapabilityMap> = { user: { me: async () => viewer }, downloads };
  const fallback: CapabilityProvider = { get: (name) => caps[name] ?? null };
  const page = { parent: { postMessage() {} }, addEventListener() {} };
  Object.assign(globalThis, { window: page, location: new URL('https://frame.test/editor/') });
  try {
    const provider = timeout ? createShellProvider({ origin: 'https://shell.test', fallback, wantTimeoutMs: 1 }) : fallback;
    Object.assign(page, { openartifacts: createRuntime(provider) });
    return await connectHost(['downloads'], null);
  } finally {
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'location');
  }
}

test('a site whose first Shell grant times out cannot fall back to local export', async () => {
  const host = await connect(site, disk, true);
  const downloads = host.abilities.canSaveToHost ? host.caps.downloads : null;
  await assert.rejects(assertMayExport(downloads), { code: 'not_granted' });
  await assert.rejects(saveFile(downloads, 'image.png', new Blob()), { code: 'not_granted' });
  assert.equal(downloads?.allowed, false);
});

test('a missing site grant blocks export, while a browser grant without a permissions hint still works', async () => {
  const missing = await connect({ ...site, kind: 'user', role: 'owner' });
  await assert.rejects(assertMayExport(missing.caps.downloads), { code: 'not_granted' });
  const browser = { ...disk, browser: true, check: async () => {} };
  const granted = await connect(site, browser);
  assert.equal(granted.caps.downloads, browser);
  await assertMayExport(granted.caps.downloads);
});

test('on a local host a Shell timeout preserves both LAN and owner download routes', async () => {
  const guest = await connect(local, disk, true);
  assert.equal(guest.caps.downloads, disk);
  assert.equal(guest.abilities.canSaveToHost, false);
  const owner = await connect({ ...local, role: 'owner' }, disk, true);
  assert.equal(owner.caps.downloads, disk);
  assert.equal(owner.abilities.canSaveToHost, true);
});

test('an embedded card may request fewer controls but cannot grant access', () => {
  const owner: Viewer = { ...local, role: 'owner' };
  assert.deepEqual(viewerInCard(owner, true, '?open_artifacts_card=read'), local);
  assert.equal(viewerInCard(owner, false, '?open_artifacts_card=read'), owner);
  assert.equal(viewerInCard(local, true, '?open_artifacts_card=edit'), local);
});
