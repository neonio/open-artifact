/**
 * Copies of runtime folders in the shared folder `<OPEN_ARTIFACTS_HOME>/runtime/<version>/`.
 *
 * The daemon keeps a copy of the newest runtime a host brought, so uninstalling that host does not take the computer
 * back to an older one. The kit makes the same copy before it starts a runtime that its host's package manager replaces
 * in place (`OwnRuntime.copy`, a plugin under `node_modules`): the daemon and its type servers then run from the copy,
 * and the host's folder is free to be replaced. On Windows a folder that a running process works in cannot be renamed
 * or removed, so a daemon running from the host's folder made the host's next update fail halfway.
 *
 * A copy is written to a staging folder beside the target and renamed into place, so nobody sees half a runtime; when
 * two processes copy the same version at once, the first rename wins and the other drops its own.
 */

import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { cp } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { LEGACY_RUNTIME, runtimeInfo, sharedRuntimesOf } from './runtimes.ts';

/** A new staging folder in the shared folder (same file system as the target, so the rename is atomic). */
export function stagingFolder(home: string, version: string): string {
  const root = sharedRuntimesOf(home);
  mkdirSync(root, { recursive: true });
  return join(root, `.staging-${version}-${process.pid}-${randomBytes(4).toString('hex')}`);
}

/** Moves a finished staging folder to `<home>/runtime/<version>`; an existing one wins (another process made it). */
export function publishFolder(home: string, staging: string, version: string): string {
  const target = join(sharedRuntimesOf(home), version);
  try {
    renameSync(staging, target);
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    if (!runtimeInfo(target)) throw error;
  }
  return target;
}

/** Whether a folder is a whole runtime: its entry and the daemon beside it (or the bundle of a 0.22 runtime). */
export function isWholeRuntime(dir: string): boolean {
  return !!runtimeInfo(dir) && [join('vendor', 'open-artifacts.mjs'), LEGACY_RUNTIME.bundle].some((bundle) => existsSync(join(dir, bundle)));
}

/** The copy of `version` in the shared folder, when there is one and it is that version. */
export function sharedCopyOf(home: string, version: string): string | null {
  const dir = join(sharedRuntimesOf(home), version);
  const info = runtimeInfo(dir);
  return info && (!info.version || info.version === version) ? dir : null;
}

/**
 * Whether a path met while copying the runtime folder `root` is copied: not inside a `node_modules` of the runtime's own.
 * Judged below `root`: a plugin's runtime folder is itself under its host's `node_modules`.
 */
export function copiedFromRuntime(root: string, path: string): boolean {
  return !relative(root, path).split(sep).includes('node_modules');
}

/**
 * Copies the runtime folder `dir` (without the `node_modules` inside it) to `<home>/runtime/<version>/` and returns that
 * folder. A copy already there is kept. Throws when the copy cannot be made, leaving nothing behind.
 */
export async function keepRuntimeCopy(home: string, dir: string, version: string): Promise<string> {
  const kept = sharedCopyOf(home, version);
  if (kept) return kept;
  const staging = stagingFolder(home, version);
  try {
    await cp(dir, staging, { recursive: true, verbatimSymlinks: true, filter: (from) => copiedFromRuntime(dir, from) });
    return publishFolder(home, staging, version);
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}
