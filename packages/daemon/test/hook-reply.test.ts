/**
 * Ask-pane replies and hook-turn working state (`hook-reply.ts`, `requests.ts`, `daemon.ts`, `tools.ts`):
 * - `extractHookReply` reads the current turn's final response from direct `Stop` fields or JSONL transcripts
 *   (Antigravity, Claude Code / Cursor / Grok, Codex), bounded by the turn start so canceled or empty turns never echo
 *   an earlier turn's answer;
 * - `hook` marks the session working on the artifacts its turn touches (`owner.working`) until `Stop` settles the turn,
 *   attaching the reply to the Ask request (`ArtifactView.requests` and `request/state`), while `type.presence` leaves
 *   `text` and `reply` out;
 * - `ArtifactComments {action: "reply", url, thread_id: "ask_…", text}` answers an Ask request explicitly, and `Stop`
 *   does not overwrite an explicit reply.
 */

import { tempDir } from './helpers.ts';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { artifactUrl, type ArtifactView, type DaemonState, type LibraryEvent, type SessionRef, type TypeApiPresence } from '@openartifactsai/protocol';
import { readDaemon } from '../src/client.ts';
import { startDaemon, type Daemon } from '../src/daemon.ts';
import { extractHookReply } from '../src/hook-reply.ts';

test('extractHookReply: Antigravity transcript.jsonl picks the final response of the latest turn and never echoes an older turn', () => {
  const dir = tempDir('oa-agy-transcript-');
  const file = join(dir, 'transcript.jsonl');
  const lines = [
    JSON.stringify({
      step_index: 232,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      content: 'Earlier turn reply from days ago that must not be echoed.',
    }),
    JSON.stringify({
      step_index: 233,
      source: 'SYSTEM_SDK',
      type: 'SYSTEM_MESSAGE',
      status: 'DONE',
      content: 'The following system message was injected by a PreInvocation hook:\n[Artifact edit request sent to agent]\nArtifact: open-artifacts://artifact/art_0mx00ncvzddd5787e5db28e0f\nRequest: ask_0c5ef3730f16\n\n帮我修改一下视频：brand 换成 Open Artifacts',
    }),
    JSON.stringify({
      step_index: 248,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      content: '收到修改请求！我先抓取最新的官网首屏截图。',
      tool_calls: [{ name: 'run_command', args: {} }],
    }),
    JSON.stringify({
      step_index: 268,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      content: '已完成品牌与链接更新：**Open Artifacts**。',
    }),
  ];
  writeFileSync(file, lines.join('\r\n') + '\r\n');
  assert.equal(extractHookReply({ transcriptPath: file, terminationReason: 'NO_TOOL_CALL' }), '已完成品牌与链接更新：**Open Artifacts**。');
  assert.equal(extractHookReply({ transcriptPath: file, terminationReason: 'USER_CANCELED' }), null, 'a canceled turn sends no reply');

  // A new turn starts and stops before any model reply: the previous turn's answer is not echoed.
  const emptyTurn = join(dir, 'empty-turn.jsonl');
  writeFileSync(
    emptyTurn,
    [
      ...lines,
      JSON.stringify({ step_index: 269, source: 'USER', type: 'USER_INPUT', content: 'Next turn' }),
      JSON.stringify({ step_index: 270, source: 'MODEL', type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'read_file' }] }),
    ].join('\n') + '\n',
  );
  assert.equal(extractHookReply({ transcriptPath: emptyTurn }), null);

  // Large file (> 256 KB): reading the tail drops any partial first line and still finds the reply.
  const huge = join(dir, 'huge.jsonl');
  const padding = Array.from({ length: 600 }, (_, i) => JSON.stringify({ step_index: i, source: 'MODEL', type: 'GENERIC', content: 'x'.repeat(600) }));
  writeFileSync(huge, [...padding, ...lines.slice(1)].join('\n') + '\n');
  assert.equal(extractHookReply({ transcriptPath: huge }), '已完成品牌与链接更新：**Open Artifacts**。');
});

test('extractHookReply: direct fields, Claude Code / Cursor JSONL, and Codex rollout JSONL', () => {
  assert.equal(extractHookReply({ last_assistant_message: '  Updated the title slide.  ' }), 'Updated the title slide.');
  // Kimi Work's Stop says the turn's reply as `response_text` (its `transcript_path` is not one read here).
  assert.equal(extractHookReply({ hook_event_name: 'Stop', session_id: 'k-1', response_text: 'Changed the chart colors.', transcript_path: join(tempDir('oa-kimi-'), 'none.jsonl') }), 'Changed the chart colors.');

  const dir = tempDir('oa-other-transcripts-');
  const claudeFile = join(dir, 'claude.jsonl');
  writeFileSync(
    claudeFile,
    [
      JSON.stringify({ type: 'user', message: { role: 'user', content: 'Update the chart' } }),
      JSON.stringify({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: 'Checking data…' }, { type: 'tool_use', id: 't1', name: 'Read' }] },
      }),
      // Claude records tool results as role: "user" without text blocks — must not cut off the turn boundary early.
      JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } }),
      JSON.stringify({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: 'Updated the Q4 revenue chart.' }] },
      }),
    ].join('\n') + '\n',
  );
  assert.equal(extractHookReply({ transcript_path: claudeFile }), 'Updated the Q4 revenue chart.');

  const codexFile = join(dir, 'codex.jsonl');
  writeFileSync(
    codexFile,
    [
      JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: 'Fix contrast' } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'agent_message', message: 'Fixed button contrast to 7.2:1.' } }),
    ].join('\n') + '\n',
  );
  assert.equal(extractHookReply({ transcript_path: codexFile }), 'Fixed button contrast to 7.2:1.');
});

// ---- End-to-end through the daemon ----

let daemon: Daemon;
let state: DaemonState;
const workspace = tempDir('oa-hook-reply-ws-');
const events: LibraryEvent[] = [];
const stopStream = new AbortController();
const nudged: string[] = [];

before(async () => {
  daemon = await startDaemon({
    port: 0,
    quiet: true,
    shellDir: tempDir('oa-shell-'),
    homeDir: tempDir('oa-home-'),
    nudge: (target) => {
      nudged.push(`${target.harness}:${target.session}`);
    },
  });
  state = (await readDaemon())!;
  const res = await fetch(`${state.url}/api/open-artifacts.events`, {
    headers: { authorization: `Bearer ${state.token}` },
    signal: stopStream.signal,
  });
  (async () => {
    const dec = new TextDecoder();
    let buf = '';
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buf += dec.decode(chunk, { stream: true });
      let cut: number;
      while ((cut = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, cut);
        buf = buf.slice(cut + 2);
        const data = block.split('\n').find((l) => l.startsWith('data: '));
        if (data) events.push(JSON.parse(data.slice(6)) as LibraryEvent);
      }
    }
  })().catch(() => undefined);
});

after(() => {
  stopStream.abort();
  daemon.close();
});

test('Ask -> Antigravity PreInvocation -> Stop: marks owner wakes/working and delivers the agent reply to the Shell', async () => {
  const owner: SessionRef = { harness: 'antigravity', session: 'a642bea4-7110-4b8d-8b2a-200749b764d4', workspace };
  const record = daemon.store.create({ root: join(workspace, 'showcase'), type: 'motion', owner, title: 'Showcase' });

  // Custom nudge is active: the unattached session reports wakes: true (idle, not offline).
  const initialView = daemon.artifactView(record);
  assert.equal(initialView.owner?.live, false);
  assert.equal(initialView.owner?.wakes, true);
  assert.equal(initialView.owner?.working, false);

  // Person sends from Desktop's Ask pane.
  const askRes = await fetch(`${state.url}/api/open-artifacts.artifacts.ask`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: state.url },
    body: JSON.stringify({ id: record.id, text: 'brand 换成 Open Artifacts' }),
  });
  const asked = (await askRes.json()) as { via: string; id: string; nudged?: boolean };
  assert.equal(asked.via, 'inbox');
  assert.equal(asked.nudged, true);
  assert.ok(asked.id.startsWith('ask_'));
  assert.ok(nudged.includes(`antigravity:${owner.session}`));

  // PreInvocation hook runs (`UserPromptSubmit`): takes the request and marks the artifact as working.
  const preRes = await fetch(`${state.url}/api/open-artifacts.hook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${state.token}` },
    body: JSON.stringify({ event: 'UserPromptSubmit', harness: owner.harness, session: owner.session, workspace, pids: [] }),
  });
  const preBody = (await preRes.json()) as { messages: string[] };
  assert.equal(preBody.messages.length, 1);
  assert.ok(preBody.messages[0]!.includes(`Request: ${asked.id}`));
  assert.ok(preBody.messages[0]!.includes(`thread_id: "${asked.id}"`), 'wake footer tells the agent how to reply to the Ask request');

  assert.equal(daemon.artifactView(record).owner?.working, true, 'owner is marked working while the hook turn runs');

  // Stop hook runs at the end of the turn with the extracted reply.
  const replyText = '已完成品牌与链接更新：**Open Artifacts**（页面已实时刷新）。';
  const stopRes = await fetch(`${state.url}/api/open-artifacts.hook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${state.token}` },
    body: JSON.stringify({ event: 'Stop', harness: owner.harness, session: owner.session, workspace, pids: [], reply: replyText }),
  });
  assert.deepEqual(((await stopRes.json()) as { messages: string[] }).messages, []);

  const afterView: ArtifactView = daemon.artifactView(record);
  assert.equal(afterView.owner?.working, false, 'working clears when Stop ends the turn');
  const entry = afterView.requests?.find((r) => r.id === asked.id);
  assert.equal(entry?.state, 'done');
  assert.equal(entry?.text, 'brand 换成 Open Artifacts');
  assert.equal(entry?.reply, replyText);
  assert.ok(entry?.repliedAt);

  // Live SSE `request/state` carries the reply to open Shell tabs.
  for (let i = 0; i < 40 && !events.some((e) => e.type === 'request/state' && e.id === asked.id && e.reply === replyText); i += 1) {
    await new Promise((r) => setTimeout(r, 25));
  }
  const sseReply = events.find((e) => e.type === 'request/state' && e.id === asked.id && e.reply === replyText);
  assert.ok(sseReply, 'request/state SSE broadcasts the reply live');

  // Type API presence (untrusted page view) exposes state only, never text or reply.
  const presRes = await fetch(`${state.url}/api/open-artifacts.type.presence?id=${record.id}`, {
    headers: { Authorization: `Bearer ${daemon.typeToken('motion')}` },
  });
  const presence = (await presRes.json()) as TypeApiPresence;
  const presEntry = presence.requests?.find((r) => r.id === asked.id) as Record<string, unknown> | undefined;
  assert.equal(presEntry?.state, 'done');
  assert.equal(presEntry?.text, undefined);
  assert.equal(presEntry?.reply, undefined);
});

test('ArtifactComments reply answers an Ask request explicitly, and Stop does not overwrite it', async () => {
  const owner: SessionRef = { harness: 'antigravity', session: 'explicit-reply-session', workspace };
  const record = daemon.store.create({ root: join(workspace, 'explicit'), type: 'motion', owner, title: 'Explicit' });

  const askRes = await fetch(`${state.url}/api/open-artifacts.artifacts.ask`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: state.url },
    body: JSON.stringify({ id: record.id, text: '缩短片尾 2 秒' }),
  });
  const asked = (await askRes.json()) as { id: string };

  await fetch(`${state.url}/api/open-artifacts.hook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${state.token}` },
    body: JSON.stringify({ event: 'UserPromptSubmit', harness: owner.harness, session: owner.session, workspace, pids: [] }),
  });

  // Explicit reply via ArtifactComments using the ask_… id.
  const toolOut = await daemon.tools.call(
    'ArtifactComments',
    { action: 'reply', url: artifactUrl(record.id), thread_id: asked.id, text: '已将片尾从 6 秒缩短为 4 秒。' },
    owner,
  );
  assert.equal(toolOut.error, undefined);
  assert.equal(toolOut.replied, true);
  assert.equal(toolOut.request_id, asked.id);

  // Stop runs with a generic conversational closing: explicit reply wins.
  await fetch(`${state.url}/api/open-artifacts.hook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${state.token}` },
    body: JSON.stringify({ event: 'Stop', harness: owner.harness, session: owner.session, workspace, pids: [], reply: 'Done!' }),
  });

  const entry = daemon.artifactView(record).requests?.find((r) => r.id === asked.id);
  assert.equal(entry?.state, 'done');
  assert.equal(entry?.reply, '已将片尾从 6 秒缩短为 4 秒。');
});
