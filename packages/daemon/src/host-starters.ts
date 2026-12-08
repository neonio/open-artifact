/**
 * New sessions in an app that hosts several agents: Paseo and Orca. The person picks one of the host's agents for an
 * artifact no session owns (`artifacts.start` with a `host:<host>:<agent>` id), and the daemon asks the host's own
 * command line to start it, with the model and reasoning effort picked:
 *
 * - `paseo`: `paseo provider ls --json` lists its agents (the providers that are enabled and available, while its
 *   daemon runs: `paseo daemon status --json`), `paseo provider models --json -- <provider>` an agent's models and
 *   their thinking options, and `paseo run --no-wait --json --provider=<p> [--model=<m>] [--thinking=<t>]
 *   --cwd=<folder> --title=<title> -- <text>` starts it.
 * - `orca`: `orca agent installed --json` lists its agents (Orca runs), `orca agent models --agent=<a> --json` an
 *   agent's models and efforts, and `orca agent launch --agent=<a> [--model=<m>] [--effort=<e>] --prompt=<text>
 *   --json`, run in the folder, starts it in the Orca workspace that contains the folder. A folder no workspace
 *   contains is added as a folder workspace first (`orca repo add --path=<folder> --kind=folder --json`).
 *
 * The new session takes the artifact over itself: its first message says to adopt it, as for any app that cannot say
 * the new session's id at once. Every command runs without a shell, each value one argument; a model or an effort
 * that could read as an option is refused. What a host lists is kept {@link HOST_STARTERS_TTL_MS}, while its command
 * line is the same one.
 *
 * Where the command line is: `OPEN_ARTIFACTS_PASEO` / `OPEN_ARTIFACTS_ORCA` (a path, or `off` to not use the host),
 * else `PATH`, else where the app installs it (`~/` is `OPEN_ARTIFACTS_APP_HOME` when that is set, as for a profile's
 * `start`). On Linux, Orca's is `orca-ide` first, and never `/usr/bin/orca` (GNOME's screen reader there).
 */

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import {
  HOST_STARTERS_TTL_MS,
  HOST_STARTERS_WAIT_MS,
  HOST_STARTER_PREFIX,
  SESSION_HOSTS,
  type SessionHost,
  type SessionModelChoice,
  type SessionModelsResult,
  type SessionStarterInfo,
} from '@openartifactsai/protocol';
import { appHome } from './nudge.ts';

/** What a run printed, or that it did not run or failed (with what it printed then). */
export type HostRunResult = { ok: true; stdout: string } | { ok: false; stdout: string; stderr: string; message: string };

/** Runs a host's command line (`cwd`: the folder it runs in; `env`: its environment, this process's when left out). */
export type HostRun = (command: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs: number }) => Promise<HostRunResult>;

/** {@link HostStarters}' options. */
export interface HostStartersOptions {
  run?: HostRun;
  /** The host's command line, or `null` when it is not here (default: {@link hostProgram}). */
  program?: (host: SessionHost) => string | null;
  now?: () => number;
  log?: (line: string) => void;
}

/** An agent of a host, as {@link HostStarters.starters} keeps it. */
interface HostAgent {
  host: SessionHost;
  agent: string;
  name: string;
}

/** How a start ended: started, or why not (`invalid_model`: a model or effort the host does not list). */
export type HostStartOutcome = { started: true } | { started: false; reason: 'unavailable' | 'invalid_model' | 'failed'; message: string };

/** The host apps' names. */
export const HOST_TITLES: Record<SessionHost, string> = { paseo: 'Paseo', orca: 'Orca' };

/** How long listing a host's agents may take, ms. */
const LIST_TIMEOUT_MS = 10_000;
/** How long listing an agent's models may take, ms: a host may start the agent to ask it, the first time. */
const MODELS_TIMEOUT_MS = 45_000;
/** How long a start may take, ms. */
const START_TIMEOUT_MS = 60_000;
/** The most models kept of one agent. */
const MODELS_MAX = 200;
/** An agent id, a model id, an effort id: what the hosts print, never one that could read as an option. */
const HOST_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@+[\]-]{0,199}$/;

/** `host:<host>:<agent>`: the host and the agent, or `null`. */
export function hostStarterOf(id: string): { host: SessionHost; agent: string } | null {
  if (!id.startsWith(HOST_STARTER_PREFIX)) return null;
  const rest = id.slice(HOST_STARTER_PREFIX.length);
  const at = rest.indexOf(':');
  if (at < 0) return null;
  const host = rest.slice(0, at) as SessionHost;
  const agent = rest.slice(at + 1);
  return (SESSION_HOSTS as readonly string[]).includes(host) && HOST_ID.test(agent) ? { host, agent } : null;
}

/** The env variable that says where a host's command line is, or `off`. */
const HOST_ENV: Record<SessionHost, string> = { paseo: 'OPEN_ARTIFACTS_PASEO', orca: 'OPEN_ARTIFACTS_ORCA' };

/** GNOME's screen reader, which Linux desktops install as `orca`: never Orca's command line. */
const SCREEN_READER = ['/usr/bin/orca', '/bin/orca'];

/**
 * Where a host's command line is: its env variable ({@link HOST_ENV}; `off`, `0` or empty: not used), else the first
 * of `PATH` and the places the app installs it that exists, else `null`.
 *
 * Orca on Linux: its command line is `orca-ide` (`/usr/bin` from the .deb and .rpm, `~/.local/bin` from the AppImage,
 * `/opt/orca-server/bin` from the server-only tarball), so that comes first. Then `orca` (a packaged `orca serve`
 * writes one into `~/.local/bin`; Orca's terminals have one on `PATH`), but never `/usr/bin/orca`: GNOME's screen
 * reader.
 */
export function hostProgram(
  host: SessionHost,
  { env = process.env, platform = process.platform, home = appHome(), exists = existsSync }: { env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; home?: string; exists?: (path: string) => boolean } = {},
): string | null {
  const set = env[HOST_ENV[host]];
  if (set !== undefined) {
    const value = set.trim();
    return !value || /^(off|0|false|no)$/i.test(value) ? null : value;
  }
  const { delimiter, join } = platform === 'win32' ? win32 : posix;
  const dirs = String(env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean);
  if (platform === 'linux' && host === 'orca') {
    const places = [
      ...dirs.map((dir) => join(dir, 'orca-ide')),
      join(home, '.local', 'bin', 'orca-ide'),
      '/usr/bin/orca-ide',
      '/opt/orca-server/bin/orca-ide',
      ...dirs.map((dir) => join(dir, 'orca')),
      join(home, '.local', 'bin', 'orca'),
      '/usr/local/bin/orca',
    ];
    return places.find((path) => !SCREEN_READER.includes(path) && exists(path)) ?? null;
  }
  const name = platform === 'win32' ? `${host}.exe` : host;
  const app = HOST_TITLES[host];
  const places: string[] = [];
  for (const dir of dirs) places.push(join(dir, name));
  if (platform === 'darwin') places.push(`/Applications/${app}.app/Contents/Resources/bin/${host}`, join(home, 'Applications', `${app}.app`, 'Contents', 'Resources', 'bin', host));
  if (platform === 'win32') {
    if (env.LOCALAPPDATA) places.push(join(env.LOCALAPPDATA, 'Programs', app, 'resources', 'bin', name));
  } else places.push(join(home, '.local', 'bin', host), `/usr/local/bin/${host}`);
  return places.find((path) => exists(path)) ?? null;
}

/** Runs a command line without a shell, each value one argument. */
export const defaultRun: HostRun = (command, args, { cwd, env, timeoutMs }) =>
  new Promise((done) => {
    execFile(command, args, { ...(cwd ? { cwd } : {}), ...(env ? { env } : {}), timeout: timeoutMs, windowsHide: true, shell: false, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      const out = String(stdout ?? '');
      if (!error) return done({ ok: true, stdout: out });
      done({ ok: false, stdout: out, stderr: String(stderr ?? ''), message: (error as Error).message });
    });
  });

/** The JSON a run printed (the last JSON document in it), or `undefined`. */
function jsonOf(text: string): unknown {
  const trimmed = text.trim();
  for (const at of [0, trimmed.indexOf('{'), trimmed.indexOf('[')]) {
    if (at < 0) continue;
    try {
      return JSON.parse(trimmed.slice(at));
    } catch {
      // not JSON from there
    }
  }
  return undefined;
}

const record = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const capital = (id: string): string => (id ? id[0]!.toUpperCase() + id.slice(1) : id);

/** An Orca envelope (`{ok, result}` or `{ok: false, error: {code, message, data}}`) from a run's output, or `null`. */
export function envelopeOf(run: HostRunResult): { ok: boolean; result: Record<string, unknown> | null; code: string; message: string; data: Record<string, unknown> | null } | null {
  for (const out of run.ok ? [run.stdout] : [run.stdout, run.stderr]) {
    const value = record(jsonOf(out));
    if (!value || typeof value.ok !== 'boolean') continue;
    const error = record(value.error);
    return { ok: value.ok, result: record(value.result), code: text(error?.code), message: text(error?.message), data: record(error?.data) };
  }
  return null;
}

/** Why a run failed, in a line. */
export function failure(run: HostRunResult): string {
  if (run.ok) return '';
  const said = (run.stderr || run.stdout).trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' ');
  return (said || run.message).slice(0, 300);
}

/** Paseo's providers (`provider ls --json`): the enabled ones that are available; and whether any is still loading. */
export function paseoAgents(value: unknown): { agents: Array<{ agent: string; name: string }>; loading: boolean } {
  const agents: Array<{ agent: string; name: string }> = [];
  let loading = false;
  for (const item of Array.isArray(value) ? value : []) {
    const p = record(item);
    const agent = text(p?.provider);
    if (!p || !HOST_ID.test(agent)) continue;
    const enabled = p.enabled === true || /^enabled$/i.test(text(p.enabled));
    if (!enabled) continue;
    const status = text(p.status).toLowerCase();
    if (status === 'loading') loading = true;
    if (status === 'available') agents.push({ agent, name: text(p.label) || agent });
  }
  return { agents, loading };
}

/** Paseo's models of a provider (`provider models <p> --json`), with their thinking options as efforts. */
export function paseoModels(value: unknown): SessionModelsResult {
  const models: SessionModelChoice[] = [];
  for (const item of Array.isArray(value) ? value : []) {
    const m = record(item);
    const id = text(m?.id);
    if (!m || !HOST_ID.test(id) || models.some((had) => had.id === id)) continue;
    const efforts = (Array.isArray(m.thinkingOptionIds) ? m.thinkingOptionIds : []).map(text).filter((e) => HOST_ID.test(e));
    const defaultEffort = text(m.defaultThinkingOptionId);
    models.push({
      id,
      label: (text(m.model) || id).slice(0, 120),
      ...(efforts.length ? { efforts: efforts.map((e) => ({ id: e, label: capital(e) })) } : {}),
      ...(efforts.includes(defaultEffort) ? { defaultEffort } : {}),
    });
    if (models.length >= MODELS_MAX) break;
  }
  return { models };
}

/** Orca's agents (`agent installed --json`'s `result`). */
export function orcaAgents(result: Record<string, unknown> | null): Array<{ agent: string; name: string }> {
  const agents: Array<{ agent: string; name: string }> = [];
  for (const item of Array.isArray(result?.agents) ? result.agents : []) {
    const a = record(item);
    const agent = text(a?.id);
    if (a && HOST_ID.test(agent) && !agents.some((had) => had.agent === agent)) agents.push({ agent, name: text(a.name) || agent });
  }
  return agents;
}

/** Orca's models of an agent (`agent models --json`'s `result`, or its error's `data`), with their efforts. */
export function orcaModels(result: Record<string, unknown> | null): SessionModelsResult {
  const models: SessionModelChoice[] = [];
  let fallback: { model: string; effort?: string } | undefined;
  for (const item of Array.isArray(result?.models) ? result.models : []) {
    const m = record(item);
    const id = text(m?.id);
    if (!m || !HOST_ID.test(id) || models.some((had) => had.id === id)) continue;
    const efforts = (Array.isArray(m.efforts) ? m.efforts : [])
      .map((e) => ({ id: text(record(e)?.value) || text(record(e)?.id), label: text(record(e)?.label) }))
      .filter((e) => HOST_ID.test(e.id));
    const defaultEffort = text(m.defaultEffort);
    const has = efforts.some((e) => e.id === defaultEffort);
    models.push({
      id,
      label: (text(m.label) || id).slice(0, 120),
      ...(efforts.length ? { efforts: efforts.map((e) => ({ id: e.id, label: e.label || capital(e.id) })) } : {}),
      ...(has ? { defaultEffort } : {}),
    });
    if (m.isDefault === true && !fallback) fallback = { model: id, ...(has ? { effort: defaultEffort } : {}) };
    if (models.length >= MODELS_MAX) break;
  }
  return { models, ...(fallback ? { default: fallback } : {}) };
}

/** A kept answer: when it was read, for how long it holds, and from which command line. */
interface Kept<T> {
  value: T;
  at: number;
  ttl: number;
  program: string | null;
}

/**
 * The agents of the hosts on this computer that the daemon can start a session of, their models, and starting one.
 * What a host said is kept {@link HOST_STARTERS_TTL_MS}; one read at a time per host and per agent.
 */
export class HostStarters {
  readonly #run: HostRun;
  readonly #program: (host: SessionHost) => string | null;
  readonly #now: () => number;
  readonly #log: (line: string) => void;
  readonly #agents = new Map<SessionHost, Kept<HostAgent[]>>();
  readonly #listing = new Map<SessionHost, Promise<HostAgent[]>>();
  readonly #models = new Map<string, Kept<SessionModelsResult>>();
  readonly #reading = new Map<string, Promise<SessionModelsResult>>();

  constructor(options: HostStartersOptions = {}) {
    this.#run = options.run ?? defaultRun;
    this.#program = options.program ?? ((host) => hostProgram(host));
    this.#now = options.now ?? Date.now;
    this.#log = options.log ?? (() => {});
  }

  /**
   * The hosts' agents, as `GET harnesses` lists them (`starters`): what is kept, after waiting up to `waitMs` for a
   * host that has none kept or whose list is old. A list read meanwhile is kept for the next ask.
   */
  async starters(waitMs = HOST_STARTERS_WAIT_MS): Promise<SessionStarterInfo[]> {
    const lists = await Promise.all(
      SESSION_HOSTS.map(async (host) => {
        const kept = this.#agents.get(host);
        if (this.#fresh(host, kept)) return kept!.value;
        const reading = this.#list(host);
        if (waitMs <= 0) return kept?.value ?? [];
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<HostAgent[]>((done) => {
          timer = setTimeout(() => done(kept?.value ?? []), waitMs);
          timer.unref?.();
        });
        try {
          return await Promise.race([reading, late]);
        } finally {
          clearTimeout(timer);
        }
      }),
    );
    return lists.flat().map((a) => ({ id: `${HOST_STARTER_PREFIX}${a.host}:${a.agent}`, harness: `${a.host}:${a.agent}`, title: `${HOST_TITLES[a.host]} · ${a.name}`, models: true }));
  }

  /** Whether a kept answer still holds: not old, and from the command line that is there now. */
  #fresh(host: SessionHost, kept: Kept<unknown> | undefined): boolean {
    return !!kept && this.#now() - kept.at < kept.ttl && kept.program === this.#program(host);
  }

  /** Reads a host's agents (one read at a time) and keeps them. */
  #list(host: SessionHost): Promise<HostAgent[]> {
    const running = this.#listing.get(host);
    if (running) return running;
    const program = this.#program(host);
    const reading = this.#read(host)
      .catch((error: unknown) => {
        this.#log(`starters: ${host} did not list its agents: ${(error as Error).message}`);
        return { agents: [] as HostAgent[], ttl: HOST_STARTERS_TTL_MS };
      })
      .then(({ agents, ttl }) => {
        this.#agents.set(host, { value: agents, at: this.#now(), ttl, program });
        return agents;
      })
      .finally(() => this.#listing.delete(host));
    this.#listing.set(host, reading);
    return reading;
  }

  async #read(host: SessionHost): Promise<{ agents: HostAgent[]; ttl: number }> {
    const program = this.#program(host);
    if (!program) return { agents: [], ttl: HOST_STARTERS_TTL_MS };
    if (host === 'paseo') {
      // Only while its daemon runs: listing never starts one.
      const status = await this.#run(program, ['daemon', 'status', '--json'], { timeoutMs: LIST_TIMEOUT_MS });
      if (!status.ok || text(record(jsonOf(status.stdout))?.localDaemon) !== 'running') return { agents: [], ttl: HOST_STARTERS_TTL_MS };
      const listed = await this.#run(program, ['provider', 'ls', '--json'], { timeoutMs: LIST_TIMEOUT_MS });
      if (!listed.ok) throw new Error(failure(listed));
      const { agents, loading } = paseoAgents(jsonOf(listed.stdout));
      // A provider still checking itself shows on a later ask, soon.
      return { agents: agents.map((a) => ({ host, ...a })), ttl: loading ? 5_000 : HOST_STARTERS_TTL_MS };
    }
    const listed = await this.#run(program, ['agent', 'installed', '--json'], { timeoutMs: LIST_TIMEOUT_MS });
    const envelope = envelopeOf(listed);
    // Orca not running is no error: its agents are not offered.
    if (!envelope?.ok) return { agents: [], ttl: HOST_STARTERS_TTL_MS };
    return { agents: orcaAgents(envelope.result).map((a) => ({ host, ...a })), ttl: HOST_STARTERS_TTL_MS };
  }

  /** Whether `host:<host>:<agent>` is an agent a host listed last time it was asked (or lists now). */
  async offered(id: string): Promise<boolean> {
    const of = hostStarterOf(id);
    if (!of) return false;
    const kept = this.#agents.get(of.host);
    const agents = this.#fresh(of.host, kept) ? kept!.value : await this.#list(of.host);
    return agents.some((a) => a.agent === of.agent);
  }

  /** The name the person knows an agent of a host by (`Paseo · Claude`), from what the host listed. */
  titleOf(id: string): string {
    const of = hostStarterOf(id);
    if (!of) return id;
    const name = this.#agents.get(of.host)?.value.find((a) => a.agent === of.agent)?.name ?? of.agent;
    return `${HOST_TITLES[of.host]} · ${name}`;
  }

  /** The models an agent of a host lists (`harnesses.models`); none when it lists none or cannot be asked. */
  async models(id: string): Promise<SessionModelsResult> {
    const of = hostStarterOf(id);
    if (!of) return { models: [] };
    const kept = this.#models.get(id);
    if (this.#fresh(of.host, kept)) return kept!.value;
    const running = this.#reading.get(id);
    if (running) return running;
    const program = this.#program(of.host);
    const reading = this.#readModels(of.host, of.agent)
      .catch((error: unknown) => {
        this.#log(`starters: ${of.host} did not list the models of ${of.agent}: ${(error as Error).message}`);
        return null;
      })
      .then((answer) => {
        // An answer with models is kept; none is asked again next time (the person may sign in meanwhile).
        if (answer?.models.length) this.#models.set(id, { value: answer, at: this.#now(), ttl: HOST_STARTERS_TTL_MS, program });
        return answer ?? { models: [] };
      })
      .finally(() => this.#reading.delete(id));
    this.#reading.set(id, reading);
    return reading;
  }

  async #readModels(host: SessionHost, agent: string): Promise<SessionModelsResult> {
    const program = this.#program(host);
    if (!program) return { models: [] };
    if (host === 'paseo') {
      const listed = await this.#run(program, ['provider', 'models', '--json', '--', agent], { timeoutMs: MODELS_TIMEOUT_MS });
      if (!listed.ok) throw new Error(failure(listed));
      return paseoModels(jsonOf(listed.stdout));
    }
    const listed = await this.#run(program, ['agent', 'models', `--agent=${agent}`, '--json'], { timeoutMs: MODELS_TIMEOUT_MS });
    const envelope = envelopeOf(listed);
    if (!envelope) throw new Error(failure(listed) || 'it printed nothing to read');
    // An agent that takes no model at launch lists none; one whose own check failed may still list the ones it knows.
    if (envelope.ok) return orcaModels(envelope.result);
    if (envelope.code !== 'capability_unsupported') this.#log(`starters: orca agent models --agent ${agent}: ${envelope.code} ${envelope.message}`);
    return orcaModels(envelope.data);
  }

  /**
   * Starts a session of an agent of a host in `cwd`, with what the person said and the artifact's take-over prompt
   * (`text`). `model` and `effort`: ones the agent lists; checked against its list when one is kept.
   */
  async start(id: string, request: { text: string; cwd: string; title: string; model?: string; effort?: string }): Promise<HostStartOutcome> {
    const of = hostStarterOf(id);
    const program = of ? this.#program(of.host) : null;
    if (!of || !program) return { started: false, reason: 'unavailable', message: 'its command line was not found on this computer' };
    const { model, effort } = request;
    for (const value of [model, effort]) {
      if (value !== undefined && !HOST_ID.test(value)) return { started: false, reason: 'invalid_model', message: `${JSON.stringify(value)} is not a model or effort it lists` };
    }
    const kept = this.#fresh(of.host, this.#models.get(id)) ? this.#models.get(id)?.value : undefined;
    const listed = model && kept?.models.length ? kept.models.find((m) => m.id === model) : undefined;
    if (model && kept?.models.length && !listed) return { started: false, reason: 'invalid_model', message: `${model} is not a model it lists` };
    if (effort && listed && !(listed.efforts ?? []).some((e) => e.id === effort)) return { started: false, reason: 'invalid_model', message: `${effort} is not an effort ${model} offers` };
    if (of.host === 'paseo') {
      // `--name=value`: a value that starts with a dash is still that value; the message is after `--`.
      const args = ['run', '--no-wait', '--json', `--provider=${of.agent}`, ...(model ? [`--model=${model}`] : []), ...(effort ? [`--thinking=${effort}`] : []), `--cwd=${request.cwd}`, `--title=${request.title.slice(0, 200)}`, '--', request.text];
      const ran = await this.#run(program, args, { cwd: request.cwd, timeoutMs: START_TIMEOUT_MS });
      if (!ran.ok) return { started: false, reason: 'failed', message: failure(ran) };
      const agent = text(record(jsonOf(ran.stdout))?.agentId);
      this.#log(`starters: paseo started ${of.agent}${agent ? ` (agent ${agent})` : ''}`);
      return { started: true };
    }
    // `--name=value`: Orca reads a value that starts with `--` as the next flag otherwise.
    const args = ['agent', 'launch', `--agent=${of.agent}`, ...(model ? [`--model=${model}`] : []), ...(model && effort ? [`--effort=${effort}`] : []), `--prompt=${request.text}`, '--json'];
    let ran = envelopeOf(await this.#run(program, args, { cwd: request.cwd, timeoutMs: START_TIMEOUT_MS }));
    // No Orca workspace has the folder: it becomes one, a folder workspace, and the agent starts there.
    if (ran && !ran.ok && ran.code === 'selector_not_found') {
      const added = envelopeOf(await this.#run(program, ['repo', 'add', `--path=${request.cwd}`, '--kind=folder', '--json'], { cwd: request.cwd, timeoutMs: LIST_TIMEOUT_MS }));
      if (!added?.ok) return { started: false, reason: 'failed', message: `no Orca workspace has ${request.cwd}, and adding it failed: ${added?.message || 'no answer'}` };
      this.#log(`starters: added ${request.cwd} to Orca as a folder workspace`);
      ran = envelopeOf(await this.#run(program, args, { cwd: request.cwd, timeoutMs: START_TIMEOUT_MS }));
    }
    if (!ran) return { started: false, reason: 'failed', message: 'it printed nothing to read' };
    if (!ran.ok) return { started: false, reason: ran.code === 'runtime_unavailable' ? 'unavailable' : 'failed', message: ran.message || ran.code };
    this.#log(`starters: orca started ${of.agent}`);
    return { started: true };
  }
}
