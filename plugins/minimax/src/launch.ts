/**
 * The MiniMax Code plugin's launcher settings (`launcher.ts` runs them; esbuild bundles both, with the shared light
 * launcher, into the light skill's `scripts/open-artifacts.mjs`). MiniMax Code loads no plugin of more than 1024 files
 * or with a name that is not plain ASCII, so the plugin brings no runtime of its own: the launcher finds one on this
 * computer, or downloads the one it was built with, and runs it (`packages/daemon/src/light-launcher.ts`). Its MCP
 * server (`open-artifacts.mcp.json`) and hooks (`hooks/hooks.json`) run through it.
 *
 * MiniMax's part: the runtime runs as harness `minimax` (unless one is named); the plugin folder it is told of is the
 * plugin's root, the folder holding `.minimax-plugin/`, two levels above the skill (MiniMax starts the MCP server in the
 * home folder and the hooks in the session's, but an agent may run the command line from the plugin); MiniMax Code's
 * own credentials (`MCODE_PROVIDER_API_KEY`, and `MINIMAX_*`, `MAVIS_*` and `MCODE_*` names with TOKEN, KEY or SECRET in
 * them) are never passed on, their values never read; and the lines for the agent are in English.
 */

import { resolve } from 'node:path';
import { ENGLISH_WORDS, type LightPlugin } from '@openartifactsai/daemon/light-launcher';

/** The MiniMax Code plugin, for the light launcher. */
export const MINIMAX: LightPlugin = {
  harness: 'minimax',
  secrets: [/^MCODE_PROVIDER_API_KEY$/i, /^(MINIMAX|MAVIS|MCODE)_.*(TOKEN|KEY|SECRET)/i],
  words: ENGLISH_WORDS,
  pluginDir: (skillDir) => resolve(skillDir, '..', '..'),
};
