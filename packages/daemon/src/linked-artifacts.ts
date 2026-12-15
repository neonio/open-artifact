/**
 * Which artifact a link written on another artifact names, for link cards that show the title and type of what they
 * open. A link names an artifact by any address an agent or a person is given for it: its `open-artifacts://artifact/`
 * address, its page on this computer (`http://localhost:<port>/a/<id>`, whatever the port is now), its address on a
 * remote host, or its folder.
 */

import { isAbsolute, resolve } from 'node:path';
import { ARTIFACT_ID, artifactIdOf, isLoopbackHost, type ArtifactRecord, type LinkedArtifactInfo } from '@openartifactsai/protocol';

/** The parts of a record a link is matched against. */
export type LinkableRecord = Pick<ArtifactRecord, 'id' | 'root' | 'title' | 'type'> & { remote?: { url: string } | null };

/** An address without its place in the artifact (`#…`), its query and a trailing slash. */
function bare(address: string): string {
  return address.replace(/[?#].*$/s, '').replace(/\/+$/, '');
}

/** The id in a page address on this computer (`/a/<id>`), or null. */
function localPageId(link: string): string | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !isLoopbackHost(url.hostname)) return null;
  const segment = /^\/a\/([^/]+)\/?$/.exec(url.pathname)?.[1];
  if (segment === undefined) return null;
  try {
    const id = decodeURIComponent(segment);
    return ARTIFACT_ID.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** The record a link names, or null. */
export function linkedRecord<R extends LinkableRecord>(link: string, records: readonly R[]): R | null {
  const text = link.trim();
  if (!text) return null;
  const byId = (id: string | null): R | null => (id ? (records.find((record) => record.id === id) ?? null) : null);
  if (/^open-artifacts?:\/\//.test(text)) return byId(artifactIdOf(text));
  const local = localPageId(text);
  if (local) return byId(local);
  if (/^https?:\/\//i.test(text)) {
    const wanted = bare(text);
    return records.find((record) => record.remote?.url && bare(record.remote.url) === wanted) ?? null;
  }
  if (isAbsolute(text)) {
    const wanted = resolve(text);
    return records.find((record) => resolve(record.root) === wanted) ?? null;
  }
  return null;
}

/** The title and type of each link's artifact, by the link exactly as given; links that name none are left out. */
export function linkedArtifacts(links: readonly string[], records: readonly LinkableRecord[]): Record<string, LinkedArtifactInfo> {
  const out: Record<string, LinkedArtifactInfo> = {};
  for (const link of links) {
    const record = linkedRecord(link, records);
    if (record) out[link] = { title: record.title, type: record.type };
  }
  return out;
}
