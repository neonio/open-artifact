/**
 * The images the person adds to a message of the Ask pane: which of the files they pick, paste or drop the box takes,
 * and what it says of the rest. The daemon keeps each one for the message (`artifacts.attach`) and checks it again;
 * these rules only spare a pointless upload and say why a file stayed out.
 */

import { ASK_ATTACHMENT_BYTES, ASK_ATTACHMENT_MAX, isAskAttachmentType } from '@openartifactsai/protocol';
import type { MessageKey } from '../lib/i18n.ts';

/** What the box says of the files it did not take. */
export interface AskImagesProblem {
  key: MessageKey;
  vars?: Record<string, string | number>;
}

/** The largest image, as the person reads it. */
export const ASK_IMAGE_SIZE_TEXT = `${Math.round(ASK_ATTACHMENT_BYTES / 1_000_000)} MB`;

/**
 * Of `files` added to a box that holds `had` images: those it takes (images of a type it keeps and not too large, as
 * many as there is room for, in order) and what to say of the others (`null` when it took them all).
 */
export function pickAskImages<T extends { name: string; type: string; size: number }>(files: readonly T[], had: number): { take: T[]; problem: AskImagesProblem | null } {
  const room = Math.max(0, ASK_ATTACHMENT_MAX - had);
  const fits = files.filter((file) => isAskAttachmentType(file.type) && file.size <= ASK_ATTACHMENT_BYTES);
  const large = files.find((file) => file.size > ASK_ATTACHMENT_BYTES);
  const problem: AskImagesProblem | null = files.some((file) => !isAskAttachmentType(file.type))
    ? { key: 'askImagesOnly' }
    : large
      ? { key: 'askImageTooLarge', vars: { name: large.name, size: ASK_IMAGE_SIZE_TEXT } }
      : files.length > room
        ? { key: 'askImagesTooMany', vars: { count: ASK_ATTACHMENT_MAX } }
        : null;
  return { take: fits.slice(0, room), problem };
}

/**
 * A paste carries words, not only files: its text is more than the names of the files in it. Copying cells or a slide
 * puts a picture of them on the clipboard too, and the person meant the words.
 */
export function pasteHasWords(data: { files: ArrayLike<{ name: string }>; getData(type: string): string }): boolean {
  const names = Array.from(data.files, (file) => file.name);
  return data
    .getData('text/plain')
    .split(/[\r\n]+/)
    .some((line) => line !== '' && !names.some((name) => line.endsWith(name)));
}

/** Why the message cannot go with its images yet, or `null`: one is still being kept, or there are no words. */
export function askImagesHold(images: ReadonlyArray<{ attachment?: string }>, words: string): MessageKey | null {
  if (!images.length) return null;
  if (images.some((image) => !image.attachment)) return 'askImageLoading';
  return words.trim() ? null : 'askImagesNeedWords';
}
