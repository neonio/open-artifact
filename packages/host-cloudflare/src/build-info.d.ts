/**
 * `open-artifacts:build`, made by `deploy/cloudflare/build.mjs` when it bundles `worker.ts`: the version, the type
 * table (with each type's manifest, skill text and reference files) and the Shell's and home page's templates.
 */
declare module 'open-artifacts:build' {
  import type { SiteBuild } from './site.ts';

  const build: SiteBuild;
  export default build;
}

/**
 * `open-artifacts:plugins`, made by `deploy/cloudflare/build.mjs` from `deploy/cloudflare/plugins.mjs` (or the file
 * `OA_PLUGINS_MODULE` names): `use` → the plugin, for `OA_PLUGINS` to name.
 */
declare module 'open-artifacts:plugins' {
  const plugins: Readonly<Record<string, unknown>>;
  export default plugins;
}
