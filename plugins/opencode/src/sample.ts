/**
 * Pages asking OpenCode's model for text (`sample.create`, one round at a time), through OpenCode's stateless
 * generation (`ctx.experimental.generate.text`, else its older name `ctx.generate.text`). It is not a turn of any
 * session: no session is made, nothing enters a session's history, OpenCode runs none of its tools and adds none of
 * its own prompt, and the abort reaches the model provider.
 *
 * That call takes one user prompt and answers text: no system prompt, no turns, no output cap, no images, no tools, no
 * token counts and no streaming. So the round's system text and turns are written into the one prompt, each under its
 * role's tag; the daemon describes the page's tools in that text and reads the calls from the answer (no `caps.tools`),
 * and the answer comes whole (no `caps.stream`).
 */
import type { AdapterSampleCaps, SampleOptions, SampleRound, SampleRoundResult, SampleRunContext } from '@openartifactsai/harness-kit';
import type { OpenCodeContext, OpenCodeGenerate, OpenCodeGenerateError, OpenCodeModel, OpenCodeModelRef } from './opencode.ts';

/**
 * What `hello` declares: OpenCode's default model, and the session's for `inherit`; text only. OpenCode 2 has no small
 * model, so no `quick` or `complex` tier (the daemon answers them with `default` and tells the page).
 */
export const OPENCODE_SAMPLE_CAPS: Readonly<AdapterSampleCaps> = Object.freeze({ tiers: ['default' as const], inherit: true });

/** What the folded prompt says first: how to read the one message. */
export const PROMPT_LEAD =
  'This one message holds a whole request: its instructions in <system>, then the conversation so far, turn by turn. Write the next assistant turn: only its text, with no tag or role label.';

/** An error the kit answers as a refusal with this code. */
const refuse = (code: 'rate_limited' | 'unavailable' | 'session_expired' | 'prompt_too_large', message: string): Error => Object.assign(new Error(message), { code });

/** A context-window overflow, in the words providers use for it (the unambiguous patterns of pi-ai's `isContextOverflow`). */
const CONTEXT_OVERFLOW = /prompt (?:is )?too long|prompt exceeds max length|\brequest_too_large\b|input is too long for requested model|exceeds the context window|maximum context length|context window exceeded|context.?length.?exceeded|input token count.*exceeds the maximum|maximum prompt length is \d+|reduce the length of the messages|maximum allowed input length|longer than the model'?s context length|exceeds the available context size|greater than the context length|context window exceeds limit|exceeded model token limit/i;

/** The model a round names is not one OpenCode offers now, or OpenCode cannot generate now. */
const UNAVAILABLE = new Set(['ModelNotFoundError', 'UnsupportedModelError', 'UnavailableError', 'ServiceUnavailableError']);

const abortError = (): Error => Object.assign(new Error('The round was cancelled.'), { name: 'AbortError' });

const messageOf = (error: unknown): string => {
  const message = (error as { message?: unknown } | null)?.message;
  if (typeof message === 'string' && message) return message;
  return typeof error === 'string' && error ? error : 'OpenCode could not generate text.';
};

/** OpenCode's generation, under its current name or its older one; none in an OpenCode without it. */
export function generateOf(ctx: OpenCodeContext | null | undefined): OpenCodeGenerate | undefined {
  const current = ctx?.experimental?.generate;
  if (typeof current?.text === 'function') return current;
  return typeof ctx?.generate?.text === 'function' ? ctx.generate : undefined;
}

/**
 * A generation's failure, read for the refusals a page can act on: a model or service OpenCode does not have now
 * (`unavailable`), a context overflow (or 413), a rate limit, a key or sign-in the provider rejected (`session_expired`:
 * the person signs in to the provider in OpenCode again); a content filter is the model declining (`refusal`).
 * Anything else is a failed round, with the provider's words.
 */
export function openCodeFailure(error: unknown): Error | 'refusal' {
  const failure = (error && typeof error === 'object' ? error : {}) as OpenCodeGenerateError;
  const tag = typeof failure._tag === 'string' ? failure._tag.replace(/^Generate\./, '') : '';
  const message = messageOf(error);
  const status = typeof failure.status === 'number' ? failure.status : undefined;
  if (UNAVAILABLE.has(tag)) return refuse('unavailable', message);
  if (tag === 'ProviderRequestError' && failure.reason === 'content_filter') return 'refusal';
  if (status === 413 || CONTEXT_OVERFLOW.test(message)) return refuse('prompt_too_large', message);
  if (status === 429 || failure.reason === 'rate_limit') return refuse('rate_limited', message);
  if (status === 401 || status === 403 || failure.reason === 'authentication') return refuse('session_expired', message);
  return new Error(message);
}

/** Text as one tag's content: each tag on a line of its own. */
const block = (open: string, close: string, text: string): string => `<${open}>\n${text}\n</${close}>`;

/** An attribute's value, with what would end it escaped. */
const attr = (value: string): string => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/**
 * The round as the one prompt `generate.text` takes: the lead, the system text, then every turn in order under its
 * role's tag (`<user>`, `<assistant>` with its `<tool_call>`s, a `<tool_result>` per result). A round of one user turn
 * and no system text is that turn as it is.
 */
export function foldPrompt(system: string, turns: SampleRound['turns']): string {
  if (!system && turns.length === 1 && turns[0]!.role === 'user') return turns[0]!.content;
  const names = new Map<string, string>();
  const parts: string[] = [PROMPT_LEAD];
  if (system) parts.push(block('system', 'system', system));
  for (const turn of turns) {
    if (turn.role === 'user') parts.push(block('user', 'user', turn.content));
    else if (turn.role === 'assistant') {
      const calls = turn.toolCalls ?? [];
      for (const call of calls) names.set(call.id, call.name);
      const lines = [
        ...(turn.content ? [turn.content] : []),
        ...calls.map((call) => block(`tool_call id="${attr(call.id)}" name="${attr(call.name)}"`, 'tool_call', JSON.stringify(call.input ?? {}))),
      ];
      parts.push(block('assistant', 'assistant', lines.join('\n')));
    } else {
      for (const result of turn.results) {
        const name = names.get(result.id);
        const head = `tool_result id="${attr(result.id)}"${name ? ` name="${attr(name)}"` : ''}${result.isError ? ' error="true"' : ''}`;
        parts.push(block(head, 'tool_result', result.content));
      }
    }
  }
  return parts.join('\n\n');
}

/** The name a model goes by in usage and in `session.models`: `provider/id`. */
const nameOf = (model: OpenCodeModelRef): string => `${model.providerID}/${model.id}`;

/** The models a round can name: enabled chat models. */
function chatModels(models: readonly OpenCodeModel[]): OpenCodeModel[] {
  return models.filter((model) => !!model && typeof model.id === 'string' && typeof model.providerID === 'string' && model.enabled !== false && (model.type ?? 'chat') === 'chat');
}

/** A model the round names, when OpenCode offers it: `provider/id`, or an id alone. */
function namedModel(models: readonly OpenCodeModel[], name: string): OpenCodeModel | undefined {
  const slash = name.indexOf('/');
  if (slash > 0) {
    const found = models.find((model) => model.providerID === name.slice(0, slash) && model.id === name.slice(slash + 1));
    if (found) return found;
  }
  return models.find((model) => model.id === name);
}

/**
 * The model of a round: one it names that OpenCode offers; for `inherit` the model (and variant) of the session that
 * owns the artifact; else OpenCode's default model; none when OpenCode says none (it picks its own then). The round's
 * effort becomes the model's variant of that name when it has one (OpenCode sends it as the reasoning effort), else
 * the session's variant for `inherit`, else none.
 */
export async function pickModel(ctx: OpenCodeContext, round: SampleRound): Promise<OpenCodeModelRef | undefined> {
  const listed = await ctx.model.list().then(
    (answer) => chatModels(answer?.data ?? []),
    () => [] as OpenCodeModel[],
  );
  const infoOf = (ref: Pick<OpenCodeModelRef, 'providerID' | 'id'>): OpenCodeModel | undefined => listed.find((model) => model.providerID === ref.providerID && model.id === ref.id);
  const refOf = (ref: Pick<OpenCodeModelRef, 'providerID' | 'id'>, info: OpenCodeModel | undefined, otherwise?: string): OpenCodeModelRef => {
    const effort = round.effort && (info?.variants ?? []).some((variant) => variant?.id === round.effort) ? round.effort : undefined;
    const variant = effort ?? otherwise;
    return { id: ref.id, providerID: ref.providerID, ...(variant ? { variant } : {}) };
  };

  const named = round.model ? namedModel(listed, round.model) : undefined;
  if (named) return refOf(named, named);
  if (round.tier === 'inherit' && round.session) {
    const session = await ctx.session.get({ sessionID: round.session }).catch(() => null);
    const model = session?.model;
    if (model && typeof model.id === 'string' && model.id && typeof model.providerID === 'string' && model.providerID) return refOf(model, infoOf(model), model.variant || undefined);
  }
  const usual = await (ctx.model.default?.() ?? Promise.resolve(null)).then(
    (answer) => answer?.data ?? null,
    () => null,
  );
  if (usual && typeof usual.id === 'string' && typeof usual.providerID === 'string') return refOf(usual, infoOf(usual) ?? usual);
  return undefined;
}

/** Rejects with an AbortError as soon as `signal` aborts, whatever `work` does next. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    work.catch(() => undefined);
    return Promise.reject(abortError());
  }
  return new Promise<T>((done, fail) => {
    const onAbort = (): void => fail(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        done(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        fail(error);
      },
    );
  });
}

/** One round on OpenCode's model, in the location `ctx` (the one the artifact's session belongs to). */
export async function runOpenCodeRound(ctx: OpenCodeContext | null | undefined, round: SampleRound, { signal }: SampleRunContext): Promise<SampleRoundResult> {
  const generate = generateOf(ctx);
  if (!ctx || !generate) throw refuse('unavailable', 'OpenCode has no folder open, or this OpenCode cannot generate text for a plugin.');
  if (round.turns.some((turn) => turn.role === 'user' && turn.images?.length)) throw refuse('unavailable', 'OpenCode does not take images from a page.');
  if (signal.aborted) throw abortError();
  const model = await untilAborted(pickModel(ctx, round), signal);
  const prompt = foldPrompt(round.system, round.turns);
  // `round.maxOutputTokens` cannot be enforced: generate.text takes no output cap, so the model's own limit applies.
  // Nor does it say why the answer ended: `stop` is always `end` (a cut-off answer is not told apart), with no usage.
  let answer: { text: string };
  try {
    answer = await untilAborted(generate.text({ prompt, ...(model ? { model } : {}) }, { signal }), signal);
  } catch (error) {
    if (signal.aborted) throw abortError();
    const failure = openCodeFailure(error);
    if (failure === 'refusal') return { text: '', stop: 'refusal', ...(model ? { model: nameOf(model) } : {}) };
    throw failure;
  }
  return { text: typeof answer?.text === 'string' ? answer.text : '', stop: 'end', ...(model ? { model: nameOf(model) } : {}) };
}

/**
 * The `sample` option of `createHarness`. `contextOf` gives the location a round belongs to (that of the artifact's
 * session), or none when OpenCode has no folder open.
 */
export function openCodeSample(contextOf: (round: SampleRound) => OpenCodeContext | null | undefined): SampleOptions {
  return { caps: { ...OPENCODE_SAMPLE_CAPS, tiers: [...OPENCODE_SAMPLE_CAPS.tiers!] }, run: (round, run) => runOpenCodeRound(contextOf(round), round, run) };
}
