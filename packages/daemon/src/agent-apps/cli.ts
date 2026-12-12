/**
 * `open-artifacts agents …`: the agent apps on this computer and their Open Artifacts plugin.
 *
 *   agents list [--json]
 *   agents install | update | uninstall | migrate | repair | remove-legacy <app> [--replace] [--restart-daemon] [--approve <fingerprint>] [--json]
 *   agents prepare <app> [--restart-daemon] [--json]
 *   agents update --all [--restart-daemon] [--json]
 *   agents guide <app> [--json]
 *   agents skill list [--json]
 *   agents skill install (--global [--dir <dir>] | --project <dir> [--subdir <dir>] [--link <dir>]... [--light]) [--restart-daemon] [--json]
 *   agents skill update | remove <path> [--restart-daemon] [--json]
 *
 * `prepare` assembles the plugin folder the steps by hand give an app (Hermes, Devin, ZCode), or writes the ZIP one is
 * given to upload (Doubao Work). `--approve` passes on the fingerprint an app asks the person to approve (Orca prints
 * it; `needs_approval` says it).
 * `skill install --project` writes a whole copy under `--subdir` (`.agents/skills`), or with `--light` only a SKILL.md
 * that runs the global copy (`--full`, the default, is still taken); each `--link` folder of the project gets a link to
 * it, so other agents read the same copy.
 * `list`, `guide` and `skill list` only read; everything else is the person's to do and is refused inside an agent
 * session (`agent-plugin`, `agent-skill`), but for one case: inside Doubao Work's session, `install doubao` and `update
 * doubao` (the prompt the guide gives asks Doubao's agent to run it). `--json` prints the `contract.ts` shapes; an action
 * that did not work exits 1.
 */

import { OpenArtifactsError } from '@openartifactsai/protocol';
import type { PersonAct, PluginAct } from '../agent-session.ts';
import { agentText, type AgentAction, type AgentAppStatus, type AgentGuide, type AgentSkillsReport, type AgentsActionResult, type AgentsBatchResult, type AgentsReport } from './contract.ts';
import { defaultContext, type AgentsContext } from './context.ts';
import { guideFor, listAgents, runAgentAction, updateAllAgents } from './engine.ts';
import { installSkill, removeSkill, skillsReport, updateSkill, type SkillPlace } from './skills.ts';

/** What the command line gives this module. */
export interface AgentsCommandIo {
  args: string[];
  out: (value: unknown) => void;
  /**
   * Ends the command when `act` is the person's and this runs inside an agent session; `plugin`, the app's plugin a
   * plain install or update changes (the one exception: Doubao Work's agent and its own plugin).
   */
  personOnly: (act: PersonAct, command: string, plugin?: PluginAct) => void;
  /** The engine's view of this computer (tests give their own). */
  context?: () => AgentsContext;
}

export const AGENTS_USAGE = `agents list [--json]
agents install | update | uninstall | migrate | repair | remove-legacy <app> [--replace] [--restart-daemon] [--approve <fingerprint>] [--json]
agents prepare <app> [--restart-daemon] [--json]
agents update --all [--restart-daemon] [--json]
agents guide <app> [--json]
agents skill list [--json]
agents skill install (--global [--dir <dir>] | --project <dir> [--subdir <dir>] [--link <dir>]... [--light]) [--restart-daemon] [--json]
agents skill update | remove <path> [--restart-daemon] [--json]`;

const ACTIONS: readonly AgentAction[] = ['install', 'update', 'uninstall', 'migrate', 'repair', 'remove-legacy', 'prepare'];

const has = (args: string[], name: string): boolean => {
  const i = args.indexOf(`--${name}`);
  if (i >= 0) args.splice(i, 1);
  return i >= 0;
};

const valueOf = (args: string[], name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const [, value] = args.splice(i, 2);
  if (value === undefined || value.startsWith('--')) throw new OpenArtifactsError('invalid_argument', `--${name} needs a value.`, { fix: AGENTS_USAGE });
  return value;
};

/** Every value of a flag that may be given more than once (`--link a --link b`), in order. */
const valuesOf = (args: string[], name: string): string[] => {
  const values: string[] = [];
  for (let value = valueOf(args, name); value !== undefined; value = valueOf(args, name)) values.push(value);
  return values;
};

/** Runs `open-artifacts agents <sub>`; returns the exit code. Throws `OpenArtifactsError` on a usage error. */
export async function agentsCommand(sub: string | undefined, io: AgentsCommandIo): Promise<number> {
  const { args, out } = io;
  const json = has(args, 'json');
  const ctx = (): AgentsContext => (io.context ?? defaultContext)();
  const flags = { replace: has(args, 'replace'), restartDaemon: has(args, 'restart-daemon') };
  const tail = (options: string[]): string => options.filter(Boolean).join(' ');
  switch (sub ?? 'list') {
    case 'list': {
      const report = await listAgents(ctx());
      out(json ? report : listText(report));
      return 0;
    }
    case 'guide': {
      const id = args[0];
      if (!id) throw new OpenArtifactsError('invalid_argument', 'agents guide <app>', { fix: AGENTS_USAGE });
      const guide = await guideFor(ctx(), id);
      out(json ? guide : guideText(guide));
      return 0;
    }
    case 'skill':
      return skillCommand(args.shift(), io, json, flags.restartDaemon, ctx);
    default: {
      const action = sub as AgentAction;
      if (!ACTIONS.includes(action)) throw new OpenArtifactsError('invalid_argument', `unknown agents command ${sub}`, { fix: AGENTS_USAGE });
      if (action === 'update' && has(args, 'all')) {
        io.personOnly('agent-plugin', tail(['open-artifacts agents update --all', flags.restartDaemon ? '--restart-daemon' : '']));
        const batch = await updateAllAgents(ctx(), { restartDaemon: flags.restartDaemon });
        out(json ? batch : batchText(batch));
        return batch.ok ? 0 : 1;
      }
      const approve = valueOf(args, 'approve');
      const id = args[0];
      if (!id) throw new OpenArtifactsError('invalid_argument', `agents ${action} <app>`, { fix: AGENTS_USAGE });
      // A plain install or update names the plugin it changes (Doubao Work's agent may do its own); with a flag, none.
      const plain = !flags.replace && !flags.restartDaemon && !approve && (action === 'install' || action === 'update');
      io.personOnly('agent-plugin', tail([`open-artifacts agents ${action} ${id}`, flags.replace ? '--replace' : '', flags.restartDaemon ? '--restart-daemon' : '', approve ? `--approve ${approve}` : '']), plain ? { app: id, action } : undefined);
      const result = await runAgentAction(ctx(), id, action, { ...flags, ...(approve ? { approve } : {}) });
      out(json ? result : resultText(result));
      return result.ok ? 0 : 1;
    }
  }
}

/** `agents skill <sub>`. */
async function skillCommand(sub: string | undefined, io: AgentsCommandIo, json: boolean, restartDaemon: boolean, ctx: () => AgentsContext): Promise<number> {
  const { args, out } = io;
  const restart = restartDaemon ? ' --restart-daemon' : '';
  switch (sub ?? 'list') {
    case 'list': {
      const context = ctx();
      const report = skillsReport(context, safeProfiles(context));
      out(json ? report : skillsText(report));
      return 0;
    }
    case 'install': {
      const global = has(args, 'global');
      const dir = valueOf(args, 'dir');
      const project = valueOf(args, 'project');
      const subdir = valueOf(args, 'subdir');
      const links = valuesOf(args, 'link');
      // A whole copy is the default; `--full` (which asked for it before) is still taken.
      const full = has(args, 'full');
      const light = has(args, 'light');
      if (global === !!project) throw new OpenArtifactsError('invalid_argument', 'agents skill install --global [--dir <dir>] | --project <dir> [--subdir <dir>] [--link <dir>]... [--light]', { fix: AGENTS_USAGE });
      if (global && links.length) throw new OpenArtifactsError('invalid_argument', '--link links a project’s other skills folders to its copy: it goes with --project.', { fix: AGENTS_USAGE });
      if (global && light) throw new OpenArtifactsError('invalid_argument', '--light makes a project’s copy run the global one: it goes with --project.', { fix: AGENTS_USAGE });
      if (full && light) throw new OpenArtifactsError('invalid_argument', '--full and --light ask for different copies: give one.', { fix: AGENTS_USAGE });
      const place: SkillPlace = global ? { global: true, ...(dir ? { dir } : {}) } : { global: false, project: project!, ...(subdir ? { subdir } : {}), ...(links.length ? { links } : {}), ...(light ? { light } : {}) };
      const command = global
        ? `open-artifacts agents skill install --global${dir ? ` --dir ${dir}` : ''}${restart}`
        : `open-artifacts agents skill install --project ${project}${subdir ? ` --subdir ${subdir}` : ''}${links.map((link) => ` --link ${link}`).join('')}${light ? ' --light' : ''}${restart}`;
      io.personOnly('agent-skill', command);
      const result = await installSkill(ctx(), place, { restartDaemon });
      out(json ? result : resultText(result));
      return result.ok ? 0 : 1;
    }
    case 'update':
    case 'remove': {
      const path = args[0];
      if (!path) throw new OpenArtifactsError('invalid_argument', `agents skill ${sub} <path>`, { fix: AGENTS_USAGE });
      io.personOnly('agent-skill', `open-artifacts agents skill ${sub} ${path}${restart}`);
      const result = sub === 'update' ? await updateSkill(ctx(), path, { restartDaemon }) : await removeSkill(ctx(), path, { restartDaemon });
      out(json ? result : resultText(result));
      return result.ok ? 0 : 1;
    }
    default:
      throw new OpenArtifactsError('invalid_argument', `unknown agents skill command ${sub}`, { fix: AGENTS_USAGE });
  }
}

function safeProfiles(ctx: AgentsContext): ReturnType<AgentsContext['profiles']> | null {
  try {
    return ctx.profiles();
  } catch {
    return null;
  }
}

/** One app, as lines. */
function appText(app: AgentAppStatus): string[] {
  const { plugin } = app;
  const version = plugin.version ? ` ${plugin.version}` : '';
  const source = plugin.source ? ` (${plugin.source})` : '';
  // What it was found by, at that path: an app found by its `.app` may also have a command line it is driven by (Doubao
  // Work's dbx), which is not where it was found.
  const at = app.app.by === 'bundle' ? (app.app.bundle ?? app.app.cli) : (app.app.cli ?? app.app.bundle);
  const where = app.app.found ? `found by ${app.app.by}${at ? `: ${at}` : ''}` : 'not found';
  const lines = [`${app.title} [${app.id}]  ${plugin.state}${version}${source}  ${where}`];
  if (plugin.path) lines.push(`  plugin: ${plugin.path}`);
  if (plugin.legacy) lines.push(`  old name: open-artifact ${plugin.legacy.version ?? '?'} at ${plugin.legacy.path ?? '?'}`);
  for (const note of app.notes) lines.push(`  - ${agentText(note)}`);
  if (app.actions.length) lines.push(`  actions: ${app.actions.join(', ')}`);
  return lines;
}

function listText(report: AgentsReport): string {
  const node = report.node.path ? `node ${report.node.version ?? '?'} (${report.node.path})${report.node.ok ? '' : ': older than 22.18, the plugins need 22.18 or newer'}` : 'node not found: the plugins need Node.js 22.18 or newer';
  const lines = [`Open Artifacts plugin ${report.version}; ${node}`, ''];
  for (const app of report.apps) lines.push(...appText(app), '');
  lines.push(...skillsText(report).split('\n'));
  return lines.join('\n').replace(/\n+$/, '');
}

function skillsText(report: Pick<AgentSkillsReport, 'skills' | 'skillTargets' | 'skillUpdates' | 'mcp'>): string {
  const copy = (skill: AgentSkillsReport['skills'][number]): string =>
    `${skill.state}${skill.version ? ` ${skill.version}` : ''}, ${skill.form}${skill.managed ? '' : ' (not installed here)'}`;
  const lines = ['Skill in the global folders:'];
  for (const target of report.skillTargets) {
    const skill = target.skill === null ? null : report.skills[target.skill];
    lines.push(`  ${target.display} (${target.title ?? 'shared'})  ${skill ? copy(skill) : 'not installed'}`);
  }
  const shown = new Set(report.skillTargets.map((target) => target.skill));
  const others = report.skills.filter((_, i) => !shown.has(i));
  const projects = others.filter((skill) => skill.scope === 'project');
  const elsewhere = others.filter((skill) => skill.scope !== 'project');
  if (elsewhere.length) {
    lines.push('Other global copies:');
    for (const skill of elsewhere) lines.push(`  ${skill.display}  ${copy(skill)}`);
  }
  lines.push('Projects:');
  if (!projects.length) lines.push('  none');
  for (const skill of projects) {
    const linked = skill.links?.length ? `, linked from ${skill.links.join(', ')}` : '';
    lines.push(`  ${skill.project?.display ?? skill.display}${skill.project ? ` (${skill.project.subdir}${linked})` : ''}  ${copy(skill)}`);
  }
  if (report.skillUpdates) lines.push(`${report.skillUpdates} cop${report.skillUpdates === 1 ? 'y' : 'ies'} can be updated: open-artifacts agents skill update <path>`);
  if (report.mcp) lines.push(`MCP server: ${[report.mcp.command, ...report.mcp.args].join(' ')}`);
  return lines.join('\n');
}

function guideText(guide: AgentGuide): string {
  // A step whose text to copy is not in its sentence (a prompt to paste) gets it after, indented.
  const shown = (step: AgentGuide['steps'][number]): string => {
    const sentence = agentText(step);
    if (!step.command || sentence.includes(step.command)) return sentence;
    return `${sentence}\n\n${step.command.replace(/^/gm, '   ')}\n`;
  };
  return guide.steps.map((step, i) => `${i + 1}. ${shown(step)}`).join('\n');
}

function resultText(result: AgentsActionResult): string {
  const lines: string[] = [];
  for (const step of result.steps) {
    const how = step.code === 0 ? 'ok' : step.code === null ? 'failed' : `exit ${step.code}`;
    lines.push(`${how.padEnd(7)} ${agentText({ code: step.label })}${step.command ? `  ${step.command}` : ''}`);
    if (step.code !== 0 && step.tail) lines.push(...step.tail.split(/\r?\n/).slice(-5).map((line) => `        ${line}`));
  }
  if (result.ok) lines.push(result.app ? `Done: ${result.app.title} is ${result.app.plugin.state}${result.app.plugin.version ? ` (${result.app.plugin.version})` : ''}.` : result.skill ? `Done: ${result.skill.path} (${result.skill.form}, ${result.skill.version ?? '?'}).` : 'Done.');
  else lines.push(`Not done: ${result.error?.message ?? 'it did not work'}`);
  for (const next of result.next) lines.push(`Next: ${agentText(next)}`);
  return lines.join('\n');
}

function batchText(batch: AgentsBatchResult): string {
  if (!batch.results.length) return 'Every plugin is up to date (or not installed here).';
  return batch.results.map((result) => `${result.app?.title ?? '?'}:\n${resultText(result).replace(/^/gm, '  ')}`).join('\n');
}
