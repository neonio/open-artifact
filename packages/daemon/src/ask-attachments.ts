/**
 * The images a person sends the agent from the Ask pane (`ask-attachments.ts` of the protocol), on this computer.
 *
 * Each one is kept in its own folder of the artifact's agent channel, `<root>/_agent/attachments/<id>/<name>`, which
 * no export, share, sync or copy carries, and which the agent can open since it works in the artifact's folder. The id
 * is random and the folder is the artifact's own: a message names an image of its artifact only. A message's images
 * are marked as sent (a `.sent` file beside each), and kept: the message may wait in an inbox for a long time. One the
 * person added and took out again, or never sent, is removed a day later, the next time an image is added there.
 */

import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, openSync, readSync, closeSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import {
  ASK_ATTACHMENT_BYTES,
  ASK_ATTACHMENT_DIR,
  OpenArtifactsError,
  askAttachmentIds,
  askAttachmentName,
  askAttachmentType,
  isAskAttachmentId,
  isAskAttachmentType,
  type AskAttachmentResult,
  type WakeAttachment,
  type WakeRequestItem,
} from '@openartifactsai/protocol';

/** The file that marks an image as sent with a message. */
const SENT = '.sent';
/** An image never sent is removed this long after it was added, ms. */
export const UNSENT_ATTACHMENT_MS = 24 * 60 * 60 * 1000;

/** The folder of the attachment `id` in the artifact folder `root`. */
const folderOf = (root: string, id: string): string => join(root, ...ASK_ATTACHMENT_DIR.split('/'), id);

/** `path` is `root` or under it, once links are followed. */
function within(root: string, path: string): boolean {
  const real = realpathSync(root);
  const at = realpathSync(path);
  return at === real || at.startsWith(real + sep);
}

/**
 * Keeps `bytes`, the image the person picked as `name`, for a message to the agent of the artifact in `root`. Refuses
 * one that is not a PNG, JPEG, GIF or WebP by its bytes, or is larger than {@link ASK_ATTACHMENT_BYTES}.
 */
export function saveAskAttachment(root: string, name: unknown, bytes: Uint8Array, now = Date.now()): AskAttachmentResult {
  const type = askAttachmentType(bytes);
  if (!type) throw new OpenArtifactsError('invalid_argument', 'Only PNG, JPEG, GIF, and WebP images can be added.', { status: 415 });
  if (bytes.byteLength > ASK_ATTACHMENT_BYTES) throw new OpenArtifactsError('too_large', `An image is at most ${ASK_ATTACHMENT_BYTES / 1_000_000} MB.`, { status: 413 });
  sweepAskAttachments(root, now);
  const id = `att_${randomBytes(8).toString('hex')}`;
  const folder = folderOf(root, id);
  mkdirSync(folder, { recursive: true });
  // A link in the way (`_agent` pointing elsewhere) is not followed out of the artifact folder.
  if (!within(root, folder)) {
    rmSync(folder, { recursive: true, force: true });
    throw new OpenArtifactsError('bad_path', `${ASK_ATTACHMENT_DIR} leaves the artifact folder.`);
  }
  const kept = askAttachmentName(name, type);
  writeFileSync(join(folder, kept), bytes, { flag: 'wx' });
  return { attachment: id, name: kept, type, size: bytes.byteLength };
}

/** The image kept for the attachment `id` in `root`, or `null` when there is none (a removed one, another artifact's). */
function attachmentOf(root: string, id: string): WakeAttachment | null {
  const folder = folderOf(root, id);
  let names: string[];
  try {
    if (!lstatSync(folder).isDirectory() || !within(root, folder)) return null;
    names = readdirSync(folder).filter((name) => name !== SENT);
  } catch {
    return null;
  }
  const name = names[0];
  if (names.length !== 1 || !name) return null;
  const path = join(folder, name);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > ASK_ATTACHMENT_BYTES) return null;
  const head = Buffer.alloc(16);
  const fd = openSync(path, 'r');
  try {
    readSync(fd, head, 0, head.length, 0);
  } finally {
    closeSync(fd);
  }
  const type = askAttachmentType(head);
  return type ? { name, path, type } : null;
}

/**
 * The images a message names (`attachments` of `artifacts.ask` or `artifacts.start`), kept in the artifact folder
 * `root`. Throws `invalid_argument` for ids that are not a list of at most four, and `not_found` for one this
 * artifact does not keep (removed, swept, or another artifact's): the Shell adds it again.
 */
export function askAttachments(root: string, ids: unknown): WakeAttachment[] {
  return askAttachmentIds(ids).map((id) => {
    const found = attachmentOf(root, id);
    if (!found) throw new OpenArtifactsError('not_found', `No image ${id} is kept for this artifact.`, { fix: 'Add the image again, then send.' });
    return found;
  });
}

/** Marks the images of a message as sent: they are kept from now on. */
export function markAskAttachmentsSent(attachments: readonly WakeAttachment[]): void {
  for (const attachment of attachments) {
    try {
      writeFileSync(join(attachment.path, '..', SENT), '');
    } catch {
      // Not marked: it is swept as if never sent, a day after it was added.
    }
  }
}

/** Removes the images of `root` that were added more than a day ago and never sent. */
export function sweepAskAttachments(root: string, now = Date.now()): void {
  const dir = join(root, ...ASK_ATTACHMENT_DIR.split('/'));
  if (!existsSync(dir)) return;
  let ids: string[];
  try {
    if (!within(root, dir)) return;
    ids = readdirSync(dir).filter(isAskAttachmentId);
  } catch {
    return;
  }
  for (const id of ids) {
    const folder = join(dir, id);
    try {
      if (existsSync(join(folder, SENT))) continue;
      if (now - statSync(folder).mtimeMs < UNSENT_ATTACHMENT_MS) continue;
      rmSync(folder, { recursive: true, force: true });
    } catch {
      // Left for the next sweep.
    }
  }
}

/** `…/_agent/attachments/<id>/<name>`, with either slash. */
const ATTACHED = /(?:^|[\\/])_agent[\\/]attachments[\\/](att_[0-9a-f]{16})[\\/]([^\\/]+)$/;

/**
 * A request's images as paths in the artifact folder `root`, by their ids alone; one that names none (or whose type is
 * not an image's) is dropped. So a request always names images of its own artifact's channel.
 */
export function localAskAttachments(request: WakeRequestItem, root: string): WakeRequestItem {
  if (!('attachments' in request)) return request;
  const { attachments, ...rest } = request;
  const kept = (Array.isArray(attachments) ? attachments : []).flatMap((attachment: unknown) => {
    const a = attachment as Partial<WakeAttachment> | null;
    const match = a && typeof a.path === 'string' ? ATTACHED.exec(a.path) : null;
    const name = match?.[2];
    if (!match || !name || name.startsWith('.') || !isAskAttachmentType(a?.type)) return [];
    return [{ name, path: join(folderOf(root, match[1]!), name), type: a!.type }];
  });
  return kept.length ? { ...rest, attachments: kept } : rest;
}
