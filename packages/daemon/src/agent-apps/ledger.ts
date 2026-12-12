/**
 * `<home>/agent-plugins/installs.json`: what the `agents` command installed, so the list knows its own work (a skill
 * copy in a project folder is found only here) and whoever reads it later knows when and how.
 *
 *   { "version": 1,
 *     "apps":   { "<app>": { "version", "method", "path", "at", "resource"? } },
 *     "skills": [ { "path", "form", "scope", "version", "at", "cli"?, "project"?, "links"? } ] }
 *
 * Read by the list (a missing or broken file is an empty one); written only by an action. Actions may run side by side
 * (Desktop runs one per app or folder at once), so a change holds `installs.json.lock` while it reads, changes and
 * writes the file, and none of them loses another's record.
 */

import { closeSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { agentInstallsOf, writeJson } from '../paths.ts';
import type { AgentMethod, SkillInstall } from './contract.ts';
import type { AgentsContext } from './context.ts';
import { readJsonFile, record, text } from './files.ts';

/**
 * One app's record. `resource`: an app that keeps the plugin on its own servers (Doubao Work's personal plugin, uploaded
 * with Doubao's command line): its id there and the version the app gave that upload (Doubao's own, `1.0.3`).
 */
export interface LedgerApp {
  version: string;
  method: AgentMethod;
  path: string;
  at: string;
  resource?: { id: string; version: string };
}

/**
 * One skill copy's record (`cli`: the command a light copy's SKILL.md runs; `project`: a project copy's project;
 * `links`: the project's other skills folders, `/`-separated, whose `open-artifacts` is a link to the copy).
 */
export interface LedgerSkill {
  path: string;
  form: SkillInstall['form'];
  scope: SkillInstall['scope'];
  version: string;
  at: string;
  cli?: string;
  project?: string;
  links?: string[];
}

/** The file. */
export interface Ledger {
  version: 1;
  apps: Record<string, LedgerApp>;
  skills: LedgerSkill[];
}

/** The ledger (an empty one when there is none). */
export function readLedger(ctx: AgentsContext): Ledger {
  const value = record(readJsonFile(agentInstallsOf(ctx.home)));
  const apps: Record<string, LedgerApp> = {};
  for (const [id, entry] of Object.entries(record(value?.apps) ?? {})) {
    const app = record(entry);
    const path = text(app?.path);
    if (!app || !path) continue;
    const resource = record(app.resource);
    const resourceId = text(resource?.id);
    apps[id] = {
      version: text(app.version) ?? '',
      method: (text(app.method) ?? 'cli') as AgentMethod,
      path,
      at: text(app.at) ?? '',
      ...(resourceId ? { resource: { id: resourceId, version: text(resource?.version) ?? '' } } : {}),
    };
  }
  const skills: LedgerSkill[] = [];
  for (const entry of Array.isArray(value?.skills) ? value.skills : []) {
    const skill = record(entry);
    const path = text(skill?.path);
    if (!skill || !path) continue;
    const links = Array.isArray(skill.links) ? skill.links.map(text).filter((link): link is string => !!link) : [];
    skills.push({
      path,
      form: skill.form === 'light' ? 'light' : 'full',
      scope: skill.scope === 'project' ? 'project' : 'global',
      version: text(skill.version) ?? '',
      at: text(skill.at) ?? '',
      ...(text(skill.cli) ? { cli: text(skill.cli)! } : {}),
      ...(text(skill.project) ? { project: text(skill.project)! } : {}),
      ...(links.length ? { links } : {}),
    });
  }
  return { version: 1, apps, skills };
}

/** Changes the ledger and writes it, holding its lock. */
export function updateLedger(ctx: AgentsContext, change: (ledger: Ledger) => void): void {
  withLedgerLock(agentInstallsOf(ctx.home), () => {
    const ledger = readLedger(ctx);
    change(ledger);
    writeJson(agentInstallsOf(ctx.home), ledger);
  });
}

/** How long a change waits for another's (they take milliseconds), and when a lock is left over from a crash. */
const LOCK_WAIT_MS = 10_000;
const LOCK_STALE_MS = 30_000;

/** Waits `ms` without giving up the thread (the ledger is written synchronously). */
const pause = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Whether the lock at `lock` was left by a process that is gone, or long ago. */
function staleLock(lock: string): boolean {
  try {
    if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) return true;
    const pid = Number(readFileSync(lock, 'utf8'));
    if (!Number.isInteger(pid) || pid <= 0) return false;
    process.kill(pid, 0);
    return false;
  } catch (error) {
    // No such process (ESRCH) is stale; one of another user (EPERM) is alive. A lock gone meanwhile is not stale: it
    // was let go, and taking the next try is enough; removing it then could remove the lock another change has just
    // taken (two changes would write at once, one losing the other's record: seen on Windows).
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

/** What identifies one taking of the lock: its holder's pid and the time it was made; null when there is none. */
function lockStamp(lock: string): string | null {
  try {
    return `${readFileSync(lock, 'utf8')}@${statSync(lock).mtimeMs}`;
  } catch {
    return null;
  }
}

/** Runs `run` holding `<file>.lock` (made with O_EXCL, holding this process's pid). */
export function withLedgerLock<T>(file: string, run: () => T): T {
  const lock = `${file}.lock`;
  mkdirSync(dirname(lock), { recursive: true });
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      const fd = openSync(lock, 'wx', 0o600);
      writeSync(fd, String(process.pid));
      closeSync(fd);
      break;
    } catch (error) {
      // EPERM on Windows: the lock is being removed while another process still reads it (a file pending deletion).
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST' && !(code === 'EPERM' && process.platform === 'win32')) throw error;
      // A lock nobody holds any more, or one held past all reason, is taken over: only when it is still the very lock
      // found so (same pid, same time). Its holder may have let it go and ended meanwhile, and another change taken
      // the lock again: removing that one would let two changes write at once (seen on Windows, actions side by side).
      const seen = lockStamp(lock);
      if (seen !== null && (staleLock(lock) || Date.now() > deadline) && lockStamp(lock) === seen) rmSync(lock, { force: true });
      else pause(20);
    }
  }
  try {
    return run();
  } finally {
    rmSync(lock, { force: true });
  }
}
