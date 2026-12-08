/**
 * Tests the Chill embedded bridge additions on the daemon:
 * 1. `routeUnowned` routes wakes from an unowned artifact directly to a connected wake-capable adapter,
 *    assigns ownership to the returned session, and surfaces explicit `failed` answers instead of hanging.
 * 2. `artifact.assign` over the authenticated Harness WebSocket assigns/moves ownership and delivers waiting wakes.
 */

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createHarness } from '@openartifactsai/harness-kit';
import type { ArtifactView, DaemonState } from '@openartifactsai/protocol';
import { readDaemon } from '../src/client.ts';
import { startDaemon, type Daemon } from '../src/daemon.ts';
import { tempDir } from './helpers.ts';

let daemon: Daemon;
let state: DaemonState;
const home = tempDir('open-artifacts-chill-bridge-ws-');
const prevHideAsk = process.env.OPEN_ARTIFACTS_HIDE_ASK;
let n = 0;

before(async () => {
  process.env.OPEN_ARTIFACTS_HIDE_ASK = '1';
  daemon = await startDaemon({
    port: 0,
    quiet: true,
    shellDir: tempDir('open-artifacts-shell-'),
    homeDir: tempDir('open-artifacts-no-home-'),
  });
  state = (await readDaemon())!;
});

after(() => {
  if (prevHideAsk === undefined) delete process.env.OPEN_ARTIFACTS_HIDE_ASK;
  else process.env.OPEN_ARTIFACTS_HIDE_ASK = prevHideAsk;
  daemon.close();
});

async function post<T>(name: string, body: unknown): Promise<{ status: number; body: T }> {
  const response = await fetch(`${state.url}/api/open-artifacts.${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: state.url },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as T };
}

async function makeUnowned(title: string): Promise<string> {
  const out = await post<ArtifactView>('artifacts.create', {
    type: 'docs',
    title,
    folder: join(home, `art-${++n}`),
  });
  assert.equal(out.status, 201, JSON.stringify(out.body));
  return out.body.id;
}

test('routeUnowned delivers an unowned wake live to the host adapter and claims ownership', async () => {
  const received: Array<{ session: string | null; text: string }> = [];
  const harness = await createHarness({
    harness: 'chill',
    agentName: 'Chill',
    autoStart: false,
    caps: { wake: { resume: true } },
    wake: async (params) => {
      received.push({ session: params.session, text: params.text });
      return { status: 'resumed', session: 'thread-live-1' };
    },
  });
  try {
    await harness.ready();
    const id = await makeUnowned('Unowned Docs');
    const answer = await post<{ via: string; status?: string }>('artifacts.ask', {
      id,
      text: 'Please summarize this document',
    });
    assert.equal(answer.status, 200);
    assert.equal(answer.body.via, 'live');
    assert.equal(answer.body.status, 'resumed');
    assert.equal(received.length, 1);
    assert.equal(received[0]!.session, null);
    assert.match(received[0]!.text, /Please summarize this document/);
    assert.equal(daemon.store.require(id).owner?.session, 'thread-live-1');
  } finally {
    harness.close();
  }
});

test('routeUnowned marks request failed immediately when live host rejects delivery', async () => {
  const harness = await createHarness({
    harness: 'chill',
    agentName: 'Chill',
    autoStart: false,
    caps: { wake: { resume: true } },
    wake: async () => 'failed' as const,
  });
  try {
    await harness.ready();
    const id = await makeUnowned('Rejected Docs');
    const answer = await post<{ via: string }>('artifacts.ask', {
      id,
      text: 'This should fail cleanly',
    });
    assert.equal(answer.status, 200);
    assert.equal(answer.body.via, 'failed');
    assert.equal(daemon.store.require(id).owner, null);
  } finally {
    harness.close();
  }
});

test('artifact.assign over Harness WebSocket binds and moves ownership cleanly', async () => {
  const harness = await createHarness({
    harness: 'chill',
    agentName: 'Chill',
    autoStart: false,
    caps: { wake: { resume: true } },
    wake: async () => 'resumed' as const,
  });
  try {
    await harness.ready();
    const id = await makeUnowned('Assigned Docs');
    const first = (await (
      harness.client.request as (method: string, params: Record<string, unknown>) => Promise<{ artifact: { owner: { session: string } | null } }>
    )('artifact.assign', {
      id,
      session: 'thread-a',
      workspace: home,
      title: 'Thread A',
      move: true,
    }));
    assert.equal(first.artifact.owner?.session, 'thread-a');

    const moved = (await (
      harness.client.request as (method: string, params: Record<string, unknown>) => Promise<{ artifact: { owner: { session: string } | null } }>
    )('artifact.assign', {
      id,
      session: 'thread-b',
      workspace: home,
      title: 'Thread B',
      move: true,
    }));
    assert.equal(moved.artifact.owner?.session, 'thread-b');
    assert.equal(daemon.store.require(id).owner?.session, 'thread-b');
  } finally {
    harness.close();
  }
});
