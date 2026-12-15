/**
 * Pages asking OpenCode's model for text (`src/sample.ts`): the plugin against a fake OpenCode whose
 * `experimental.generate.text` records each request and plays a script, and the kit's fake daemon sending
 * `sample.create`. No real model is called.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { startFakeDaemon, type FakeCallError, type FakeDaemon } from '@openartifactsai/harness-kit/testing';
import type { HarnessSampleCreateParams } from '@openartifactsai/protocol';
import { openArtifacts, type OpenArtifactsOpenCodeOptions } from '../src/plugin.ts';
import { foldPrompt, openCodeFailure, PROMPT_LEAD } from '../src/sample.ts';
import type { OpenCodeCleanup, OpenCodeContext, OpenCodeEvent, OpenCodeGenerate, OpenCodeGenerateTextInput, OpenCodeModel, OpenCodeModelRef, OpenCodeRequestOptions } from '../src/opencode.ts';

const MODELS: OpenCodeModel[] = [
  { id: 'echo', providerID: 'mock', name: 'Echo', capabilities: { tools: true }, variants: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }] },
  { id: 'plain', providerID: 'mock', name: 'Plain', capabilities: { tools: true }, variants: [] },
  { id: 'think', providerID: 'other', name: 'Think', capabilities: { tools: false }, variants: [{ id: 'high' }, { id: 'max' }] },
  { id: 'off', providerID: 'other', name: 'Off', enabled: false },
  { id: 'pic', providerID: 'other', name: 'Pictures', type: 'image' },
];

type Script = { text?: string; throws?: unknown; hang?: boolean };
type Generated = { input: OpenCodeGenerateTextInput; options: OpenCodeRequestOptions | undefined };

/** Sessions of the fake OpenCode: their folder, and the model they run on. */
type Sessions = Map<string, { directory: string; model?: OpenCodeModelRef }>;

/**
 * One location of a fake OpenCode: what the plugin registers is accepted and dropped, sessions and models are read,
 * and `generate.text` (under `experimental`, its older name, or none) records each request and plays the next script.
 */
function fakeLocation(directory: string, sessions: Sessions, how: 'experimental' | 'legacy' | 'none' = 'experimental') {
  const generated: Generated[] = [];
  const scripts: Script[] = [];
  const state = { defaultModel: MODELS[0]! as OpenCodeModel | null, prompts: 0, created: 0 };
  const registration = () => Promise.resolve({ dispose: async () => undefined });
  const generate: OpenCodeGenerate = {
    async text(input, options) {
      generated.push({ input, options });
      const script = scripts.shift() ?? {};
      if (script.hang) {
        await new Promise<void>((_, reject) => {
          const fail = () => reject(new Error('All fibers interrupted without error'));
          if (options?.signal?.aborted) fail();
          else options?.signal?.addEventListener('abort', fail, { once: true });
        });
      }
      if (script.throws) throw script.throws;
      return { text: script.text ?? 'Hello there.' };
    },
  };
  const ctx: OpenCodeContext = {
    app: { name: 'cli', version: '2.5.1' },
    location: { directory },
    tool: { transform: registration, hook: registration },
    skill: { transform: registration, reload: async () => undefined, list: async () => ({ data: [] }) },
    command: { transform: registration },
    session: {
      get: async ({ sessionID }) => {
        const found = sessions.get(sessionID);
        if (!found) throw new Error(`Session not found: ${sessionID}`);
        return { id: sessionID, location: { directory: found.directory }, ...(found.model ? { model: found.model } : {}) };
      },
      create: async () => {
        state.created++;
        throw new Error('no sessions are made here');
      },
      prompt: async () => {
        state.prompts++;
      },
      synthetic: async () => {
        state.prompts++;
      },
      hook: registration,
    },
    event: {
      subscribe: (options = {}) =>
        (async function* (): AsyncGenerator<OpenCodeEvent> {
          await new Promise<void>((done) => (options.signal?.aborted ? done() : options.signal?.addEventListener('abort', () => done(), { once: true })));
        })(),
    },
    model: {
      list: async () => ({ data: MODELS }),
      default: async () => ({ data: state.defaultModel }),
    },
    ...(how === 'experimental' ? { experimental: { generate } } : how === 'legacy' ? { generate } : {}),
  };
  return { ctx, directory, generated, scripts, state };
}

let cleanup: Array<() => unknown> = [];
afterEach(async () => {
  for (const step of cleanup.reverse()) await step();
  cleanup = [];
});

const tempDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const until = async (check: () => boolean, what: string, ms = 3000): Promise<void> => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 10));
  }
};

/** Loads the plugin for a location, as OpenCode does. */
async function load(location: ReturnType<typeof fakeLocation>, options: OpenArtifactsOpenCodeOptions): Promise<void> {
  const done = (await openArtifacts(options).setup(location.ctx)) as OpenCodeCleanup;
  cleanup.push(() => done());
}

/** A fake daemon, and a fake OpenCode with the plugin loaded for one location (more with `others`), connected. */
async function started(how: 'experimental' | 'legacy' | 'none' = 'experimental', others = 0): Promise<{ daemon: FakeDaemon; oc: ReturnType<typeof fakeLocation>; more: Array<ReturnType<typeof fakeLocation>>; sessions: Sessions }> {
  const daemon = await startFakeDaemon();
  cleanup.push(() => daemon.close());
  const sessions: Sessions = new Map();
  const options: OpenArtifactsOpenCodeOptions = { home: daemon.home, runtime: null, key: Symbol('test hub') };
  const oc = fakeLocation(tempDir('oa-oc-sample-'), sessions, how);
  const more = Array.from({ length: others }, () => fakeLocation(tempDir('oa-oc-sample-'), sessions, how));
  sessions.set('ses_one', { directory: oc.directory, model: { providerID: 'mock', id: 'plain' } });
  for (const location of [oc, ...more]) await load(location, options);
  await until(() => daemon.connected, 'the connection');
  return { daemon, oc, more, sessions };
}

/** A round as the daemon sends it, for the session `ses_one`. */
const round = (oc: ReturnType<typeof fakeLocation>, given: Partial<HarnessSampleCreateParams> = {}): Partial<HarnessSampleCreateParams> => ({ session: 'ses_one', workspace: oc.directory, ...given });

describe('pages asking OpenCode’s model', () => {
  it('declares caps.sample: the default tier and inherit, text only, answered whole; none without generate.text', async () => {
    const { daemon } = await started();
    assert.deepEqual(daemon.hellos.at(-1)!.caps!.sample, { tiers: ['default'], inherit: true });

    const legacy = await started('legacy');
    assert.deepEqual(legacy.daemon.hellos.at(-1)!.caps!.sample, { tiers: ['default'], inherit: true });
    assert.equal((await legacy.daemon.sample(round(legacy.oc)).result).text, 'Hello there.');
    assert.equal(legacy.oc.generated.length, 1, 'the older ctx.generate.text answers when experimental is missing');

    const none = await started('none');
    assert.equal(none.daemon.hellos.at(-1)!.caps!.sample, undefined);
  });

  it('answers a round on OpenCode’s default model, as one prompt holding the system text and every turn, outside any session', async () => {
    const { daemon, oc } = await started();
    const sample = daemon.sample(
      round(oc, {
        system: 'Be brief.',
        turns: [
          { role: 'user', content: 'Hi' },
          { role: 'assistant', content: 'Hello.' },
          { role: 'user', content: 'Again' },
        ],
        maxOutputTokens: 1000,
      }),
    );
    assert.deepEqual(await sample.result, { text: 'Hello there.', stop: 'end', model: 'mock/echo' });
    assert.deepEqual(sample.deltas, [], 'the answer comes whole');

    const [call] = oc.generated;
    assert.deepEqual(call!.input, {
      prompt: [PROMPT_LEAD, '<system>\nBe brief.\n</system>', '<user>\nHi\n</user>', '<assistant>\nHello.\n</assistant>', '<user>\nAgain\n</user>'].join('\n\n'),
      model: { providerID: 'mock', id: 'echo' },
    });
    assert.ok(call!.options?.signal instanceof AbortSignal);
    assert.equal(Object.keys(call!.input).includes('maxTokens'), false, 'generate.text takes no output cap');
    assert.deepEqual(oc.state, { defaultModel: MODELS[0], prompts: 0, created: 0 }, 'no session is made or prompted');
  });

  it('folds the turns with their roles: tool calls in the assistant turn, each tool result naming its call', () => {
    const prompt = foldPrompt('SYS', [
      { role: 'user', content: 'Find x' },
      { role: 'assistant', content: 'Looking.', toolCalls: [{ id: 'tc-1', name: 'lookup', input: { q: 'x' } }, { id: 'tc"2', name: 'now', input: {} }] },
      { role: 'tool', results: [{ id: 'tc-1', content: 'found', isError: false }, { id: 'tc"2', content: 'no clock', isError: true }] },
    ]);
    assert.equal(
      prompt,
      [
        PROMPT_LEAD,
        '<system>\nSYS\n</system>',
        '<user>\nFind x\n</user>',
        '<assistant>\nLooking.\n<tool_call id="tc-1" name="lookup">\n{"q":"x"}\n</tool_call>\n<tool_call id="tc&quot;2" name="now">\n{}\n</tool_call>\n</assistant>',
        '<tool_result id="tc-1" name="lookup">\nfound\n</tool_result>',
        '<tool_result id="tc&quot;2" name="now" error="true">\nno clock\n</tool_result>',
      ].join('\n\n'),
    );
    // One user turn and no system text: the turn as it is.
    assert.equal(foldPrompt('', [{ role: 'user', content: 'Just this' }]), 'Just this');
    // No system text but more turns: folded, without a <system>.
    assert.equal(foldPrompt('', [{ role: 'user', content: 'A' }, { role: 'assistant', content: 'B' }, { role: 'user', content: 'C' }]), [PROMPT_LEAD, '<user>\nA\n</user>', '<assistant>\nB\n</assistant>', '<user>\nC\n</user>'].join('\n\n'));
  });

  it('picks the model: one the round names, the session’s for inherit, else OpenCode’s default; the effort as the model’s variant', async () => {
    const { daemon, oc, sessions } = await started();
    const modelOf = async (given: Partial<HarnessSampleCreateParams>) => {
      const result = await daemon.sample(round(oc, given)).result;
      return { sent: oc.generated.at(-1)!.input.model, said: result.model };
    };
    // Named: `provider/id`, or an id alone; one OpenCode does not offer (or has turned off, or is not a chat model) is not used.
    assert.deepEqual(await modelOf({ model: 'other/think' }), { sent: { providerID: 'other', id: 'think' }, said: 'other/think' });
    assert.deepEqual((await modelOf({ model: 'think', effort: 'high' })).sent, { providerID: 'other', id: 'think', variant: 'high' });
    for (const name of ['unknown', 'other/off', 'other/pic']) assert.deepEqual((await modelOf({ model: name })).sent, { providerID: 'mock', id: 'echo' }, name);
    // Default: OpenCode's default model, with the effort when it has that variant.
    assert.deepEqual((await modelOf({ effort: 'high' })).sent, { providerID: 'mock', id: 'echo', variant: 'high' });
    // Inherit: the session's model, and its variant unless the round's effort is one of the model's.
    assert.deepEqual(await modelOf({ tier: 'inherit' }), { sent: { providerID: 'mock', id: 'plain' }, said: 'mock/plain' });
    assert.deepEqual((await modelOf({ tier: 'inherit', effort: 'high' })).sent, { providerID: 'mock', id: 'plain' }, 'plain has no variants');
    sessions.set('ses_one', { directory: oc.directory, model: { providerID: 'mock', id: 'echo', variant: 'low' } });
    assert.deepEqual((await modelOf({ tier: 'inherit' })).sent, { providerID: 'mock', id: 'echo', variant: 'low' });
    assert.deepEqual((await modelOf({ tier: 'inherit', effort: 'high' })).sent, { providerID: 'mock', id: 'echo', variant: 'high' });
    // A session OpenCode does not know, or one with no model of its own: the default model.
    assert.deepEqual((await modelOf({ tier: 'inherit', session: 'ses_gone' })).sent, { providerID: 'mock', id: 'echo' });
    sessions.set('ses_one', { directory: oc.directory });
    assert.deepEqual((await modelOf({ tier: 'inherit' })).sent, { providerID: 'mock', id: 'echo' });
    // No default model either: OpenCode picks, and the answer names none.
    oc.state.defaultModel = null;
    assert.deepEqual(await modelOf({}), { sent: undefined, said: undefined });
  });

  it('asks in the location of the artifact’s session when OpenCode has several folders open', async () => {
    const { daemon, oc, more, sessions } = await started('experimental', 1);
    const other = more[0]!;
    sessions.set('ses_two', { directory: other.directory });
    await daemon.sample({ session: 'ses_two', workspace: other.directory }).result;
    assert.equal(other.generated.length, 1);
    assert.equal(oc.generated.length, 0);
    await daemon.sample(round(oc)).result;
    assert.equal(oc.generated.length, 1);
  });

  it('maps failures: a model OpenCode lacks, rate limits, a rejected key, a context overflow, a content filter and the rest', async () => {
    const { daemon, oc } = await started();
    const code = async (throws: unknown) => {
      oc.scripts.push({ throws });
      return daemon.sample(round(oc)).result.then(
        (result) => result,
        (error: FakeCallError) => error.code,
      );
    };
    const provider = (status: number | undefined, reason: string, message: string) =>
      Object.assign(new Error(message), { _tag: 'Generate.ProviderRequestError', providerID: 'mock', reason, ...(status ? { status } : {}) });
    assert.equal(await code(Object.assign(new Error('Model not found: mock/nope'), { _tag: 'Generate.ModelNotFoundError', providerID: 'mock', modelID: 'nope' })), 'unavailable');
    assert.equal(await code({ _tag: 'ModelNotFoundError', providerID: 'mock', modelID: 'nope', message: 'over HTTP' }), 'unavailable');
    assert.equal(await code(provider(429, 'rate_limit', 'Too many requests')), 'rate_limited');
    assert.equal(await code(provider(undefined, 'rate_limit', 'slow down')), 'rate_limited');
    assert.equal(await code(provider(401, 'authentication', 'invalid x-api-key')), 'session_expired');
    assert.equal(await code(provider(403, 'provider', 'forbidden')), 'session_expired');
    assert.equal(await code(provider(400, 'invalid_request', "This model's maximum context length is 8192 tokens")), 'prompt_too_large');
    assert.equal(await code(provider(500, 'provider', 'Internal Server Error')), 'error');
    assert.equal(await code(new Error('boom')), 'error');
    assert.deepEqual(await code(provider(400, 'content_filter', 'blocked')), { text: '', stop: 'refusal', model: 'mock/echo' });

    // The provider's words reach the daemon.
    oc.scripts.push({ throws: provider(500, 'provider', 'the provider broke down') });
    await assert.rejects(daemon.sample(round(oc)).result, (error: FakeCallError) => error.code === 'error' && /the provider broke down/.test(error.message));

    // Images are refused before OpenCode is asked: no plugin can send them.
    const asked = oc.generated.length;
    await assert.rejects(daemon.sample(round(oc, { turns: [{ role: 'user', content: 'What is this?', images: [{ mediaType: 'image/png', data: 'iVBORw0K' }] }] })).result, (error: FakeCallError) => error.code === 'unavailable');
    assert.equal(oc.generated.length, asked);

    assert.equal(openCodeFailure({ _tag: 'Generate.UnavailableError', message: 'no service' }) instanceof Error && (openCodeFailure({ _tag: 'Generate.UnavailableError', message: 'no service' }) as Error & { code?: string }).code, 'unavailable');
  });

  it('aborts the generation on sample.cancel and answers nothing', async () => {
    const { daemon, oc } = await started();
    oc.scripts.push({ hang: true });
    const sample = daemon.sample(round(oc));
    await until(() => oc.generated.length === 1, 'the generation');
    sample.cancel();
    await assert.rejects(sample.result, (error: FakeCallError) => error.code === 'cancelled');
    await until(() => oc.generated[0]!.options?.signal?.aborted === true, 'the abort to reach OpenCode');
    await new Promise((done) => setTimeout(done, 50));
    assert.equal(sample.answers, 0);
  });
});
