/**
 * The light skill's `scripts/open-artifacts.mjs` (esbuild bundles this file and `launch.ts` into it, for Node 22, with
 * no dependencies): runs the Open Artifacts runtime of this computer, downloading the plugin's own version the first
 * time. See `launch.ts`.
 *
 *   node "<skill>/scripts/open-artifacts.mjs" <command> [...]   the runtime's command line, with these arguments
 *   node "<skill>/scripts/open-artifacts.mjs" runtime-path      which runtime runs (downloads and starts nothing)
 */

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from './launch.ts';

/** This skill's folder: the one above `scripts/`. */
const skillDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

process.exitCode = await main(process.argv.slice(2), { skillDir });
