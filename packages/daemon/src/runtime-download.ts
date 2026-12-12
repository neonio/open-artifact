/**
 * Downloading a runtime (`@openartifactsai/cli`) from an npm registry and installing it in `<home>/runtime/<version>/`,
 * with nothing of the daemon: Node built-ins, the kit's runtime folders (`@openartifactsai/harness-kit`) and the
 * protocol's error. `runtime.ts` (the daemon's updates) and the Doubao plugin's launcher (`plugins/doubao/src/`, which
 * esbuild bundles into a file of its own) share it, so both read the npm configuration, check the transport, verify
 * the sha512 and unpack the tarball the same way.
 *
 * The registry: the one of the usual npm configuration (`$npm_config_<scope>:registry`, `$npm_config_registry`, then
 * the same keys of the user `.npmrc`, then of the global npmrc a variable names), unless the caller names one. Plain
 * `http` only for a loopback registry (a test, a local mirror). Requests carry no credentials, no cookies, nothing about
 * the person: only the address and a generic client name.
 *
 * An install downloads the version's tarball, refuses it unless its sha512 matches the registry's `dist.integrity`,
 * unpacks it with the reader below (plain files and folders only: no links, no absolute paths, no `..`) into a staging
 * folder beside the target, checks it is that version of the package, then renames it to `<home>/runtime/<version>/`.
 * Two installs at once each write their own staging folder; the one that renames second finds the target there and
 * drops its own. Nothing is left behind when a step fails.
 */

import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep, win32 } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { LEGACY_RUNTIME, RUNTIME_ENTRY, runtimeInfo, sharedRuntimesOf } from '@openartifactsai/harness-kit';
import { OpenArtifactsError, type RuntimeCheck } from '@openartifactsai/protocol';
import { legacyMachinePolicyFile, newOrLegacy } from './legacy.ts';

/** The npm package a runtime is. */
export const RUNTIME_PACKAGE = '@openartifactsai/cli';
/** The registry when nothing else names one. */
export const DEFAULT_REGISTRY = 'https://registry.npmjs.org/';
/** The largest tarball downloaded, and the most it may unpack to. */
const MAX_TARBALL = 256 << 20;
const MAX_UNPACKED = 1024 << 20;
/** The largest package metadata read. */
const MAX_METADATA = 32 << 20;
/** How long a staging folder may sit before it counts as left over by an install that was cut off. */
const STALE_STAGING_MS = 60 * 60_000;

/** A JSON file's content, or `fallback` when it is missing or not JSON. */
function readJsonFile<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

// ---- the machine policy -------------------------------------------------------------------------------------------

/** The machine policy file this computer's administrator may place (the one placed before 0.23 when only that is there). */
export function machinePolicyFile(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  if (env.OPEN_ARTIFACTS_MACHINE_POLICY) return env.OPEN_ARTIFACTS_MACHINE_POLICY;
  const file =
    platform === 'darwin'
      ? '/Library/Application Support/Open Artifacts/policy.json'
      : platform === 'win32'
        ? win32.join(env.ProgramData || 'C:\\ProgramData', 'Open Artifacts', 'policy.json')
        : '/etc/open-artifacts/policy.json';
  return newOrLegacy(file, legacyMachinePolicyFile(env, platform));
}

/** Whether runtime updates and downloads are off for the whole computer, and by what (a variable or the policy file). */
export function machineOff(env: NodeJS.ProcessEnv = process.env): string | null {
  if (/^(off|0|false|no|disabled)$/i.test(env.OPEN_ARTIFACTS_RUNTIME_UPDATE ?? '')) return 'OPEN_ARTIFACTS_RUNTIME_UPDATE';
  const file = machinePolicyFile(env);
  const policy = readJsonFile<{ runtimeUpdate?: unknown } | null>(file, null);
  return policy && /^(off|disabled)$/i.test(String(policy.runtimeUpdate ?? '')) ? file : null;
}

// ---- the registry ---------------------------------------------------------------------------------------------------

/** `key=value` lines of an `.npmrc`. */
function npmrc(file: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!file) return out;
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return out;
  }
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([^#;=\s][^=]*?)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) out[match[1]!] = match[2]!.replace(/^["']|["']$/g, '');
  }
  return out;
}

/**
 * The npm settings that name a registry for the package's scope: `@openartifactsai:registry`, then the one of the
 * scope runtimes were published under before the rename (`@open-artifact:registry`, {@link LEGACY_RUNTIME}), so a
 * mirror someone set up for the old scope still serves the updates.
 */
const REGISTRY_SCOPES = [RUNTIME_PACKAGE, LEGACY_RUNTIME.packageName].map((name) => `${name.split('/')[0]}:registry`);

/** A registry address ending with `/`. */
export const withSlash = (address: string): string => (address.endsWith('/') ? address : `${address}/`);

/**
 * The registry of npm's own configuration: `$npm_config_<scope>:registry` for {@link REGISTRY_SCOPES},
 * `$npm_config_registry`, then the same keys of the user `.npmrc` (`$NPM_CONFIG_USERCONFIG`, else `~/.npmrc`), then of
 * the global npmrc a variable names (`$NPM_CONFIG_GLOBALCONFIG`: an app that runs npm for its agent may set its mirror
 * there), then {@link DEFAULT_REGISTRY}. `named` (the caller's own setting) comes first. Always ends with `/`.
 */
export function npmRegistryUrl(env: NodeJS.ProcessEnv = process.env, named?: string | null): string {
  const lower = (name: string): string | undefined => env[name] ?? env[name.toUpperCase()];
  const user = npmrc(env.NPM_CONFIG_USERCONFIG || env.npm_config_userconfig || join(homedir(), '.npmrc'));
  const global = npmrc(env.NPM_CONFIG_GLOBALCONFIG || env.npm_config_globalconfig);
  const found =
    named ||
    REGISTRY_SCOPES.map((scope) => lower(`npm_config_${scope}`)).find(Boolean) ||
    lower('npm_config_registry') ||
    REGISTRY_SCOPES.map((scope) => user[scope]).find(Boolean) ||
    user.registry ||
    REGISTRY_SCOPES.map((scope) => global[scope]).find(Boolean) ||
    global.registry ||
    DEFAULT_REGISTRY;
  return withSlash(found);
}

/** Refuses an address that is not https, unless it is this computer (a test or a local mirror). */
export function checkTransport(address: string): URL {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new OpenArtifactsError('invalid_argument', `Not an address: ${address}`);
  }
  const loopback = /^(127\.\d+\.\d+\.\d+|localhost|\[::1\])$/i.test(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new OpenArtifactsError('not_granted', `Updates come only over https (${url.origin}).`, { fix: 'Use an https registry (OPEN_ARTIFACTS_REGISTRY, settings.json runtime.registry).' });
  }
  if (url.username || url.password) throw new OpenArtifactsError('not_granted', 'The registry address carries credentials; updates send none.');
  return url;
}

/** Called as a download goes: bytes received so far, and the total when the server said it. */
export type DownloadProgress = (received: number, total: number | null) => void;

/** Reads a response body, at most `limit` bytes; throws when it ends early or is larger. */
async function readBody(response: Response, limit: number, what: string, progress?: DownloadProgress): Promise<Buffer> {
  const length = Number(response.headers.get('content-length') ?? NaN);
  if (Number.isFinite(length) && length > limit) throw new OpenArtifactsError('too_large', `${what} is ${length} bytes, more than ${limit}.`);
  // fetch decodes a gzip or br body, whose content-length is then the encoded size (registry.npmmirror.com sends the
  // package metadata so): it says neither how much comes nor where the body ends.
  const encoded = !/^\s*(identity)?\s*$/i.test(response.headers.get('content-encoding') ?? '');
  const declared = encoded ? NaN : length;
  if (!response.body) throw new OpenArtifactsError('error', `${what}: no body.`);
  const total = Number.isFinite(declared) ? declared : null;
  progress?.(0, total);
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > limit) throw new OpenArtifactsError('too_large', `${what} is more than ${limit} bytes.`);
      chunks.push(Buffer.from(chunk));
      progress?.(size, total);
    }
  } catch (error) {
    if (error instanceof OpenArtifactsError) throw error;
    throw new OpenArtifactsError('download_failed', `${what} was interrupted: ${(error as Error)?.message ?? error}`);
  }
  if (Number.isFinite(declared) && size !== declared) throw new OpenArtifactsError('download_failed', `${what} ended after ${size} of ${declared} bytes.`);
  return Buffer.concat(chunks);
}

/** A GET with no credentials and nothing about the person: only the address and a generic client name. */
async function get(address: string, accept: string, timeoutMs: number): Promise<Response> {
  checkTransport(address);
  let response: Response;
  try {
    response = await fetch(address, {
      headers: { accept, 'user-agent': 'open-artifacts-runtime' },
      redirect: 'follow',
      credentials: 'omit',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new OpenArtifactsError('download_failed', `Could not reach ${new URL(address).origin}: ${(error as Error)?.message ?? error}`);
  }
  // A redirect may not take the request off https.
  checkTransport(response.url || address);
  if (!response.ok) throw new OpenArtifactsError(response.status === 404 ? 'not_found' : 'download_failed', `${new URL(address).origin} answered ${response.status}.`);
  return response;
}

/** One version of the package as the registry describes it. */
export interface PackageVersion {
  version: string;
  deprecated?: unknown;
  engines?: { node?: string };
  /** The Harness API versions it speaks (`openArtifact.protocols` in versions published before the rename). */
  openArtifacts?: { protocols?: unknown };
  dist?: { tarball?: string; integrity?: string; shasum?: string; unpackedSize?: number; attestations?: { url?: string; provenance?: { predicateType?: string } } };
}

/** The registry's metadata of the package. */
export interface Packument {
  name?: string;
  versions?: Record<string, PackageVersion>;
  'dist-tags'?: Record<string, string>;
}

/** Fetches the package's metadata from `registry` (an address ending with `/`). */
export async function fetchPackument(registry: string): Promise<Packument> {
  const address = `${withSlash(registry)}${RUNTIME_PACKAGE.replace('/', '%2f')}`;
  const response = await get(address, 'application/json', 20_000);
  const body = await readBody(response, MAX_METADATA, 'The package metadata');
  try {
    return JSON.parse(body.toString('utf8')) as Packument;
  } catch {
    throw new OpenArtifactsError('download_failed', 'The package metadata is not JSON.');
  }
}

/** The sha512 digests an SRI string names (`sha512-<base64>`), base64. */
export function sha512Of(integrity: unknown): string[] {
  if (typeof integrity !== 'string') return [];
  return integrity
    .trim()
    .split(/\s+/)
    .map((token) => /^sha512-([A-Za-z0-9+/]+={0,2})(?:\?.*)?$/.exec(token)?.[1])
    .filter((digest): digest is string => !!digest);
}

/** Throws unless `data`'s sha512 is one `integrity` names. A version without a sha512 is refused. */
export function verifyIntegrity(data: Uint8Array, integrity: unknown): void {
  const wanted = sha512Of(integrity);
  if (!wanted.length) throw new OpenArtifactsError('integrity_failed', 'The registry gives no sha512 integrity for this version; it is not installed.');
  const actual = createHash('sha512').update(data).digest('base64');
  if (!wanted.includes(actual)) {
    throw new OpenArtifactsError('integrity_failed', `The downloaded tarball does not match the registry's integrity (sha512-${actual.slice(0, 16)}…); it is not installed.`);
  }
}

/** What the registry says about an attestation of this version. */
export function attestationOf(manifest: PackageVersion): NonNullable<RuntimeCheck['attestation']> {
  const att = manifest.dist?.attestations;
  return {
    present: !!att,
    verified: false,
    ...(typeof att?.provenance?.predicateType === 'string' ? { predicateType: att.provenance.predicateType } : {}),
    ...(typeof att?.url === 'string' ? { url: att.url } : {}),
  };
}

// ---- the tarball ----------------------------------------------------------------------------------------------------

/** One entry of a tarball, as the reader keeps it. */
export interface TarEntry {
  /** Its path inside the package (`package/` taken off). */
  path: string;
  type: 'file' | 'dir';
  mode: number;
  data: Buffer;
}

const text = (block: Buffer, start: number, length: number): string => {
  const raw = block.subarray(start, start + length);
  const end = raw.indexOf(0);
  return raw.subarray(0, end < 0 ? raw.length : end).toString('utf8');
};

/** A numeric header field: octal text, or base-256 when its first byte has the high bit. */
function numeric(block: Buffer, start: number, length: number): number {
  const raw = block.subarray(start, start + length);
  if (raw[0]! & 0x80) {
    let value = raw[0]! & 0x7f;
    for (let i = 1; i < raw.length; i++) {
      value = value * 256 + raw[i]!;
      if (value > Number.MAX_SAFE_INTEGER) throw new OpenArtifactsError('bad_archive', 'A tar size is too large.');
    }
    return value;
  }
  const digits = raw.toString('latin1').replace(/[\0 ]+$/g, '').trim();
  if (!digits) return 0;
  if (!/^[0-7]+$/.test(digits)) throw new OpenArtifactsError('bad_archive', `A tar header field is not a number (${JSON.stringify(digits)}).`);
  return parseInt(digits, 8);
}

/** The `key=value` records of a pax header. */
function paxRecords(data: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  let at = 0;
  while (at < data.length) {
    const space = data.indexOf(0x20, at);
    if (space < 0) break;
    const length = Number(data.subarray(at, space).toString('latin1'));
    if (!Number.isInteger(length) || length <= 0 || at + length > data.length) throw new OpenArtifactsError('bad_archive', 'A pax header is malformed.');
    const record = data.subarray(space + 1, at + length - 1).toString('utf8');
    const eq = record.indexOf('=');
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1);
    at += length;
  }
  return out;
}

/**
 * The parts of a tar path, refused when it could land outside the folder it is unpacked into: absolute paths, drive
 * letters, `..`, backslashes and NUL. `.` and empty parts are dropped.
 */
export function safeTarPath(raw: string): string[] {
  if (raw.includes('\0') || raw.includes('\\')) throw new OpenArtifactsError('bad_archive', `The package has an unsafe path: ${JSON.stringify(raw)}.`);
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) throw new OpenArtifactsError('bad_archive', `The package has an absolute path: ${JSON.stringify(raw)}.`);
  const parts = raw.split('/').filter((part) => part !== '' && part !== '.');
  if (parts.includes('..')) throw new OpenArtifactsError('bad_archive', `The package has a path that leaves its folder: ${JSON.stringify(raw)}.`);
  return parts;
}

/**
 * Reads a tarball (gzip of ustar, pax and GNU long names as npm writes them) into its files and folders, with the
 * package's top folder (`package/`) taken off. Refuses links, devices and any other kind of entry, unsafe paths,
 * entries outside the one top folder, bad checksums and truncated data. Node built-ins only.
 */
export function readTarball(gz: Uint8Array): TarEntry[] {
  let tar: Buffer;
  try {
    tar = gunzipSync(gz, { maxOutputLength: MAX_UNPACKED });
  } catch (error) {
    throw new OpenArtifactsError('bad_archive', `The package is not a gzip tarball, or unpacks to too much: ${(error as Error)?.message ?? error}`);
  }
  const entries: TarEntry[] = [];
  let top: string | null = null;
  let offset = 0;
  let paxPath: string | null = null;
  let paxSize: number | null = null;
  let longName: string | null = null;
  let ended = false;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) {
      ended = true;
      break;
    }
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 0x20 : header[i]!;
    if (numeric(header, 148, 8) !== sum) throw new OpenArtifactsError('bad_archive', 'A tar header has a bad checksum.');
    const flag = header[156] === 0 ? '0' : String.fromCharCode(header[156]!);
    const size = paxSize ?? numeric(header, 124, 12);
    const start = offset + 512;
    const end = start + size;
    if (end > tar.length) throw new OpenArtifactsError('bad_archive', 'The tarball ends in the middle of an entry.');
    const data = tar.subarray(start, end);
    offset = start + Math.ceil(size / 512) * 512;
    if (flag === 'x') {
      const pax = paxRecords(data);
      paxPath = pax.path ?? null;
      paxSize = pax.size !== undefined ? Number(pax.size) : null;
      if (paxSize !== null && (!Number.isSafeInteger(paxSize) || paxSize < 0)) throw new OpenArtifactsError('bad_archive', 'A pax size is malformed.');
      continue;
    }
    if (flag === 'g') continue;
    if (flag === 'L') {
      longName = text(data, 0, data.length);
      continue;
    }
    const name = text(header, 0, 100);
    const magic = text(header, 257, 6);
    const prefix = magic.startsWith('ustar') ? text(header, 345, 155) : '';
    const raw = paxPath ?? longName ?? (prefix ? `${prefix}/${name}` : name);
    paxPath = null;
    paxSize = null;
    longName = null;
    if (flag !== '0' && flag !== '7' && flag !== '5') {
      const kind = flag === '1' ? 'a hard link' : flag === '2' ? 'a symbolic link' : `an entry of kind ${JSON.stringify(flag)}`;
      throw new OpenArtifactsError('bad_archive', `The package has ${kind} (${JSON.stringify(raw)}); it is not installed.`);
    }
    const parts = safeTarPath(raw);
    if (!parts.length) continue;
    top ??= parts[0]!;
    if (parts[0] !== top) throw new OpenArtifactsError('bad_archive', `The package has entries outside its folder ${top}/ (${JSON.stringify(raw)}).`);
    const path = parts.slice(1).join('/');
    if (!path) continue;
    entries.push({ path, type: flag === '5' ? 'dir' : 'file', mode: numeric(header, 100, 8) & 0o777, data: flag === '5' ? Buffer.alloc(0) : Buffer.from(data) });
  }
  // Without its end marker the archive was cut short (an entry may be missing).
  if (!ended) throw new OpenArtifactsError('bad_archive', 'The tarball ends in the middle of an entry, or before its end.');
  return entries;
}

/** Writes the entries into `dest` (a new, empty folder), each checked to stay inside it. */
export function writeEntries(entries: readonly TarEntry[], dest: string): void {
  const root = resolve(dest);
  mkdirSync(root, { recursive: true });
  for (const entry of entries) {
    const target = resolve(root, ...safeTarPath(entry.path));
    const rel = relative(root, target);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new OpenArtifactsError('bad_archive', `The package has a path outside its folder: ${entry.path}.`);
    if (entry.type === 'dir') {
      mkdirSync(target, { recursive: true, mode: 0o755 });
      continue;
    }
    mkdirSync(dirname(target), { recursive: true, mode: 0o755 });
    // A file only ever replaces a file the same tarball wrote: the folder is new and nothing here makes links.
    writeFileSync(target, entry.data, { mode: entry.mode & 0o111 ? 0o755 : 0o644 });
    chmodSync(target, entry.mode & 0o111 ? 0o755 : 0o644);
  }
}

// ---- installing -----------------------------------------------------------------------------------------------------

/** What is recorded beside an installed runtime (`<dir>/.install.json`). */
export interface InstallRecord {
  version: string;
  integrity: string;
  tarball: string;
  registry: string;
  installedAt: string;
  attestation: NonNullable<RuntimeCheck['attestation']>;
}

/** Moves a finished staging folder to `<home>/runtime/<version>`; an existing one wins (another process installed it). */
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

/** A new staging folder in the shared folder (same file system as the target, so the rename is atomic). */
export function stagingFolder(home: string, version: string): string {
  const root = sharedRuntimesOf(home);
  mkdirSync(root, { recursive: true });
  return join(root, `.staging-${version}-${process.pid}-${randomBytes(4).toString('hex')}`);
}

/** Removes the staging folders of `version` (all of them when none is named) left by an install cut off over an hour ago. */
export function removeStaleStaging(home: string, version?: string, now = Date.now()): void {
  const root = sharedRuntimesOf(home);
  let names: string[] = [];
  try {
    names = readdirSync(root);
  } catch {
    return;
  }
  for (const name of names) {
    if (!name.startsWith(version ? `.staging-${version}-` : '.staging-')) continue;
    try {
      if (now - statSync(join(root, name)).mtimeMs > STALE_STAGING_MS) rmSync(join(root, name), { recursive: true, force: true });
    } catch {
      /* gone */
    }
  }
}

/** What {@link installVersion} takes besides the version and the registry. */
export interface InstallOptions {
  /** The Open Artifacts home: the runtime goes in `<home>/runtime/<version>/`. */
  home: string;
  /** Told the one line that says what was installed. */
  log?: (line: string) => void;
  /** Told how the tarball's download goes. */
  progress?: DownloadProgress;
  /** How long the tarball's download may take in all (default two minutes). */
  timeoutMs?: number;
}

/**
 * Installs one version from the registry into the shared folder: downloads the tarball, verifies its sha512 against
 * the registry's integrity, unpacks it, checks it is that version of the package, then renames it into place.
 * Nothing is left behind when any step fails. A version already there is not downloaded again.
 */
export async function installVersion(manifest: PackageVersion, registry: string, options: InstallOptions): Promise<string> {
  const version = manifest.version;
  const existing = join(sharedRuntimesOf(options.home), version);
  if (runtimeInfo(existing)) return existing;
  const tarball = manifest.dist?.tarball;
  if (!tarball) throw new OpenArtifactsError('not_found', `${RUNTIME_PACKAGE}@${version} has no tarball in ${registry}.`);
  const response = await get(tarball, 'application/octet-stream', options.timeoutMs ?? 120_000);
  const data = await readBody(response, MAX_TARBALL, 'The tarball', options.progress);
  verifyIntegrity(data, manifest.dist!.integrity);
  const entries = readTarball(data);
  const staging = stagingFolder(options.home, version);
  try {
    writeEntries(entries, staging);
    const pkg = readJsonFile<{ name?: unknown; version?: unknown } | null>(join(staging, 'package.json'), null);
    if (pkg?.name !== RUNTIME_PACKAGE || pkg.version !== version) {
      throw new OpenArtifactsError('bad_archive', `The tarball is not ${RUNTIME_PACKAGE}@${version} (its package.json says ${String(pkg?.name)}@${String(pkg?.version)}).`);
    }
    if (!existsSync(join(staging, RUNTIME_ENTRY))) throw new OpenArtifactsError('bad_archive', `The tarball has no ${RUNTIME_ENTRY.split(sep).join('/')}.`);
    const record: InstallRecord = { version, integrity: String(manifest.dist!.integrity), tarball, registry, installedAt: new Date().toISOString(), attestation: attestationOf(manifest) };
    writeFileSync(join(staging, '.install.json'), `${JSON.stringify(record, null, 2)}\n`);
    const dir = publishFolder(options.home, staging, version);
    options.log?.(`installed ${RUNTIME_PACKAGE}@${version} in ${dir} (sha512 verified; attestation ${record.attestation.present ? 'present, not verified' : 'absent'})`);
    return dir;
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}
