/**
 * The `agents` engine's contract (`open-artifacts agents … --json`), from the command line's own source: its codes and
 * their English sentences, and the shapes it prints. One file, imported by path, with no imports of its own: the main
 * process and the window's page take only what they use from it. Beside it, what both sides of this app share about
 * it and that needs no Node: the folders a project's copy of the skill may go under, and reading an error's arguments
 * back from its English.
 */
export {
  AGENT_CODES,
  agentText,
  DOUBAO_PROMPT,
  type AgentAction,
  type AgentCode,
  type AgentMessage,
  type AgentMethod,
  type AgentPluginSource,
  type AgentPluginState,
  type AgentsActionResult,
  type AgentsReport,
} from '../../../packages/daemon/src/agent-apps/contract.ts';

/**
 * The skills folders of a project offered first, for its copy of the skill (`--subdir`) or a link to it (`--link`), with
 * the agent each one is known for (`null`: read by many). The first is where the copy goes by default.
 */
export const PROJECT_DIRS: readonly { dir: string; owner: string | null }[] = [
  { dir: '.agents/skills', owner: null },
  { dir: '.claude/skills', owner: 'Claude Code' },
  { dir: '.github/skills', owner: 'GitHub Copilot' },
];
/** Where a project's copy goes, and the folders linked to it, unless the person picks others. */
export const DEFAULT_PROJECT_DIR = '.agents/skills';
export const DEFAULT_PROJECT_LINKS: readonly string[] = ['.claude/skills'];
/** The most folders one project install links to the copy. */
export const MAX_PROJECT_LINKS = 12;

/**
 * A skills folder of a project as `--subdir` and `--link` take it, or null when it is not one: a relative path inside
 * the project (`/`-separated, at most six names of letters, digits, `.`, `_` and `-`, none of them `.` or `..`). A
 * trailing `/` or `/open-artifacts` is dropped, and `\` is read as `/`.
 */
export function projectDirOf(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 200) return null;
  const dir = value
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .replace(/\/open-artifacts$/, '');
  if (!dir || dir.startsWith('/') || dir.startsWith('~') || /^[a-z]:/i.test(dir)) return null;
  const names = dir.split('/');
  if (names.length > 6 || names.some((name) => !/^[A-Za-z0-9._-]+$/.test(name) || name === '.' || name === '..')) return null;
  return names.join('/');
}

/** The ways an MCP server entry is written: `mcpServers` JSON, VS Code's `mcp.json`, Codex's TOML, a command line. */
export const MCP_FORMATS = ['json', 'vscode', 'toml', 'command'] as const;
export type McpFormat = (typeof MCP_FORMATS)[number];

/** A word of a command line as a shell reads it (quoted when it needs to be; `windows`: cmd's double quotes). */
const shellWord = (word: string, windows: boolean) =>
  (windows ? /^[\w@%+=:,./\\-]+$/ : /^[\w@%+=:,./-]+$/).test(word) ? word : windows ? `"${word.replace(/"/g, '""')}"` : `'${word.replace(/'/g, `'\\''`)}'`;

/** The MCP server entry that runs `command` with `args`, written for `format`. */
export function mcpText(format: McpFormat, command: string, args: readonly string[], windows = false): string {
  switch (format) {
    case 'json':
      return JSON.stringify({ mcpServers: { 'open-artifacts': { command, args } } }, null, 2);
    case 'vscode':
      return JSON.stringify({ servers: { 'open-artifacts': { type: 'stdio', command, args } } }, null, 2);
    case 'toml':
      // A JSON string is a TOML basic string.
      return `[mcp_servers.open-artifacts]\ncommand = ${JSON.stringify(command)}\nargs = [${args.map((arg) => JSON.stringify(arg)).join(', ')}]`;
    case 'command':
      return [command, ...args].map((word) => shellWord(word, windows)).join(' ');
  }
}

/**
 * The arguments of a sentence the engine said in English, read back from its template (`{name}` each), or null when
 * the sentence is not that template's. An action's error carries only its code and its English (with a fix after it);
 * a template that ends with an argument gives it the rest of the sentence.
 */
export function errorArgs(template: string, message: string): Record<string, string> | null {
  const names: string[] = [];
  const source = template
    .split(/(\{\w+\})/)
    .map((part) => {
      const name = /^\{(\w+)\}$/.exec(part)?.[1];
      if (!name) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      names.push(name);
      return '([\\s\\S]*?)';
    })
    .join('');
  const match = new RegExp(`^${source}${/\{\w+\}$/.test(template) ? '$' : ''}`).exec(message);
  if (!match) return null;
  return Object.fromEntries(names.map((name, i) => [name, match[i + 1] ?? '']));
}

/** The actions a menu shows in the danger colour (never an app's main button). */
export const DANGER_ACTIONS: ReadonlySet<string> = new Set(['uninstall', 'remove-legacy']);

/**
 * An app's main button and the actions of its ⋯ menu: the first action offered is the main one, unless it removes
 * something, or it is the steps by hand of a plugin that is up to date already (or newer): there is nothing to do then,
 * as for an app whose only other action is Uninstall. Doubao Work's command line cannot remove a plugin, so its Steps
 * would otherwise stand where the other apps show no button.
 */
export function rowActions(app: { actions: readonly string[]; plugin: { state: string } }): { primary: string | null; rest: string[] } {
  const [first, ...rest] = app.actions;
  const idle = first === 'guide' && (app.plugin.state === 'current' || app.plugin.state === 'newer');
  return first && !DANGER_ACTIONS.has(first) && !idle ? { primary: first, rest } : { primary: null, rest: [...app.actions] };
}
