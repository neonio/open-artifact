import type { CliOptions, CliResult } from '../src/service.ts';
/**
 * Agent plugins in the main process (`agent-apps.ts`), with the command line replaced: the list as the page is
 * sent it, one action per app or folder at a time (others side by side), every request checked against the last list, the questions asked before an action
 * (and the flags their yes adds), an action that comes back `needs_replace` or `daemon_in_use` asked about and run
 * again, results kept per app, the notice's count, the test-mode environment; the skill's places and copies, several
 * projects and Update All (of the skill's copies, and of the apps' plugins) as a queue (a failure does not stop it; a copy the
 * daemon runs from, or a plugin that replaces another install, is asked about once); a
 * project's skills folder and the folders linked to it, checked; the row each result is said under; the MCP entry in
 * each format; Doubao Work's ZIP downloaded (made first when needed) into the downloads folder and shown, its prompt
 * copied in this app's words, and the sign-in page its install asks for opened only when it is Doubao's.
 * Then the words: every code of the engine's has this app's words in both languages, with the same arguments.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { describe, it } from 'node:test';
import { AGENT_CODES, DOUBAO_PROMPT, errorArgs, mcpText, projectDirOf, rowActions } from '../src/agent-contract.ts';
import { AgentApps, agentsEnv, appUpdates, noticeDue, reportOf, signInOf, skillUpdates, updatable, type AgentAppsOptions, type AgentsAnswer, type AgentsReportView } from '../src/agent-apps.ts';
import { APP_WORDS, wordsFor } from '../renderer/src/words.ts';
import { APP } from './lib/env.ts';

const HOME = '/test-home';
const app = (id: string, title: string, state: string, actions: string[], notes: unknown[] = [], extra: Record<string, unknown> = {}) => ({
  id,
  title,
  method: actions[0] === 'guide' ? 'guide' : 'copy',
  app: { found: true, by: 'bundle', cli: null, bundle: `/Applications/${title}.app` },
  plugin: { state, version: state === 'absent' ? null : '0.24.0', path: state === 'absent' ? null : `${HOME}/.${id}/plugins/open-artifacts`, source: state === 'absent' ? null : 'managed', legacy: null },
  actions,
  notes,
  ...extra,
});
const LIST = {
  version: '0.25.0',
  node: { path: null, version: null, ok: false },
  apps: [
    app('cursor', 'Cursor', 'absent', ['install']),
    app('antigravity', 'Antigravity', 'outdated', ['update', 'uninstall']),
    app('dsh', 'DeepSeek Harness', 'absent', ['guide', 'prepare'], [{ code: 'guide-only', args: { title: 'DeepSeek Harness' } }]),
    app('codex', 'Codex', 'legacy', ['migrate', 'remove-legacy']),
    app('claude-code', 'Claude Code', 'absent', ['install'], [{ code: 'replaces-other-source', args: { path: '/elsewhere', source: 'git' } }]),
    app('grok', 'Grok', 'current', ['update', 'uninstall'], [{ code: 'daemon-in-use', args: { path: `${HOME}/.grok/plugins/open-artifacts` } }]),
    { id: '../bad', title: 'Bad' },
  ],
  skills: [
    { path: `${HOME}/.agents/skills/open-artifacts`, form: 'full', scope: 'global', version: '0.25.0', state: 'current', managed: true, display: '~/.agents/skills/open-artifacts', project: null, extra: 'x' },
    { path: `${HOME}/.claude/skills/open-artifacts`, form: 'full', scope: 'global', version: '0.24.0', state: 'outdated', managed: false, display: '~/.claude/skills/open-artifacts', project: null },
    {
      path: `${HOME}/work/ferry/.agents/skills/open-artifacts`,
      form: 'light',
      scope: 'project',
      version: '0.24.0',
      state: 'outdated',
      managed: true,
      display: '~/work/ferry/.agents/skills/open-artifacts',
      project: { dir: `${HOME}/work/ferry`, display: '~/work/ferry', subdir: '.agents/skills' },
      links: ['.claude/skills', '../out', '.claude/skills'],
    },
    { path: `${HOME}/.codex/skills/open-artifacts`, form: 'full', scope: 'global', version: '0.26.0', state: 'dev', managed: false, display: '~/.codex/skills/open-artifacts', project: null },
  ],
  skillTargets: [
    { id: 'default', dir: `${HOME}/.agents/skills`, label: '~/.agents/skills', display: '~/.agents/skills', title: null, skill: 0 },
    { id: 'cursor', dir: `${HOME}/.cursor/skills`, label: 'Cursor (~/.cursor/skills)', display: '~/.cursor/skills', title: 'Cursor', skill: null },
    { id: 'claude-code', dir: `${HOME}/.claude/skills`, label: 'Claude Code (~/.claude/skills)', display: '~/.claude/skills', title: 'Claude Code', skill: 1 },
  ],
  skillUpdates: 2,
  mcp: { command: 'node', args: [`${HOME}/.agents/skills/open-artifacts/scripts/open-artifacts.mjs`, 'mcp'], json: '{"open-artifacts":{}}' },
};
const ok = (value: unknown): CliResult => ({ code: 0, stdout: JSON.stringify(value), stderr: '' });

/** An AgentApps over a fake command line: `answer(args)` answers each run but the list's. */
function fake(answer: (args: string[]) => CliResult | Promise<CliResult> = () => ok({ ok: true, steps: [] }), list: unknown = LIST, options: Partial<AgentAppsOptions> = {}) {
  const calls: CliOptions[] = [];
  const shown: { reveal: string[]; copy: string[]; links: string[]; picks: string[] } = { reveal: [], copy: [], links: [], picks: [] };
  let folder: string | null = '/projects/ferry';
  let now = 1_000_000;
  const agents = new AgentApps({
    runtimeDir: '/runtime',
    profile: { home: '/test-oa-home', port: 4891 },
    env: { HOME },
    cli: async (options) => {
      calls.push(options);
      return options.args.join(' ') === 'agents list --json' ? ok(list) : answer(options.args);
    },
    pick: async (purpose) => {
      shown.picks.push(purpose);
      return folder;
    },
    reveal: (path) => !!shown.reveal.push(path),
    copy: (text) => !!shown.copy.push(text),
    openExternal: (url) => !!shown.links.push(url),
    now: () => now,
    ...options,
  });
  return {
    agents,
    calls,
    shown,
    /** The runs other than the list's. */
    actions: () => calls.filter((c) => c.args[1] !== 'list').map((c) => c.args.join(' ')),
    pickNext: (next: string | null) => (folder = next),
    later: (ms: number) => (now += ms),
  };
}
const confirmOf = (answer: AgentsAnswer) => {
  assert.equal(answer.kind, 'confirm', JSON.stringify(answer));
  if (answer.kind !== 'confirm') throw new Error('not a question');
  return answer.confirm;
};
const batchOf = (answer: AgentsAnswer) => {
  assert.equal(answer.kind, 'batch', JSON.stringify(answer));
  if (answer.kind !== 'batch') throw new Error('not a batch');
  return answer.results;
};
const resultOf = (answer: AgentsAnswer) => {
  assert.equal(answer.kind, 'done', JSON.stringify(answer));
  if (answer.kind !== 'done') throw new Error('not a result');
  return answer.result;
};

describe('Agent plugins, as the main process keeps them', () => {
  it('the list is picked field by field; a bad app is left out; the apps to update are counted', async () => {
    const { agents, calls } = fake();
    const view = await agents.open();
    assert.equal(calls[0].args.join(' '), 'agents list --json');
    assert.equal(calls[0].env?.HOME, HOME);
    const report = view.report as AgentsReportView;
    assert.deepEqual(
      report.apps.map((a) => a.id),
      ['cursor', 'antigravity', 'dsh', 'codex', 'claude-code', 'grok'],
    );
    assert.equal(JSON.stringify(report.skills).includes('extra'), false);
    assert.equal(view.generation, 1);
    // Outdated Antigravity and legacy Codex; not the guide app, whatever it says.
    assert.equal(view.updatable, 2);
    assert.equal(updatable(reportOf({ ...LIST, apps: [app('dsh', 'DSH', 'outdated', ['guide'])] })), 0);
    assert.equal(reportOf({ apps: 'no' }), null);
    // The outdated copies of the skill, global and project; never the link.
    assert.equal(view.skillUpdates, 2);
    assert.deepEqual(
      report.skillTargets.map((t) => [t.id, t.display, t.title, t.skill]),
      [
        ['default', '~/.agents/skills', null, 0],
        ['cursor', '~/.cursor/skills', 'Cursor', null],
        ['claude-code', '~/.claude/skills', 'Claude Code', 1],
      ],
    );
    assert.deepEqual(report.skills[2].project, { dir: `${HOME}/work/ferry`, display: '~/work/ferry', subdir: '.agents/skills' });
    // The folders linked to a project's copy, each once; one outside the project is not one.
    assert.deepEqual(report.skills[2].links, ['.claude/skills']);
    assert.deepEqual(report.skills[0].links, []);
    assert.deepEqual(report.mcp, LIST.mcp);
    assert.equal(reportOf({ ...LIST, mcp: { json: '{}' } })?.mcp, null);
    // A copy that cannot be read leaves the folders naming the right ones.
    const holed = reportOf({ ...LIST, skills: [{ nope: 1 }, ...LIST.skills] });
    assert.deepEqual(
      holed?.skillTargets.map((t) => t.skill),
      [null, null, 0],
    );
    assert.equal(skillUpdates(holed), 2);
    assert.equal(skillUpdates(null), 0);
  });

  it('a list that cannot be read is said, and the one before is kept', async () => {
    let broken = false;
    const calls: string[] = [];
    const agents = new AgentApps({
      runtimeDir: '/runtime',
      profile: { home: '/h', port: 1 },
      cli: async ({ args }) => (calls.push(args.join(' ')), broken ? { code: 1, stdout: '', stderr: 'Error: nope\n' } : ok(LIST)),
    });
    await agents.open();
    broken = true;
    await agents.refresh();
    assert.equal(agents.view().failure, 'Error: nope');
    assert.equal(agents.view().report?.apps.length, 6);
    assert.equal(agents.view().generation, 1);
  });

  it('the window coming to the front reads the list again only once the section was opened, at most every 30 s', async () => {
    const { agents, calls, later } = fake();
    agents.focused();
    assert.equal(calls.length, 0);
    await agents.open();
    agents.focused();
    assert.equal(calls.length, 1);
    later(30_000);
    agents.focused();
    await agents.reading;
    assert.equal(calls.length, 2);
  });

  it('an action runs as the command line, keeps its result, and reads the list again', async () => {
    const { agents, calls, actions } = fake(() =>
      ok({ ok: true, app: app('cursor', 'Cursor', 'current', ['update', 'uninstall']), steps: [{ label: 'copy', command: null, code: 0, tail: 'x' }], next: [{ code: 'next-restart-app', args: { title: 'Cursor' } }] }),
    );
    await agents.open();
    const result = resultOf(await agents.do({ act: 'run', id: 'cursor', action: 'install' }));
    assert.deepEqual(actions(), ['agents install cursor --json']);
    assert.equal(calls.find((c) => c.args[1] === 'install')?.timeoutMs, 5 * 60_000);
    assert.equal(result.ok, true);
    assert.equal(result.subject, 'Cursor');
    assert.deepEqual([result.row, result.section], ['app:cursor', 'apps']);
    assert.equal(result.version, '0.24.0');
    assert.deepEqual(result.next, [{ code: 'next-restart-app', args: { title: 'Cursor' } }]);
    assert.equal(calls.at(-1)?.args[1], 'list');
    assert.equal(agents.view().generation, 2);
    assert.equal(agents.view().last, result.id);
    assert.deepEqual(agents.view().busy, []);
  });

  it('an error result keeps its code and English; a command line that printed no JSON keeps its last error line', async () => {
    let out: CliResult = { code: 1, stdout: JSON.stringify({ ok: false, error: { code: 'app-not-found', message: 'Cursor was not found.' }, steps: [{ label: 'cli', command: 'cursor --install', code: 2, tail: 'boom' }] }), stderr: '' };
    const { agents } = fake(() => out);
    await agents.open();
    const failed = resultOf(await agents.do({ act: 'run', id: 'cursor', action: 'install' }));
    assert.equal(failed.ok, false);
    assert.deepEqual(failed.error, { code: 'app-not-found', message: 'Cursor was not found.' });
    assert.deepEqual(failed.steps, [{ label: 'cli', command: 'cursor --install', code: 2, tail: 'boom' }]);
    out = { code: 2, stdout: '', stderr: '\nError: unknown option --x\n    at main (cli.mjs:1:1)\n' };
    const died = resultOf(await agents.do({ act: 'run', id: 'cursor', action: 'install' }));
    assert.deepEqual(died.error, { code: null, message: 'Error: unknown option --x' });
    // One result per app: the newer one.
    assert.equal(agents.view().results.length, 1);
    assert.equal(agents.view().results[0].id, died.id);
  });

  it('every request is checked against the last list: unknown apps, actions not offered, stale copies, junk', async () => {
    const { agents, actions } = fake();
    await assert.rejects(agents.do({ act: 'run', id: 'cursor', action: 'install' }), { code: 'agents_unknown' });
    await agents.open();
    await assert.rejects(agents.do({ act: 'run', id: 'nope', action: 'install' }), { code: 'agents_unknown' });
    await assert.rejects(agents.do({ act: 'run', id: 'cursor', action: 'uninstall' }), { code: 'agents_not-offered' });
    await assert.rejects(agents.do({ act: 'run', id: 'cursor', action: 'install; rm -rf /' }), { code: 'agents_not-offered' });
    await assert.rejects(agents.do({ act: 'guide', id: 'cursor' }), { code: 'agents_not-offered' });
    await assert.rejects(agents.do({ act: 'skill', index: 0, generation: 0, action: 'update' }), { code: 'agents_stale' });
    await assert.rejects(agents.do({ act: 'skill', index: 5, generation: 1, action: 'update' }), { code: 'agents_unknown' });
    await assert.rejects(agents.do({ act: 'skill', index: 0, generation: 1, action: 'delete' }), { code: 'agents_not-offered' });
    // A link is never changed.
    await assert.rejects(agents.do({ act: 'skill', index: 3, generation: 1, action: 'update' }), { code: 'agents_not-offered' });
    await assert.rejects(agents.do({ act: 'skill', index: 3, generation: 1, action: 'remove' }), { code: 'agents_not-offered' });
    await assert.rejects(agents.do({ act: 'skill-update-all', generation: 0 }), { code: 'agents_stale' });
    await assert.rejects(agents.do({ act: 'skill-global', target: '/etc' }), { code: 'agents_unknown' });
    await assert.rejects(agents.do({ act: 'skill-project', subdir: '../..' }), { code: 'agents_unknown' });
    await assert.rejects(agents.do({ act: 'confirm', ticket: 'made-up' }), { code: 'agents_no-ticket' });
    await assert.rejects(agents.do({ act: 'reveal', what: 'app', id: 'cursor' }), { code: 'agents_no-path' });
    await assert.rejects(agents.do({ act: 'copy', what: 'step', result: 99, index: 0 }), { code: 'agents_no-path' });
    await assert.rejects(agents.do({ act: 'link', to: 'https://example.com' }), { code: 'agents_unknown' });
    await assert.rejects(agents.do({ act: 'exec', command: 'ls' }), { code: 'agents_unknown' });
    await assert.rejects(agents.do(null), { code: 'agents_unknown' });
    assert.deepEqual(actions(), []);
  });

  it('one action per app and per folder at a time; the others run side by side; a queue runs alone among the skill’s', async () => {
    const waiting: Array<() => void> = [];
    const { agents, actions } = fake(() => new Promise<CliResult>((resolve) => waiting.push(() => resolve(ok({ ok: true, steps: [] })))));
    await agents.open();
    const tick = () => new Promise((r) => setImmediate(r));
    const cursor = agents.do({ act: 'run', id: 'cursor', action: 'install' });
    await tick();
    assert.deepEqual(agents.view().busy, [{ kind: 'app', id: 'cursor', action: 'install' }]);
    // The same app: refused; another app, and a skill folder: run meanwhile.
    await assert.rejects(agents.do({ act: 'run', id: 'cursor', action: 'install' }), { code: 'agents_busy' });
    const antigravity = agents.do({ act: 'run', id: 'antigravity', action: 'update' });
    const folder = agents.do({ act: 'skill-global', target: 'cursor' });
    await tick();
    assert.deepEqual(agents.view().busy, [
      { kind: 'app', id: 'cursor', action: 'install' },
      { kind: 'app', id: 'antigravity', action: 'update' },
      { kind: 'skill-install', action: 'global', path: `${HOME}/.cursor/skills`, display: '~/.cursor/skills' },
    ]);
    await assert.rejects(agents.do({ act: 'skill-global', target: 'cursor' }), { code: 'agents_busy' });
    // A queue waits for the skill's actions; Update All too.
    await assert.rejects(agents.do({ act: 'skill-project', subdir: '.agents/skills' }), { code: 'agents_busy' });
    await assert.rejects(agents.do({ act: 'skill-update-all', generation: agents.view().generation }), { code: 'agents_busy' });
    while (waiting.length) waiting.shift()!();
    await Promise.all([cursor, antigravity, folder]);
    assert.deepEqual(agents.view().busy, []);
    assert.deepEqual(actions(), ['agents install cursor --json', 'agents update antigravity --json', `agents skill install --global --dir ${HOME}/.cursor/skills --json`]);
    // While a queue runs, the skill's actions are refused, the apps' are not.
    const queue = agents.do({ act: 'skill-update-all', generation: agents.view().generation });
    await tick();
    assert.equal(agents.view().queue?.kind, 'update-all');
    await assert.rejects(agents.do({ act: 'skill-global', target: 'default' }), { code: 'agents_busy' });
    await assert.rejects(agents.do({ act: 'skill-project', subdir: '.agents/skills' }), { code: 'agents_busy' });
    const app = agents.do({ act: 'run', id: 'cursor', action: 'install' });
    await tick();
    assert.equal(agents.view().busy.length, 2);
    while (agents.view().queue || waiting.length) {
      while (waiting.length) waiting.shift()!();
      await tick();
    }
    await Promise.all([queue, app]);
    assert.deepEqual(agents.view().busy, []);
  });

  it('a read asked for after an action, while one is under way, is one more read once it is done', async () => {
    let lists = 0;
    let finish = () => {};
    const changes: { generation: number; reading: boolean }[] = [];
    const { agents } = fake(undefined, LIST, { onChange: ({ generation, reading }) => changes.push({ generation, reading }) });
    await agents.open();
    const before = agents.view().generation;
    changes.length = 0;
    agents.cli = async ({ args }) => {
      if (args[1] !== 'list') return ok({ ok: true, steps: [] });
      lists += 1;
      if (lists === 1) await new Promise<void>((resolve) => (finish = resolve));
      return ok(LIST);
    };
    const reading = agents.refresh();
    assert.deepEqual(changes, [{ generation: before, reading: true }]);
    const after = agents.refresh(true);
    // Another action done meanwhile waits for that same second read.
    assert.equal(agents.refresh(true), after);
    finish();
    await Promise.all([reading, after]);
    assert.equal(lists, 2);
    assert.equal(agents.view().generation, before + 2);
    // Re-detect must stay disabled until the read queued by the second action has finished.
    assert.deepEqual(changes.filter((change) => !change.reading), [{ generation: before + 2, reading: false }]);
  });

  it('a synchronous list failure releases the read and a subsequent refresh can recover', async () => {
    const { agents } = fake();
    const cli = agents.cli;
    agents.cli = () => { throw new Error('could not launch the CLI'); };
    await agents.refresh();
    assert.equal(agents.view().failure, 'could not launch the CLI');
    assert.equal(agents.view().reading, false);
    agents.cli = cli;
    await agents.refresh();
    assert.equal(agents.view().generation, 1);
    assert.equal(agents.view().failure, null);
  });

  it('uninstall, migrate and remove-legacy are asked first; only the ticket runs them', async () => {
    const { agents, actions } = fake();
    await agents.open();
    let ran = 0;
    for (const [id, action] of [
      ['antigravity', 'uninstall'],
      ['codex', 'migrate'],
      ['codex', 'remove-legacy'],
    ]) {
      const confirm = confirmOf(await agents.do({ act: 'run', id, action }));
      assert.deepEqual(
        confirm.reasons.map((r) => r.code),
        [action],
      );
      assert.equal(confirm.retry, false);
      assert.equal(actions().length, ran);
      resultOf(await agents.do({ act: 'confirm', ticket: confirm.ticket }));
      ran += 1;
      // A ticket is good once.
      await assert.rejects(agents.do({ act: 'confirm', ticket: confirm.ticket }), { code: 'agents_no-ticket' });
    }
    assert.deepEqual(actions(), ['agents uninstall antigravity --json', 'agents migrate codex --json', 'agents remove-legacy codex --json']);
    // A newer question about the same app puts away the one before; one about another app keeps it.
    const a = confirmOf(await agents.do({ act: 'run', id: 'antigravity', action: 'uninstall' }));
    const b = confirmOf(await agents.do({ act: 'run', id: 'codex', action: 'migrate' }));
    confirmOf(await agents.do({ act: 'run', id: 'codex', action: 'remove-legacy' }));
    await assert.rejects(agents.do({ act: 'confirm', ticket: b.ticket }), { code: 'agents_no-ticket' });
    resultOf(await agents.do({ act: 'confirm', ticket: a.ticket }));
  });

  it('an install from elsewhere is replaced only after a yes (--replace); a plugin the daemon runs from restarts it (--restart-daemon)', async () => {
    const { agents, actions } = fake();
    await agents.open();
    const replace = confirmOf(await agents.do({ act: 'run', id: 'claude-code', action: 'install' }));
    assert.deepEqual(replace.reasons, [{ code: 'replace', args: { title: 'Claude Code', path: '/elsewhere', source: 'git' } }]);
    resultOf(await agents.do({ act: 'confirm', ticket: replace.ticket }));
    const restart = confirmOf(await agents.do({ act: 'run', id: 'grok', action: 'uninstall' }));
    assert.deepEqual(
      restart.reasons.map((r) => r.code),
      ['uninstall', 'restart'],
    );
    assert.equal(restart.reasons[1].args.path, `${HOME}/.grok/plugins/open-artifacts`);
    resultOf(await agents.do({ act: 'confirm', ticket: restart.ticket }));
    assert.deepEqual(actions(), ['agents install claude-code --replace --json', 'agents uninstall grok --restart-daemon --json']);
  });

  it('an action that comes back needs_replace or daemon_in_use is asked about, then run again with the flag', async () => {
    const needs = AGENT_CODES.needs_replace.replace('{path}', '/opt/other');
    const inUse = AGENT_CODES.daemon_in_use.replace('{path}', '/dev/plugin');
    const { agents, actions } = fake((args) => {
      if (args.includes('--replace') && args.includes('--restart-daemon')) return ok({ ok: true, steps: [] });
      if (args.includes('--replace')) return { code: 1, stdout: JSON.stringify({ ok: false, error: { code: 'daemon_in_use', message: inUse } }), stderr: '' };
      return { code: 1, stdout: JSON.stringify({ ok: false, error: { code: 'needs_replace', message: needs } }), stderr: '' };
    });
    await agents.open();
    const first = confirmOf(await agents.do({ act: 'run', id: 'cursor', action: 'install' }));
    assert.equal(first.retry, true);
    assert.deepEqual(first.reasons, [{ code: 'replace', args: { title: 'Cursor', path: '/opt/other' } }]);
    const second = confirmOf(await agents.do({ act: 'confirm', ticket: first.ticket }));
    assert.deepEqual(second.reasons, [{ code: 'restart', args: { path: '/dev/plugin' } }]);
    const done = resultOf(await agents.do({ act: 'confirm', ticket: second.ticket }));
    assert.equal(done.ok, true);
    assert.deepEqual(actions(), ['agents install cursor --json', 'agents install cursor --replace --json', 'agents install cursor --replace --restart-daemon --json']);
    // No result was kept for the runs that asked.
    assert.equal(agents.view().results.length, 1);
  });

  it('an action that comes back needs_approval is asked about, then run again with --approve and the fingerprint', async () => {
    const asks = (fingerprint: string) =>
      AGENT_CODES.needs_approval.replace('{title}', 'Orca').replace('{access}', 'trusted-worker: agent:read, workspace:read').replace('{fingerprint}', fingerprint);
    const list = { ...LIST, apps: [...LIST.apps, app('orca', 'Orca', 'absent', ['install'])] };
    const { agents, actions } = fake((args) => {
      if (args.includes('--approve')) return ok({ ok: true, steps: [] });
      const fingerprint = args[2] === 'orca' ? 'ap1-3f9a' : '--replace';
      return { code: 1, stdout: JSON.stringify({ ok: false, error: { code: 'needs_approval', message: asks(fingerprint) } }), stderr: '' };
    }, list);
    await agents.open();
    const asked = confirmOf(await agents.do({ act: 'run', id: 'orca', action: 'install' }));
    assert.equal(asked.retry, true);
    assert.deepEqual(asked.reasons, [{ code: 'approve', args: { title: 'Orca', access: 'trusted-worker: agent:read, workspace:read', fingerprint: 'ap1-3f9a' } }]);
    assert.equal(resultOf(await agents.do({ act: 'confirm', ticket: asked.ticket })).ok, true);
    // A fingerprint that would read as a flag is not asked about: the failure is shown as it came.
    const odd = resultOf(await agents.do({ act: 'run', id: 'cursor', action: 'install' }));
    assert.equal(odd.ok, false);
    assert.equal(odd.error?.code, 'needs_approval');
    assert.deepEqual(actions(), ['agents install orca --json', 'agents install orca --approve ap1-3f9a --json', 'agents install cursor --json']);
  });

  it('a guide app opens its steps; a step is copied and shown by its place; prepare is an action', async () => {
    const { agents, shown, actions } = fake((args) =>
      args[1] === 'guide'
        ? ok({ app: 'dsh', steps: [{ code: 'guide-dsh-open', args: {}, command: 'dsh plugins add x' }, { code: 'guide-dsh-folder', args: { path: '/p' }, path: '/p' }, { junk: 1 }] })
        : ok({ ok: true, steps: [] }),
    );
    await agents.open();
    const answer = await agents.do({ act: 'run', id: 'dsh', action: 'guide' });
    assert.equal(answer.kind, 'guide');
    if (answer.kind === 'guide') assert.equal(answer.guide.steps.length, 2);
    await agents.do({ act: 'copy', what: 'guide', id: 'dsh', index: 0 });
    await agents.do({ act: 'reveal', what: 'guide', id: 'dsh', index: 1 });
    await assert.rejects(agents.do({ act: 'copy', what: 'guide', id: 'dsh', index: 1 }), { code: 'agents_no-path' });
    assert.deepEqual(shown.copy, ['dsh plugins add x']);
    assert.deepEqual(shown.reveal, ['/p']);
    resultOf(await agents.do({ act: 'run', id: 'dsh', action: 'prepare' }));
    assert.deepEqual(actions(), ['agents guide dsh --json', 'agents prepare dsh --json']);
  });

  it('the skill: a global copy in a listed folder or one picked; a project copy in the folder picked; update and remove', async () => {
    const { agents, actions, shown, pickNext } = fake();
    await agents.open();
    const rowOf = (answer: AgentsAnswer) => [resultOf(answer).row, resultOf(answer).section];
    assert.deepEqual(rowOf(await agents.do({ act: 'skill-global', target: 'default' })), ['target:default', 'globals']);
    assert.deepEqual(rowOf(await agents.do({ act: 'skill-global', target: 'cursor' })), ['target:cursor', 'globals']);
    pickNext('/picked/skills');
    // A folder picked has no row until the list is read: its copy's.
    // The copy's path is made as the system makes one (`\picked\skills\open-artifacts` on Windows).
    assert.deepEqual(rowOf(await agents.do({ act: 'skill-global', target: 'other' })), [`copy:${join('/picked/skills', 'open-artifacts')}`, 'globals']);
    pickNext('/projects/ferry');
    assert.equal(batchOf(await agents.do({ act: 'skill-project', subdir: '.agents/skills' })).length, 1);
    // A `full` from an older page changes nothing: a project always gets a whole copy.
    assert.equal(batchOf(await agents.do({ act: 'skill-project', full: false, subdir: '.claude/skills', links: [] })).length, 1);
    // The folders linked to the copy: each once, never the copy's own; one the person added; `\` read as `/`.
    const linked = batchOf(await agents.do({ act: 'skill-project', subdir: '.agents/skills', links: ['.claude/skills', '.agents/skills', '.claude/skills/', '.windsurf\\skills'] }));
    assert.deepEqual([linked[0].row, linked[0].section], [`copy:${join('/projects/ferry', '.agents', 'skills', 'open-artifacts')}`, 'projects']);
    // Anything that is not a folder inside the project is refused before anything runs.
    for (const bad of [{ subdir: '../up' }, { subdir: '/abs' }, { subdir: '.agents/skills', links: ['~/x'] }, { subdir: '.agents/skills', links: '.claude/skills' }, { subdir: '.agents/skills', links: Array(13).fill('a') }]) {
      await assert.rejects(agents.do({ act: 'skill-project', ...bad }), { code: 'agents_unknown' }, JSON.stringify(bad));
    }
    pickNext(null);
    assert.deepEqual(await agents.do({ act: 'skill-project', subdir: '.agents/skills' }), { kind: 'cancelled' });
    const generation = agents.view().generation;
    // A global folder's copy is said on that folder's row; a copy elsewhere on its own.
    const updated = resultOf(await agents.do({ act: 'skill', index: 0, generation: agents.view().generation, action: 'update' }));
    assert.deepEqual([updated.row, updated.section], ['target:default', 'globals']);
    const project = resultOf(await agents.do({ act: 'skill', index: 2, generation: agents.view().generation, action: 'update' }));
    assert.deepEqual([project.row, project.section], [`copy:${HOME}/work/ferry/.agents/skills/open-artifacts`, 'projects']);
    const remove = confirmOf(await agents.do({ act: 'skill', index: 0, generation: agents.view().generation, action: 'remove' }));
    assert.deepEqual(remove.reasons, [{ code: 'remove-skill', args: { path: `${HOME}/.agents/skills/open-artifacts` } }]);
    resultOf(await agents.do({ act: 'confirm', ticket: remove.ticket }));
    assert.ok(agents.view().generation > generation);
    assert.deepEqual(shown.picks, ['global', 'project', 'project', 'project', 'project']);
    assert.deepEqual(actions(), [
      'agents skill install --global --json',
      `agents skill install --global --dir ${HOME}/.cursor/skills --json`,
      'agents skill install --global --dir /picked/skills --json',
      'agents skill install --project /projects/ferry --full --json',
      'agents skill install --project /projects/ferry --subdir .claude/skills --full --json',
      'agents skill install --project /projects/ferry --link .claude/skills --link .windsurf/skills --full --json',
      `agents skill update ${HOME}/.agents/skills/open-artifacts --json`,
      `agents skill update ${HOME}/work/ferry/.agents/skills/open-artifacts --json`,
      `agents skill remove ${HOME}/.agents/skills/open-artifacts --json`,
    ]);
    await agents.do({ act: 'copy', what: 'mcp' });
    await agents.do({ act: 'reveal', what: 'skill', index: 0, generation: agents.view().generation });
    assert.deepEqual(shown.copy, ['{"open-artifacts":{}}']);
    // The entry in another format, and naming Node by the path the list found (none here: by name).
    const script = `${HOME}/.agents/skills/open-artifacts/scripts/open-artifacts.mjs`;
    await agents.do({ act: 'copy', what: 'mcp', format: 'toml' });
    await agents.do({ act: 'copy', what: 'mcp', format: 'command', node: true });
    assert.deepEqual(shown.copy.slice(1), [`[mcp_servers.open-artifacts]\ncommand = "node"\nargs = ["${script}", "mcp"]`, `node ${script} mcp`]);
    await assert.rejects(agents.do({ act: 'copy', what: 'mcp', format: 'yaml' }), { code: 'agents_unknown' });
    assert.deepEqual(shown.reveal, [`${HOME}/.agents/skills/open-artifacts`]);
  });

  it('Add Projects: several folders in turn, one command line at a time; one failing does not stop the rest', async () => {
    const busy: unknown[] = [];
    // Folders in HOME as this system writes them (`D:\test-home\broken` on Windows), said as `~/…`.
    const home = resolve(HOME);
    const broken = join(home, 'broken');
    const b = join(home, 'b');
    const said = (project: string) => project.replace(home, '~').split(sep).join('/');
    const install = (project: string) => ok({ ok: true, steps: [], next: [{ code: 'install-global-first', args: { path: `${HOME}/.agents/skills/open-artifacts` } }], skill: { ...LIST.skills[2], path: `${project}/.claude/skills/open-artifacts`, version: '0.25.0', state: 'current', display: said(project), project: { dir: project, display: said(project), subdir: '.claude/skills' } } });
    const picked: string[] = [];
    const calls: string[] = [];
    let agents: AgentApps;
    agents = new AgentApps({
      runtimeDir: '/runtime',
      profile: { home: '/h', port: 1 },
      env: { HOME: home },
      cli: async ({ args }) => {
        if (args[1] === 'list') return ok(LIST);
        calls.push(args.join(' '));
        busy.push(...agents.view().busy);
        const project = args[args.indexOf('--project') + 1];
        if (project === broken) return { code: 1, stdout: JSON.stringify({ ok: false, error: { code: 'copy_failed', message: 'Copying the plugin folder failed.' }, steps: [] }), stderr: '' };
        if (project === '/p/crash') throw new Error('spawn failed');
        return install(project);
      },
      pick: async () => assert.fail('one folder is not asked for'),
      pickMany: async (purpose) => (picked.push(purpose), ['/p/a', broken, '/p/a', '/p/crash', b]),
    });
    await agents.open();
    const results = batchOf(await agents.do({ act: 'skill-project', subdir: '.claude/skills' }));
    assert.deepEqual(picked, ['project']);
    assert.deepEqual(calls, [
      'agents skill install --project /p/a --subdir .claude/skills --full --json',
      `agents skill install --project ${broken} --subdir .claude/skills --full --json`,
      'agents skill install --project /p/crash --subdir .claude/skills --full --json',
      `agents skill install --project ${b} --subdir .claude/skills --full --json`,
    ]);
    assert.deepEqual(
      busy,
      ['/p/a', broken, '/p/crash', b].map((path) => ({ kind: 'skill-install', action: 'project', path, display: said(path) })),
    );
    assert.deepEqual(
      results.map((r) => [r.subject, r.ok, r.error?.code ?? null]),
      [
        ['/p/a', true, null],
        // A folder with no copy to show is said as `~/…` too.
        ['~/broken', false, 'copy_failed'],
        ['/p/crash', false, null],
        ['~/b', true, null],
      ],
    );
    assert.equal(results[2].error?.message, 'spawn failed');
    const view = agents.view();
    assert.deepEqual(view.batch, { kind: 'projects', results: results.map((r) => r.id) });
    assert.equal(view.last, results.at(-1)?.id);
    assert.deepEqual(view.busy, []);
    assert.equal(view.queue, null);
    // One result per folder; the list was read again once, at the end.
    assert.equal(view.results.length, 4);
    assert.equal(view.generation, 2);
    // Nothing picked: nothing runs.
    const none = new AgentApps({ runtimeDir: '/r', profile: { home: '/h', port: 1 }, cli: async () => ok(LIST), pickMany: async () => [] });
    await none.open();
    assert.deepEqual(await none.do({ act: 'skill-project', subdir: '.agents/skills' }), { kind: 'cancelled' });
  });

  it('the queue says how far it is while it runs', async () => {
    const seen: unknown[] = [];
    let agents: AgentApps;
    agents = new AgentApps({
      runtimeDir: '/runtime',
      profile: { home: '/h', port: 1 },
      cli: async ({ args }) => (args[1] === 'list' ? ok(LIST) : (seen.push(agents.view().queue), ok({ ok: true, steps: [] }))),
      pickMany: async () => ['/p/a', '/p/b'],
    });
    await agents.open();
    batchOf(await agents.do({ act: 'skill-project', subdir: '.agents/skills' }));
    assert.deepEqual(seen, [
      { kind: 'projects', done: 0, total: 2 },
      { kind: 'projects', done: 1, total: 2 },
    ]);
  });

  it('Update All updates every older copy in turn (never the link); one the daemon runs from is asked about once, then run again', async () => {
    const inUse = AGENT_CODES.daemon_in_use.replace('{path}', `${HOME}/.claude/skills/open-artifacts`);
    const { agents, actions } = fake((args) =>
      args.includes(`${HOME}/.claude/skills/open-artifacts`) && !args.includes('--restart-daemon')
        ? { code: 1, stdout: JSON.stringify({ ok: false, error: { code: 'daemon_in_use', message: inUse } }), stderr: '' }
        : ok({ ok: true, steps: [], skill: { ...LIST.skills[1], path: args[3], state: 'current', version: '0.25.0' } }),
    );
    await agents.open();
    const confirm = confirmOf(await agents.do({ act: 'skill-update-all', generation: agents.view().generation }));
    assert.equal(confirm.retry, true);
    assert.deepEqual(confirm.subject, { kind: 'skills', count: 1, action: 'update' });
    assert.deepEqual(confirm.reasons, [{ code: 'restart', args: { path: `${HOME}/.claude/skills/open-artifacts` } }]);
    // The one that worked is kept already.
    assert.equal(agents.view().batch?.results.length, 1);
    const results = batchOf(await agents.do({ act: 'confirm', ticket: confirm.ticket }));
    assert.deepEqual(
      results.map((r) => [r.action, r.ok]),
      [
        ['skill-update', true],
        ['skill-update', true],
      ],
    );
    assert.deepEqual(agents.view().batch?.results, results.map((r) => r.id));
    assert.deepEqual(actions(), [
      `agents skill update ${HOME}/.claude/skills/open-artifacts --json`,
      `agents skill update ${HOME}/work/ferry/.agents/skills/open-artifacts --json`,
      `agents skill update ${HOME}/.claude/skills/open-artifacts --restart-daemon --json`,
    ]);
    // Nothing older: nothing to run.
    const current = fake(() => ok({ ok: true, steps: [] }), { ...LIST, skills: [LIST.skills[0]], skillTargets: [] });
    await current.agents.open();
    assert.equal(current.agents.view().skillUpdates, 0);
    await assert.rejects(current.agents.do({ act: 'skill-update-all', generation: 1 }), { code: 'agents_not-offered' });
  });

  it("Update All of the apps updates every older plugin in turn (not a move to the new name, a guide app or a current one); the others stay clickable, the skill's queue waits", async () => {
    const list = {
      ...LIST,
      apps: [
        app('cursor', 'Cursor', 'outdated', ['update', 'uninstall']),
        app('antigravity', 'Antigravity', 'outdated', ['update', 'uninstall']),
        app('dsh', 'DeepSeek Harness', 'outdated', ['guide', 'prepare']),
        app('codex', 'Codex', 'legacy', ['migrate', 'remove-legacy']),
        app('pi', 'Pi', 'broken', ['repair', 'uninstall']),
        app('grok', 'Grok', 'current', ['uninstall']),
      ],
    };
    const waiting: (() => void)[] = [];
    let atAntigravity: unknown = null;
    let agents: AgentApps;
    const gate = fake(
      async (args) => {
        if (args[2] === 'antigravity') atAntigravity = { queue: agents.view().queue, busy: agents.view().busy };
        if (args[2] === 'cursor') await new Promise<void>((resolve) => waiting.push(resolve));
        return ok({ ok: true, steps: [], app: { ...app(args[2], args[2], 'current', ['uninstall']), plugin: { state: 'current', version: '0.25.0', path: null, source: 'managed' } } });
      },
      list,
    );
    agents = gate.agents;
    const tick = () => new Promise((r) => setImmediate(r));
    await agents.open();
    // Cursor and Antigravity; Codex is to be moved (asked on its own row), Grok is current, DeepSeek Harness is the person's.
    // Pi has to be repaired, which is not an update.
    assert.equal(agents.view().appUpdates, 2);
    assert.equal(agents.view().updatable, 3);
    await assert.rejects(agents.do({ act: 'apps-update-all', generation: 0 }), { code: 'agents_stale' });
    const queue = agents.do({ act: 'apps-update-all', generation: agents.view().generation });
    await tick();
    assert.deepEqual(agents.view().queue, { kind: 'update-apps', done: 0, total: 2 });
    assert.deepEqual(agents.view().busy, [{ kind: 'app', id: 'cursor', action: 'update' }]);
    // The apps in the queue are held, whichever the queue is at; another app and a copy of the skill still run; a second queue waits.
    await assert.rejects(agents.do({ act: 'run', id: 'cursor', action: 'update' }), { code: 'agents_busy' });
    await assert.rejects(agents.do({ act: 'run', id: 'antigravity', action: 'update' }), { code: 'agents_busy' });
    await assert.rejects(agents.do({ act: 'apps-update-all', generation: agents.view().generation }), { code: 'agents_busy' });
    await assert.rejects(agents.do({ act: 'skill-update-all', generation: agents.view().generation }), { code: 'agents_busy' });
    await assert.rejects(agents.do({ act: 'skill-project', subdir: '.agents/skills' }), { code: 'agents_busy' });
    assert.equal(resultOf(await agents.do({ act: 'run', id: 'pi', action: 'repair' })).ok, true);
    assert.equal(resultOf(await agents.do({ act: 'skill', index: 1, generation: agents.view().generation, action: 'update' })).ok, true);
    while (waiting.length) waiting.shift()!();
    const results = batchOf(await queue);
    assert.deepEqual(
      results.map((r) => [r.subject, r.action, r.ok, r.version]),
      [
        ['Cursor', 'update', true, '0.25.0'],
        ['Antigravity', 'update', true, '0.25.0'],
      ],
    );
    assert.deepEqual(agents.view().batch, { kind: 'update-apps', results: results.map((r) => r.id) });
    assert.equal(agents.view().queue, null);
    assert.deepEqual(agents.view().busy, []);
    assert.deepEqual(gate.actions().filter((line) => !line.includes(' pi ') && !line.includes('skill')), ['agents update cursor --json', 'agents update antigravity --json']);
    // While Antigravity runs, the queue is at its second, and the page is told which app is under way.
    assert.deepEqual(atAntigravity, { queue: { kind: 'update-apps', done: 1, total: 2 }, busy: [{ kind: 'app', id: 'antigravity', action: 'update' }] });
    // Nothing older (or only moves to the new name): nothing to run, and the button has nothing to do.
    const current = fake(() => ok({ ok: true, steps: [] }), { ...LIST, apps: [app('codex', 'Codex', 'legacy', ['migrate', 'remove-legacy']), app('grok', 'Grok', 'current', ['uninstall'])] });
    await current.agents.open();
    assert.equal(current.agents.view().appUpdates, 0);
    assert.equal(current.agents.view().updatable, 1);
    await assert.rejects(current.agents.do({ act: 'apps-update-all', generation: current.agents.view().generation }), { code: 'agents_not-offered' });
    assert.deepEqual(current.actions(), []);
    assert.equal(appUpdates(null), 0);
  });

  it('Update All of the apps: a plugin that asks to replace or to restart is asked about once and run again; one that asks for approval is left to its own row; a failure does not stop the rest', async () => {
    const replace = AGENT_CODES.needs_replace.replace('{path}', '/opt/other');
    const approve = AGENT_CODES.needs_approval.replace('{title}', 'Orca').replace('{access}', 'workspace:read').replace('{fingerprint}', 'ap1-3f9a');
    const failed = (code: string, message: string): CliResult => ({ code: 1, stdout: JSON.stringify({ ok: false, error: { code, message } }), stderr: '' });
    const list = {
      ...LIST,
      apps: [
        app('antigravity', 'Antigravity', 'outdated', ['update', 'uninstall']),
        app('cursor', 'Cursor', 'outdated', ['update', 'uninstall']),
        app('orca', 'Orca', 'outdated', ['update', 'uninstall']),
        app('claude-code', 'Claude Code', 'outdated', ['update', 'uninstall']),
      ],
    };
    const { agents, actions } = fake((args) => {
      if (args[2] === 'cursor' && !args.includes('--replace')) return failed('needs_replace', replace);
      if (args[2] === 'orca') return failed('needs_approval', approve);
      if (args[2] === 'claude-code') return failed('plugin_failed', 'It did not work.');
      return ok({ ok: true, steps: [] });
    }, list);
    await agents.open();
    const asked = confirmOf(await agents.do({ act: 'apps-update-all', generation: agents.view().generation }));
    assert.equal(asked.retry, true);
    assert.deepEqual(asked.subject, { kind: 'apps', count: 1, action: 'update' });
    assert.deepEqual(asked.reasons, [{ code: 'replace', args: { title: 'Cursor', path: '/opt/other' } }]);
    // What is done is kept already: Antigravity, and the two that were not (Orca's is its own to approve).
    assert.deepEqual(
      agents.view().results.map((r) => [r.subject, r.ok, r.error?.code ?? null]),
      [
        ['Antigravity', true, null],
        ['Orca', false, 'needs_approval'],
        ['Claude Code', false, 'plugin_failed'],
      ],
    );
    assert.equal(agents.view().batch?.results.length, 3);
    // Nothing was replaced before the yes.
    assert.deepEqual(actions().filter((line) => line.includes('--replace')), []);
    const results = batchOf(await agents.do({ act: 'confirm', ticket: asked.ticket }));
    assert.deepEqual(
      results.map((r) => [r.subject, r.ok]),
      [
        ['Antigravity', true],
        ['Orca', false],
        ['Claude Code', false],
        ['Cursor', true],
      ],
    );
    assert.deepEqual(actions(), [
      'agents update antigravity --json',
      'agents update cursor --json',
      'agents update orca --json',
      'agents update claude-code --json',
      'agents update cursor --replace --json',
    ]);
    assert.equal(actions().some((line) => line.includes('--approve')), false);
    // A no leaves Cursor as it is: the question goes away with its ticket.
    await assert.rejects(agents.do({ act: 'confirm', ticket: asked.ticket }), { code: 'agents_no-ticket' });
  });

  it("Update All of the skill's copies waits for the apps' queue too, and the other way round", async () => {
    const list = { ...LIST, apps: [app('cursor', 'Cursor', 'outdated', ['update']), app('antigravity', 'Antigravity', 'outdated', ['update'])] };
    const waiting: (() => void)[] = [];
    const { agents } = fake(async (args) => {
      if (args[1] === 'skill') await new Promise<void>((resolve) => waiting.push(resolve));
      return ok({ ok: true, steps: [] });
    }, list);
    const tick = () => new Promise((r) => setImmediate(r));
    await agents.open();
    const skills = agents.do({ act: 'skill-update-all', generation: agents.view().generation });
    await tick();
    assert.equal(agents.view().queue?.kind, 'update-all');
    await assert.rejects(agents.do({ act: 'apps-update-all', generation: agents.view().generation }), { code: 'agents_busy' });
    while (agents.view().queue) {
      while (waiting.length) waiting.shift()!();
      await tick();
    }
    await skills;
    assert.equal(batchOf(await agents.do({ act: 'apps-update-all', generation: agents.view().generation })).length, 2);
  });

  it('closing the app stops a queue after the run under way', async () => {
    let agents: AgentApps;
    const ran: string[] = [];
    agents = new AgentApps({
      runtimeDir: '/runtime',
      profile: { home: '/h', port: 1 },
      cli: async ({ args }) => {
        if (args[1] === 'list') return ok(LIST);
        ran.push(args[4]);
        agents.close();
        return ok({ ok: true, steps: [] });
      },
      pickMany: async () => ['/p/a', '/p/b', '/p/c'],
    });
    await agents.open();
    batchOf(await agents.do({ act: 'skill-project', subdir: '.agents/skills' }));
    assert.deepEqual(ran, ['/p/a']);
  });

  it("a step's command is copied by the result's id; links go to the plugin's page and Node's", async () => {
    const { agents, shown } = fake(() => ({ code: 1, stdout: JSON.stringify({ ok: false, error: { code: 'x', message: 'm' }, steps: [{ label: 'cli', command: 'cursor --install-extension x', code: 1, tail: '' }] }), stderr: '' }));
    await agents.open();
    const result = resultOf(await agents.do({ act: 'run', id: 'cursor', action: 'install' }));
    await agents.do({ act: 'copy', what: 'step', result: result.id, index: 0 });
    await agents.do({ act: 'link', to: 'app', id: 'cursor' });
    await agents.do({ act: 'link', to: 'node' });
    assert.deepEqual(shown.copy, ['cursor --install-extension x']);
    assert.deepEqual(shown.links, ['https://github.com/openartifactsai/open-artifacts/tree/main/plugins/cursor', 'https://nodejs.org/en/download']);
  });

  it('closing stops a run under way and sends nothing more', async () => {
    let signal: AbortSignal | undefined;
    const changes: number[] = [];
    const agents = new AgentApps({
      runtimeDir: '/runtime',
      profile: { home: '/h', port: 1 },
      cli: (options) =>
        new Promise((resolve) => {
          signal = options.signal;
          options.signal?.addEventListener('abort', () => resolve({ code: 1, stdout: '', stderr: 'aborted' }));
        }),
      onChange: (view) => changes.push(view.generation),
    });
    const reading = agents.refresh();
    const before = changes.length;
    agents.close();
    await reading;
    assert.equal(signal?.aborted, true);
    assert.equal(changes.length, before);
  });

  it('the notice: on the first run of a new version, when an app has a plugin to update or migrate', () => {
    const report = reportOf(LIST);
    assert.equal(noticeDue('0.24.0', '0.25.0', report), 2);
    assert.equal(noticeDue('', '0.25.0', report), 2);
    assert.equal(noticeDue('0.25.0', '0.25.0', report), 0);
    assert.equal(noticeDue('0.24.0', '0.25.0', null), 0);
    assert.equal(noticeDue('0.24.0', '0.25.0', reportOf({ ...LIST, apps: [app('cursor', 'Cursor', 'current', ['update'])] })), 0);
  });

  it("test mode never looks at this computer's apps or login shell, unless a test names its own folders", () => {
    assert.deepEqual(agentsEnv({ HOME: '/h' }, false), { HOME: '/h' });
    assert.deepEqual(agentsEnv({ HOME: '/h' }, true), { HOME: '/h', OPEN_ARTIFACTS_AGENTS_APP_DIRS: '', OPEN_ARTIFACTS_AGENTS_BIN_DIRS: '', OPEN_ARTIFACTS_AGENTS_LOGIN_SHELL: 'off' });
    assert.equal(agentsEnv({ OPEN_ARTIFACTS_AGENTS_APP_DIRS: '/fake', OPEN_ARTIFACTS_AGENTS_LOGIN_SHELL: 'on' }, true).OPEN_ARTIFACTS_AGENTS_APP_DIRS, '/fake');
    assert.equal(agentsEnv({ OPEN_ARTIFACTS_AGENTS_LOGIN_SHELL: 'on' }, true).OPEN_ARTIFACTS_AGENTS_LOGIN_SHELL, 'off');
  });

  it("a project's skills folder is a folder inside it; the MCP entry is written for each way agents read one", () => {
    for (const [given, dir] of [
      ['.agents/skills', '.agents/skills'],
      ['.claude/skills/', '.claude/skills'],
      ['.cursor/skills/open-artifacts', '.cursor/skills'],
      ['tools\\skills', 'tools/skills'],
      [' .github/skills ', '.github/skills'],
    ]) assert.equal(projectDirOf(given), dir, given);
    for (const bad of ['', '/', '/abs/skills', '~/skills', 'C:/skills', '../skills', 'a/../b', './skills', 'a//b', 'a b', 'a/b/c/d/e/f/g', 7, null, 'x'.repeat(201)]) assert.equal(projectDirOf(bad), null, String(bad));
    const args = ['/Users/me/.agents/skills/open-artifacts/scripts/open-artifacts.mjs', 'mcp'];
    assert.deepEqual(JSON.parse(mcpText('json', 'node', args)), { mcpServers: { 'open-artifacts': { command: 'node', args } } });
    assert.deepEqual(JSON.parse(mcpText('vscode', 'node', args)), { servers: { 'open-artifacts': { type: 'stdio', command: 'node', args } } });
    assert.equal(mcpText('toml', 'node', args), `[mcp_servers.open-artifacts]\ncommand = "node"\nargs = ["${args[0]}", "mcp"]`);
    assert.equal(mcpText('command', 'node', args), `node ${args[0]} mcp`);
    // Quoted where a shell would split it, and a Windows path in TOML has its backslashes escaped.
    assert.equal(mcpText('command', '/opt/my node/bin/node', ["/it's/x.mjs", 'mcp']), `'/opt/my node/bin/node' '/it'\\''s/x.mjs' mcp`);
    assert.equal(mcpText('command', 'C:\\Program Files\\nodejs\\node.exe', ['C:\\x.mjs', 'mcp'], true), '"C:\\Program Files\\nodejs\\node.exe" C:\\x.mjs mcp');
    assert.equal(mcpText('toml', 'node', ['C:\\x.mjs']), '[mcp_servers.open-artifacts]\ncommand = "node"\nargs = ["C:\\\\x.mjs"]');
  });

  it("an error's arguments are read back from the engine's English", () => {
    assert.deepEqual(errorArgs(AGENT_CODES.needs_replace, `${AGENT_CODES.needs_replace.replace('{path}', '/a b/c.d')} Fix: something`), { path: '/a b/c.d' });
    assert.equal(errorArgs(AGENT_CODES.needs_replace, 'Something else'), null);
    assert.deepEqual(errorArgs('No {thing} here.', 'No [x](y) here.'), { thing: '[x](y)' });
    // A sentence that ends with an argument gives it the rest.
    assert.deepEqual(errorArgs(AGENT_CODES.doubao_refused, 'Doubao did not take the plugin: 保存个人插件 个人插件包未通过平台检查。 - a: b.'), { detail: '保存个人插件 个人插件包未通过平台检查。 - a: b.' });
  });
});

describe('Agent plugins: Doubao Work’s ZIP, prompt and sign-in', () => {
  const ZIP_NAME = 'open-artifacts-doubao.zip';
  const PAGE = 'https://open.doubao.com/apps-plugin/oauth/device?user_code=ABCD-EFGH';
  const signInMessage = (url: string, code = 'ABCD-EFGH') => AGENT_CODES.doubao_sign_in.replace('{url}', url).replace('{code}', code);
  const PROMPT_COMMAND = 'node "/runtime/scripts/open-artifacts.mjs" agents install doubao';
  const GUIDE = {
    steps: [
      { code: 'guide-use-install', args: { command: 'open-artifacts agents install doubao' }, command: 'open-artifacts agents install doubao' },
      { code: 'guide-doubao-prompt', args: { command: PROMPT_COMMAND }, command: DOUBAO_PROMPT.replace('{command}', PROMPT_COMMAND) },
      { code: 'guide-doubao-use', args: {} },
    ],
  };
  /** A world with Doubao Work found, its ZIP at `<market>/doubao/` (`state`), and a downloads folder of its own. */
  function doubaoWorld(state: 'missing' | 'current' | 'outdated', options: { prepare?: 'ok' | 'fails'; prompt?: AgentAppsOptions['prompt'] } = {}) {
    const root = mkdtempSync(join(tmpdir(), 'oa-desktop-doubao-'));
    const market = join(root, 'agent-plugins', 'doubao');
    const zip = join(market, ZIP_NAME);
    const downloads = join(root, 'Downloads');
    mkdirSync(market, { recursive: true });
    if (state !== 'missing') writeFileSync(zip, `zip ${state === 'current' ? '0.26.0' : '0.25.0'}`);
    const doubao: ReturnType<typeof app> & { prepared: { path: string; state: string; version: string | null; zip: boolean } } = {
      ...app('doubao', 'Doubao Work', 'absent', state === 'current' ? ['install', 'guide'] : ['install', 'guide', 'prepare'], [], { method: 'cli' }),
      prepared: { path: zip, state, version: state === 'missing' ? null : state === 'current' ? '0.26.0' : '0.25.0', zip: true },
    };
    const list = { ...LIST, version: '0.26.0', apps: [doubao, app('cursor', 'Cursor', 'absent', ['install'])] };
    const world = fake(
      (args) => {
        if (args[1] === 'guide') return ok(GUIDE);
        if (args[1] === 'prepare') {
          if (options.prepare === 'fails') return { code: 1, stdout: JSON.stringify({ ok: false, error: { code: 'step_failed', message: 'A step failed: Zip the plugin. (x).' }, steps: [{ label: 'step-zip', command: null, code: null, tail: 'x' }] }), stderr: '' };
          writeFileSync(zip, 'zip 0.26.0');
          doubao.actions = ['install', 'guide'];
          doubao.prepared = { path: zip, state: 'current', version: '0.26.0', zip: true };
          return ok({ ok: true, steps: [{ label: 'step-zip', command: null, code: 0, tail: '' }], next: [], app: doubao });
        }
        if (args[1] === 'install') return { code: 1, stdout: JSON.stringify({ ok: false, error: { code: 'doubao_sign_in', message: signInMessage(PAGE) }, steps: [], app: doubao }), stderr: '' };
        return ok({ ok: true, steps: [] });
      },
      list,
      { downloads: () => downloads, ...(options.prompt ? { prompt: options.prompt } : {}) },
    );
    return { ...world, root, zip, downloads, done: () => rmSync(root, { recursive: true, force: true }) };
  }

  it('the row: Install or Update is the main button; Steps only while there is something to do, not once it is up to date', () => {
    const row = (state: string, actions: string[]) => rowActions({ actions, plugin: { state } });
    // Doubao Work with dbx: one click installs or updates; Steps and the ZIP are in the menu.
    assert.deepEqual(row('absent', ['install', 'guide', 'prepare']), { primary: 'install', rest: ['guide', 'prepare'] });
    assert.deepEqual(row('outdated', ['update', 'guide', 'prepare']), { primary: 'update', rest: ['guide', 'prepare'] });
    // Up to date (an upload Doubao has not taken in yet too): no main button, as for an app whose other action is Uninstall.
    assert.deepEqual(row('current', ['guide', 'prepare']), { primary: null, rest: ['guide', 'prepare'] });
    assert.deepEqual(row('current', ['guide', 'prepare', 'install']), { primary: null, rest: ['guide', 'prepare', 'install'] });
    assert.deepEqual(row('newer', ['guide']), { primary: null, rest: ['guide'] });
    assert.deepEqual(row('current', ['uninstall', 'guide']), { primary: null, rest: ['uninstall', 'guide'] });
    // With no dbx, or for an app installed only by hand, Steps is the way: the main button.
    assert.deepEqual(row('absent', ['guide', 'prepare']), { primary: 'guide', rest: ['prepare'] });
    assert.deepEqual(row('dev', ['guide']), { primary: 'guide', rest: [] });
    assert.deepEqual(row('outdated', ['guide', 'prepare']), { primary: 'guide', rest: ['prepare'] });
  });

  it('Download the ZIP makes it first when it is not there, saves it into the downloads folder by its version, and shows it', async () => {
    const w = doubaoWorld('missing');
    try {
      const view = await w.agents.open();
      assert.deepEqual(view.report?.apps[0]?.prepared, { path: w.zip, state: 'missing', version: null, zip: true });
      const answer = await w.agents.do({ act: 'zip', id: 'doubao' });
      assert.equal(answer.kind, 'saved', JSON.stringify(answer));
      if (answer.kind !== 'saved') return;
      const saved = join(w.downloads, 'open-artifacts-doubao-0.26.0.zip');
      assert.equal(answer.path, saved);
      assert.equal(answer.result?.action, 'prepare');
      assert.equal(readFileSync(saved, 'utf8'), 'zip 0.26.0');
      assert.deepEqual(w.actions(), ['agents prepare doubao --json']);
      assert.deepEqual(w.shown.reveal, [saved]);
      assert.deepEqual(w.agents.view().zips, { doubao: saved });
      // "Saved to …" is the answer: the prepare's own note is not left on the row or in the steps.
      assert.deepEqual(w.agents.view().results.filter((r) => r.subject === 'doubao' || r.action === 'prepare'), []);
      // Again: the ZIP is there at this version, so it is only copied, over the one of that name.
      writeFileSync(saved, 'older');
      assert.equal((await w.agents.do({ act: 'zip', id: 'doubao' })).kind, 'saved');
      assert.equal(readFileSync(saved, 'utf8'), 'zip 0.26.0');
      assert.deepEqual(w.actions(), ['agents prepare doubao --json']);
      await w.agents.do({ act: 'reveal', what: 'zip', id: 'doubao' });
      assert.deepEqual(w.shown.reveal, [saved, saved, saved]);
      // An app given no ZIP has none to download, nor to show.
      await assert.rejects(w.agents.do({ act: 'zip', id: 'cursor' }), { code: 'agents_not-offered' });
      await assert.rejects(w.agents.do({ act: 'reveal', what: 'zip', id: 'cursor' }), { code: 'agents_no-path' });
    } finally {
      w.done();
    }
  });

  it('Download the ZIP: an older one is made again first; a failed prepare saves nothing', async () => {
    const older = doubaoWorld('outdated');
    try {
      await older.agents.open();
      assert.equal((await older.agents.do({ act: 'zip', id: 'doubao' })).kind, 'saved');
      assert.deepEqual(older.actions(), ['agents prepare doubao --json']);
      assert.equal(readFileSync(join(older.downloads, 'open-artifacts-doubao-0.26.0.zip'), 'utf8'), 'zip 0.26.0');
    } finally {
      older.done();
    }
    const failing = doubaoWorld('missing', { prepare: 'fails' });
    try {
      await failing.agents.open();
      const answer = await failing.agents.do({ act: 'zip', id: 'doubao' });
      assert.equal(resultOf(answer).ok, false);
      assert.deepEqual(failing.shown.reveal, []);
      assert.deepEqual(failing.agents.view().zips, {});
    } finally {
      failing.done();
    }
  });

  it('Copy the prompt copies the guide’s prompt in this app’s words, running the command it names', async () => {
    for (const locale of ['zh', 'en'] as const) {
      const t = wordsFor(locale);
      const w = doubaoWorld('current', {
        prompt: (id, command) => {
          const key = `agents.prompt.${id}`;
          const text = t(key, { command });
          return text !== key ? text : null;
        },
      });
      try {
        await w.agents.open();
        assert.equal((await w.agents.do({ act: 'copy', what: 'prompt', id: 'doubao' })).kind, 'ok');
        assert.deepEqual(w.actions(), ['agents guide doubao --json'], 'the guide is read for it');
        const [copied] = w.shown.copy;
        assert.ok(copied?.includes(`\n\n${PROMPT_COMMAND}\n\n`), copied);
        if (locale === 'zh') assert.match(copied!, /^请在这台电脑上安装或升级豆包工作的 Open Artifacts 插件。/);
        else assert.equal(copied, DOUBAO_PROMPT.replace('{command}', PROMPT_COMMAND));
      } finally {
        w.done();
      }
    }
    // With no words of this app's, the guide's English.
    const plain = doubaoWorld('current');
    try {
      await plain.agents.open();
      await plain.agents.do({ act: 'copy', what: 'prompt', id: 'doubao' });
      assert.deepEqual(plain.shown.copy, [DOUBAO_PROMPT.replace('{command}', PROMPT_COMMAND)]);
      await assert.rejects(plain.agents.do({ act: 'copy', what: 'prompt', id: 'cursor' }), { code: 'agents_no-path' });
    } finally {
      plain.done();
    }
    // This app's English is the engine's.
    assert.equal((APP_WORDS.en as Record<string, string>)['agents.prompt.doubao'], DOUBAO_PROMPT);
  });

  it('the sign-in page an install asks for is opened from its result, and only when it is Doubao’s', async () => {
    const w = doubaoWorld('current');
    try {
      await w.agents.open();
      await assert.rejects(w.agents.do({ act: 'link', to: 'sign-in', id: 'doubao' }), { code: 'agents_no-path' }, 'no sign-in asked for yet');
      const result = resultOf(await w.agents.do({ act: 'run', id: 'doubao', action: 'install' }));
      assert.equal(result.error?.code, 'doubao_sign_in');
      await w.agents.do({ act: 'link', to: 'sign-in', id: 'doubao' });
      assert.deepEqual(w.shown.links, [PAGE]);
    } finally {
      w.done();
    }
    assert.deepEqual(signInOf(signInMessage(PAGE)), { url: PAGE, code: 'ABCD-EFGH' });
    for (const url of ['http://open.doubao.com/device', 'https://open.doubao.com.example.net/device', 'https://example.com/?x=open.doubao.com', 'https://user@open.doubao.com/', 'https://open.doubao.com:8443/', 'javascript:alert(1)']) {
      assert.equal(signInOf(signInMessage(url)), null, url);
    }
    assert.equal(signInOf(signInMessage(PAGE, 'not a code')), null);
    assert.equal(signInOf('Something else'), null);
  });
});

describe('Agent plugins: the words', () => {
  const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

  it("every code of the engine's has words in both languages, with the English's arguments", () => {
    const missing: string[] = [];
    for (const [code, english] of Object.entries(AGENT_CODES)) {
      for (const [lang, words] of Object.entries(APP_WORDS)) {
        const own: string | undefined = (words as Record<string, string>)[`agents.code.${code}`];
        if (own === undefined) missing.push(`${lang}: ${code}`);
        else assert.deepEqual(placeholders(own), placeholders(english), `${lang}: ${code}`);
      }
    }
    assert.deepEqual(missing, []);
  });

  it('every word the page, the menu and the notice name is there in both languages, with the same arguments', () => {
    const source = ['renderer/src/AgentApps.tsx', 'renderer/src/Sidebar.tsx', 'src/main.ts', 'src/menu.ts'].map((file) => readFileSync(join(APP, file), 'utf8')).join('\n');
    const keys = new Set([...source.matchAll(/\bt\('((?:agents|menu\.agents|nav\.agents)[\w.-]*)'/g)].map((m) => m[1]));
    for (const action of ['install', 'update', 'uninstall', 'migrate', 'repair', 'remove-legacy', 'prepare']) keys.add(`agents.action.${action}`);
    for (const code of ['uninstall', 'migrate', 'remove-legacy', 'remove-skill', 'replace', 'restart', 'approve']) {
      keys.add(`agents.confirm.title.${code}`);
      keys.add(`agents.confirm.yes.${code}`);
      keys.add(`agents.confirm.${code}`);
    }
    for (const code of ['replace', 'restart']) keys.add(`agents.confirm.${code}Unknown`);
    keys.add('agents.confirm.replaceCopy');
    keys.add('agents.code.replaces-other-source.copy');
    for (const code of ['unknown', 'not-offered', 'stale', 'busy', 'no-path', 'no-ticket']) keys.add(`agents.error.agents_${code}`);
    for (const kind of ['projects', 'update-all', 'update-apps']) keys.add(`agents.batch.${kind}`);
    for (const key of ['updateAll', 'updateAllTitle', 'toUpdate', 'upToDate', 'othersOnly']) keys.add(`agents.apps.${key}`);
    keys.add('agents.queue.apps');
    for (const state of ['absent', 'current', 'outdated', 'legacy', 'newer', 'broken', 'dev']) keys.add(`agents.badge.${state}`);
    for (const action of ['install', 'update', 'uninstall', 'migrate', 'repair', 'remove-legacy', 'prepare', 'other']) keys.add(`agents.busy.${action}`);
    for (const format of ['json', 'vscode', 'toml', 'command']) {
      keys.add(`agents.mcp.format.${format}`);
      keys.add(`agents.mcp.where.${format}`);
    }
    for (const key of ['nav.agents', 'menu.agents']) assert.ok(keys.has(key), key);
    assert.ok(keys.size > 60, String(keys.size));
    const zh = APP_WORDS.zh as Record<string, string>;
    const en = APP_WORDS.en as Record<string, string>;
    const missing = [...keys].filter((key) => !Object.hasOwn(zh, key) || !Object.hasOwn(en, key));
    assert.deepEqual(missing, []);
    for (const key of Object.keys(en).filter((k) => k.startsWith('agents.'))) assert.deepEqual(placeholders(zh[key] ?? ''), placeholders(en[key]), key);
  });
});
