import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIBRARY_ROUTES as R, SITES_ROUTES } from '@openartifactsai/protocol';
import { folderCommand } from '../src/cli-folders.ts';

function setup() {
  const site = { id: 'team', enabled: true, state: 'ready', signedIn: ['live'], caps: { live: { roles: ['viewer', 'commenter', 'editor'] } } };
  const url = 'https://team.example/f/fld_remote';
  const links = {
    viewer: { on: true, url: 'https://team.example/s/read' },
    commenter: { on: false, url: 'https://team.example/s/comment' },
    editor: { on: false, url: 'https://team.example/s/edit' },
  };
  const folder = { id: 'fld_local', name: 'Plan', path: [], shares: { team: { id: 'fld_remote', url, sync: 'live' } } };
  const sharing = { id: 'fld_remote', links, cloud: { access: 'link', canManage: true, url }, signIn: true };
  const status = { folder, progress: {}, live: { team: { manage: 'here', sharing } } };
  const writes: unknown[] = [];
  const run = async (...flags: string[]) => {
    let output = '';
    await folderCommand('share', {
      args: [folder.id, ...flags], agent: null, cwd: process.cwd(), interactive: false,
      ask: async () => assert.fail('unexpected question'),
      say() {}, personOnly() {},
      out: (value) => { output = typeof value === 'string' ? value : JSON.stringify(value); },
      call: async <T>(route: string, body?: unknown): Promise<T> => {
        if (route === R.folders) return { folders: [{ ...folder, shares: {} }] } as T;
        if (route === R.foldersShareFacts) return { site: site.id, sync: 'live', signedIn: true, can_share: true } as T;
        if (route === SITES_ROUTES.list) return { sites: [site] } as T;
        if (route === R.foldersShare) writes.push(body);
        else assert.equal(route, R.foldersShareStatus);
        return status as T;
      },
    });
    return output;
  };
  return { run, links, site, status, sharing, writes, url };
}

test('folder share prints the requested invitation separately from the address and status never forwards wider links', async () => {
  const { run, links, writes, url } = setup();
  links.viewer.on = false;
  links.commenter.on = true;
  const first = await run('--role', 'commenter', '--yes');
  assert.ok(first.includes(url));
  assert.ok(first.includes('commenter invitation: ' + links.commenter.url));
  assert.match(first, /sign in/i);
  assert.deepEqual(writes, [{ id: 'fld_local', site: 'team', sync: 'live', access: 'link', role: 'commenter' }]);
  assert.doesNotMatch(await run('--status', '--json'), /\/s\//);
  links.viewer.on = links.editor.on = true;
  for (const output of [await run('--status'), await run('--status', '--json')]) {
    assert.ok(output.includes(links.viewer.url));
    assert.ok(!output.includes(links.editor.url) && !output.includes(links.commenter.url));
  }
  assert.equal(writes.length, 1);
});

test('folder share withholds unconfirmed, inactive and mismatched links, including in JSON', async () => {
  const { run, links, sharing, site, status } = setup();
  for (const change of [
    () => { site.enabled = false; },
    () => { site.enabled = true; site.state = 'offline'; },
    () => { site.state = 'ready'; sharing.cloud.access = 'restricted'; },
    () => { sharing.cloud.access = 'link'; status.live.team.manage = 'reconnect'; },
    () => { status.live.team.manage = 'here'; sharing.id = 'fld_other'; },
    () => { sharing.id = 'fld_remote'; links.viewer.url = 'https://other.example/s/read'; },
  ]) {
    change();
    assert.doesNotMatch(await run('--status', '--json'), /\/s\//);
  }
  delete (status.live.team as { sharing?: unknown }).sharing;
  assert.match(await run('--status'), /check.*site/i);
  await assert.rejects(run('--access', 'link', '--yes'), /confirm.*viewer/i);
});

test('a new folder only confirms the requested role, while status never widens a viewer invitation', async () => {
  const { run, links, site } = setup();
  const first = await run('--access', 'link', '--yes', '--json');
  assert.ok(first.includes(links.viewer.url));
  assert.equal(first.match(/\/s\//g)?.length, 1);
  links.editor.on = true;
  await assert.rejects(run('--access', 'link', '--yes'), /confirm.*viewer/i);
  assert.doesNotMatch(await run('--status', '--site', 'other', '--json'), /\/s\//);
  site.signedIn = [];
  assert.doesNotMatch(await run('--status', '--json'), /\/s\//);
});
