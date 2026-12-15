/**
 * Builds the daemon's pages. This file builds the Shell (`/a/<id>`) into
 * `dist/daemon/shell/`; `vite.home.config.ts` builds the home page (`/`)
 * into `dist/daemon/home/` from the same {@link pageConfig}.
 *
 * In dev (`vite -c …`), `/api` is proxied to the daemon at `OPEN_ARTIFACTS_DAEMON_URL`
 * (default `http://127.0.0.1:4800`).
 */

import tailwindcss from '@tailwindcss/vite';
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin, type UserConfig } from 'vite';

/** The browsers the pages are built for. */
const TARGET = 'es2022';

/** One of the daemon's pages. */
export type DaemonPage = 'shell' | 'home';

/** Where the Shell's `index.html` takes its pre-boot script. */
const PREBOOT_SLOT = '<!--open-artifacts:preboot-->';

/**
 * Inlines `src/shell/preboot.ts` into the Shell's `index.html` as a classic script (it must run before the bundle,
 * and before the bundle can fail to load): bundled on its own and minified for the target the Shell is built for.
 */
function prebootScript(target: string): Plugin {
  return {
    name: 'open-artifacts-preboot',
    async transformIndexHtml(html) {
      if (!html.includes(PREBOOT_SLOT)) return html;
      const out = await build({
        stdin: {
          contents: "import { preboot } from './preboot.ts';\npreboot(window);\n",
          resolveDir: fileURLToPath(new URL('./src/shell', import.meta.url)),
          sourcefile: 'preboot-inline.ts',
          loader: 'ts',
        },
        bundle: true,
        write: false,
        format: 'iife',
        platform: 'browser',
        target,
        minify: true,
        legalComments: 'none',
      });
      const code = out.outputFiles[0]!.text.trim().replace(/<\/(script)/gi, '<\\/$1');
      return html.replace(PREBOOT_SLOT, () => `<script>${code}</script>`);
    },
  };
}

/**
 * The events worker (`src/lib/events-worker.ts`): the `SharedWorker` that holds the event stream for the pages that
 * have no Web Locks. Bundled on its own as a classic script, it goes into the Shell's `assets/` under a name made of its
 * contents, and both pages start it from there (`__OA_EVENTS_WORKER__`), so the Shell and the home page share one
 * worker: a worker is one per script address. Every server of these pages serves the Shell's `assets/`.
 */
function eventsWorker(page: DaemonPage, target: string): Plugin {
  let code = '';
  let fileName = '';
  return {
    name: 'open-artifacts-events-worker',
    async config() {
      const out = await build({
        entryPoints: [fileURLToPath(new URL('./src/lib/events-worker.ts', import.meta.url))],
        bundle: true,
        write: false,
        format: 'iife',
        platform: 'browser',
        target,
        minify: true,
        legalComments: 'none',
      });
      code = out.outputFiles[0]!.text;
      fileName = `assets/events-worker-${createHash('sha256').update(code).digest('hex').slice(0, 12)}.js`;
      return { define: { __OA_EVENTS_WORKER__: JSON.stringify(`/_open-artifacts/shell/${fileName}`) } };
    },
    configureServer(server) {
      // In dev the Shell's server answers the worker's address too.
      if (page !== 'shell') return;
      server.middlewares.use(`/_open-artifacts/shell/${fileName}`, (_req, res) => {
        res.setHeader('Content-Type', 'text/javascript');
        res.end(code);
      });
    },
    generateBundle() {
      if (page === 'shell') this.emitFile({ type: 'asset', fileName, source: code });
    },
  };
}

/** The Vite config of one daemon page: served under `/_open-artifacts/<page>/`, built into `dist/daemon/<page>/`. */
export function pageConfig(page: DaemonPage): UserConfig {
  const daemon = process.env.OPEN_ARTIFACTS_DAEMON_URL ?? 'http://127.0.0.1:4800';
  return {
    root: fileURLToPath(new URL(`./src/${page}`, import.meta.url)),
    base: `/_open-artifacts/${page}/`,
    plugins: [tailwindcss(), eventsWorker(page, TARGET), ...(page === 'shell' ? [prebootScript(TARGET)] : [])],
    server: {
      port: page === 'shell' ? 5180 : 5181,
      proxy: {
        '/api': {
          target: daemon,
          changeOrigin: true,
          // The daemon takes writes from its own origin only: speak as it.
          configure(proxy) {
            proxy.on('proxyReq', (request) => {
              if (request.getHeader('origin')) request.setHeader('origin', daemon);
            });
          },
        },
      },
    },
    build: {
      outDir: fileURLToPath(new URL(`../../dist/daemon/${page}`, import.meta.url)),
      emptyOutDir: true,
      target: TARGET,
      sourcemap: false,
      chunkSizeWarningLimit: 2000,
      rollupOptions: {
        // The home build has a second page: the library (`library/index.html`, the shared library page), which an
        // agent app that shows MCP Apps frames in its sidebar or side pane.
        ...(page === 'home'
          ? {
              input: {
                main: fileURLToPath(new URL('./src/home/index.html', import.meta.url)),
                library: fileURLToPath(new URL('./src/home/library/index.html', import.meta.url)),
              },
            }
          : {}),
        onwarn(warning, warn) {
          // Base UI marks its modules "use client"; meaningless in a client bundle.
          if (warning.code === 'MODULE_LEVEL_DIRECTIVE') return;
          warn(warning);
        },
      },
    },
  };
}

export default defineConfig(pageConfig('shell'));
