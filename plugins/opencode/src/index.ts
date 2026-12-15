/**
 * The OpenCode 2 plugin `opencode-open-artifacts`: OpenCode loads its default export, a plain `{ id, setup }` object
 * (no import of `@opencode/plugin` is needed). See `plugin.ts`.
 */
import { openArtifacts } from './plugin.ts';

export { openArtifacts, type OpenArtifactsOpenCodeOptions } from './plugin.ts';

export default openArtifacts();
