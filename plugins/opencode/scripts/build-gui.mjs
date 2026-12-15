#!/usr/bin/env node
/**
 * Builds the plugin's GUI part for OpenCode Desktop: `src/gui.ts` into one CommonJS file,
 * `dist/gui-experimental.cjs`, the package's `./gui-experimental` export. Desktop evaluates that file in its windows
 * and in its main process, and provides the modules it shares with plugins (`@opencode/*`, `effect`, Solid in windows,
 * `electron` and Node's built-ins in main): those stay out of the bundle, as OpenCode's own Vite preset
 * (`@opencode/plugin/gui/vite`) keeps them. The GUI part is written without JSX, so esbuild alone builds it.
 *
 * Part of `npm run build` (`--only opencode`); `node plugins/opencode/scripts/build-gui.mjs` builds it alone.
 * `dist/` is not committed: `scripts/build-npm.mjs` stages the built file into the npm package.
 */
import { build } from 'esbuild';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const GUI_ENTRY = join(PLUGIN, 'src', 'gui.ts');
export const GUI_OUT = join(PLUGIN, 'dist', 'gui-experimental.cjs');
/** What OpenCode Desktop provides to a GUI bundle, in one process or both. */
export const GUI_EXTERNAL = ['effect', 'effect/*', '@opencode/*', 'solid-js', 'solid-js/*', 'electron', 'node:*'];

/** Builds the bundle; `{ write: false }` answers its code instead of writing it. */
export async function buildGui({ write = true } = {}) {
  const result = await build({
    entryPoints: [GUI_ENTRY],
    outfile: GUI_OUT,
    // The same file wherever it is built from (its comments name the sources relative to this folder).
    absWorkingDir: PLUGIN,
    bundle: true,
    format: 'cjs',
    platform: 'neutral',
    target: 'es2022',
    external: GUI_EXTERNAL,
    charset: 'utf8',
    legalComments: 'none',
    logLevel: 'warning',
    write,
  });
  return write ? GUI_OUT : result.outputFiles[0].text;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  console.log(`built ${await buildGui()}`);
}
