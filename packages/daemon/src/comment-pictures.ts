/**
 * The pictures of annotated comments, as the agent on this computer opens them.
 *
 * A type server names a comment's picture by where it keeps it: an absolute path on its own computer, or the path
 * under the artifact folder (`_comments/<message id>/marked.png`) when it is a hosted server. The agent opens the
 * artifact's folder on this computer, so every picture the daemon hands on (in a wake, in what `ArtifactComments read`
 * answers) is turned into that folder's own path, by the message id alone. A path that does not end in a comment's
 * picture is dropped: a type server cannot point the agent at any other file.
 */

import { join } from 'node:path';
import { ANNOTATION_DIR, ANNOTATION_PICTURE_FILE, isAnnotationMessageId, type WakeRequestItem, type WakeThread } from '@openartifactsai/protocol';

/** `…/_comments/<message id>/marked.png`, with either slash. */
const PICTURE = /(?:^|[\\/])_comments[\\/]([A-Za-z0-9_-]{1,64})[\\/]marked\.png$/;

/** A picture's path in the artifact folder `root`, or `undefined` when `value` does not name a comment's picture. */
export function localPicture(root: string, value: unknown): string | undefined {
  const match = typeof value === 'string' ? PICTURE.exec(value) : null;
  const id = match?.[1];
  return id && isAnnotationMessageId(id) ? join(root, ANNOTATION_DIR, id, ANNOTATION_PICTURE_FILE) : undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A thread (as the agent reads it) whose messages' pictures are paths in `root`; one that names no picture loses it. */
export function localThreadPictures<T>(thread: T, root: string): T {
  if (!isRecord(thread) || !Array.isArray(thread.messages)) return thread;
  return {
    ...thread,
    messages: thread.messages.map((message: unknown) => {
      if (!isRecord(message) || !isRecord(message.annotation) || !('picture' in message.annotation)) return message;
      const { picture, ...rest } = message.annotation;
      const local = localPicture(root, picture);
      return { ...message, annotation: local ? { ...rest, picture: local } : rest };
    }),
  } as T;
}

/** A wake item with its comment's pictures as paths in `root`. */
export function localWakePictures(item: { thread: WakeThread } | { request: WakeRequestItem }, root: string): { thread: WakeThread } | { request: WakeRequestItem } {
  if ('thread' in item) return { thread: localThreadPictures(item.thread, root) };
  const { comment } = item.request;
  return comment ? { request: { ...item.request, comment: localThreadPictures(comment, root) } } : item;
}
