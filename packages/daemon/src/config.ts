/**
 * `open-artifacts config`: one place to read and set the settings that are plain values, in each of the three places
 * they are kept: the person's settings file, a project's own settings file, and the person's entry for one project.
 *
 * Settings with a command of their own (trusting a project, the default site, the runtime policy…) stay with it:
 * those commands check and confirm what a bare value cannot.
 */

import { existsSync, rmSync, rmdirSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import {
  DEFAULT_SHARE_ENDPOINT,
  LOCAL_SITE,
  OFFICIAL_SITE,
  OpenArtifactsError,
  SITE_NAME,
  sharingOf,
  siteNameFor,
  siteOrigin,
  ORCA_WAKE_MODES,
  PROJECT_SETTINGS_FILE,
  PROJECT_SETTINGS_KEYS,
  type ArtifactsLocation,
  type OrcaWakeMode,
  type ConfigListResponse,
  type ConfigScope,
  type ConfigSetRequest,
  type ConfigSetResponse,
} from '@openartifactsai/protocol';
import { files, readJson, samePath, writeJson } from './paths.ts';
import { projectMatcher, projectOf, projectPath } from './project.ts';
import { artifactsLocationOf, artifactsPlacement, loadSettings, projectArtifactsDirOf, savedSettings } from './settings.ts';
import { WAKE_LINE_MAX, wakeLine, wakeLineOf } from './orca-wake.ts';
import { sameService } from './web-share.ts';
import { checkShareEndpoint } from './web-share-client.ts';

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

const bad = (message: string, fix?: string): OpenArtifactsError => new OpenArtifactsError('invalid_argument', message, fix ? { fix } : undefined);

/** The keys `config set` sets, each with what its value must be. `project`: a project may set it too. */
const KEYS: Record<string, { project: boolean; parse(value: string, scope: ConfigScope): unknown }> = {
  artifactsLocation: {
    project: true,
    parse: (value) => artifactsLocationOf(value) ?? fail('artifactsLocation is home or workspace.'),
  },
  artifactsDir: {
    project: true,
    parse: (value, scope) => {
      const dir = value.trim();
      if (scope === 'user') return dir || fail('artifactsDir is a folder name.');
      return projectArtifactsDirOf(dir) ?? fail("A project's artifactsDir is a relative path inside the project.");
    },
  },
  homeWorkspace: {
    project: false,
    parse: (value) => {
      const dir = value.trim();
      return dir.startsWith('~') || isAbsolute(dir) ? dir : fail('homeWorkspace is an absolute path (or ~/...).');
    },
  },
  serverPort: {
    project: false,
    parse: (value) => {
      const port = Number(value);
      return Number.isInteger(port) && port > 0 && port < 65536 ? port : fail('serverPort is a port number.');
    },
  },
  // Nested keys (`share.endpoint` is `share: { endpoint }` in the file): the person's own only.
  'share.endpoint': {
    project: false,
    parse: (value) => checkShareEndpoint(value),
  },
  'share.enabled': {
    project: false,
    parse: (value) => onOff(value, 'share.enabled'),
  },
  'sharing.enabled': {
    project: false,
    parse: (value) => onOff(value, 'sharing.enabled'),
  },
  'sharing.defaultSite': {
    project: false,
    parse: (value) => {
      const name = value.trim();
      if (name.toLowerCase() === LOCAL_SITE) fail('sharing.defaultSite is a site on the web, not this network.');
      return SITE_NAME.test(name) ? name : fail('sharing.defaultSite is the name of a site (open-artifacts site list shows them).');
    },
  },
  'sharing.autoShare': {
    project: false,
    parse: (value) => {
      const v = value.trim().toLowerCase();
      return v === 'auto' || v === 'manual' ? v : fail('sharing.autoShare is auto or manual.');
    },
  },
  // Waking idle agents in Orca terminals (orca-wake.ts): the person's own only, as a line typed into a terminal is.
  'orca.wakeIdleAgents': {
    project: false,
    parse: (value) => {
      const v = value.trim().toLowerCase();
      return ORCA_WAKE_MODES.includes(v as OrcaWakeMode) ? v : fail('orca.wakeIdleAgents is auto (on where this computer has no screen), on or off.');
    },
  },
  'orca.wakeLine': {
    project: false,
    parse: (value) => wakeLineOf(value) ?? fail(`orca.wakeLine is one line of printable text, at most ${WAKE_LINE_MAX} characters, not starting with -.`),
  },
};

function onOff(value: string, key: string): boolean {
  const v = value.trim().toLowerCase();
  return v === 'true' || v === 'on' ? true : v === 'false' || v === 'off' ? false : fail(`${key} is true or false.`);
}

/**
 * The older keys `config set` still takes, written as the keys that replaced them (`sharing`), the older ones left as
 * they are: `share.enabled` is `sharing.enabled`; `share.endpoint` makes its address the default site (the official
 * site, or a site of its own). Removing one removes both, so the older value does not come back.
 */
function setSharingAlias(saved: Record<string, unknown>, key: string, value: unknown): void {
  const sharing = isObject(saved.sharing) ? { ...saved.sharing } : {};
  const put = (): void => {
    if (Object.keys(sharing).length) saved.sharing = sharing;
    else delete saved.sharing;
  };
  if (key === 'share.enabled') {
    if (value === null) {
      delete sharing.enabled;
      setSaved(saved, 'share.enabled', null);
    } else sharing.enabled = value;
    return put();
  }
  // share.endpoint
  if (value === null) {
    delete sharing.defaultSite;
    setSaved(saved, 'share.endpoint', null);
    return put();
  }
  const origin = siteOrigin(value) ?? String(value);
  if (sameService(DEFAULT_SHARE_ENDPOINT).includes(origin)) {
    sharing.defaultSite = OFFICIAL_SITE;
    return put();
  }
  const sites = isObject(sharing.sites) ? { ...sharing.sites } : {};
  const known = Object.entries(sharingOf({ ...(saved as object), sharing } as Parameters<typeof sharingOf>[0]).sites).find(([, site]) => site.url === origin)?.[0];
  const name = known ?? siteNameFor(origin, Object.keys(sharingOf(saved as Parameters<typeof sharingOf>[0]).sites));
  const site = isObject(sites[name]) ? { ...(sites[name] as Record<string, unknown>) } : {};
  if (site.url !== origin) {
    site.url = origin;
    site.addedAt ??= new Date().toISOString();
  }
  sites[name] = site;
  sharing.sites = sites;
  sharing.defaultSite = name;
  return put();
}

/** Reads a key of `saved`, nested for a dotted one (`share.endpoint`). */
function savedValue(saved: Record<string, unknown>, key: string): unknown {
  const [head, tail] = key.split('.', 2) as [string, string | undefined];
  if (tail === undefined) return saved[head];
  return isObject(saved[head]) ? (saved[head] as Record<string, unknown>)[tail] : undefined;
}

/** Sets (or removes, `null`) a key of `saved`, nested for a dotted one; an object left empty goes. */
function setSaved(saved: Record<string, unknown>, key: string, value: unknown): void {
  const [head, tail] = key.split('.', 2) as [string, string | undefined];
  if (tail === undefined) {
    if (value === null) delete saved[head];
    else saved[head] = value;
    return;
  }
  const inner = isObject(saved[head]) ? { ...(saved[head] as Record<string, unknown>) } : {};
  if (value === null) delete inner[tail];
  else inner[tail] = value;
  if (Object.keys(inner).length) saved[head] = inner;
  else delete saved[head];
}

/** Settings another command sets (it checks or confirms what a value alone cannot). */
const ELSEWHERE: Record<string, string> = {
  trustedProjects: 'open-artifacts types trust | untrust',
  disabledTypes: 'open-artifacts types enable | disable',
  cloud: 'open-artifacts remote default | auto',
  remotes: 'open-artifacts remote add | remove',
  runtime: 'open-artifacts runtime policy | pin',
  projects: 'open-artifacts config set <key> <value> --local, in the project',
  openInDesktop: "the Open Artifacts Desktop app's settings",
};

function fail(message: string): never {
  throw bad(message);
}

/** The keys `config set` knows, for messages. */
export const CONFIG_KEYS = Object.keys(KEYS);

function keyOf(name: unknown, scope: ConfigScope): string {
  const key = typeof name === 'string' ? name.trim() : '';
  if (ELSEWHERE[key]) throw bad(`${key} is set with ${ELSEWHERE[key]}.`);
  const known = KEYS[key];
  if (!known) throw bad(`${JSON.stringify(key)} is not a key config sets.`, `Keys: ${CONFIG_KEYS.join(', ')}.`);
  if (scope !== 'user' && !known.project) throw bad(`${key} is not a project's to set.`, `A project sets: ${PROJECT_SETTINGS_KEYS.join(', ')}.`);
  return key;
}

function workspaceOf(request: ConfigSetRequest): string {
  if (typeof request.workspace !== 'string' || !isAbsolute(request.workspace)) throw bad('workspace: the folder of the project (absolute).');
  return request.workspace;
}

/**
 * Sets (`value` a string) or removes (`value: null`) one key: in the person's settings file (`scope: "user"`, the
 * default), in the settings file of the project `workspace` is in (`project`), or in the person's `projects` entry for
 * that project (`local`). Only what is asked changes; every other key of the file stays as it is.
 */
export function configSet(request: ConfigSetRequest): ConfigSetResponse {
  const scope: ConfigScope = request.scope ?? 'user';
  if (scope !== 'user' && scope !== 'project' && scope !== 'local') throw bad('scope: user, project or local.');
  const key = keyOf(request.key, scope);
  const value = request.value === null || request.value === undefined ? null : KEYS[key]!.parse(String(request.value), scope);
  if (scope === 'user') {
    const saved = savedSettings();
    if (key === 'share.enabled' || key === 'share.endpoint') setSharingAlias(saved, key, value);
    else if (key.startsWith('sharing.')) {
      setSaved(saved, key, value);
      // Removing the new key removes the older one it replaced, so that one does not come back.
      if (value === null && key === 'sharing.enabled') setSaved(saved, 'share.enabled', null);
      if (value === null && key === 'sharing.autoShare' && isObject(saved.cloud)) setSaved(saved, 'cloud.publish', null);
    } else setSaved(saved, key, value);
    writeJson(files.settings(), saved);
    return { ok: true, key, value, scope, file: files.settings() };
  }
  const info = projectOf(workspaceOf(request));
  if (scope === 'local') {
    const saved = savedSettings();
    const entries = isObject(saved.projects) ? { ...saved.projects } : {};
    const same = projectMatcher(info.project);
    const name = Object.keys(entries).find((entry) => same(projectPath(entry))) ?? info.project;
    const entry = isObject(entries[name]) ? { ...(entries[name] as Record<string, unknown>) } : {};
    if (value === null) delete entry[key];
    else entry[key] = value;
    if (Object.keys(entry).length) entries[name] = entry;
    else delete entries[name];
    if (Object.keys(entries).length) saved.projects = entries;
    else delete saved.projects;
    writeJson(files.settings(), saved);
    return { ok: true, key, value, scope, file: files.settings(), project: info.project };
  }
  // The project's file where it is (one that has the name from before 0.23 stays at it); else a new one at its top.
  const file = info.configFile ?? join(info.dir, PROJECT_SETTINGS_FILE);
  if (samePath(file, files.settings())) throw bad('This folder has no project settings file of its own: that path is your own settings file.', 'Leave out --project.');
  const raw = existsSync(file) ? readJson<unknown>(file, null) : {};
  if (!isObject(raw)) throw bad(`${file} is not a JSON object.`, 'Fix or remove it first.');
  if (value === null) delete raw[key];
  else raw[key] = value;
  if (Object.keys(raw).length) writeJson(file, raw);
  else if (existsSync(file)) {
    // Nothing left: no empty file stays in the repository, nor the folder made for it.
    rmSync(file);
    try {
      rmdirSync(dirname(file));
    } catch {
      /* the folder holds other things */
    }
  }
  return { ok: true, key, value, scope, file, project: info.project };
}

/**
 * The settings in effect for a session of `harness` in `workspace`, each with where it comes from, and what of the
 * project's files is not used. `harnessDefault`: the harness profile's `policy.artifacts`.
 */
export function configList(workspace: string | null, harness: string | null, harnessDefault?: ArtifactsLocation): ConfigListResponse {
  const settings = loadSettings();
  const saved = savedSettings();
  const from = (key: string): 'user' | 'default' => (key in saved ? 'user' : 'default');
  // Sharing, the older keys read where the new ones are unset (`sharingOf`).
  const sharing = sharingOf(settings);
  const chosen = sharing.defaultSite && sharing.defaultSite !== OFFICIAL_SITE ? sharing.sites[sharing.defaultSite]?.url : undefined;
  const snapshotEndpoint = chosen ?? DEFAULT_SHARE_ENDPOINT;
  const endpointSet = savedValue(saved, 'sharing.defaultSite') !== undefined || savedValue(saved, 'share.endpoint') !== undefined;
  const enabledSet = savedValue(saved, 'sharing.enabled') !== undefined || savedValue(saved, 'share.enabled') !== undefined;
  const values: ConfigListResponse['values'] = {
    homeWorkspace: {
      value: settings.homeWorkspace,
      source: typeof saved.homeWorkspace === 'string' ? 'user' : process.env.OPEN_ARTIFACTS_HOME_WORKSPACE ? 'environment' : 'default',
    },
    serverPort: { value: settings.serverPort, source: process.env.OPEN_ARTIFACTS_PORT ? 'environment' : from('serverPort') },
    'share.endpoint': { value: snapshotEndpoint, source: endpointSet ? 'user' : 'default' },
    'share.enabled': { value: sharing.enabled, source: enabledSet ? 'user' : 'default' },
    'sharing.enabled': { value: sharing.enabled, source: enabledSet ? 'user' : 'default' },
    'sharing.defaultSite': { value: sharing.defaultSite, source: endpointSet || savedValue(saved, 'cloud.default') !== undefined ? 'user' : 'default' },
    'sharing.autoShare': { value: sharing.autoShare, source: savedValue(saved, 'sharing.autoShare') !== undefined || savedValue(saved, 'cloud.publish') !== undefined ? 'user' : 'default' },
    'orca.wakeIdleAgents': { value: settings.orca?.wakeIdleAgents ?? 'auto', source: settings.orca?.wakeIdleAgents ? 'user' : 'default' },
    'orca.wakeLine': { value: wakeLine(settings.orca?.wakeLine), source: wakeLineOf(settings.orca?.wakeLine) ? 'user' : 'default' },
  };
  if (!workspace) {
    const user = artifactsLocationOf(saved.artifactsLocation);
    return {
      file: files.settings(),
      workspace: null,
      harness,
      values: {
        artifactsLocation: user ? { value: user, source: 'user' } : harnessDefault ? { value: harnessDefault, source: 'harness' } : { value: 'home', source: 'default' },
        artifactsDir: { value: settings.artifactsDir, source: from('artifactsDir') },
        ...values,
      },
    };
  }
  const placement = artifactsPlacement(workspace, harnessDefault);
  const { layers } = placement;
  return {
    file: files.settings(),
    workspace,
    harness,
    values: {
      artifactsLocation: { value: placement.location, source: placement.locationSource },
      artifactsDir: { value: placement.artifactsDir, source: placement.artifactsDirSource },
      ...values,
    },
    project: {
      path: layers.info.project,
      file: layers.file,
      ...(layers.fileBroken ? { broken: true } : {}),
      settings: layers.project,
      ignored: layers.projectIgnored,
      local: layers.local,
      localIgnored: layers.localIgnored,
    },
  };
}
