/**
 * Stand-ins for the command lines of Claude Code, Codex, GitHub Copilot CLI, Grok Build, WorkBuddy, Hermes Agent, Pi,
 * OMP, OpenCode, Devin, Orca, DeepSeek Harness, Doubao's Dev CLI (`dbx`, also through `npx`) and Kimi Work (`kimi-daimon`), as far
 * as their plugin commands go, and for `node` rendering a skill (and saying its version) and `ps`: each writes
 * its registry the way the real one does (the shapes and the exit codes measured on macOS where the app was there,
 * `packages/daemon/test/fixtures/agent-apps/`), under the home folder it is given, and nothing else.
 *
 *   fakeAgentApp({ app, args, home, env })  →  { code, stdout, stderr }
 *
 * The `agents` engine's unit tests run it in process (as their `exec`); the e2e suite `agents` runs it as programs
 * (`fake-agent-bin.mjs`, behind a `claude`, `codex`, … script on PATH, or inside a fake `.app`).
 *
 * What each does, as the real one measured:
 *   claude   marketplace add repoints a name already added from another folder; install twice exits 0; uninstall of
 *            what is not installed exits 1; the cache (plugins/cache/<m>/<p>/<version>) is never cleaned
 *   codex    marketplace add of a name from another folder exits 1; plugin add again replaces the cached version;
 *            plugin remove always exits 0 and removes the cache
 *   copilot  marketplace add of a registered name exits 1 (even the same folder); uninstall leaves the key, false;
 *            marketplace remove exits 1 when the registered folder is gone
 *   grok     install of an installed name exits 1; update exits 0 and changes nothing; uninstall keeps the name in
 *            config.toml's enabled list
 *   workbuddy  (the command line inside WorkBuddy) runs only with CODEBUDDY_FORCE_LITE_WB_BUNDLE=1 and
 *            CODEBUDDY_CONFIG_DIR, and writes Claude Code's files there; marketplace add repoints a name already added
 *            from another folder; install, update and uninstall exit 0 when run again (update installs the folder's
 *            version); marketplace remove of a name not there exits 0 and prints "✘ Failed …"; signed out (a
 *            `fake-signed-out` file in that folder) every plugin command prints WorkBuddy's sentence and exits 1 (the
 *            real exit code is not measured)
 *   hermes   plugins enable|disable of a name with no folder in plugins/ exits 1; enable of one already on exits 0;
 *            config set writes plugins.entries (config.yaml, plus a JSON copy of the entries beside it)
 *   node     <launcher> skill install --command X --dir D: writes D/X/SKILL.md (generated-by: the version in the
 *            launcher's ../../vendor/runtime.json); a launcher that is not there exits 1; --version prints v22.18.0
 *   pi       install <source> replaces the settings.json entry of the same package; remove of one not listed exits 1
 *   omp      plugin install <name>@<version>; plugin uninstall of one not installed exits 1 (from its source, not run)
 *   opencode OpenCode 2.5.1 (`FAKE_OPENCODE_VERSION` says another; below 2 it has no `plugin` command): --version prints
 *            `opencode v2.5.1`; plugin add <spec> appends the string to `plugins` of the config folder's opencode.json (or
 *            the .jsonc that is there; the whole spec is compared: another version is a second entry, the same one exits 0
 *            with "already configured") and puts the package in the cache (`npm/<name>@<spec>/<n>/node_modules/<name>`);
 *            plugin remove <spec> takes the exact string (or an object's `package`) out, and of one not listed exits 0
 *            ("is not configured"); plugin list lists the entries (a rewritten file loses its comments, which the real
 *            one keeps)
 *   devin    signed out (no ~/.config/devin/fake-signed-in) every plugins command exits 1 with Devin's sentence;
 *            signed in, what it installed is in fake-plugins.json (where the real one keeps it is not known)
 *   orca     not running (no orca-runtime.json) a plugin command exits 1 with runtime_unavailable; status --json says
 *            whether it runs; open --json writes orca-runtime.json (with fake-open-fails there, it exits 1 with
 *            runtime_open_timeout); an install exits 3 with approval_required and the fingerprint until run again
 *            with --approve <it> (then kept for updates)
 *   dsh      plugin --profile <p> add|remove <package>: the profile's package.json and node_modules; the desktop
 *            profile must exist; remove of a missing package exits 1
 *   dsh-cli  npm's dsh (`@deepseek-ai/dsh`) on PATH: as dsh, but it refuses the desktop profile, and without a pnpm on
 *            PATH it exits 127 and says so
 *   dbx      Doubao's Dev CLI (1.0.1), its state in ~/.fake-dbx/state.json: auth status prints 已登录 or 尚未登录 (exit 0
 *            both); auth login --begin prints the page, the code it shows and the command with a new device code;
 *            --complete <it> signs in once the person approved it ({@link approveDbxSignIn}), else exits 1; list, pull,
 *            upload and status as measured (signed out: exit 1); upload gives a new plugin an id and version 1.0.0,
 *            and an existing one its next version; with ~/.fake-dbx/refuse, upload prints Doubao's refusal and exits 1
 *   npx      `npx -y @doubao-dev/cli@1 <args>`: dbx with those args (anything else exits 1)
 *   kimi-daimon  Kimi Work's command line (Kimi.app 3.2.31): runs only with a Node.js named (DAIMON_BUNDLE_NODE_BIN or
 *            --node; else exits 127 with the launcher's sentence); `kimi-plugin register-personal <folder> --share-dir
 *            <share> --json` writes <share>/daimon/plugin-market/personal/<name>.json (`sourcePath` the folder's real
 *            path; again from another folder, it is replaced) and prints `{"ok": true, …}`; a folder without
 *            kimi.plugin.json or its version, or a name installed with no registration (`kimi-plugin install`), prints
 *            `{"ok": false, "error"}` (Kimi's Chinese sentence) and exits 1. Installing and updating are the person's
 *            clicks in the app ({@link clickKimiInstall})
 *   ps       the lines of ~/.fake-ps
 */

import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, delimiter, join, relative, resolve, sep } from 'node:path';

const readJson = (file, fallback) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const writeJsonFile = (file, value) => {
  mkdirSync(resolve(file, '..'), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};
const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' });
const fail = (stderr, code = 1) => ({ code, stdout: '', stderr });
const now = () => new Date().toISOString();
const versionOf = (dir, manifest) => readJson(join(dir, manifest), {})?.version ?? null;

/** A marketplace folder's file and its plugin's folder. */
function marketOf(path, file) {
  const market = readJson(join(path, file), null);
  if (!market?.name) return null;
  return market;
}
function pluginSource(path, market, name) {
  const entry = (market.plugins ?? []).find((p) => p.name === name);
  if (!entry) return null;
  const source = typeof entry.source === 'string' ? entry.source : entry.source?.path;
  return source ? resolve(path, source) : null;
}
/** `p@m` → [p, m]. */
const split = (ref) => {
  const at = String(ref ?? '').lastIndexOf('@');
  return at > 0 ? [ref.slice(0, at), ref.slice(at + 1)] : [ref, null];
};

function claude(args, home, env) {
  const dir = env.CLAUDE_CONFIG_DIR || join(home, '.claude');
  const known = join(dir, 'plugins', 'known_marketplaces.json');
  const installed = join(dir, 'plugins', 'installed_plugins.json');
  const settings = join(dir, 'settings.json');
  const [, sub, a, b] = args;
  if (args[0] !== 'plugin') return fail('unknown command');
  if (sub === 'marketplace' && a === 'add') {
    const path = resolve(b);
    const market = marketOf(path, join('.claude-plugin', 'marketplace.json'));
    if (!market) return fail(`No marketplace at ${path}`);
    const k = readJson(known, {});
    k[market.name] = { source: { source: 'directory', path }, installLocation: path, lastUpdated: now() };
    writeJsonFile(known, k);
    const s = readJson(settings, {});
    s.extraKnownMarketplaces = { ...(s.extraKnownMarketplaces ?? {}), [market.name]: { source: { source: 'directory', path } } };
    writeJsonFile(settings, s);
    return ok(JSON.stringify({ name: market.name }));
  }
  if (sub === 'marketplace' && a === 'remove') {
    const k = readJson(known, {});
    if (!k[b]) return fail(`Marketplace ${b} not found`);
    delete k[b];
    writeJsonFile(known, k);
    const s = readJson(settings, {});
    if (s.extraKnownMarketplaces) delete s.extraKnownMarketplaces[b];
    writeJsonFile(settings, s);
    return ok();
  }
  if (sub === 'install' || sub === 'update') {
    const [name, marketName] = split(a);
    const k = readJson(known, {});
    const path = k[marketName]?.source?.path;
    const market = path ? marketOf(path, join('.claude-plugin', 'marketplace.json')) : null;
    const from = market ? pluginSource(path, market, name) : null;
    if (!from || !existsSync(from)) return fail(`Plugin ${a} not found`);
    const reg = readJson(installed, { version: 2, plugins: {} });
    if (sub === 'update' && !reg.plugins[a]) return fail(`Plugin ${a} is not installed`);
    const version = versionOf(from, join('.claude-plugin', 'plugin.json')) ?? '0.0.0';
    const installPath = join(dir, 'plugins', 'cache', marketName, name, version);
    rmSync(installPath, { recursive: true, force: true });
    cpSync(from, installPath, { recursive: true });
    reg.plugins[a] = [{ scope: 'user', installPath, version, installedAt: now(), lastUpdated: now() }];
    writeJsonFile(installed, reg);
    const s = readJson(settings, {});
    s.enabledPlugins = { ...(s.enabledPlugins ?? {}), [a]: true };
    writeJsonFile(settings, s);
    return ok(JSON.stringify({ installed: a, version }));
  }
  if (sub === 'uninstall') {
    const reg = readJson(installed, { version: 2, plugins: {} });
    if (!reg.plugins[a]) return fail(`Plugin ${a} is not installed`);
    delete reg.plugins[a];
    writeJsonFile(installed, reg);
    const s = readJson(settings, {});
    if (s.enabledPlugins) delete s.enabledPlugins[a];
    writeJsonFile(settings, s);
    return ok();
  }
  return fail('unknown plugin command');
}

/**
 * WorkBuddy's command line (CodeBuddy Code's, inside the app). Without CODEBUDDY_FORCE_LITE_WB_BUNDLE=1 the real one
 * fails, and without CODEBUDDY_CONFIG_DIR it would use CodeBuddy Code's `~/.codebuddy`: the fake refuses both.
 */
function workbuddy(args, home, env) {
  if (env.CODEBUDDY_FORCE_LITE_WB_BUNDLE !== '1') return fail('fake workbuddy: CODEBUDDY_FORCE_LITE_WB_BUNDLE=1 is not set, so the launcher fails');
  const dir = env.CODEBUDDY_CONFIG_DIR;
  if (!dir) return fail('fake workbuddy: CODEBUDDY_CONFIG_DIR is not set (the real one would use ~/.codebuddy, CodeBuddy Code’s folder)');
  if (args[0] !== 'plugin') return fail('unknown command');
  if (existsSync(join(dir, 'fake-signed-out'))) return fail('Authentication required. Please use /login command to sign in to your account');
  const known = join(dir, 'plugins', 'known_marketplaces.json');
  const installed = join(dir, 'plugins', 'installed_plugins.json');
  const settings = join(dir, 'settings.json');
  // It reads `.codebuddy-plugin/marketplace.json` first, then Claude Code's.
  const catalog = (path) => marketOf(path, join('.codebuddy-plugin', 'marketplace.json')) ?? marketOf(path, join('.claude-plugin', 'marketplace.json'));
  const [, sub, a, b] = args;
  if (sub === 'marketplace' && a === 'add') {
    const path = resolve(b);
    const market = catalog(path);
    if (!market) return fail(`✘ Failed to add marketplace: no marketplace in ${path}`);
    const k = readJson(known, {});
    k[market.name] = { manifestName: market.name, type: 'directory', source: { source: 'directory', path }, installLocation: path, description: market.metadata?.description ?? '', lastUpdated: now(), autoUpdate: false };
    writeJsonFile(known, k);
    return ok(`✔ Successfully added marketplace: ${market.name}`);
  }
  if (sub === 'marketplace' && a === 'remove') {
    const k = readJson(known, {});
    if (!k[b]) return ok(`✘ Failed to remove marketplace: Marketplace ${b} not found`);
    delete k[b];
    writeJsonFile(known, k);
    return ok(`✔ Successfully removed marketplace: ${b}`);
  }
  if (sub === 'install' || sub === 'update') {
    const [name, marketName] = split(a);
    const path = readJson(known, {})[marketName]?.source?.path;
    const market = path ? catalog(path) : null;
    const from = market ? pluginSource(path, market, name) : null;
    if (!from || !existsSync(from)) return fail(`✘ Failed to ${sub} plugin ${a}: not found in any marketplace`);
    const reg = readJson(installed, { version: 2, plugins: {} });
    if (sub === 'update' && !reg.plugins[a]) return fail(`✘ Failed to update plugin ${a}: not installed`);
    const version = versionOf(from, join('.codebuddy-plugin', 'plugin.json')) ?? '0.0.0';
    const installPath = join(dir, 'plugins', 'cache', marketName, name, version);
    rmSync(installPath, { recursive: true, force: true });
    cpSync(from, installPath, { recursive: true });
    reg.plugins[a] = [{ scope: 'user', installPath, version, installedAt: reg.plugins[a]?.[0]?.installedAt ?? now(), lastUpdated: now() }];
    writeJsonFile(installed, reg);
    const s = readJson(settings, {});
    s.enabledPlugins = { ...(s.enabledPlugins ?? {}), [a]: true };
    writeJsonFile(settings, s);
    return ok(`✔ Successfully ${sub === 'install' ? 'installed' : 'updated'} plugin: ${a}\nRun /reload-plugins to apply now, or start a new session`);
  }
  if (sub === 'uninstall') {
    const reg = readJson(installed, { version: 2, plugins: {} });
    delete reg.plugins[a];
    writeJsonFile(installed, reg);
    const s = readJson(settings, {});
    if (s.enabledPlugins) delete s.enabledPlugins[a];
    writeJsonFile(settings, s);
    return ok(`✔ Successfully uninstalled plugin: ${a}`);
  }
  return fail('unknown plugin command');
}

/** Codex's config.toml, as the few tables the fake writes. */
function readCodex(file) {
  const tables = {};
  let current = null;
  for (const line of (existsSync(file) ? readFileSync(file, 'utf8') : '').split(/\r?\n/)) {
    const header = /^\[(.+)\]$/.exec(line.trim());
    if (header) {
      current = header[1];
      tables[current] = tables[current] ?? {};
      continue;
    }
    const pair = /^(\w+)\s*=\s*(.+)$/.exec(line.trim());
    if (pair && current) tables[current][pair[1]] = JSON.parse(pair[2]);
  }
  return tables;
}
function writeCodex(file, tables) {
  mkdirSync(resolve(file, '..'), { recursive: true });
  const text = Object.entries(tables)
    .map(([name, values]) => `[${name}]\n${Object.entries(values).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join('\n')}\n`)
    .join('\n');
  writeFileSync(file, text);
}

function codex(args, home, env) {
  const dir = env.CODEX_HOME || join(home, '.codex');
  const config = join(dir, 'config.toml');
  const [, sub, a, b] = args;
  if (args[0] !== 'plugin') return fail('unknown command');
  const tables = readCodex(config);
  if (sub === 'marketplace' && a === 'add') {
    const path = resolve(b);
    const market = marketOf(path, join('.agents', 'plugins', 'marketplace.json'));
    if (!market) return fail(`No marketplace at ${path}`);
    const key = `marketplaces.${market.name}`;
    if (tables[key] && tables[key].source !== path) return fail(`marketplace ${market.name} is already added from ${tables[key].source}`);
    tables[key] = { source_type: 'local', source: path };
    writeCodex(config, tables);
    return ok(`Added marketplace ${market.name}`);
  }
  if (sub === 'marketplace' && a === 'remove') {
    if (!tables[`marketplaces.${b}`]) return fail(`marketplace ${b} not found`);
    delete tables[`marketplaces.${b}`];
    writeCodex(config, tables);
    return ok();
  }
  if (sub === 'add') {
    const [name, marketName] = split(a);
    const path = tables[`marketplaces.${marketName}`]?.source;
    const market = path ? marketOf(path, join('.agents', 'plugins', 'marketplace.json')) : null;
    const from = market ? pluginSource(path, market, name) : null;
    if (!from || !existsSync(from)) return fail(`plugin ${a} not found`);
    const version = versionOf(from, 'plugin.json') ?? '0.0.0';
    const cache = join(dir, 'plugins', 'cache', marketName, name);
    rmSync(cache, { recursive: true, force: true });
    cpSync(from, join(cache, version), { recursive: true });
    tables[`plugins."${a}"`] = { enabled: true };
    writeCodex(config, tables);
    return ok(JSON.stringify({ installed: a, version }));
  }
  if (sub === 'remove') {
    const [name, marketName] = split(a);
    delete tables[`plugins."${a}"`];
    writeCodex(config, tables);
    if (marketName) rmSync(join(dir, 'plugins', 'cache', marketName, name), { recursive: true, force: true });
    return ok();
  }
  return fail('unknown plugin command');
}

function copilot(args, home) {
  const settings = join(home, '.copilot', 'settings.json');
  const [, sub, a, b] = args;
  if (args[0] !== 'plugin') return fail('unknown command');
  const s = readJson(settings, {});
  s.extraKnownMarketplaces = s.extraKnownMarketplaces ?? {};
  s.enabledPlugins = s.enabledPlugins ?? {};
  if (sub === 'marketplace' && a === 'add') {
    const path = resolve(b);
    const market = marketOf(path, join('.github', 'plugin', 'marketplace.json'));
    if (!market) return fail(`No marketplace at ${path}`);
    if (s.extraKnownMarketplaces[market.name]) return fail(`Marketplace "${market.name}" is already registered`);
    s.extraKnownMarketplaces[market.name] = { source: { source: 'directory', path } };
    writeJsonFile(settings, s);
    return ok(`Marketplace "${market.name}" added`);
  }
  if (sub === 'marketplace' && a === 'remove') {
    const entry = s.extraKnownMarketplaces[b];
    if (!entry) return fail(`Marketplace "${b}" not found`);
    if (!marketOf(entry.source.path, join('.github', 'plugin', 'marketplace.json'))) return fail(`Failed to load marketplace "${b}"`);
    delete s.extraKnownMarketplaces[b];
    writeJsonFile(settings, s);
    return ok();
  }
  if (sub === 'install') {
    const [name, marketName] = split(a);
    const entry = s.extraKnownMarketplaces[marketName];
    const market = entry ? marketOf(entry.source.path, join('.github', 'plugin', 'marketplace.json')) : null;
    if (!market || !pluginSource(entry.source.path, market, name)) return fail(`Plugin "${a}" not found`);
    s.enabledPlugins[a] = true;
    writeJsonFile(settings, s);
    return ok(`Plugin "${a}" installed`);
  }
  if (sub === 'uninstall') {
    if (!(a in s.enabledPlugins)) return fail(`Plugin "${a}" is not installed`);
    s.enabledPlugins[a] = false;
    writeJsonFile(settings, s);
    return ok(`Plugin "${a}" uninstalled`);
  }
  return fail('unknown plugin command');
}

function grok(args, home) {
  const dir = join(home, '.grok');
  const registry = join(dir, 'installed-plugins', 'registry.json');
  const [, sub, a] = args;
  if (args[0] !== 'plugin') return fail('unknown command');
  const reg = readJson(registry, { version: 1, repos: {} });
  const holding = (name) => Object.keys(reg.repos).find((key) => reg.repos[key].plugins?.[name]);
  if (sub === 'install') {
    const from = resolve(a);
    const manifest = readJson(join(from, '.grok-plugin', 'plugin.json'), null);
    if (!manifest?.name) return fail(`No plugin at ${from}`);
    if (holding(manifest.name)) return fail(`Plugin ${manifest.name} is already installed`);
    const key = `${basename(from)}-${Math.random().toString(16).slice(2, 10)}`;
    const path = join(dir, 'installed-plugins', key);
    cpSync(from, path, { recursive: true });
    reg.repos[key] = { kind: { type: 'Local', source_path: from }, installed_at: now(), updated_at: now(), path, plugins: { [manifest.name]: { version: manifest.version } } };
    writeJsonFile(registry, reg);
    const config = join(dir, 'config.toml');
    const enabled = new Set([...(existsSync(config) ? readFileSync(config, 'utf8') : '').matchAll(/"([^"]+)"/g)].map((m) => m[1]));
    enabled.add(manifest.name);
    writeFileSync(config, `[plugins]\nenabled = ${JSON.stringify([...enabled])}\n`);
    return ok(`Installed ${manifest.name} ${manifest.version}`);
  }
  if (sub === 'uninstall') {
    const key = holding(a);
    if (!key) return fail(`Plugin ${a} is not installed`);
    rmSync(reg.repos[key].path, { recursive: true, force: true });
    delete reg.repos[key];
    writeJsonFile(registry, reg);
    return ok(`Uninstalled ${a}`);
  }
  if (sub === 'update') return ok('Everything is up to date');
  return fail('unknown plugin command');
}

/** Hermes's `config.yaml`: the plugin lists (block lists, as Hermes writes them) and the entries set. */
function readHermes(file) {
  const lines = existsSync(file) ? readFileSync(file, 'utf8').split(/\r?\n/) : [];
  const list = (key) => {
    const at = lines.findIndex((line) => line === `  ${key}:`);
    const out = [];
    for (let i = at + 1; at >= 0 && i < lines.length && lines[i].startsWith('    - '); i++) out.push(lines[i].slice(6).trim());
    return out;
  };
  const entries = readJson(`${file}.entries.json`, {});
  return { enabled: list('enabled'), disabled: list('disabled'), entries };
}
function writeHermes(file, config) {
  const block = (key, items) => (items.length ? [`  ${key}:`, ...items.map((item) => `    - ${item}`)] : [`  ${key}: []`]);
  const entries = Object.entries(config.entries).flatMap(([name, values]) => [`    ${name}:`, ...Object.entries(values).map(([k, v]) => `      ${k}: ${v}`)]);
  mkdirSync(resolve(file, '..'), { recursive: true });
  writeFileSync(file, ['plugins:', ...block('enabled', config.enabled), ...block('disabled', config.disabled), ...(entries.length ? ['  entries:', ...entries] : []), ''].join('\n'));
  writeJsonFile(`${file}.entries.json`, config.entries);
}

/** Hermes Agent 0.23.4: `plugins enable|disable` of a name with a folder in `plugins/` (else exit 1), `config set`. */
function hermes(args, home, env) {
  const dir = env.HERMES_HOME || join(home, '.hermes');
  const file = join(dir, 'config.yaml');
  const [group, sub, name, value] = args;
  const config = readHermes(file);
  if (group === 'plugins' && (sub === 'enable' || sub === 'disable')) {
    if (!existsSync(join(dir, 'plugins', name))) return fail(`No plugin named '${name}'. Run \`hermes plugins list\` to see the exact names.`);
    const on = sub === 'enable';
    if ((on ? config.enabled : config.disabled).includes(name)) return ok(`Plugin '${name}' is already ${on ? 'enabled' : 'disabled'}.`);
    config.enabled = on ? [...config.enabled, name] : config.enabled.filter((item) => item !== name);
    config.disabled = on ? config.disabled.filter((item) => item !== name) : [...config.disabled, name];
    writeHermes(file, config);
    return ok(on ? `✓ Plugin ${name} enabled.\n  Non-interactive session: capabilities NOT granted (fail closed).` : `⊘ Plugin ${name} disabled.`);
  }
  if (group === 'config' && sub === 'set') {
    const match = /^plugins\.entries\.([^.]+)\.(.+)$/.exec(name ?? '');
    if (!match) return fail(`unknown key ${name}`);
    config.entries[match[1]] = { ...(config.entries[match[1]] ?? {}), [match[2]]: value };
    writeHermes(file, config);
    return ok(`✓ Set ${name} = ${value} in ${file}`);
  }
  return fail('unknown command', 2);
}

/** `node <launcher> skill install --command X --dir D --harness H`: the skill the launcher's runtime renders. */
function node(args) {
  if (args[0] === '--version') return ok('v22.18.0');
  const [script, group, sub, ...rest] = args;
  if (!script || !existsSync(script)) return fail(`Error: Cannot find module '${script}'`);
  if (group !== 'skill' || sub !== 'install') return fail('unknown command');
  const flag = (name) => rest[rest.indexOf(`--${name}`) + 1];
  const version = readJson(join(script, '..', '..', 'vendor', 'runtime.json'), {})?.version ?? '0.0.0';
  const file = join(flag('dir'), flag('command'), 'SKILL.md');
  if (existsSync(file) && !/^generated-by:/m.test(readFileSync(file, 'utf8'))) return fail(`${file} was not written by Open Artifacts: it stays.`);
  mkdirSync(resolve(file, '..'), { recursive: true });
  writeFileSync(file, `---\nname: ${flag('command')}\ndescription: Open Artifacts for ${flag('harness')}\ngenerated-by: open-artifacts ${version}\netag: fake\n---\n\nThe skill.\n`);
  return ok(`Wrote ${file} (etag fake).`);
}

/** An npm source's name and version (`npm:pi-open-artifacts@0.25.0`, `omp-open-artifacts@0.25.0`). */
const npmSpec = (source) => {
  const spec = String(source ?? '').replace(/^npm:/, '');
  const at = spec.indexOf('@', 1);
  return at > 0 ? [spec.slice(0, at), spec.slice(at + 1)] : [spec, null];
};
const placePackage = (modules, name, version) => {
  rmSync(join(modules, name), { recursive: true, force: true });
  writeJsonFile(join(modules, name, 'package.json'), { name, version: version ?? '0.0.0' });
};

/** Pi: `install <source>` replaces the settings entry of the same package; `remove` of what is not listed exits 1. */
function pi(args, home, env) {
  const dir = env.PI_CODING_AGENT_DIR || join(home, '.pi', 'agent');
  const settings = join(dir, 'settings.json');
  const [sub, source] = args;
  const s = readJson(settings, {});
  const packages = Array.isArray(s.packages) ? s.packages : [];
  const [name, version] = npmSpec(source);
  const same = (entry) => npmSpec(typeof entry === 'string' ? entry : entry?.source)[0] === name;
  if (sub === 'install') {
    writeJsonFile(settings, { ...s, packages: [...packages.filter((entry) => !same(entry)), source] });
    placePackage(join(dir, 'npm', 'node_modules'), name, version);
    return ok(`Installing ${source}...\nInstalled ${source}`);
  }
  if (sub === 'remove' || sub === 'uninstall') {
    if (!packages.some(same)) return fail(`No matching package found for ${source}`);
    writeJsonFile(settings, { ...s, packages: packages.filter((entry) => !same(entry)) });
    rmSync(join(dir, 'npm', 'node_modules', name), { recursive: true, force: true });
    return ok(`Removed ${source}`);
  }
  return fail('unknown command');
}

/** OMP (as read from its source): `plugin install <name>@<version>`, `plugin uninstall <name>` (not installed: exit 1). */
function omp(args, home) {
  const dir = join(home, '.omp', 'plugins');
  const [group, sub, spec] = args;
  if (group !== 'plugin') return fail('unknown command');
  const pkg = readJson(join(dir, 'package.json'), {});
  const deps = pkg.dependencies ?? {};
  if (sub === 'install') {
    const [name, version] = npmSpec(spec);
    writeJsonFile(join(dir, 'package.json'), { ...pkg, dependencies: { ...deps, [name]: version ?? 'latest' } });
    placePackage(join(dir, 'node_modules'), name, version);
    return ok(`✓ Installed ${name}@${version}`);
  }
  if (sub === 'uninstall') {
    if (!(spec in deps)) return fail(`✗ ${spec} is not installed`);
    delete deps[spec];
    writeJsonFile(join(dir, 'package.json'), { ...pkg, dependencies: deps });
    rmSync(join(dir, 'node_modules', spec), { recursive: true, force: true });
    return ok(`✓ Uninstalled ${spec}`);
  }
  return fail('unknown plugin command');
}

/** The text of a JSONC file as JSON (comments and trailing commas out; strings whole). */
const plainJson = (source) =>
  source
    .replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (match) => (match.startsWith('"') ? match : ''))
    .replace(/"(?:[^"\\]|\\.)*"|,(\s*[\]}])/g, (match, closing) => (closing === undefined ? match : closing));

/** OpenCode 2 (measured with 2.5.1): `plugin add|remove <spec>` edit `plugins` in the config folder's file, no server. */
function opencode(args, home, env) {
  const version = env.FAKE_OPENCODE_VERSION || '2.5.1';
  if (args[0] === '--version') return ok(Number(version.split('.')[0]) >= 2 ? `opencode v${version}` : version);
  if (Number(version.split('.')[0]) < 2) return fail('Error: unknown command plugin');
  const [group, sub, spec] = args;
  if (group !== 'plugin') return fail('unknown command');
  const dir = env.OPENCODE_CONFIG_DIR || join(env.XDG_CONFIG_HOME || join(home, '.config'), 'opencode');
  const cache = join(env.XDG_CACHE_HOME || join(home, '.cache'), 'opencode', 'npm');
  const file = ['opencode.json', 'opencode.jsonc'].map((name) => join(dir, name)).find((path) => existsSync(path)) ?? join(dir, 'opencode.json');
  const config = existsSync(file) ? JSON.parse(plainJson(readFileSync(file, 'utf8'))) : {};
  const plugins = Array.isArray(config.plugins) ? config.plugins : [];
  const named = (entry) => (typeof entry === 'string' ? entry : entry?.package);
  if (sub === 'list') return ok(['ID  VERSION  SOURCE', ...plugins.map((entry) => `-   -        ${named(entry)}`)].join('\n'));
  if (sub === 'add') {
    if (plugins.some((entry) => named(entry) === spec)) return ok(`Plugin "${spec}" is already configured in ${file}`);
    const [name, version] = npmSpec(spec);
    const folder = join(cache, `${name}@${version ?? 'latest'}`);
    if (!existsSync(folder)) writeJsonFile(join(folder, String(Date.now()), 'node_modules', name, 'package.json'), { name, version: version ?? '0.0.0' });
    mkdirSync(dir, { recursive: true });
    writeJsonFile(file, { ...config, plugins: [...plugins, spec] });
    return ok(`Plugin "${spec}" installed and added to ${file}`);
  }
  if (sub === 'remove') {
    if (!plugins.some((entry) => named(entry) === spec)) return ok(`Plugin "${spec}" is not configured`);
    writeJsonFile(file, { ...config, plugins: plugins.filter((entry) => named(entry) !== spec) });
    return ok(`Plugin "${spec}" removed from ${file}`);
  }
  return fail('unknown plugin command');
}

/** Devin: signed in when `~/.config/devin/fake-signed-in` is there (the real one: exit 1 and the sentence below). */
function devin(args, home) {
  const dir = join(home, '.config', 'devin');
  const state = join(dir, 'fake-plugins.json');
  if (args[0] !== 'plugins') return fail('unknown command');
  if (!existsSync(join(dir, 'fake-signed-in'))) return fail('Error: You must be logged in to manage plugins. Run `devin auth login` first.');
  const plugins = readJson(state, {});
  const [, sub] = args;
  const rest = args.slice(2).filter((arg) => !arg.startsWith('-'));
  if (sub === 'install') {
    const manifest = readJson(join(rest[0], 'plugin.json'), null);
    if (!manifest?.name) return fail(`No plugin manifest in ${rest[0]}`);
    plugins[manifest.name] = { path: resolve(rest[0]), version: manifest.version };
    writeJsonFile(state, plugins);
    return ok(`Installed ${manifest.name} ${manifest.version} (local)`);
  }
  if (sub === 'remove') {
    if (!plugins[rest[0]]) return fail(`Plugin ${rest[0]} is not installed`);
    delete plugins[rest[0]];
    writeJsonFile(state, plugins);
    return ok(`Removed ${rest[0]}`);
  }
  return fail('unknown plugins command');
}

/**
 * Orca: plugin commands only while it runs (`orca-runtime.json`); a plugin that runs code needs `--approve
 * <fingerprint>` once. `status --json` says whether it runs, as the real one does either way; `open --json` starts it
 * (writes `orca-runtime.json`), unless a `fake-open-fails` file is in its folder: then it times out as the real one does.
 */
function orca(args, home) {
  const dir = join(home, 'Library', 'Application Support', 'orca');
  const lockFile = join(dir, 'plugins', 'plugins.lock.json');
  const runtime = join(dir, 'orca-runtime.json');
  const answer = (code, error) => ({ code, stdout: JSON.stringify({ id: 'local', ok: false, error, _meta: { runtimeId: null } }, null, 2), stderr: '' });
  const status = () => {
    const running = existsSync(runtime);
    const result = { target: { kind: 'local' }, app: { running, pid: running ? 1 : null }, runtime: { state: running ? 'ready' : 'not_running', reachable: running, runtimeId: running ? 'runtime-1' : null }, graph: { state: running ? 'ready' : 'not_running' } };
    return ok(JSON.stringify({ id: 'local-status', ok: true, result, _meta: { runtimeId: running ? 'runtime-1' : 'none' } }, null, 2));
  };
  if (args[0] === 'status') return status();
  if (args[0] === 'open') {
    if (existsSync(join(dir, 'fake-open-fails'))) return answer(1, { code: 'runtime_open_timeout', message: 'Timed out waiting for an Orca desktop window. The runtime may still be running headlessly.' });
    writeJsonFile(runtime, { pid: 1 });
    return status();
  }
  if (args[0] !== 'plugin') return fail('unknown command');
  if (!existsSync(join(dir, 'orca-runtime.json'))) return answer(1, { code: 'runtime_unavailable', message: `Could not read Orca runtime metadata at ${join(dir, 'orca-runtime.json')}.` });
  const [, sub, target] = args;
  const approve = args.includes('--approve') ? args[args.indexOf('--approve') + 1] : null;
  const lock = readJson(lockFile, { version: 1, plugins: {} });
  if (sub === 'install') {
    const match = /^([\w.-]+)\/([\w.-]+)@v?(.+)$/.exec(target ?? '');
    if (!match) return answer(1, { code: 'invalid_argument', message: `Cannot install ${target}` });
    const [, owner, repo, version] = match;
    const id = repo === 'open-artifacts-orca' ? 'open-artifacts' : repo;
    const key = `${owner.toLowerCase()}.${id}`;
    const fingerprint = `ap1-${Buffer.from(`${key}@${version}`).toString('hex').slice(0, 32)}`;
    const kept = lock.plugins[key]?.approved === true;
    if (!kept && approve !== fingerprint) {
      return answer(3, {
        code: 'approval_required',
        message: `Installing ${key} ${version} needs approval.\nTo approve, run the same command again with --approve ${fingerprint}`,
        data: { pluginKey: key, version, approvalFingerprint: fingerprint, grants: { execution: 'trusted-worker', capabilities: [{ kind: 'agent:read' }, { kind: 'workspace:read' }] } },
      });
    }
    const hash = Buffer.from(`${key}${version}`).toString('hex').padEnd(64, '0').slice(0, 64);
    rmSync(join(dir, 'plugins', key), { recursive: true, force: true });
    writeJsonFile(join(dir, 'plugins', key, hash, 'orca-plugin.json'), { id, version });
    writeFileSync(join(dir, 'plugins', key, 'current'), hash);
    lock.plugins[key] = { pluginKey: key, version, source: { kind: 'git', url: `https://github.com/${owner}/${repo}`, ref: `v${version}` }, approved: true };
    writeJsonFile(lockFile, lock);
    return ok(JSON.stringify({ id: 'local', ok: true, result: { pluginKey: key, version, approval: kept ? 'kept' : 'approve-flag' } }));
  }
  if (sub === 'uninstall') {
    if (!lock.plugins[target]) return answer(1, { code: 'plugin_not_found', message: `No plugin ${target}` });
    delete lock.plugins[target];
    writeJsonFile(lockFile, lock);
    rmSync(join(dir, 'plugins', target), { recursive: true, force: true });
    return ok(JSON.stringify({ id: 'local', ok: true, result: { pluginKey: target } }));
  }
  return fail('unknown plugin command');
}

/** DeepSeek Harness's own command line: `plugin --profile <p> add|remove <package>` (pnpm in the profile's folder). */
function dsh(args, home, env) {
  const root = env.DSH_HOME || join(home, '.dsh');
  if (args[0] !== 'plugin' || args[1] !== '--profile') return fail('unknown command');
  const [, , profile, sub, spec] = args;
  const dir = join(root, 'profiles', profile);
  if (profile === 'desktop' && !existsSync(join(dir, 'package.json'))) return fail('dsh: Error: Open DeepSeek Harness Desktop once to initialize its profile, then fully quit it before running dsh plugin --profile desktop.');
  const pkg = readJson(join(dir, 'package.json'), { name: `dsh-profile-${profile}`, private: true });
  const deps = pkg.dependencies ?? {};
  const [name, version] = npmSpec(spec);
  if (sub === 'add') {
    writeJsonFile(join(dir, 'package.json'), { ...pkg, dependencies: { ...deps, [name]: version ?? 'latest' } });
    placePackage(join(dir, 'node_modules'), name, version);
    return ok(`dependencies:\n+ ${name} ${version}\n\nDone`);
  }
  if (sub === 'remove') {
    if (!(name in deps)) return { code: 1, stdout: `[ERR_PNPM_CANNOT_REMOVE_MISSING_DEPS] Cannot remove '${name}': project has no dependencies of any kind`, stderr: 'dsh: plugin command failed' };
    delete deps[name];
    writeJsonFile(join(dir, 'package.json'), { ...pkg, dependencies: deps });
    rmSync(join(dir, 'node_modules', name), { recursive: true, force: true });
    return ok(`dependencies:\n- ${name}\n\nDone`);
  }
  return fail('unknown plugin command');
}

/** npm's dsh: the app's own reserves the desktop profile, and it runs the pnpm on PATH, not the app's. */
function dshCli(args, home, env) {
  if (args[0] === 'plugin' && args[1] === '--profile' && String(args[2]).toLowerCase() === 'desktop') return fail('error: profile "desktop" is managed exclusively by the Electron application');
  const dirs = String(env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean);
  if (!dirs.some((dir) => ['pnpm', 'pnpm.cmd', 'pnpm.exe'].some((file) => existsSync(join(dir, file))))) {
    return fail('dsh: pnpm was not found; install pnpm and make it available on PATH.\ndsh: plugin command failed; diagnostics: dsh-plugin.log', 127);
  }
  return dsh(args, home, env);
}

/** `ps -axo args=`: the lines of `~/.fake-ps` (the processes a test says run). */
function ps(_args, home) {
  return ok(existsSync(join(home, '.fake-ps')) ? readFileSync(join(home, '.fake-ps'), 'utf8').trim() : '');
}

// ---- Doubao's Dev CLI

const dbxStateFile = (home) => join(home, '.fake-dbx', 'state.json');
const dbxState = (home) => ({ signedIn: false, device: null, resources: {}, nextId: 490867206402, ...readJson(dbxStateFile(home), {}) });
const saveDbx = (home, state) => writeJsonFile(dbxStateFile(home), state);
const SIGNED_OUT_LIST = '尚未登录，请运行 dbx auth login 完成登录。';
/** What `upload` leaves out, and `pull` writes besides the plugin's files. */
const BINDING = new Set(['project.json', '.dbx', '.gitignore']);

/** The files under `dir` (`/`-separated), base64, but what binds it to Doubao. */
function filesOf(dir) {
  const files = {};
  const walk = (folder) => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      const rel = relative(dir, path).split(sep).join('/');
      if (BINDING.has(rel.split('/')[0])) continue;
      if (statSync(path).isDirectory()) walk(path);
      else files[rel] = readFileSync(path).toString('base64');
    }
  };
  walk(dir);
  return files;
}

/** The person approved the sign-in begun last (on Doubao's page). */
export function approveDbxSignIn(home) {
  const state = dbxState(home);
  if (!state.device) throw new Error('no sign-in was begun');
  state.device.approved = true;
  saveDbx(home, state);
  return state.device;
}

/** Signs the fake dbx in (or out). */
export function setDbxSignedIn(home, signedIn = true) {
  saveDbx(home, { ...dbxState(home), signedIn });
}

/** A personal plugin already in the person's Doubao account: its display name and its `plugin.json` (`name`, `version`). */
export function addDbxPlugin(home, { displayName = 'Open Artifacts', name = 'open-artifacts', version = '1.0.2', pluginVersion = '0.24.0' } = {}) {
  const state = dbxState(home);
  const id = String(state.nextId++);
  state.resources[id] = { display_name: displayName, version, files: { 'plugin.json': Buffer.from(JSON.stringify({ name, version: pluginVersion })).toString('base64'), 'skills/old/SKILL.md': Buffer.from('old').toString('base64') } };
  saveDbx(home, state);
  return id;
}

/** What the fake dbx holds (`signedIn`, `device`, `resources`). */
export const readDbxState = (home) => dbxState(home);

function dbx(args, home) {
  const state = dbxState(home);
  const flag = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);
  const [group, sub] = args;
  if (group === 'auth' && sub === 'status') return ok(state.signedIn ? '已登录\n用户：fake' : '尚未登录，请运行 dbx auth login');
  if (group === 'auth' && sub === 'login' && args.includes('--begin')) {
    const user = `${randomBytes(2).toString('hex').toUpperCase()}-${randomBytes(2).toString('hex').toUpperCase()}`;
    state.device = { code: randomBytes(32).toString('hex'), user, approved: false };
    saveDbx(home, state);
    return ok(['请在浏览器中完成授权（600 秒内）', `授权地址：https://open.doubao.com/apps-plugin/oauth/device?user_code=${user}`, `用户验证码：${user}`, '完成授权后运行：', `  dbx auth login --complete ${state.device.code}`].join('\n'));
  }
  if (group === 'auth' && sub === 'login' && args.includes('--complete')) {
    if (!state.device || flag('complete') !== state.device.code) return fail('设备码无效或已过期，请重新运行 dbx auth login --begin');
    if (!state.device.approved) return fail('授权尚未完成');
    saveDbx(home, { ...state, signedIn: true, device: null });
    return ok('登录成功');
  }
  if (!state.signedIn) return fail(SIGNED_OUT_LIST);
  if (group === 'list') {
    const items = Object.entries(state.resources).map(([id, r]) => ({ id, display_name: r.display_name, type: 'plugin', source: 'personal' }));
    return ok(JSON.stringify({ items }));
  }
  const cwd = flag('cwd');
  if (group === 'pull') {
    const id = flag('id');
    const resource = state.resources[id];
    if (!resource || !cwd) return fail(`资源 ${id} 不存在`);
    for (const [rel, data] of Object.entries(resource.files)) {
      const file = join(cwd, ...rel.split('/'));
      mkdirSync(resolve(file, '..'), { recursive: true });
      writeFileSync(file, Buffer.from(data, 'base64'));
    }
    writeJsonFile(join(cwd, 'project.json'), { publicationType: 'PERSONAL', resourceType: 'plugin', resourceId: id });
    writeJsonFile(join(cwd, '.dbx', 'state.json'), { resourceId: id, baseVersion: resource.version });
    writeFileSync(join(cwd, '.gitignore'), '.dbx/\n');
    return ok(`已拉取资源 ${id}，版本 ${resource.version}。`);
  }
  if (group === 'upload') {
    const project = readJson(join(cwd ?? '', 'project.json'), null);
    if (!project || project.publicationType !== 'PERSONAL' || project.resourceType !== 'plugin') return fail('project.json 无效');
    if (existsSync(join(home, '.fake-dbx', 'refuse'))) return { code: 1, stdout: '保存个人插件', stderr: '个人插件包未通过平台检查，未保存新版本。\n- skills/open-artifacts/SKILL.md: description 过长' };
    const files = filesOf(cwd);
    const manifest = JSON.parse(Buffer.from(files['plugin.json'] ?? '', 'base64').toString('utf8') || 'null');
    if (!manifest?.name) return fail('plugin.json 缺少 name');
    let id = project.resourceId;
    let version = '1.0.0';
    if (id && state.resources[id]) {
      const [major, minor, patch] = state.resources[id].version.split('.').map(Number);
      version = `${major}.${minor}.${patch + 1}`;
    } else {
      id = String(state.nextId++);
    }
    state.resources[id] = { display_name: manifest.name === 'open-artifacts' ? 'Open Artifacts' : manifest.name, version, files };
    saveDbx(home, state);
    writeJsonFile(join(cwd, 'project.json'), { ...project, resourceId: id });
    writeJsonFile(join(cwd, '.dbx', 'state.json'), { resourceId: id, baseVersion: version });
    return ok(`保存个人插件\n已保存个人插件 ${manifest.name}，资源 ID：${id}，版本：${version}`);
  }
  if (group === 'status') {
    const project = readJson(join(cwd ?? '', 'project.json'), {});
    const bound = readJson(join(cwd ?? '', '.dbx', 'state.json'), null);
    const resource = state.resources[project.resourceId];
    return ok(JSON.stringify({ bound: !!(bound && resource), resourceType: 'plugin', resourceId: project.resourceId ?? null, baseVersion: bound?.baseVersion ?? null, remoteVersion: resource?.version ?? null, localDirty: false }));
  }
  return fail(`unknown command ${args.join(' ')}`);
}

/** npx running Doubao's Dev CLI. */
function npx(args, home, env) {
  if (args[0] !== '-y' || args[1] !== '@doubao-dev/cli@1') return fail(`npx: not a fake for ${args.join(' ')}`);
  return dbx(args.slice(2), home, env);
}

// ---- Kimi Work

const kimiMarket = (share, id) => join(share, 'daimon', 'plugin-market', 'personal', `${id}.json`);
const kimiInstalledFile = (share) => join(share, 'daimon', 'runtime', 'kimi-code', 'home', 'plugins', 'installed.json');
const realOf = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

/**
 * What the person's click on + (Install) or Update in Kimi Work's Plugins → Personal does: the registered folder of
 * `id` copied whole into Kimi's plugins and listed in its `installed.json` (the version it then runs). Returns the copy.
 */
export function clickKimiInstall(share, id = 'open-artifacts') {
  const entry = readJson(kimiMarket(share, id), null);
  if (!entry?.sourcePath) throw new Error(`${id} is not registered in ${share}`);
  const root = join(share, 'daimon', 'runtime', 'kimi-code', 'home', 'plugins', 'managed', id);
  rmSync(root, { recursive: true, force: true });
  cpSync(entry.sourcePath, root, { recursive: true });
  const installed = readJson(kimiInstalledFile(share), { version: 1, plugins: [] });
  const had = installed.plugins.find((plugin) => plugin.id === id);
  const at = now();
  installed.plugins = [
    ...installed.plugins.filter((plugin) => plugin.id !== id),
    { id, root, source: 'local-path', origin: 'custom', enabled: true, installedAt: had?.installedAt ?? at, updatedAt: at, originalSource: entry.sourcePath },
  ];
  writeJsonFile(kimiInstalledFile(share), installed);
  return root;
}

/** `kimi-plugin install <folder>`: installed with no registration, as plugin-builder or a GitHub link leaves it. */
export function installKimiDirectly(share, folder, id = 'open-artifacts') {
  const root = join(share, 'daimon', 'runtime', 'kimi-code', 'home', 'plugins', 'managed', id);
  rmSync(root, { recursive: true, force: true });
  cpSync(folder, root, { recursive: true });
  const installed = readJson(kimiInstalledFile(share), { version: 1, plugins: [] });
  installed.plugins = [...installed.plugins.filter((plugin) => plugin.id !== id), { id, root, source: 'local-path', origin: 'custom', enabled: true, installedAt: now(), updatedAt: now(), originalSource: realOf(folder) }];
  writeJsonFile(kimiInstalledFile(share), installed);
  return root;
}

function kimiDaimon(args, home, env) {
  let rest = args;
  let node = env.DAIMON_BUNDLE_NODE_BIN || env.DAIMON_NODE_BIN || '';
  if (rest[0] === '--node' || rest[0] === '--node-bin') {
    node = rest[1] ?? '';
    rest = rest.slice(2);
  }
  if (!node) return fail('Daimon bundle requires Node v24.15.0. Pass --node <path> or set DAIMON_BUNDLE_NODE_BIN.', 127);
  const flag = (name) => (rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : undefined);
  const [group, sub, source] = rest;
  const share = flag('share-dir');
  if (group !== 'kimi-plugin' || sub !== 'register-personal' || !source || !share || !rest.includes('--json')) return fail(`fake kimi-daimon: not a fake for ${rest.join(' ')}`, 64);
  const refuse = (error) => ({ code: 1, stdout: JSON.stringify({ ok: false, error }, null, 2), stderr: `${now()} ERROR standalone-runtime ${error}` });
  const manifest = readJson(join(source, 'kimi.plugin.json'), null);
  if (!manifest) return refuse('manifest 校验未通过：No manifest at kimi.plugin.json or .kimi-plugin[本地路径]。');
  if (!manifest.version) return refuse('manifest 缺少 version。市场依赖版本号检测更新');
  const id = manifest.name;
  const installed = readJson(kimiInstalledFile(share), { version: 1, plugins: [] }).plugins.find((plugin) => plugin.id === id);
  const had = readJson(kimiMarket(share, id), null);
  if (installed && !had) return refuse(`插件「${id}」已通过其他来源安装。为避免覆盖，请先卸载已有同名插件后重试。`);
  const path = realOf(source);
  const itf = manifest.interface ?? {};
  const at = now();
  writeJsonFile(kimiMarket(share, id), {
    schemaVersion: 1,
    id,
    market: 'personal',
    sourcePath: path,
    approvedWorkspaceRoot: path,
    displayName: itf.displayName ?? id,
    pluginVersion: manifest.version,
    description: manifest.description ?? '',
    developerName: itf.developerName ?? '',
    defaultLocale: itf.defaultLocale ?? 'en-US',
    skillNames: [id],
    mcpServerNames: Object.keys(manifest.mcpServers ?? {}),
    agentNames: [],
    hookEvents: [...new Set((manifest.hooks ?? []).map((hook) => hook.event))].sort(),
    commandNames: [],
    sessionStartSkill: null,
    hasSystemPrompt: false,
    registeredBy: 'cli',
    registeredAt: had?.registeredAt ?? at,
    updatedAt: at,
  });
  const runs = installed ? versionOf(installed.root, 'kimi.plugin.json') : null;
  const status = !installed ? 'not_installed' : runs === manifest.version ? 'installed' : 'updatable';
  const actions = status === 'not_installed' ? ['installPlugin', 'purgePlugin'] : status === 'updatable' ? ['updatePlugin', 'uninstallPlugin'] : ['uninstallPlugin'];
  return ok(JSON.stringify({ ok: true, link: `kimi-work://plugin?id=${id}`, id, market: 'personal', displayName: itf.displayName ?? id, sourceVersion: manifest.version, status, health: 'ok', actions }, null, 2));
}

const APPS = { claude, codex, copilot, grok, workbuddy, hermes, node, pi, omp, opencode, devin, orca, dsh, 'dsh-cli': dshCli, dbx, npx, ps, 'kimi-daimon': kimiDaimon };

/** Runs app `app`'s fake command line with `args` against the home folder `home`. */
export function fakeAgentApp({ app, args, home, env = {} }) {
  const run = APPS[app];
  if (!run) return fail(`no fake app ${app}`, 127);
  try {
    return run(args, home, env);
  } catch (error) {
    return fail(String(error?.stack ?? error));
  }
}
