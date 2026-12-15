/**
 * The OpenCode plugin against a fake OpenCode process (the part of its plugin API the plugin uses, `src/opencode.ts`:
 * one context per location, every location's events on one bus) and the kit's fake daemon: tools, wakes by who sent
 * them, the inbox, the prompt, the skill and when it is registered, the command, events, writes, the shared
 * connection, and new sessions from a page.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { localSkill } from '@openartifactsai/harness-kit';
import { startFakeDaemon, type FakeDaemon } from '@openartifactsai/harness-kit/testing';
import { AGENT_PROMPT, TOOL_DEFINITIONS, type HelloParams, type ToolCallResult, type ToolDefinition } from '@openartifactsai/protocol';
import { NO_NODE_MESSAGE } from '../src/node.ts';
import { HUB_KEY, openArtifacts, patchPaths, PROFILE, SKILL, SYNTHETIC_LABEL, writtenPaths, type OpenArtifactsOpenCodeOptions } from '../src/plugin.ts';
import { hostRuntime } from '../src/runtime.ts';
import type {
  OpenCodeCleanup,
  OpenCodeCommand,
  OpenCodeContext,
  OpenCodeEvent,
  OpenCodeModel,
  OpenCodePromptInput,
  OpenCodeSessionCreateInput,
  OpenCodeSkill,
  OpenCodeSyntheticInput,
  OpenCodeSystemPart,
  OpenCodeTool,
  OpenCodeToolAfter,
  OpenCodeToolResult,
} from '../src/opencode.ts';

const SESSION = 'ses_one';

type Transform<E> = { callback: (editor: E) => void; disposed: boolean; opencode?: boolean };

/**
 * A fake OpenCode process: sessions, models and one event bus shared by its locations, and per location the
 * registrations its instance made. A location's skills come from its transforms in the order they were registered, the
 * later one winning an id: the instance's, and OpenCode's own that add the skills from disk (`diskSkill`), registered
 * once setup has returned (and again by `diskSourceLate`, as a folder read after the plugin registered).
 */
function fakeOpenCode() {
  const sessions = new Map<string, { directory: string; title?: string }>();
  const prompts: Array<OpenCodePromptInput & { via: string }> = [];
  const synthetics: Array<OpenCodeSyntheticInput & { via: string }> = [];
  const created: OpenCodeSessionCreateInput[] = [];
  const subscribers = new Set<{ via: string; types?: readonly string[]; push(event: OpenCodeEvent): void }>();
  const models: OpenCodeModel[] = [
    { id: 'echo', providerID: 'mock', name: 'Echo', capabilities: { tools: true }, variants: [{ id: 'low' }, { id: 'high' }] },
    { id: 'plain', providerID: 'mock', name: 'Plain', capabilities: { tools: true }, variants: [] },
    { id: 'no-tools', providerID: 'mock', name: 'No tools', capabilities: { tools: false }, variants: [] },
    { id: 'off', providerID: 'other', name: 'Off', capabilities: { tools: true }, enabled: false },
    { id: 'pic', providerID: 'other', name: 'Pictures', type: 'image', capabilities: { tools: true } },
  ];
  let defaultModel: OpenCodeModel | null = models[0]!;
  let diskSkill: OpenCodeSkill | null = null;
  let nextSession = 1;
  /** Sends an event to every subscriber (every location's instance would get it). */
  const emit = (event: OpenCodeEvent) => {
    for (const subscriber of [...subscribers]) subscriber.push(event);
  };

  /** One location's context and what its instance registered. */
  function location(directory: string) {
    const tools: Array<Transform<{ add(tool: OpenCodeTool): void }>> = [];
    const skills: Array<Transform<{ add(skill: OpenCodeSkill): void }>> = [];
    const commands: Array<Transform<{ add(command: OpenCodeCommand): void }>> = [];
    const contextHooks: Array<(event: { sessionID: string; system: OpenCodeSystemPart[] }) => unknown> = [];
    const afterHooks: Array<(event: OpenCodeToolAfter) => unknown> = [];
    let skillReloads = 0;
    /** The skills as OpenCode would offer them now. */
    const currentSkills = () => {
      const out = new Map<string, OpenCodeSkill>();
      for (const entry of skills) if (!entry.disposed) entry.callback({ add: (skill) => out.set(skill.id, skill) });
      return out;
    };
    /** OpenCode's own transform adding the skills from disk. */
    const diskSource = () => skills.push({ callback: (editor) => diskSkill && editor.add(diskSkill), disposed: false, opencode: true });
    const registration = <T>(list: Array<Transform<T>>, callback: (editor: T) => void) => {
      const entry = { callback, disposed: false };
      list.push(entry);
      return Promise.resolve({
        dispose: async () => {
          entry.disposed = true;
        },
      });
    };
    const hook = <T>(list: T[], callback: T) => {
      list.push(callback);
      return Promise.resolve({
        dispose: async () => {
          list.splice(list.indexOf(callback), 1);
        },
      });
    };
    const build = <T, E>(list: Array<Transform<E>>, editor: (out: Map<string, T>) => E): Map<string, T> => {
      const out = new Map<string, T>();
      for (const entry of list) if (!entry.disposed) entry.callback(editor(out));
      return out;
    };
    const ctx: OpenCodeContext = {
      app: { name: 'cli', version: '2.5.1' },
      location: { directory },
      tool: {
        transform: (callback) => registration(tools, callback),
        hook: (_name, callback) => hook(afterHooks, callback),
      },
      skill: {
        transform: (callback) => registration(skills, callback),
        reload: async () => {
          skillReloads++;
        },
        list: async () => ({ data: [...currentSkills().values()] }),
      },
      command: { transform: (callback) => registration(commands, callback) },
      session: {
        get: async ({ sessionID }) => {
          const found = sessions.get(sessionID);
          if (!found) throw new Error(`Session not found: ${sessionID}`);
          return { id: sessionID, ...(found.title ? { title: found.title } : {}), location: { directory: found.directory } };
        },
        create: async (input = {}) => {
          created.push(input);
          const id = `ses_new${nextSession++}`;
          sessions.set(id, { directory: input.location?.directory ?? directory, ...(input.title ? { title: input.title } : {}) });
          return { id, location: { directory: input.location?.directory ?? directory } };
        },
        prompt: async (input) => {
          if (!sessions.has(input.sessionID)) throw new Error(`Session not found: ${input.sessionID}`);
          prompts.push({ ...input, via: directory });
          return {};
        },
        synthetic: async (input) => {
          if (!sessions.has(input.sessionID)) throw new Error(`Session not found: ${input.sessionID}`);
          synthetics.push({ ...input, via: directory });
          return {};
        },
        hook: (_name, callback) => hook(contextHooks, callback),
      },
      event: {
        subscribe(options = {}) {
          const queue: OpenCodeEvent[] = [];
          let wake: (() => void) | null = null;
          let done = false;
          const subscriber = {
            via: directory,
            ...(options.types ? { types: options.types } : {}),
            push(event: OpenCodeEvent) {
              if (options.types && !options.types.includes(event.type)) return;
              queue.push(event);
              wake?.();
            },
          };
          subscribers.add(subscriber);
          const end = () => {
            done = true;
            wake?.();
          };
          options.signal?.addEventListener('abort', end, { once: true });
          return (async function* () {
            try {
              while (true) {
                while (queue.length) yield queue.shift()!;
                if (done) return;
                await new Promise<void>((resolve) => (wake = resolve));
                wake = null;
              }
            } finally {
              subscribers.delete(subscriber);
            }
          })();
        },
      },
      model: {
        list: async () => ({ data: models }),
        default: async () => ({ data: defaultModel }),
      },
    };
    return {
      ctx,
      directory,
      /** The tools as OpenCode would offer them now. */
      tools: () =>
        build<OpenCodeTool, { add(tool: OpenCodeTool): void }>(tools, (out) => ({
          add: (tool) => {
            out.set(tool.name, tool);
          },
        })),
      toolRegistrations: () => tools.filter((t) => !t.disposed).length,
      /** The skills as OpenCode would offer them now. */
      skills: currentSkills,
      /** The instance's skill transforms in place now. */
      skillTransforms: () => skills.filter((s) => !s.disposed && !s.opencode).length,
      /** The instance's skill transforms ever registered. */
      skillRegistrations: () => skills.filter((s) => !s.opencode).length,
      skillReloads: () => skillReloads,
      commands: () =>
        build<OpenCodeCommand, { add(command: OpenCodeCommand): void }>(commands, (out) => ({
          add: (command) => {
            out.set(command.name, command);
          },
        })),
      /** The system prompt a request of the session's would have. */
      async context(sessionID: string): Promise<OpenCodeSystemPart[]> {
        const event = { sessionID, system: [{ type: 'text' as const, text: 'You are OpenCode.' }] };
        for (const callback of contextHooks) await callback(event);
        return event.system;
      },
      /** A tool call of OpenCode's own ended. */
      async after(event: Partial<OpenCodeToolAfter> & { tool: string; input: unknown }): Promise<void> {
        const full = { sessionID: SESSION, id: `call_${Math.random()}`, status: 'completed' as const, ...event };
        for (const callback of afterHooks) await callback(full);
      },
      /** Calls one of the plugin's tools as the model would. */
      call(name: string, input: Record<string, unknown>, sessionID = SESSION, signal = new AbortController().signal): Promise<OpenCodeToolResult> {
        const tool = this.tools().get(name);
        if (!tool) throw new Error(`no tool ${name}`);
        return tool.execute(input, { sessionID, agent: 'build', messageID: 'msg_1', id: `call_${Math.random()}`, signal });
      },
      /** Marks setup as returned: OpenCode registers its own skills from disk after what was registered so far. */
      setupReturned() {
        diskSource();
      },
      /** OpenCode read a skill folder after the plugin registered its skill (its transform comes last now). */
      diskSourceLate() {
        diskSource();
        emit({ type: 'skill.updated', location: { directory }, data: {} });
      },
    };
  }

  return {
    sessions,
    prompts,
    synthetics,
    created,
    subscribers,
    models,
    location,
    setDefaultModel(model: OpenCodeModel | null) {
      defaultModel = model;
    },
    setDiskSkill(skill: OpenCodeSkill | null) {
      diskSkill = skill;
    },
    emit,
  };
}

type FakeProcess = ReturnType<typeof fakeOpenCode>;
type FakeLocation = ReturnType<FakeProcess['location']>;

const until = async (check: () => boolean, what: string, ms = 3000): Promise<void> => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 10));
  }
};
const tick = (ms = 20) => new Promise((done) => setTimeout(done, ms));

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

/** Loads the plugin for a location, as OpenCode does; unloaded at the end of the test (or by `unload`). */
async function load(oc: FakeProcess, directory: string, options: OpenArtifactsOpenCodeOptions) {
  const location = oc.location(directory);
  const done = (await openArtifacts(options).setup(location.ctx)) as OpenCodeCleanup;
  location.setupReturned();
  let unloaded = false;
  const unload = async () => {
    if (unloaded) return;
    unloaded = true;
    await done();
  };
  cleanup.push(unload);
  return Object.assign(location, { unload });
}

/** A fake daemon and a fake OpenCode with the plugin loaded for one location, connected. */
async function loaded(daemonOptions: Parameters<typeof startFakeDaemon>[0] = {}, beforeLoad?: (daemon: FakeDaemon, oc: FakeProcess) => void) {
  const daemon = await startFakeDaemon(daemonOptions);
  cleanup.push(() => daemon.close());
  const oc = fakeOpenCode();
  const dir = tempDir('oa-oc-loc-');
  oc.sessions.set(SESSION, { directory: dir, title: 'Make a deck' });
  const options: OpenArtifactsOpenCodeOptions = { home: daemon.home, runtime: null, key: Symbol('test hub') };
  beforeLoad?.(daemon, oc);
  const a = await load(oc, dir, options);
  await until(() => daemon.connected, 'the connection');
  return { daemon, oc, a, dir, options };
}

/** Waits until the plugin's skill transform is registered (it is, after setup returns). */
const skillRegistered = (location: FakeLocation) => until(() => location.skillTransforms() > 0, 'the skill');

describe('opencode-open-artifacts', () => {
  it('registers the three tools for the model directly, with the daemon’s schemas, and the command, before any daemon', async () => {
    const oc = fakeOpenCode();
    const home = tempDir('oa-oc-home-');
    const a = await load(oc, tempDir('oa-oc-loc-'), { home, runtime: null, key: Symbol('test hub') });
    const tools = a.tools();
    assert.deepEqual([...tools.keys()], TOOL_DEFINITIONS.map((d) => d.name));
    for (const definition of TOOL_DEFINITIONS) {
      const tool = tools.get(definition.name)!;
      assert.deepEqual(tool.input, definition.inputSchema);
      assert.equal(tool.description, definition.description);
      assert.deepEqual(tool.options, { codemode: false });
    }
    assert.ok(a.commands().has('open-artifacts'));
  });

  it('does not start a daemon when it loads and none runs', async () => {
    const oc = fakeOpenCode();
    const home = tempDir('oa-oc-home-');
    await load(oc, tempDir('oa-oc-loc-'), { home, runtime: null, key: Symbol('test hub') });
    await tick(100);
    assert.equal(existsSync(join(home, 'daemon.json')), false);
  });

  it('connects once as harness opencode, with its profile, when a daemon runs', async () => {
    const { daemon } = await loaded();
    assert.equal(daemon.hellos.length, 1);
    const hello = daemon.hellos[0] as HelloParams;
    assert.equal(hello.harness, 'opencode');
    assert.equal(hello.caps?.tools, 'native');
    assert.deepEqual(hello.caps?.wake, { resume: true });
    assert.deepEqual(hello.caps?.commands, { names: ['open-artifacts'] });
    assert.deepEqual(hello.caps?.sessions, { start: true, models: true });
    // Pages through OpenCode Desktop's side browser (open.ts): `host.open`, with no embed.
    assert.equal(hello.caps?.open, true);
    // The daemon's own profile, sent too, so an older daemon without harnesses/opencode.json knows OpenCode the same way.
    const shipped = JSON.parse(readFileSync(new URL('../../../packages/daemon/harnesses/opencode.json', import.meta.url), 'utf8'));
    for (const [key, value] of Object.entries(PROFILE)) assert.deepEqual(shipped[key], value, key);
    assert.equal(shipped.agentName, 'OpenCode');
    assert.deepEqual(shipped.caps, { tools: 'native', open: true, commands: { names: ['open-artifacts'] }, wake: { resume: true } });
    assert.deepEqual(hello.profile && { ...hello.profile, caps: undefined, agentName: undefined, commands: undefined }, { ...PROFILE, caps: undefined, agentName: undefined, commands: undefined });
    // Nothing is attached until a session calls a tool or is woken.
    assert.equal(daemon.sessions.size, 0);
  });

  it('calls a tool for its session and folder, attaching the session first', async () => {
    const result: ToolCallResult = { url: 'open-artifacts://artifact/a1', view_url: 'http://x/a/a1', messages: ['[Artifact comment sent to agent] hi'] };
    const { daemon, oc, a, dir } = await loaded({ onToolCall: () => result });
    // The session's folder is OpenCode's record of it, not the location's.
    const sub = join(dir, 'sub');
    oc.sessions.set(SESSION, { directory: sub, title: 'Make a deck' });
    const answer = await a.call('Artifact', { action: 'list' });
    const attach = [...daemon.sessions.values()][0]!;
    assert.deepEqual([attach.session, attach.workspace, attach.status, attach.title], [SESSION, sub, 'running', 'Make a deck']);
    const call = daemon.calls.find((c) => c.method === 'tools.call')!;
    assert.deepEqual(call.params, { name: 'Artifact', arguments: { action: 'list' }, caller: { session: SESSION, workspace: sub } });
    assert.ok(Array.isArray(answer.content));
    const content = answer.content as Array<{ type: string; text: string }>;
    assert.equal(content.length, 2);
    assert.match(content[0]!.text, /"url": "open-artifacts:\/\/artifact\/a1"/);
    assert.equal(content[1]!.text, '[Artifact comment sent to agent] hi');
    assert.deepEqual(answer.metadata, { openArtifacts: true });
    // One attach per session.
    await a.call('Artifact', { action: 'list' });
    assert.equal(daemon.calls.filter((c) => c.method === 'session.attach').length, 1);
  });

  it('fails the call when the daemon answers an error, keeping all it said', async () => {
    const { a } = await loaded({
      onToolCall: () => ({ error: { code: 'conflict', message: 'The file changed.', fix: 'Read it again.' }, current: { 'index.md': 'new' } }),
    });
    await assert.rejects(a.call('Artifact', { action: 'write' }), (error: Error) => {
      assert.match(error.message, /"code": "conflict"/);
      assert.match(error.message, /Read it again\./);
      assert.match(error.message, /"index\.md": "new"/);
      return true;
    });
  });

  it('stops waiting when the person stops the call', async () => {
    let finish: ((result: ToolCallResult) => void) | undefined;
    const { a } = await loaded({ onToolCall: () => new Promise<ToolCallResult>((done) => (finish = done)) });
    const stop = new AbortController();
    const call = a.call('Artifact', { action: 'export' }, SESSION, stop.signal);
    await until(() => !!finish, 'the call to reach the daemon');
    stop.abort();
    await assert.rejects(call, /Cancelled/);
    finish!({ ok: true });
  });

  it('starts the daemon on the first tool call, and says why it could not', async () => {
    const oc = fakeOpenCode();
    const home = tempDir('oa-oc-home-');
    const runtime = hostRuntime();
    if (!runtime) return; // no runtime in this checkout to try
    const tried: string[] = [];
    const dir = tempDir('oa-oc-loc-');
    oc.sessions.set(SESSION, { directory: dir });
    const a = await load(oc, dir, {
      home,
      runtime,
      key: Symbol('test hub'),
      spawn: (start) => {
        tried.push(start.bin);
        throw new Error(NO_NODE_MESSAGE);
      },
    });
    await assert.rejects(a.call('Artifact', { action: 'list' }), /Node\.js 22\.18 or later/);
    assert.ok(tried.length >= 1);
  });

  it('gives the owner’s comment as a user message: a new turn when idle, into the running one otherwise', async () => {
    const { daemon, oc, dir } = await loaded();
    const source = { reason: 'comment', from: { kind: 'owner' } } as never;
    assert.deepEqual(await daemon.wake({ session: SESSION, workspace: dir, artifact: 'open-artifacts://artifact/a1', text: 'bigger title', source }), { status: 'resumed' });
    const prompt = oc.prompts.at(-1)!;
    assert.deepEqual([prompt.sessionID, prompt.text, prompt.delivery], [SESSION, 'bigger title', 'steer']);
    assert.deepEqual(prompt.metadata, { openArtifacts: { artifact: 'open-artifacts://artifact/a1', reason: 'comment', from: 'owner' } });
    // Woken, the session is attached, and runs.
    await until(() => daemon.sessions.size === 1, 'the attach');
    assert.equal([...daemon.sessions.values()][0]!.status, 'running');

    // It runs until OpenCode says it ended; a wake meanwhile goes into the running turn.
    assert.deepEqual(await daemon.wake({ session: SESSION, text: 'second', source }), { status: 'delivered' });
    oc.emit({ type: 'session.execution.succeeded', data: { sessionID: SESSION } });
    assert.deepEqual((await daemon.waitFor('session.status')).params, { session: SESSION, workspace: dir, status: 'idle' });
    assert.deepEqual(await daemon.wake({ session: SESSION, text: 'third', source }), { status: 'resumed' });
    assert.equal(oc.synthetics.length, 0);
  });

  it('gives a collaborator’s or the system’s message as a synthetic one, never as the person’s words', async () => {
    const { daemon, oc } = await loaded();
    const source = { reason: 'comment', from: { kind: 'collaborator', name: 'Ana', role: 'editor' } } as never;
    assert.deepEqual(await daemon.wake({ session: SESSION, text: 'Ana: move the chart', source }), { status: 'resumed' });
    assert.equal(oc.prompts.length, 0);
    const synthetic = oc.synthetics[0]!;
    assert.deepEqual([synthetic.sessionID, synthetic.text, synthetic.description, synthetic.delivery], [SESSION, 'Ana: move the chart', SYNTHETIC_LABEL, 'steer']);

    oc.emit({ type: 'session.execution.started', data: { sessionID: SESSION } });
    await tick();
    assert.deepEqual(await daemon.wake({ session: SESSION, text: 'task done', source: { reason: 'task', from: { kind: 'system' } } as never }), { status: 'delivered' });
    assert.equal(oc.synthetics.length, 2);
  });

  it('refuses a wake for a session OpenCode does not know, or without a session', async () => {
    const { daemon, oc } = await loaded();
    assert.deepEqual(await daemon.wake({ session: 'ses_gone', text: 'x', source: { reason: 'comment', from: { kind: 'owner' } } as never }), { status: 'failed' });
    assert.deepEqual(await daemon.wake({ session: null, workspace: '/somewhere', text: 'x' }), { status: 'failed' });
    assert.equal(oc.prompts.length + oc.synthetics.length, 0);
  });

  it('hands what waited in the inbox to the session when it attaches, and puts back what it could not take', async () => {
    const { daemon, oc, a } = await loaded({}, (d) => {
      d.queueInbox(SESSION, { kind: 'wake', text: 'while you were away', source: { reason: 'comment', from: { kind: 'owner' } } as never });
      d.queueInbox(SESSION, { kind: 'note', text: 'Just a note' });
    });
    await a.call('Artifact', { action: 'list' });
    assert.equal(oc.prompts.length, 1);
    assert.equal(oc.prompts[0]!.text, 'while you were away');
    const returned = (await daemon.waitFor('inbox.return')).params as { session: string; messages: Array<{ text: string }> };
    assert.deepEqual([returned.session, returned.messages.map((m) => m.text)], [SESSION, ['Just a note']]);
  });

  it('adds the always-on prompt to the system prompt, the daemon’s once connected', async () => {
    const oc = fakeOpenCode();
    const home = tempDir('oa-oc-home-');
    const a = await load(oc, tempDir('oa-oc-loc-'), { home, runtime: null, key: Symbol('test hub') });
    const before = await a.context(SESSION);
    assert.equal(before[0]!.text, 'You are OpenCode.');
    assert.deepEqual(before[1], { type: 'text', text: AGENT_PROMPT });
    assert.match(before[1]!.text, /^<open_artifacts>/);

    const custom = '<open_artifacts>\nUse the tools, with slides.\n</open_artifacts>';
    const { a: b, daemon } = await loaded({ onSkill: () => ({ name: 'open-artifacts', description: 'd', argumentHint: '', body: 'b', version: '1', etag: 'e', prompt: custom }) });
    await until(() => daemon.calls.some((c) => c.method === 'skill.get'), 'skill.get');
    await tick(50);
    assert.equal((await b.context(SESSION)).at(-1)!.text, custom);
  });

  it('registers the skill only after setup returned, so it wins over a skill file of the same id', async () => {
    const oc = fakeOpenCode();
    oc.setDiskSkill({ id: 'open-artifacts', name: 'open-artifacts', description: 'the command line one', path: '/home/.agents/skills/open-artifacts/SKILL.md', content: 'Run open-artifacts in a shell.' });
    const home = tempDir('oa-oc-home-');
    const location = oc.location(tempDir('oa-oc-loc-'));
    const done = (await openArtifacts({ home, runtime: null, key: Symbol('test hub') }).setup(location.ctx)) as OpenCodeCleanup;
    cleanup.push(done);
    // Nothing during setup.
    assert.equal(location.skillTransforms(), 0);
    location.setupReturned();
    await skillRegistered(location);
    const skill = location.skills().get('open-artifacts')!;
    const kit = localSkill(SKILL);
    assert.equal(skill.content, kit.body);
    assert.equal(skill.description, kit.description);
    assert.equal(skill.path, join(home, 'skills', 'opencode', 'open-artifacts', 'SKILL.md'));
    // The file is there, so the reference files next to it are too.
    assert.match(readFileSync(skill.path, 'utf8'), /^generated-by: open-artifacts /m);
  });

  it('registers the skill again when OpenCode reads a skill file of the same id after it, and only then', async () => {
    const oc = fakeOpenCode();
    const cli = { id: 'open-artifacts', name: 'open-artifacts', description: 'the command line one', path: '/home/.agents/skills/open-artifacts/SKILL.md', content: 'Run open-artifacts in a shell.' };
    oc.setDiskSkill(cli);
    const home = tempDir('oa-oc-home-');
    const location = await load(oc, tempDir('oa-oc-loc-'), { home, runtime: null, key: Symbol('test hub') });
    await skillRegistered(location);
    const ours = join(home, 'skills', 'opencode', 'open-artifacts', 'SKILL.md');
    await until(() => location.skills().get('open-artifacts')!.path === ours, 'the plugin’s skill');
    assert.equal(location.skillRegistrations(), 1);
    // OpenCode's `~/.agents/skills` source finished reading after the plugin registered: it wins, until the plugin
    // registers its skill again.
    location.diskSourceLate();
    await until(() => location.skillRegistrations() === 2, 'the skill registered again');
    assert.equal(location.skills().get('open-artifacts')!.path, ours);
    assert.equal(location.skillTransforms(), 1);
    // Another skills change that leaves the plugin's in place changes nothing.
    oc.emit({ type: 'skill.updated', location: { directory: location.directory }, data: {} });
    await tick(50);
    assert.equal(location.skillRegistrations(), 2);
    // Without a skill file of that id, it is the plugin's all along.
    oc.setDiskSkill(null);
    location.diskSourceLate();
    await tick(50);
    assert.equal(location.skillRegistrations(), 2);
  });

  it('renders the skill with the daemon once connected, and has OpenCode read it again when it changes', async () => {
    let body = 'First body, with `slides`.';
    const { a, daemon } = await loaded({ onSkill: () => ({ name: 'open-artifacts', description: 'Make artifacts.', argumentHint: '<type>', body, version: '9.9.9', etag: body.length.toString(16) + body.slice(0, 5) }) });
    await skillRegistered(a);
    await until(() => a.skills().get('open-artifacts')!.content === body, 'the daemon’s skill');
    const file = join(daemon.home, 'skills', 'opencode', 'open-artifacts', 'SKILL.md');
    assert.match(readFileSync(file, 'utf8'), /First body/);
    // A reconnect (to a daemon with other types, say) renders it again.
    const reloads = a.skillReloads();
    body = 'Second body.';
    daemon.drop();
    await until(() => a.skills().get('open-artifacts')!.content === body && a.skillReloads() > reloads, 'the new skill', 6000);
    assert.match(readFileSync(file, 'utf8'), /Second body/);
  });

  it('runs /open-artifacts as a prompt that carries the skill', async () => {
    const { oc, a } = await loaded();
    const command = a.commands().get('open-artifacts')!;
    assert.match(command.description!, /\/open-artifacts <type> <what to make>/);
    await command.execute({ sessionID: SESSION, prompt: { text: 'slides a pitch deck', skills: [{ id: 'other' }] }, delivery: 'steer' });
    const prompt = oc.prompts.at(-1)!;
    assert.deepEqual([prompt.sessionID, prompt.text, prompt.delivery], [SESSION, 'slides a pitch deck', 'steer']);
    assert.deepEqual(prompt.skills, [{ id: 'other' }, { id: 'open-artifacts' }]);
  });

  it('passes an attached session’s state, title and end on to the daemon; others only count for wakes', async () => {
    const { daemon, oc, a, dir } = await loaded();
    oc.sessions.set('ses_other', { directory: dir });
    oc.emit({ type: 'session.execution.started', data: { sessionID: 'ses_other' } });
    await a.call('Artifact', { action: 'list' });
    oc.emit({ type: 'session.execution.succeeded', data: { sessionID: SESSION } });
    assert.deepEqual((await daemon.waitFor('session.status')).params, { session: SESSION, workspace: dir, status: 'idle' });
    oc.emit({ type: 'session.execution.started', data: { sessionID: SESSION } });
    assert.deepEqual((await daemon.waitFor('session.status')).params, { session: SESSION, workspace: dir, status: 'running' });
    oc.emit({ type: 'session.execution.interrupted', data: { sessionID: SESSION } });
    assert.deepEqual((await daemon.waitFor('session.status')).params, { session: SESSION, workspace: dir, status: 'idle' });
    oc.emit({ type: 'session.renamed', data: { sessionID: SESSION, title: 'Pitch deck' } });
    assert.deepEqual((await daemon.waitFor('session.rename')).params, { session: SESSION, workspace: dir, title: 'Pitch deck' });
    oc.emit({ type: 'session.deleted', data: { sessionID: SESSION } });
    assert.deepEqual((await daemon.waitFor('session.detach')).params, { session: SESSION, workspace: dir });
    // The other session was never attached: its state stays here.
    assert.ok(daemon.calls.every((c) => (c.params as { session?: string })?.session !== 'ses_other'));
    assert.deepEqual(await daemon.wake({ session: 'ses_other', text: 'x', source: { reason: 'comment', from: { kind: 'owner' } } as never }), { status: 'delivered' });
  });

  it('reports the files OpenCode’s write, edit and patch wrote, once, only while connected', async () => {
    const oc = fakeOpenCode();
    const home = tempDir('oa-oc-home-');
    const dir = tempDir('oa-oc-loc-');
    oc.sessions.set(SESSION, { directory: dir });
    const lone = await load(oc, dir, { home, runtime: null, key: Symbol('test hub') });
    // No connection: nothing is started for it.
    await lone.after({ tool: 'write', input: { path: 'a.md', content: 'x' } });
    await tick(50);
    assert.equal(existsSync(join(home, 'daemon.json')), false);
    await lone.unload();

    const { daemon, a, dir: d2 } = await loaded();
    await a.after({ tool: 'read', input: { path: 'a.md' } });
    await a.after({ tool: 'write', input: { path: 'b.md' }, status: 'error' });
    await a.after({ tool: 'edit', input: { path: 'deck/slides.md', oldString: 'a', newString: 'b' }, id: 'call_edit' });
    // The same call seen by another location's hook is reported once.
    await a.after({ tool: 'edit', input: { path: 'deck/slides.md', oldString: 'a', newString: 'b' }, id: 'call_edit' });
    const wrote = await daemon.waitFor('agent.wrote');
    assert.deepEqual(wrote.params, { paths: [join(d2, 'deck', 'slides.md')], caller: { session: SESSION, workspace: d2 } });
    await a.after({ tool: 'patch', input: { patchText: '*** Begin Patch\n*** Add File: deck/new.md\n+hi\n*** Update File: deck/old.md\n*** Move to: deck/moved.md\n@@\n-a\n+b\n*** End Patch' } });
    const patched = await daemon.waitFor('agent.wrote');
    assert.deepEqual((patched.params as { paths: string[] }).paths, [join(d2, 'deck', 'new.md'), join(d2, 'deck', 'old.md'), join(d2, 'deck', 'moved.md')]);
    assert.equal(daemon.calls.filter((c) => c.method === 'agent.wrote').length, 2);
  });

  it('shares one connection between locations, routes each session to its own, and closes it with the last', async () => {
    const { daemon, oc, a, options } = await loaded();
    const dirB = tempDir('oa-oc-loc-b-');
    oc.sessions.set('ses_b', { directory: dirB });
    const b = await load(oc, dirB, options);
    await b.call('Artifact', { action: 'list' }, 'ses_b');
    assert.equal(daemon.hellos.length, 1);
    const call = daemon.calls.find((c) => c.method === 'tools.call')!;
    assert.deepEqual((call.params as { caller: unknown }).caller, { session: 'ses_b', workspace: dirB });
    // A message for B's session goes through B's instance.
    await daemon.wake({ session: 'ses_b', text: 'for b', source: { reason: 'comment', from: { kind: 'owner' } } as never });
    assert.equal(oc.prompts.at(-1)!.via, dirB);
    // One listener for the events.
    assert.equal(oc.subscribers.size, 1);
    assert.ok((globalThis as Record<symbol, unknown>)[options.key!]);

    await a.unload();
    await tick(50);
    assert.ok(daemon.connected);
    // A's instance listened: B's does now.
    await until(() => [...oc.subscribers].some((s) => s.via === dirB), 'B to listen');
    oc.emit({ type: 'session.execution.succeeded', data: { sessionID: 'ses_b' } });
    assert.deepEqual((await daemon.waitFor('session.status')).params, { session: 'ses_b', workspace: dirB, status: 'idle' });

    await b.unload();
    await until(() => !daemon.connected, 'the connection to close');
    assert.equal((globalThis as Record<symbol, unknown>)[options.key!], undefined);
    assert.equal(oc.subscribers.size, 0);
  });

  it('keeps the hub on globalThis under the package version, and removes it with the last instance', async () => {
    const oc = fakeOpenCode();
    const home = tempDir('oa-oc-home-');
    const a = await load(oc, tempDir('oa-oc-loc-'), { home, runtime: null });
    assert.match(HUB_KEY.description ?? '', /^open-artifacts\.opencode\/\d+\.\d+\.\d+/);
    assert.ok((globalThis as Record<symbol, unknown>)[HUB_KEY]);
    await a.unload();
    assert.equal((globalThis as Record<symbol, unknown>)[HUB_KEY], undefined);
  });

  it('registers the tools again when the daemon describes them differently', async () => {
    const tools: ToolDefinition[] = TOOL_DEFINITIONS.map((tool) => ({ ...tool, description: `${tool.description} (newer)` }));
    const { a } = await loaded({ tools });
    await until(() => a.tools().get('Artifact')!.description.endsWith('(newer)'), 'the daemon’s tools');
    assert.equal(a.toolRegistrations(), 1);
  });

  it('starts a session from a page in the folder that holds the artifact, on the model picked', async () => {
    const { daemon, oc, dir, options } = await loaded();
    const dirB = tempDir('oa-oc-loc-b-');
    await load(oc, dirB, options);
    const started = await daemon.startSession({ text: 'Make the deck', artifact: { root: join(dirB, 'artifacts', 'deck') }, model: 'mock/echo', effort: 'high' });
    assert.equal(started.started, true);
    assert.equal(started.workspace, dirB);
    assert.deepEqual(oc.created.at(-1), { location: { directory: dirB }, model: { id: 'echo', providerID: 'mock', variant: 'high' } });
    const prompt = oc.prompts.at(-1)!;
    assert.deepEqual([prompt.sessionID, prompt.text, prompt.via], [started.session, 'Make the deck', dirB]);
    await until(() => [...daemon.sessions.values()].some((s) => s.session === started.session), 'the new session to attach');

    // No model: OpenCode's default; an artifact outside every folder: the first location's.
    const plain = await daemon.startSession({ text: 'Again', artifact: { root: '/elsewhere/deck' } });
    assert.equal(plain.workspace, dir);
    assert.equal(oc.created.at(-1)!.model, undefined);
    // A model OpenCode does not offer, or a variant the model does not have: nothing starts.
    assert.equal((await daemon.startSession({ text: 'x', model: 'mock/nope' })).started, false);
    assert.equal((await daemon.startSession({ text: 'x', model: 'mock/plain', effort: 'high' })).started, false);
    assert.equal(oc.created.length, 2);
  });

  it('lists OpenCode’s chat models that call tools, with their variants, and its default', async () => {
    const { daemon, oc } = await loaded();
    assert.deepEqual(await daemon.sessionModels(), {
      models: [
        { id: 'mock/echo', label: 'Echo', group: 'mock', efforts: [{ id: 'low', label: 'low' }, { id: 'high', label: 'high' }] },
        { id: 'mock/plain', label: 'Plain', group: 'mock' },
      ],
      default: { model: 'mock/echo' },
    });
    oc.setDefaultModel(null);
    assert.equal((await daemon.sessionModels()).default, undefined);
  });
});

describe('written paths', () => {
  it('reads the paths of write, edit and patch calls', () => {
    assert.deepEqual(writtenPaths('write', { path: 'a.md', content: 'x' }), ['a.md']);
    assert.deepEqual(writtenPaths('edit', { path: '/abs/b.md', oldString: 'a', newString: 'b' }), ['/abs/b.md']);
    assert.deepEqual(writtenPaths('read', { path: 'a.md' }), []);
    assert.deepEqual(writtenPaths('write', {}), []);
    assert.deepEqual(patchPaths('*** Begin Patch\n*** Delete File: gone.md\n*** Add File: a.md\n+x\n*** Update File: b.md\n*** Move to: c.md\n*** End Patch'), ['a.md', 'b.md', 'c.md']);
    // `patch`, the tool OpenCode 2 gives GPT models, and `apply_patch`, its name from OpenCode 1.
    const patch = { patchText: '*** Begin Patch\n*** Add File: d.md\n+x\n*** End Patch' };
    assert.deepEqual(writtenPaths('patch', patch), ['d.md']);
    assert.deepEqual(writtenPaths('apply_patch', patch), ['d.md']);
    assert.deepEqual(writtenPaths('apply_patch', { path: 'e.md' }), []);
  });
});
