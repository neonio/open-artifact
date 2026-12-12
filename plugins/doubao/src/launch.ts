/**
 * What the Doubao Work plugin's launcher does (`launcher.ts` runs {@link main}; esbuild bundles both, with the shared
 * light launcher, into the light skill's `scripts/open-artifacts.mjs`). Doubao Work's personal plugins carry only
 * skills, so the plugin brings no runtime of its own: the launcher finds one on this computer, or downloads the one it
 * was built with, and runs it. How, for every light plugin: `packages/daemon/src/light-launcher.ts`.
 *
 * Doubao's part: the runtime runs as harness `doubao` (unless one is named) with this skill as the plugin folder (never
 * taken for a workspace); Doubao Work's own credentials (`DOUBAO_*` names with TOKEN, KEY or SECRET in them) are never
 * passed on, their values never read; and the lines for the agent are in Chinese, the language Doubao's agent speaks.
 */

import type { RuntimeCandidate } from '@openartifactsai/harness-kit';
import {
  childEnv as lightChildEnv,
  downloadRuntime as lightDownload,
  launch,
  type DownloadOptions,
  type LauncherWords,
  type LightPlugin,
  type MainOptions,
} from '@openartifactsai/daemon/light-launcher';
import { RUNTIME_PACKAGE } from '@openartifactsai/daemon/runtime-download';

export { LAUNCHER_PROTOCOLS, RUNTIME_PATH_COMMAND, RUNTIME_VERSION, findRuntime, registriesFor, type DownloadOptions, type MainOptions, type RuntimeChoice } from '@openartifactsai/daemon/light-launcher';

/** The launcher's lines, in Chinese. */
export const DOUBAO_WORDS: LauncherWords = {
  lacks: (host, version) => `${host} 上还没有 ${version}`,
  failed: (host, message) => `${host}：${message}`,
  next: (miss, host) => `open-artifacts: ${miss}，改从 ${host} 下载。`,
  notFound: (spec, misses) => `找不到 ${spec}（${misses.join('；')}）`,
  downloading: (version, size, host) => `open-artifacts: 第一次使用，正在下载 Open Artifacts 运行时 ${version}${size ? `（约 ${size}` : '（'}，来自 ${host}）……`,
  progress: (percent, received, total) => (percent !== null && total ? `open-artifacts: 已下载 ${percent}%（${received} / ${total}）` : `open-artifacts: 已下载 ${received}`),
  installed: (version, dir) => `open-artifacts: Open Artifacts 运行时 ${version} 已装好（sha512 已核对）：${dir}`,
  byHand: (version) =>
    `请用户自己安装：装 Open Artifacts Desktop（https://github.com/openartifactsai/open-artifacts/releases），` +
    `或者在终端里运行 npm install -g ${RUNTIME_PACKAGE}@${version}，再运行 open-artifacts daemon restart。`,
  pinBlocks: (pin, version) =>
    `open-artifacts: settings.json 里的 runtime.pin（${pin}）不包含 ${version} 或更新的版本，而这个插件至少要 ${version}。` +
    `请用户在终端里运行 open-artifacts runtime pin --clear（或改成包含 ${version} 的范围）。`,
  off: (version, off, byHand) => `open-artifacts: 本机没有 Open Artifacts 运行时 ${version} 或更新的版本，而这台电脑关掉了运行时下载（${off}）。${byHand}`,
  downloadFailed: (version, message, byHand) => `open-artifacts: 没能下载 Open Artifacts 运行时 ${version}：${message}。没有留下半截文件，再运行一次命令会重新下载。还是不行的话，${byHand}`,
  unusable: (dir, found, byHand) => `open-artifacts: 下载的运行时 ${dir}${found ? `（${found.version ?? '版本不明'}）` : ''}不能用（版本或协议不符）。${byHand}`,
  cannotStart: (bin, message) => `open-artifacts: 不能启动 ${bin}：${message}`,
};

/** The Doubao Work plugin, for the light launcher. */
export const DOUBAO: LightPlugin = {
  harness: 'doubao',
  secrets: [/^DOUBAO_.*(TOKEN|KEY|SECRET)/i],
  words: DOUBAO_WORDS,
  // Doubao copies the skill folder alone: it is the plugin.
  pluginDir: (skillDir) => skillDir,
};

/** Downloads the runtime (see the light launcher's `downloadRuntime`), saying how it goes in Chinese. */
export const downloadRuntime = (options: DownloadOptions): Promise<string> => lightDownload({ words: DOUBAO_WORDS, ...options });

/** The environment for the runtime, as harness `doubao` unless one is named, with `skillDir` as the plugin folder. */
export const childEnv = (env: NodeJS.ProcessEnv, chosen: RuntimeCandidate, candidates: readonly RuntimeCandidate[], skillDir: string): NodeJS.ProcessEnv =>
  lightChildEnv(DOUBAO, env, chosen, candidates, skillDir);

/** The launcher: `runtime-path`, or the runtime's command line with these arguments. Resolves to the exit code. */
export const main = (args: readonly string[], options: MainOptions): Promise<number> => launch(DOUBAO, args, options);
