/**
 * The Orca plugin's worker: the Open Artifacts adapter for the agents that run in Orca's terminals.
 *
 * - **Sessions.** It lists Orca's workspaces and their agents (`workspace.list`, `agents.list`) and follows
 *   `agent.status.changed`, and attaches each agent's session to the daemon under the agent's own harness
 *   (`agents.mjs`), with its status: `running` while the agent works, `idle` otherwise. A session that leaves Orca is
 *   detached. One `createHarness` connection per harness name: the daemon knows a session by `<harness>:<session>`.
 * - **Wakes.** A message from a page for one of these sessions comes to `wake`, which answers `held`: the daemon keeps
 *   the message in the session's inbox and runs no nudge, and the worker starts the agent's turn itself, by typing
 *   one fixed line into its terminal, once the message has landed and only while the agent is `done` (idle). Never
 *   while it is `blocked` or `waiting`: the line could answer a permission prompt. The message itself is never
 *   typed: the agent's hooks hand it over at the start of the turn (an `orca` agent, which has no hooks, is told the
 *   tool call that reads it). Claude Code's own plugin wakes its idle sessions already, so its sessions get no line.
 * - **Pages.** `host.open` shows the page in Orca's browser, through Orca's command line (`cli.mjs`).
 * - **The panel and the status bar.** `oa.*` requests for the panel; the `waiting` status bar item shows while a
 *   message waits on an agent that needs the person, or has waited long.
 *
 * Everything outside is passed in (`deps`), so the tests run it against a fake daemon and a fake Orca.
 */

import { HOOKED, NUDGED, OTHER_HARNESS, WOKEN_ELSEWHERE, harnessOf, isLocalWorkspace, sessionStatus, toolLine, wakeLine, workspaceHost, DEFAULT_AGENTS, DEFAULT_WAKE_LINE } from './agents.mjs';
import { openTab } from './cli.mjs';

/** The settings when the person has not changed them (`contributes.settings` gives the same defaults). */
export const DEFAULT_SETTINGS = Object.freeze({
  openInOrca: true,
  wakeIdleAgents: true,
  wakeLine: DEFAULT_WAKE_LINE,
  agents: DEFAULT_AGENTS,
  otherAgents: false,
  cliPath: '',
});

/** Timings, ms; tests shorten them. */
export const TIMING = Object.freeze({
  /** How often the whole agent list is read again. */
  syncMs: 60_000,
  /** How long to wait for the daemon's `wake/state` saying a held message is in the inbox. */
  landMs: 2_000,
  /** How long an agent that just went idle is left, so its Stop hook can take what waits first. */
  settleMs: 1_500,
  /** A message waiting this long gets a notification, and the status bar item. */
  overdueMs: 5 * 60_000,
  /** How often waiting messages are checked. */
  tickMs: 30_000,
  /** How long settings are read once for. */
  settingsMs: 5_000,
  /** How long a workspace's agents are listed again after an event. */
  refreshMs: 300,
  /** How long the panel's `oa.changed` waits for more changes. */
  changedMs: 500,
});

/** A message held for an agent is dropped from the count after this long (it still waits in the daemon's inbox). */
const FORGET_MS = 24 * 60 * 60_000;

/** The id of the status bar item (`contributes.statusBarItems`). */
const STATUS_ITEM = 'waiting';

const keyOf = (harness, session) => `${harness}:${session}`;

/** Whether `path` is `root` or inside it. */
function under(path, root) {
  if (typeof path !== 'string' || typeof root !== 'string' || !path || !root) return false;
  const norm = (p) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const a = norm(path);
  const b = norm(root);
  const fold = /^[a-z]:\//i.test(b);
  const [x, y] = fold ? [a.toLowerCase(), b.toLowerCase()] : [a, b];
  return x === y || x.startsWith(`${y}/`);
}

const message = (error) => String(error?.message ?? error ?? 'unknown error');

/**
 * One worker. `deps`: `createHarness`, `readDaemon`, `ensureDaemon`, `api` (the kit's), `runCli(args)` or `null`
 * (Orca's command line, found), `home` (an Open Artifacts home, tests), `timing`, `timers`
 * (`setTimeout`/`clearTimeout`/`setInterval`/`clearInterval`), `now`, `reconnect`.
 */
export function createWorker(orca, deps) {
  const timing = { ...TIMING, ...deps.timing };
  const timers = deps.timers ?? globalThis;
  const now = deps.now ?? Date.now;
  const home = deps.home;
  const log = (line) => {
    try {
      orca.log(`open-artifacts: ${line}`);
    } catch {
      // logging must not break anything
    }
  };

  let stopped = false;
  /** Sessions in Orca's terminals, by `<harness>:<session>`. */
  const entries = new Map();
  /** Orca's `paneKey` of a terminal (from `agent.status.changed`): an `orca` agent's session. */
  const paneKeys = new Map();
  /** Orca's workspaces, by id (`workspace.list`). */
  let workspaces = new Map();
  /** One daemon connection per harness name. */
  const connections = new Map();
  /** The connection whose events the worker follows (one is enough: every connection gets the same events). */
  let listening = null;
  /** Messages held for an agent, by artifact id. */
  const pending = new Map();
  let settingsRead = { at: -Infinity, value: { ...DEFAULT_SETTINGS } };
  let daemonError = null;
  let statusShown = null;
  const owned = new Set();
  const refreshes = new Map();
  let changedTimer = null;

  const later = (fn, ms) => {
    const timer = timers.setTimeout(() => {
      owned.delete(timer);
      if (!stopped) fn();
    }, ms);
    owned.add(timer);
    return timer;
  };
  const cancel = (timer) => {
    if (!timer) return;
    owned.delete(timer);
    timers.clearTimeout(timer);
  };

  const call = (method, params) => orca.host.call(method, params);

  // ---- settings ----

  async function settings({ fresh = false } = {}) {
    if (!fresh && now() - settingsRead.at < timing.settingsMs) return settingsRead.value;
    let given = {};
    try {
      const answer = await call('settings.get', {});
      given = answer?.settings && typeof answer.settings === 'object' ? answer.settings : {};
    } catch (error) {
      log(`settings.get: ${message(error)}`);
    }
    const value = { ...DEFAULT_SETTINGS };
    for (const key of Object.keys(DEFAULT_SETTINGS)) if (typeof given[key] === typeof DEFAULT_SETTINGS[key]) value[key] = given[key];
    settingsRead = { at: now(), value };
    return value;
  }

  // ---- daemon connections ----

  function connection(name) {
    let slot = connections.get(name);
    if (slot) return slot;
    slot = { name, harness: null };
    connections.set(name, slot);
    void Promise.resolve()
      .then(() =>
        deps.createHarness({
          harness: name,
          wake: (params) => wake(name, params),
          ...(deps.runCli ? { open: (request) => open(name, request) } : {}),
          autoStart: true,
          ...(home ? { home } : {}),
          ...(deps.reconnect ? { reconnect: deps.reconnect } : {}),
          log: (line) => log(`[${name}] ${line}`),
        }),
      )
      .then(
        (made) => {
          if (stopped || connections.get(name) !== slot) {
            made.close();
            return;
          }
          slot.harness = made;
          daemonError = null;
          made.on('state', () => void postStatus());
          if (!listening) follow(slot);
          for (const entry of entries.values()) if (entry.harness === name) void attach(entry);
          log(`connected as ${name}`);
          void postStatus();
        },
        (error) => {
          // No runtime, or the daemon would not start: the next sync tries again.
          if (connections.get(name) === slot) connections.delete(name);
          daemonError = message(error);
          log(`could not connect as ${name}: ${daemonError}`);
          void postStatus();
        },
      );
    return slot;
  }

  /** Follows one connection's events: held messages landing or taken, artifacts changing. */
  function follow(slot) {
    listening = slot;
    slot.harness.on('event', (event) => onDaemonEvent(event));
    slot.harness.on('artifact', () => changed());
  }

  const featuresOf = (name) => connections.get(name)?.harness?.features ?? [];

  async function attach(entry) {
    // A new connection attaches all current entries once it is ready.
    const made = connection(entry.harness).harness;
    if (!made || entries.get(entry.key) !== entry) return;
    const status = sessionStatus(entry.state);
    try {
      const { inbox } = await made.attach({
        session: entry.session,
        workspace: entry.workspace,
        ...(entry.title ? { title: entry.title } : {}),
        status,
      });
      if (entries.get(entry.key) !== entry) return;
      entry.attached = true;
      if (status !== sessionStatus(entry.state)) restate(entry);
      // What waited went to `wake` on the way; what it did not take went back to the inbox, so nothing is lost here.
      if (inbox.length) log(`${inbox.length} message(s) for ${entry.key} stay in its inbox`);
    } catch (error) {
      // Not connected: the kit attaches it again once it is.
      log(`attach ${entry.key}: ${message(error)}`);
    }
  }

  function detach(entry) {
    const made = connections.get(entry.harness)?.harness;
    if (made) void made.detach(entry.session).catch(() => undefined);
  }

  function restate(entry) {
    const made = connections.get(entry.harness)?.harness;
    if (made && entry.attached) void made.status(entry.session, sessionStatus(entry.state)).catch(() => undefined);
  }

  // ---- Orca's agents ----

  /** Adds or updates one session; answers its entry. */
  function upsert(fields, seen) {
    const key = keyOf(fields.harness, fields.session);
    seen?.add(key);
    const entry = entries.get(key);
    if (!entry) {
      const made = { key, typedAt: 0, attached: false, ...fields };
      entries.set(key, made);
      void attach(made);
      return made;
    }
    const was = entry.state;
    Object.assign(entry, fields);
    moved(entry, was);
    return entry;
  }

  /** The entry's state moved from `was`. */
  function moved(entry, was) {
    if (sessionStatus(was) !== sessionStatus(entry.state)) restate(entry);
    if (entry.state === 'done' && was !== 'done') later(() => void typeFor(entry), timing.settleMs);
    if (entry.state !== was) void showStatus();
  }

  function drop(entry) {
    entries.delete(entry.key);
    detach(entry);
    // Its messages wait in the daemon's inbox for the session's next start; nothing here can start it now.
    for (const [id, item] of pending) if (item.key === entry.key) forget(id);
  }

  /** The agents of one workspace, as entries; `seen` collects their keys. */
  async function listWorkspace(row, values, seen) {
    let agents = [];
    try {
      agents = (await call('agents.list', { workspaceId: row.id }))?.agents ?? [];
    } catch (error) {
      log(`agents.list ${row.id}: ${message(error)}`);
      return false;
    }
    for (const agent of agents) {
      const harness = harnessOf(agent?.agent, values);
      if (!harness) continue;
      const terminalId = typeof agent.terminalId === 'string' ? agent.terminalId : null;
      const session = harness === OTHER_HARNESS ? (terminalId ? paneKeys.get(terminalId) : null) : agent.sessionId;
      if (typeof session !== 'string' || !session) continue;
      upsert(
        {
          harness,
          session,
          agent: agent.agent,
          workspace: row.path,
          workspaceId: row.id,
          terminalId,
          title: typeof agent.title === 'string' ? agent.title : null,
          state: agent.state,
        },
        seen,
      );
    }
    return true;
  }

  /** Reads every local workspace's agents again: attaches the new sessions, detaches the gone ones. */
  async function sync() {
    if (stopped) return;
    const values = await settings({ fresh: true });
    let rows;
    try {
      rows = (await call('workspace.list', { includeStatus: true }))?.workspaces ?? [];
    } catch (error) {
      log(`workspace.list: ${message(error)}`);
      return;
    }
    workspaces = new Map(rows.map((row) => [row.id, row]));
    const seen = new Set();
    const failed = new Set();
    for (const row of rows) {
      if (!isLocalWorkspace(row)) continue;
      // A workspace with no terminal has no agent to list.
      if (row.status && row.status.terminalCount === 0) continue;
      if (!(await listWorkspace(row, values, seen))) failed.add(row.id);
    }
    if (stopped) return;
    for (const entry of [...entries.values()]) if (!seen.has(entry.key) && !failed.has(entry.workspaceId)) drop(entry);
    void showStatus();
  }

  /** Lists one workspace's agents again, soon (events come in bursts). */
  function refreshSoon(workspaceId) {
    if (typeof workspaceId !== 'string' || !workspaceId || refreshes.has(workspaceId)) return;
    refreshes.set(
      workspaceId,
      later(async () => {
        refreshes.delete(workspaceId);
        const row = workspaces.get(workspaceId);
        if (!row) {
          await sync();
          return;
        }
        if (!isLocalWorkspace(row)) return;
        const seen = new Set();
        if (!(await listWorkspace(row, await settings(), seen))) return;
        for (const entry of [...entries.values()]) if (entry.workspaceId === workspaceId && !seen.has(entry.key)) drop(entry);
        void showStatus();
      }, timing.refreshMs),
    );
  }

  function onAgentStatus(event) {
    if (!event || typeof event !== 'object') return;
    const { terminalId, paneKey, state } = event;
    if (typeof terminalId === 'string' && typeof paneKey === 'string') paneKeys.set(terminalId, paneKey);
    let entry = null;
    for (const candidate of entries.values()) {
      if ((terminalId && candidate.terminalId === terminalId) || (paneKey && candidate.harness === OTHER_HARNESS && candidate.session === paneKey)) {
        entry = candidate;
        break;
      }
    }
    // The same session still: take the state as it is. Anything else (a new pane, a new session id in the same
    // terminal) is read from `agents.list`, which also says what kind of agent it is.
    if (entry && (entry.harness === OTHER_HARNESS || !event.sessionId || event.sessionId === entry.session)) {
      const was = entry.state;
      if (typeof state === 'string') entry.state = state;
      if (typeof event.title === 'string' && event.title) entry.title = event.title;
      moved(entry, was);
      return;
    }
    refreshSoon(event.workspaceListId ?? event.workspaceId);
  }

  function onWorkspaceRemoved(event) {
    const ids = new Set([event?.workspaceId, event?.workspaceListId].filter(Boolean));
    for (const entry of [...entries.values()]) if (ids.has(entry.workspaceId) || (event?.path && entry.workspace === event.path)) drop(entry);
    for (const id of ids) workspaces.delete(id);
    void showStatus();
  }

  // ---- wakes ----

  /**
   * `wake.deliver` (and each message an attach hands over). `held` for a session in an Orca terminal: the daemon keeps
   * the message, the worker starts the turn. `failed` for anything else, or with waking turned off: the daemon then
   * does what it does without this plugin (keeps it, runs the profile's nudge).
   */
  async function wake(name, params) {
    const values = await settings();
    const entry = params?.session ? entries.get(keyOf(name, params.session)) : null;
    if (!entry || !entry.terminalId || !values.wakeIdleAgents) return 'failed';
    const id = String(params.artifactId ?? '');
    if (!id) return 'failed';
    // A daemon that cannot take `held` is told `failed` (the kit does that) and runs the profile's nudge itself.
    const held = featuresOf(name).includes('wake.held');
    const previous = pending.get(id);
    if (previous) cancel(previous.timer);
    const item = { id, key: entry.key, since: now(), landed: false, nudged: !held && NUDGED.has(name), notified: false, timer: null };
    item.timer = later(() => land(item), timing.landMs);
    pending.set(id, item);
    waitingChanged();
    return 'held';
  }

  /** The held message is in the inbox now (`wake/state`, or the wait ran out): the turn may start. */
  function land(item) {
    if (pending.get(item.id) !== item || item.landed) return;
    cancel(item.timer);
    item.timer = null;
    item.landed = true;
    void typeFor(entries.get(item.key));
  }

  function forget(id) {
    const item = pending.get(id);
    if (!item) return;
    cancel(item.timer);
    pending.delete(id);
    waitingChanged();
  }

  function onDaemonEvent(event) {
    if (!event || event.type !== 'wake/state' || typeof event.artifactId !== 'string') return;
    const item = pending.get(event.artifactId);
    if (!item) return;
    if (event.via === 'inbox') land(item);
    // The owner session took its inbox (a hook, a tool call, a wait): nothing waits anymore.
    else if (event.via === 'taken' || event.via === 'live') forget(item.id);
  }

  /**
   * Types the line into the entry's terminal when a message waits for it and its agent is idle. `manual`: the person
   * asked (the panel, the command), so the line goes even where the worker would leave it, but never to an agent
   * that is not `done`.
   */
  async function typeFor(entry, { manual = false } = {}) {
    if (stopped || !entry || entries.get(entry.key) !== entry || !entry.terminalId) return false;
    if (entry.state !== 'done') return false;
    const values = await settings();
    if (!manual && (!values.wakeIdleAgents || WOKEN_ELSEWHERE.has(entry.harness))) return false;
    const items = [...pending.values()].filter((item) => item.key === entry.key && (manual || (item.landed && !item.nudged && item.since > entry.typedAt)));
    if (!items.length) return false;
    const text = entry.harness === OTHER_HARNESS || !HOOKED.has(entry.harness) ? toolLine(items[0].id) : wakeLine(values.wakeLine);
    entry.typedAt = now();
    try {
      const answer = await call('terminal.sendText', { terminalId: entry.terminalId, text, enter: true });
      const accepted = answer?.accepted !== false;
      log(`${accepted ? 'typed the wake line for' : 'the terminal refused the wake line for'} ${entry.key}`);
      return accepted;
    } catch (error) {
      log(`terminal.sendText ${entry.key}: ${message(error)}`);
      return false;
    }
  }

  /** Messages waiting on an agent that needs the person, or for longer than `overdueMs`. */
  function stuck() {
    const list = [];
    for (const item of pending.values()) {
      const entry = entries.get(item.key);
      if (!entry) continue;
      if (entry.state === 'blocked' || entry.state === 'waiting' || now() - item.since >= timing.overdueMs) list.push({ item, entry });
    }
    return list;
  }

  /** Checks the waiting messages: forgets old ones, says once when one has waited long. */
  async function tick() {
    for (const item of [...pending.values()]) if (now() - item.since >= FORGET_MS) forget(item.id);
    for (const { item, entry } of stuck()) {
      if (item.notified || now() - item.since < timing.overdueMs) continue;
      item.notified = true;
      const minutes = Math.round((now() - item.since) / 60_000);
      const who = entry.title || entry.agent || 'an agent';
      try {
        await call('notifications.show', { title: 'Open Artifacts', body: `Messages from an artifact page have waited ${minutes} min for ${who}.` });
      } catch (error) {
        log(`notifications.show: ${message(error)}`);
      }
    }
    await showStatus();
  }

  // ---- status bar and panel ----

  async function showStatus() {
    const list = stuck();
    const next = list.length ? `${list.length}` : '';
    if (next === statusShown) return;
    statusShown = next;
    try {
      await call(
        'statusBar.update',
        list.length
          ? { id: STATUS_ITEM, visible: true, text: list.length === 1 ? '1 message waiting' : `${list.length} messages waiting`, tooltip: 'Open Artifacts: messages from artifact pages are waiting for an agent', tone: 'warning' }
          : { id: STATUS_ITEM, visible: false },
      );
    } catch (error) {
      log(`statusBar.update: ${message(error)}`);
    }
  }

  function post(event, payload) {
    try {
      orca.panels.post(event, payload);
    } catch {
      // no panel open
    }
  }

  function waitingChanged() {
    post('oa.waiting', { waiting: pending.size });
    void showStatus();
  }

  function changed() {
    if (changedTimer) return;
    changedTimer = later(() => {
      changedTimer = null;
      post('oa.changed', {});
    }, timing.changedMs);
  }

  async function postStatus() {
    post('oa.status', await status());
  }

  async function status() {
    const state = await deps.readDaemon(home).catch(() => null);
    return {
      daemon: state ? { url: state.url, version: state.version ?? null } : null,
      error: state ? null : daemonError,
      cli: !!deps.runCli,
      connected: [...connections.values()].filter((slot) => slot.harness?.connected).map((slot) => slot.name),
      sessions: entries.size,
      waiting: pending.size,
    };
  }

  /**
   * The workspace in front: its `workspace.list` row. One whose id Orca's list does not have, read again now and not
   * cut short, is on another computer: Orca lists this computer's workspaces only, and a paired Orca server's are not
   * among them (`workspace.readContext` gives the server's own id). Such a one comes back as `{ elsewhere: true }`, with
   * the name Orca shows. Only an older Orca, whose context gives no id, is matched by name and branch.
   */
  async function focusedWorkspace() {
    let context;
    try {
      context = await call('workspace.readContext', {});
    } catch {
      return null;
    }
    if (!context) return null;
    const id = typeof context.workspaceId === 'string' && context.workspaceId ? context.workspaceId : null;
    if (!id) return [...workspaces.values()].find((row) => row.name === context.displayName && (row.branch ?? '') === (context.branch ?? '')) ?? null;
    const known = workspaces.get(id);
    if (known) return known;
    // Made since the last read, or not on this computer: read the list again.
    let answer;
    try {
      answer = await call('workspace.list', {});
    } catch (error) {
      log(`workspace.list: ${message(error)}`);
      return null;
    }
    const rows = Array.isArray(answer?.workspaces) ? answer.workspaces : [];
    const row = rows.find((candidate) => candidate?.id === id);
    if (row) return row;
    // A list cut short says nothing about what it left out.
    if (answer?.truncated === true) return null;
    return { id, name: typeof context.displayName === 'string' && context.displayName ? context.displayName : null, path: null, elsewhere: true };
  }

  /**
   * The artifacts of a workspace (else of every workspace), newest first, for the panel. A workspace on another
   * computer (a paired Orca server, an SSH host, WSL) gets `remote` and no artifacts: its agents use the daemon there,
   * and this computer's would list its own.
   */
  async function list(input) {
    if (!workspaces.size) {
      try {
        await sync();
      } catch (error) {
        log(`sync: ${message(error)}`);
      }
    }
    const workspace = (input?.workspaceId && workspaces.get(input.workspaceId)) || (await focusedWorkspace());
    const state = await deps.readDaemon(home).catch(() => null);
    // Not in Orca's list of this computer's workspaces: on a paired Orca server, the one host Orca leaves out of it.
    const where = workspace?.elsewhere ? 'runtime' : workspaceHost(workspace);
    if (where && where !== 'local') return { daemon: !!state, workspace: { id: workspace.id, name: workspace.name, path: workspace.path }, remote: { kind: where }, artifacts: [] };
    if (!state) return { daemon: false, workspace: null, artifacts: [] };
    let artifacts = [];
    try {
      artifacts = (await deps.api(state, 'artifacts'))?.artifacts ?? [];
    } catch (error) {
      return { daemon: true, workspace: null, artifacts: [], error: message(error) };
    }
    const mine = artifacts.filter((artifact) => !artifact.trashedAt && (!workspace || under(artifact.root, workspace.path) || under(artifact.owner?.workspace, workspace.path)));
    mine.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return {
      daemon: true,
      workspace: workspace ? { id: workspace.id, name: workspace.name, path: workspace.path } : null,
      artifacts: mine.slice(0, 100).map((artifact) => {
        const owner = artifact.owner ?? null;
        const entry = owner?.session ? entries.get(keyOf(owner.harness, owner.session)) : null;
        const waiting = pending.has(artifact.id) ? 1 : 0;
        return {
          id: artifact.id,
          url: artifact.url,
          title: artifact.title,
          type: artifact.typeTitle || artifact.type,
          viewUrl: artifact.view_url,
          updatedAt: artifact.updatedAt,
          owner: owner ? { harness: owner.harnessTitle || owner.harness, status: owner.status ?? null, agent: entry?.title ?? null } : null,
          waiting,
          terminalId: entry?.terminalId ?? null,
          canNudge: !!(waiting && entry?.state === 'done'),
        };
      }),
    };
  }

  /** Opens an artifact from the panel: in Orca's browser, or answers its address for the system browser. */
  async function openFromPanel(input) {
    const id = String(input?.id ?? '');
    const state = await deps.readDaemon(home).catch(() => null);
    if (!state || !id) return { opened: false, reason: state ? 'invalid' : 'no-daemon' };
    let artifact;
    try {
      artifact = await deps.api(state, 'artifact', undefined, { query: { id } });
    } catch (error) {
      return { opened: false, reason: message(error) };
    }
    const viewUrl = artifact?.view_url;
    if (typeof viewUrl !== 'string' || !/^https?:\/\//.test(viewUrl)) return { opened: false, reason: 'not-found' };
    if (input?.where === 'system' || !deps.runCli) return { opened: false, viewUrl, reason: deps.runCli ? 'system' : 'no-cli' };
    const owner = artifact.owner?.session ? entries.get(keyOf(artifact.owner.harness, artifact.owner.session)) : null;
    const workspace = owner?.workspace ?? (await focusedWorkspace())?.path ?? null;
    return { opened: await openTab(deps.runCli, { url: viewUrl, workspace }), viewUrl };
  }

  /** `host.open`: shows the page in Orca's browser, in the asking session's workspace. */
  async function open(name, request) {
    const values = await settings();
    if (!values.openInOrca || !deps.runCli) return false;
    const entry = request?.session ? entries.get(keyOf(name, request.session)) : null;
    const url = request?.viewUrl;
    if (typeof url !== 'string' || !/^https?:\/\//.test(url)) return false;
    const shown = await openTab(deps.runCli, { url, workspace: entry?.workspace ?? null });
    log(`${shown ? 'opened' : 'could not open'} ${url} in Orca`);
    return shown;
  }

  /** Types the line for the agent in this terminal now (the person asked). */
  async function nudge(input) {
    const entry = [...entries.values()].find((candidate) => candidate.terminalId && candidate.terminalId === input?.terminalId);
    if (!entry) return { ok: false, reason: 'unknown' };
    if (entry.state !== 'done') return { ok: false, reason: entry.state };
    return { ok: await typeFor(entry, { manual: true }) };
  }

  /** Types the line for every idle agent a message waits for (the command). */
  async function nudgeWaiting() {
    let typed = 0;
    const keys = new Set([...pending.values()].map((item) => item.key));
    for (const key of keys) if (await typeFor(entries.get(key), { manual: true })) typed += 1;
    return { typed };
  }

  async function start() {
    try {
      await deps.ensureDaemon(home ? { home } : {});
    } catch (error) {
      daemonError = message(error);
      return status();
    }
    daemonError = null;
    await sync();
    return status();
  }

  // ---- life ----

  const disposers = [];
  let syncTimer = null;
  let tickTimer = null;

  return {
    /** Registers everything and starts the first sync; returns at once. */
    activate() {
      const on = (event, handler) => {
        try {
          disposers.push(orca.events.on(event, handler));
        } catch (error) {
          log(`events.on ${event}: ${message(error)}`);
        }
      };
      on('agent.status.changed', onAgentStatus);
      on('workspace.created', (event) => refreshSoon(event?.workspaceListId ?? event?.workspaceId));
      on('workspace.removed', onWorkspaceRemoved);
      disposers.push(orca.commands.register('nudgeWaiting', () => nudgeWaiting()));
      orca.panels.handle('oa.status', () => status());
      orca.panels.handle('oa.list', (input) => list(input));
      orca.panels.handle('oa.open', (input) => openFromPanel(input));
      orca.panels.handle('oa.nudge', (input) => nudge(input));
      orca.panels.handle('oa.start', () => start());
      syncTimer = timers.setInterval(() => void sync(), timing.syncMs);
      tickTimer = timers.setInterval(() => void tick(), timing.tickMs);
      void showStatus();
      void sync();
    },
    async deactivate() {
      stopped = true;
      for (const disposer of disposers) disposer?.dispose?.();
      timers.clearInterval(syncTimer);
      timers.clearInterval(tickTimer);
      for (const timer of owned) timers.clearTimeout(timer);
      owned.clear();
      for (const slot of connections.values()) slot.harness?.close();
      connections.clear();
    },
    /** For tests. */
    sync,
    tick,
    entries: () => entries,
    pending: () => pending,
    connections: () => connections,
    typeFor,
  };
}
