/**
 * Open Artifacts in OpenCode 2: an L3 adapter over the Harness API, through `@openartifactsai/harness-kit`.
 *
 * - The Artifact, ArtifactData and ArtifactComments tools, given to the model directly (not through Code Mode) with
 *   the daemon's own schemas. A call names its session (`caller`: the OpenCode session and its folder), so the
 *   artifacts it makes belong to that session. A daemon error fails the call, with the whole answer as its text; the
 *   person's stop ends the wait.
 * - Comments and edit requests from artifact pages wake the session that owns the artifact: the owner's words become a
 *   user message, anyone else's (a collaborator's, the system's) a synthetic message the model reads but never takes
 *   for the person's words. Either starts a turn when the session is idle and goes into the running turn otherwise.
 *   What waited in the session's inbox comes the same way when the session attaches.
 * - The always-on Open Artifacts prompt at the end of the system prompt (`session.hook('context')`); the
 *   `open-artifacts` skill, rendered for OpenCode; `/open-artifacts <type> <what to make>`, which sends the request
 *   with the skill.
 * - The sessions' state (`running` / `idle`), titles and ends, from OpenCode's events, and the files OpenCode's own
 *   `write`, `edit` and `patch` wrote (`agent.wrote`), so open pages follow at once.
 * - "New session in OpenCode" on an artifact's page, with OpenCode's models and their variants as efforts.
 * - Pages' model calls (`sample.create`), answered through OpenCode's `generate.text`, outside any session
 *   (`sample.ts`).
 * - Pages the agent opens, shown in the session's side browser in OpenCode Desktop: an RPC with the package's GUI part
 *   (`open.ts`, `gui.ts`); the computer's browser when no Desktop window shows them.
 *
 * Each location's instance registers its own tools, hooks, command, skill and RPC; they share one daemon connection
 * (`hub.ts`). The daemon is only started by a tool call: OpenCode that never makes an artifact starts nothing. When a
 * daemon already runs, the plugin connects when it loads, so comments reach the sessions.
 */
import { adoptLegacyEnv } from '@openartifactsai/harness-kit';
import type { ToolDefinition } from '@openartifactsai/protocol';
import { COMMAND, Hub, type HubLocation, type OpenArtifactsOpenCodeOptions } from './hub.ts';
import { registerOpenRpc } from './open.ts';
import type { OpenCodeCleanup, OpenCodeContext, OpenCodePlugin, OpenCodeRegistration, OpenCodeTool } from './opencode.ts';

export { absolutePath, AGENT_NAME, COMMAND, EVENT_TYPES, HARNESS, Hub, HUB_KEY, modelChoices, modelId, patchPaths, PROFILE, SKILL, SYNTHETIC_LABEL, VERSION, writtenPaths, type HubOptions, type OpenArtifactsOpenCodeOptions } from './hub.ts';

/** The plugin's id in OpenCode. */
export const PLUGIN_ID = 'open-artifacts';

/** What `/open-artifacts` says it does in OpenCode's command list. */
export const COMMAND_DESCRIPTION = 'Make an Open Artifacts: /open-artifacts <type> <what to make>';

/** How many times an instance registers its skill again to come after a skill file of the same id. */
export const SKILL_MOVES = 5;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The plugin: `export default openArtifacts()` is what OpenCode loads. */
export function openArtifacts(options: OpenArtifactsOpenCodeOptions = {}): OpenCodePlugin {
  return { id: PLUGIN_ID, setup: (ctx) => setup(ctx, options) };
}

/** Sets up one location's instance; the cleanup it returns takes it out of the hub. */
export async function setup(ctx: OpenCodeContext, options: OpenArtifactsOpenCodeOptions = {}): Promise<OpenCodeCleanup> {
  // Our variables' names from before 0.23 (`OPEN_ARTIFACT_*`) count, as their new ones.
  adoptLegacyEnv();
  /** The instance went away: nothing registers any more. */
  let gone = false;
  let tools: OpenCodeRegistration | null = null;
  let toolsChain: Promise<void> = Promise.resolve();
  let skill: OpenCodeRegistration | null = null;
  let skillChain: Promise<void> = Promise.resolve();
  let skillMoves = 0;
  const registrations: OpenCodeRegistration[] = [];

  /** Registers the tools, in place of the ones registered before. */
  const registerTools = (definitions: readonly ToolDefinition[]): Promise<void> =>
    (toolsChain = toolsChain
      .then(async () => {
        const before = tools;
        tools = null;
        await before?.dispose();
        if (gone) return;
        tools = await ctx.tool.transform((editor) => {
          for (const definition of definitions) {
            try {
              editor.add(toolOf(definition));
            } catch (error) {
              hub.log(`open-artifacts tool ${definition.name}: ${messageOf(error)}`);
            }
          }
        });
      })
      .catch((error: unknown) => hub.log(`open-artifacts tools: ${messageOf(error)}`)));

  const toolOf = (definition: ToolDefinition): OpenCodeTool => ({
    name: definition.name,
    description: definition.description,
    input: definition.inputSchema,
    // Given to the model directly: by default OpenCode lists a plugin's tool only inside Code Mode.
    options: { codemode: false },
    // Reading `signal` makes the person's stop cooperative: the wait ends, and the call says it was cancelled.
    execute: (input, context) => hub.call(location, definition.name, input ?? {}, context.sessionID, context.signal),
  });

  /**
   * Registers the skill, in place of the one registered before. Of two skills with the same id, OpenCode keeps the one
   * its later transform adds: registered again, this plugin's comes after every skill source registered so far.
   */
  const registerSkill = async (): Promise<void> => {
    const before = skill;
    skill = null;
    await before?.dispose();
    if (gone) return;
    const registration = await ctx.skill.transform((editor) => editor.add({ ...hub.skill }));
    if (gone) await registration.dispose();
    else skill = registration;
  };

  /**
   * Sees that OpenCode offers this plugin's skill as `open-artifacts`. OpenCode reads `~/.agents/skills`,
   * `~/.claude/skills` and the project's own skill folders through transforms of its own, which may register after
   * this plugin's (they read the folders first); an `open-artifacts` skill another app installed there for its command
   * line would then win. Registering again puts this plugin's last, a few times at most per instance.
   */
  const keepSkill = (): Promise<void> =>
    (skillChain = skillChain
      .then(async () => {
        if (gone || !skill) return;
        const offered = (await ctx.skill.list()).data.find((entry) => entry.id === COMMAND);
        if (offered?.path === hub.skill.path || skillMoves >= SKILL_MOVES) return;
        skillMoves++;
        hub.log(`open-artifacts skill: OpenCode offers ${offered?.path ?? 'no skill'} as ${COMMAND}; registering the plugin's again`);
        await registerSkill();
      })
      .catch((error: unknown) => hub.log(`open-artifacts skill: ${messageOf(error)}`)));

  const location: HubLocation = {
    ctx,
    directory: ctx.location.directory,
    toolsChanged: (definitions) => registerTools(definitions),
    skillChanged: async () => {
      if (skill && !gone) await ctx.skill.reload();
    },
    skillsUpdated: () => keepSkill(),
  };
  const hub = Hub.join(location, options);

  await registerTools(hub.definitions);

  // The always-on prompt, at the end of the agent loop's system prompt (not titles, summaries or compaction).
  registrations.push(
    await ctx.session.hook('context', (event) => {
      event.system.push({ type: 'text', text: hub.prompt });
    }),
  );

  registrations.push(
    await ctx.command.transform((editor) => {
      editor.add({
        name: COMMAND,
        description: COMMAND_DESCRIPTION,
        // What follows the command is the prompt's text; the skill goes with it, so the model has its instructions.
        execute: async ({ sessionID, prompt, delivery }) => {
          const skills = prompt.skills ?? [];
          await ctx.session.prompt({
            ...prompt,
            sessionID,
            skills: skills.some((s) => s.id === COMMAND) ? [...skills] : [...skills, { id: COMMAND }],
            delivery,
          });
        },
      });
    }),
  );

  registrations.push(await ctx.tool.hook('execute.after', (event) => hub.toolEnded(location, event)));

  // The RPC the GUI part calls in OpenCode Desktop's windows (open.ts): pages shown in the session's side browser.
  location.rpc = await registerOpenRpc(ctx, { state: ({ start }) => hub.pageState(start), opened: ({ id, opened }) => ({ ok: hub.opens.answer(id, opened !== false) }) }, hub.log);

  // The skill is registered once setup has returned: OpenCode's own skill loading (from `~/.agents/skills`,
  // `~/.claude/skills`, …) comes after the plugins' setup, so a skill registered during setup would lose to a file
  // there with the same id (an `open-artifacts` skill another app installed for its command line). `keepSkill` then
  // checks it won, now and once OpenCode has read its folders (its `skill.updated` events, and a last look later).
  let later: ReturnType<typeof setTimeout> | undefined;
  const timer = setTimeout(() => {
    skillChain = hub.skillReady
      .then(registerSkill)
      .catch((error: unknown) => hub.log(`open-artifacts skill: ${messageOf(error)}`));
    void keepSkill();
    later = setTimeout(() => void keepSkill(), 3000);
    later.unref?.();
  }, 0);

  return async () => {
    gone = true;
    clearTimeout(timer);
    clearTimeout(later);
    hub.remove(location);
    await toolsChain;
    await skillChain;
    const owned = [...registrations, tools, skill, location.rpc].filter((r): r is OpenCodeRegistration => !!r);
    tools = null;
    skill = null;
    location.rpc = null;
    await Promise.allSettled(owned.map((registration) => registration.dispose()));
  };
}
