/**
 * Claude Code: its command line installs from a local marketplace folder.
 *
 * Its files (`$CLAUDE_CONFIG_DIR`, else `~/.claude`) are read as `claude-style.ts` says. It never removes an old version
 * from its plugin cache.
 *
 * Measured: installing twice exits 0, uninstalling what is not installed exits 1, and `marketplace add` with a name
 * already added from another folder repoints it without asking (so the engine reads the registry first and asks the
 * person). `plugin update` takes a replaced folder without `marketplace update`.
 */

import { join } from 'node:path';
import type { AgentsContext } from '../context.ts';
import type { AgentDriver } from '../driver.ts';
import { LEGACY_NAME, PLUGIN_NAME } from '../files.ts';
import { claudeStyleFiles } from './claude-style.ts';
import { ensureMarketplace, folderSource, manualSteps, managedRoot } from './shared.ts';

const configDir = (ctx: AgentsContext): string => ctx.env.CLAUDE_CONFIG_DIR || join(ctx.userHome, '.claude');

const { marketplaceOf, installedOf, detect } = claudeStyleFiles({ configDir, manifest: join('.claude-plugin', 'plugin.json'), wrapper: 'claude-code' });

const PLUGIN = `${PLUGIN_NAME}@${PLUGIN_NAME}`;
const LEGACY = `${LEGACY_NAME}@${LEGACY_NAME}`;

export const claudeCode: AgentDriver = {
  id: 'claude-code',
  title: 'Claude Code',
  method: 'cli',
  program: 'claude',
  configDir,
  wrapper: 'claude-code',
  marketplaceFiles: [join('.claude-plugin', 'marketplace.json')],
  detect,
  cli: {
    async install(io) {
      // It repoints a name added from another folder by itself, keeping what is installed from it.
      await ensureMarketplace(io, {
        name: PLUGIN_NAME,
        registered: marketplaceOf(io.ctx, PLUGIN_NAME)?.path ?? null,
        add: ['plugin', 'marketplace', 'add', io.managed, '--json'],
        remove: ['plugin', 'marketplace', 'remove', PLUGIN_NAME, '--json'],
        repoints: true,
      });
      await io.run('step-plugin-install', ['plugin', 'install', PLUGIN, '--json']);
    },
    async update(io) {
      await ensureMarketplace(io, {
        name: PLUGIN_NAME,
        registered: marketplaceOf(io.ctx, PLUGIN_NAME)?.path ?? null,
        add: ['plugin', 'marketplace', 'add', io.managed, '--json'],
        remove: ['plugin', 'marketplace', 'remove', PLUGIN_NAME, '--json'],
        repoints: true,
      });
      await io.run('step-plugin-update', ['plugin', 'update', PLUGIN, '--json']);
    },
    async uninstall(io) {
      if (installedOf(io.ctx, PLUGIN_NAME)) await io.run('step-plugin-uninstall', ['plugin', 'uninstall', PLUGIN, '--json'], { tolerate: true });
      // Only the managed marketplace is removed: another folder registered by the person stays theirs.
      const market = marketplaceOf(io.ctx, PLUGIN_NAME);
      if (market?.kind === 'directory' && folderSource(io.ctx, market.path) === 'managed') {
        await io.run('step-marketplace-remove', ['plugin', 'marketplace', 'remove', PLUGIN_NAME, '--json'], { tolerate: true });
      }
    },
    async removeLegacy(io) {
      // Uninstalling what is not installed exits 1: only what the registry lists.
      if (installedOf(io.ctx, LEGACY_NAME)) await io.run('step-legacy-uninstall', ['plugin', 'uninstall', LEGACY, '--json'], { tolerate: true });
      if (marketplaceOf(io.ctx, LEGACY_NAME)) await io.run('step-legacy-marketplace-remove', ['plugin', 'marketplace', 'remove', LEGACY_NAME, '--json'], { tolerate: true });
    },
  },
  next: { install: ['claude-reload'], uninstall: ['claude-reload'], 'remove-legacy': ['claude-reload'] },
  guide: (ctx) =>
    manualSteps('claude-code', [
      `claude plugin marketplace add ${managedRoot(ctx)}`,
      `claude plugin install ${PLUGIN}`,
    ]),
};
