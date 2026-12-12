/**
 * A local copy of an artifact from a link (`open-artifacts import <link>`, the `artifacts.import` route's `{ url }`,
 * `Artifact {action: "import"}`): the copy link of an artifact shared to the web (`share-copy.ts`), or the link of a
 * design canvas, a slide deck, a design system or a page shared on claude.ai (`claude-artifact.ts`). Either way the
 * result is an artifact archive in memory, which the caller imports as it imports any archive.
 */

import { importLinkKind, OpenArtifactsError } from '@openartifactsai/protocol';
import { fetchClaudeCopy } from './claude-artifact.ts';
import { fetchSharedCopy, plain } from './share-copy.ts';

/** What to give instead of a link that is neither. */
export const IMPORT_LINK_FIX =
  'Give the copy link of an artifact shared to the web (https://<host>/a/<id>/copy, or its share page https://<host>/a/<id>), or the link of a design canvas, a slide deck, a design system or a page shared on claude.ai (https://claude.ai/artifact/<id>).';

/** A link's copy, downloaded and checked, ready to be imported. */
export interface LinkedCopy {
  /** The artifact archive of the copy. */
  archive: Buffer;
  /** The title it came with, or `''`: the archive's folder name stands in. */
  title: string;
  /** What was copied, as the import's audit line names it. */
  label: string;
  /** The page it is a copy of. */
  copiedFrom: string;
  /** The share page the audit line names beside the label, when the label is another address. */
  copyOf?: string;
  /** Files downloaded, and their bytes. */
  files: number;
  bytes: number;
  /** What the copy leaves out, in a sentence each. */
  notes: string[];
}

/** Which kind of link `source` is (`importLinkKind`, which the home page reads links with too), or a refusal (`invalid_argument`). */
export function importLinkOf(source: string): 'share' | 'claude' {
  const kind = importLinkKind(source);
  if (kind) return kind;
  throw new OpenArtifactsError('invalid_argument', `${plain(source) || 'That'} is not a link Open Artifacts can copy an artifact from.`, { fix: IMPORT_LINK_FIX });
}

/** Downloads the artifact a link names and checks it; nothing is written. */
export async function fetchLinkedCopy(source: string): Promise<LinkedCopy> {
  if (importLinkOf(source) === 'claude') {
    const copy = await fetchClaudeCopy(source);
    const label = `${copy.link.pageUrl} (version ${copy.version})`;
    return { archive: copy.archive, title: copy.title, label, copiedFrom: copy.link.pageUrl, files: copy.files, bytes: copy.bytes, notes: copy.notes };
  }
  const shared = await fetchSharedCopy(source);
  // The share's files, as its manifest counts them (not the marker written beside them).
  return { archive: shared.archive, title: shared.copy.title, label: shared.link.copyUrl, copiedFrom: shared.copy.url, copyOf: shared.copy.url, files: shared.files, bytes: shared.bytes, notes: [] };
}
