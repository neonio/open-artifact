/** The library's Move to and the same action on an open artifact both wait for the person's answer to a preview. */
import type { FolderMovePreview } from '@openartifactsai/protocol';
import type { FolderApi } from './api.ts';
import type { MoveSubject } from './folders.ts';
import { errorCode, errorPreview } from './library/routes.ts';

export type MoveResult = { status: 'moved' } | { status: 'waiting'; preview: FolderMovePreview } | { status: 'failed'; error: unknown };

/** One attempt, with the original location even when a changed preview asks again. No publication before confirmation. */
export async function sendMove(
  folders: Pick<FolderApi, 'move'>,
  move: { what: MoveSubject; to: string | null; from: string | null },
  confirm?: string,
  publish?: boolean,
): Promise<MoveResult> {
  const { what, to, from } = move;
  try {
    if (confirm === undefined) await folders.move(what, to, from);
    else await folders.move(what, to, from, { confirm, ...(publish !== undefined ? { publish } : {}) });
    return { status: 'moved' };
  } catch (error) {
    const code = errorCode(error);
    const preview = errorPreview(error);
    if ((code === 'move_preview_required' || code === 'move_preview_stale') && preview) return { status: 'waiting', preview };
    return { status: 'failed', error };
  }
}
