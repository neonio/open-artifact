/**
 * Showing an agent's page in Orca, when this computer's browser cannot (no screen, as on a server) or the person said
 * so (`OPEN_ARTIFACTS_BROWSER=orca`).
 *
 * The case it is for: Orca's Remote Orca Server. `orca-ide serve` runs on a machine without a screen, and its
 * workspaces, terminals and agents run there; the Orca desktop on the person's computer is a client paired with it.
 * Run there, `orca tab create --url <url> --worktree active` opens a browser tab in the Orca workspace that holds the
 * folder it runs in, and the server puts it on the paired desktop. That tab's loopback traffic goes back to the
 * server, so the daemon's `http://127.0.0.1:<port>/…` address works in it.
 *
 * The command line runs in the agent's folder, as `orca-cli.ts` runs it: without a shell, each value one argument, and
 * without the variables that say which Orca terminal, pane, workspace or machine a command line runs for
 * ({@link ORCA_CONTEXT_ENV}): the daemon may have them from whichever agent's terminal started it, and they would send
 * the tab elsewhere. `ORCA_USER_DATA_PATH`, which says which Orca, is kept.
 */

import { statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { ORCA_CONTEXT_ENV, envelopeOf, orcaProgram, orcaRunner, saidBy, unknownFlag, type HostRun, type HostRunResult } from './orca-cli.ts';

export { ORCA_CONTEXT_ENV };

/** What `$OPEN_ARTIFACTS_BROWSER` says about opening pages by itself: never, in Orca only, or in the browser. */
export function automaticOpening(env: NodeJS.ProcessEnv = process.env): 'off' | 'orca' | 'browser' {
  const value = (env.OPEN_ARTIFACTS_BROWSER ?? '').trim();
  if (/^(none|off|0|false)$/i.test(value)) return 'off';
  return /^orca$/i.test(value) ? 'orca' : 'browser';
}

/** {@link openPageInOrca}'s options. */
export interface OrcaOpenOptions {
  /** Orca's command line, or `null` when it is not here (default: {@link orcaProgram}). */
  program?: string | null;
  run?: HostRun;
  /**
   * Where `OPEN_ARTIFACTS_BROWSER` and `OPEN_ARTIFACTS_ORCA` are read, and the environment the command line runs with,
   * less {@link ORCA_CONTEXT_ENV} (default: this process's).
   */
  env?: NodeJS.ProcessEnv;
  log?: (line: string) => void;
}

/** How long listing the tabs may take, ms. */
const LIST_TIMEOUT_MS = 8_000;
/** How long switching to a tab or opening one may take, ms. */
const OPEN_TIMEOUT_MS = 15_000;

/** The artifact id in a Shell page address (`…/a/<id>…`), or `null`. */
function pageArtifact(url: string): string | null {
  try {
    const match = new URL(url).pathname.match(/^\/a\/([^/]+)/);
    return match ? decodeURIComponent(match[1]!) : null;
  } catch {
    return null;
  }
}

/** Whether two Shell addresses show the same artifact on the same daemon (a panel or a query aside). */
export function samePage(a: string, b: string): boolean {
  try {
    const id = pageArtifact(a);
    return !!id && new URL(a).host === new URL(b).host && id === pageArtifact(b);
  } catch {
    return false;
  }
}

/** Whether `path` is a folder. */
function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Shows `viewUrl` in Orca's browser, in the Orca workspace that holds `workspace` (the agent's folder): switches to a
 * tab there that shows the same artifact already, else opens a new one, in front. Answers whether it was shown.
 * False at once when the person turned automatic opening off, for an address that is not http(s), a folder that is
 * not there, or no Orca command line; false when Orca cannot list that workspace's tabs (not running, or no workspace
 * holds the folder) or open one (no paired desktop shows pages).
 */
export async function openPageInOrca({ workspace, viewUrl }: { workspace: string; viewUrl: string }, options: OrcaOpenOptions = {}): Promise<boolean> {
  const env = options.env ?? process.env;
  const log = options.log ?? (() => {});
  if (automaticOpening(env) === 'off') return false;
  if (!/^https?:\/\//i.test(viewUrl)) return false;
  if (!isAbsolute(workspace) || !isFolder(workspace)) return false;
  const program = options.program !== undefined ? options.program : orcaProgram(env);
  if (!program) return false;
  const runner = orcaRunner(program, { ...(options.run ? { run: options.run } : {}), env });
  const orca = (args: string[], timeoutMs: number): Promise<HostRunResult> => runner(args, { cwd: workspace, timeoutMs });
  /** Runs with `--focus`, and again without it when this Orca does not know the flag. */
  const focused = async (args: string[]): Promise<HostRunResult> => {
    const ran = await orca([...args, '--focus'], OPEN_TIMEOUT_MS);
    return unknownFlag(ran, 'focus') ? orca(args, OPEN_TIMEOUT_MS) : ran;
  };
  const scope = ['--worktree', 'active'];

  const listed = await orca(['tab', 'list', ...scope, '--json'], LIST_TIMEOUT_MS);
  const tabs = envelopeOf(listed);
  if (!tabs?.ok) {
    log(`orca: no tabs listed for ${workspace}: ${saidBy(listed)}`);
    return false;
  }
  const open = (Array.isArray(tabs.result?.tabs) ? tabs.result.tabs : []).find(
    (tab): tab is { url: string; browserPageId: string } =>
      typeof tab?.url === 'string' && typeof tab.browserPageId === 'string' && !!tab.browserPageId && !tab.browserPageId.startsWith('-') && samePage(tab.url, viewUrl),
  );
  if (open) {
    const switched = await focused(['tab', 'switch', '--page', open.browserPageId, ...scope, '--json']);
    if (envelopeOf(switched)?.ok) return true;
    log(`orca: the tab of ${viewUrl} in ${workspace} did not come to the front (${saidBy(switched)}); a new tab instead`);
  }
  const created = await focused(['tab', 'create', '--url', viewUrl, ...scope, '--json']);
  if (envelopeOf(created)?.ok) return true;
  log(`orca: no tab opened for ${viewUrl} in ${workspace}: ${saidBy(created)}`);
  return false;
}
