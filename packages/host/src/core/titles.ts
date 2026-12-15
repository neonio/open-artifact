/** The Library and a linked computer both rename through the artifact's live store. */
import type { Viewer } from '@openartifactsai/runtime/capabilities';
import type { HostEvents } from './events.ts';
import { httpError, type BaseCtx } from './http.ts';
import { LINK_AUTHOR } from './link/outbox.ts';
import { principalClaims } from './page-token.ts';
import { emitEvent, eventBase } from './plugins/hooks.ts';
import type { ArtifactRole, ArtifactRow, Principal } from './types.ts';

export interface SiteTitles {
  /** Only the built-in editors have a writable title. A page's or a published type's titleFrom is read-only. */
  writable(type: string): boolean;
  /** Save by changing one field in the open or cold store. Return the confirmed name and changed file. */
  write(artifact: ArtifactRow, title: string, viewer: Viewer): Promise<{ title: string; path: string }>;
  /** The current contents of a page or published type declare this title, if any. */
  read(id: string, type: string, paths?: string[]): Promise<string | undefined>;
}

/** Save before publishing a title. Sharing checks happen on both entry points and again at reservation time. */
export async function renameArtifact(
  ctx: BaseCtx & { titles: SiteTitles; events: HostEvents },
  artifact: ArtifactRow,
  principal: Principal,
  role: ArtifactRole,
  raw: unknown,
): Promise<{ title: string }> {
  if (role !== 'owner' && role !== 'editor') throw httpError('not_granted', 'Only its owner and editors rename an artifact.', { status: 403 });
  if (typeof raw !== 'string' || !raw.trim()) throw httpError('invalid_argument', 'A title is a non-empty string.', { status: 400 });
  const title = raw.trim();
  if (title.length > 200) throw httpError('invalid_argument', 'A title can contain at most 200 characters.', { status: 400 });
  const { id, type } = artifact;
  const { titles, events } = ctx;
  const claims = principalClaims(principal);
  const viewer: Viewer = { id: role === 'owner' ? 'owner' : claims.p, kind: claims.k, name: claims.n, role };
  const saved = await ctx.catalog.renameArtifact(artifact, title, async () => {
    if (titles.writable(type)) return titles.write(artifact, title, viewer);
    const source = (await titles.read(id, type))?.trim().slice(0, 200);
    return { title, ...(source ? { source } : {}) };
  }, () => titles.read(id, type));
  const author = principal.kind === 'agent' ? LINK_AUTHOR : viewer.id;
  if (saved.path) events.emit('artifact-touched', { id, author, title: saved.title, paths: [saved.path] });
  events.emit('artifact-changed', { id, author });
  emitEvent(ctx, 'artifact.changed', { ...eventBase({ ...artifact, title: saved.title }, principal), changes: { title: saved.title } });
  return { title: saved.title };
}
