/** A name chosen in the library, and the title a type reports when its content changes. */
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { OpenArtifactsError, TYPE_SERVER_ROUTES, parseTitleFrom, titleInFile, type ArtifactRecord } from '@openartifactsai/protocol';
import { WorkspaceDirectory } from '@openartifactsai/protocol/workspace-files';
import type { LinkHub } from './link.ts';
import { files, readJson, writeJson } from './paths.ts';
import { newerReleaseError, releaseView } from './release-guard.ts';
import { ACTION_CALL_MS, type TypeServers } from './servers.ts';
import { userEditsAfter, type ArtifactStore } from './store.ts';
import { typeMismatch } from './type-packages.ts';
import { BUILTIN_TYPE_IDS, isPageType, type TypeInfo } from './types.ts';

/** A type may declare where to read the title even when it offers no way to write it. */
function titleSource(directory: WorkspaceDirectory, titleFrom: string | null): string | undefined {
  const parsed = titleFrom && parseTitleFrom(titleFrom);
  if (!parsed) return undefined;
  try {
    return titleInFile(parsed.file, readFileSync(directory.resolve(parsed.file), 'utf8'), parsed.pointer);
  } catch {
    return undefined;
  }
}

export function contentTitle(directory: WorkspaceDirectory, titleFrom: string | null): string | undefined {
  return titleSource(directory, titleFrom)?.slice(0, 200);
}

/** A repeated observation, including a body-only edit of index.html, must not undo a manual name. */
export function fromContent(record: ArtifactRecord, title: string | undefined): Partial<ArtifactRecord> {
  if (record.remote || !title || title === record.manualTitleSource) return {};
  if (title === record.title && record.manualTitleSource === undefined) return {};
  return { title, manualTitleSource: undefined };
}

interface TitleServices {
  store: ArtifactStore;
  servers: TypeServers;
  link: LinkHub;
  typeOf(record: ArtifactRecord): TypeInfo | null;
  log(line: string): void;
}

interface RenameIntent {
  previous: string;
  title: string;
}

export class ArtifactTitles {
  private readonly writing = new Map<string, Promise<void>>();
  private readonly services: TitleServices;

  constructor(services: TitleServices) {
    this.services = services;
  }

  /** A type can report an earlier write after a later one. Only follow the name still on disk. */
  reported(record: ArtifactRecord, title: string, author: string): Partial<ArtifactRecord> {
    if (!title || record.remote) return {};
    const type = this.services.typeOf(record);
    if (!type?.titleFrom) return fromContent(record, title);
    const source = contentTitle(new WorkspaceDirectory(this.services.store.authorizedRoot(record)), type.titleFrom);
    // A page can explicitly propose a name. Its file watcher, by contrast, reports without an author.
    if (author && type.runtime === 'frame') return { title, manualTitleSource: source ?? null };
    return source === title ? fromContent(record, title) : {};
  }

  /** Keep each artifact's file write and its library update together, including when the server starts on demand. */
  async rename(id: string, name: string): Promise<void> {
    const title = typeof name === 'string' && name.trim();
    if (!title) throw new OpenArtifactsError('invalid_argument', 'Enter an artifact name.', { status: 400 });
    if (title.length > 200) throw new OpenArtifactsError('invalid_argument', 'The title is too long.', { status: 400 });
    const previous = this.writing.get(id) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(() => this.save(this.services.store.require(id), title));
    this.writing.set(id, next);
    try {
      await next;
    } finally {
      if (this.writing.get(id) === next) this.writing.delete(id);
    }
  }

  private async save(record: ArtifactRecord, title: string): Promise<void> {
    const { store, typeOf, servers, link } = this.services;
    const { id } = record;
    if (record.remote) return link.rename(record, title);
    const type = typeOf(record);
    if (!type && BUILTIN_TYPE_IDS.includes(record.type)) {
      throw new OpenArtifactsError('type_missing', `The type ${record.type} is not installed.`);
    }
    const mismatch = typeMismatch(record, type);
    if (mismatch) throw mismatch;
    const root = store.authorizedRoot(record);
    const source = type?.titleFrom ? titleSource(new WorkspaceDirectory(root), type.titleFrom) : undefined;
    if (type?.scope !== 'builtin' || isPageType(type)) {
      // A library name for a page or third-party type does not modify the author's files.
      store.update(id, { title, manualTitleSource: source?.slice(0, 200) ?? null });
      return;
    }

    const release = releaseView(record, type.version);
    if (release.read_only) {
      const problem = newerReleaseError(record, release.type_release!, release.type_version!);
      throw new OpenArtifactsError(problem.code, problem.message, { status: 403, fix: problem.fix });
    }
    const marker = type.titleFrom && parseTitleFrom(type.titleFrom);
    if (!marker) throw new OpenArtifactsError('unsupported', 'This editor cannot save an artifact name.');
    // The file and library are separate atomic writes. A restart in between can finish just the library update.
    const pending = store.fileOf(id) + '.rename';
    writeJson(pending, { previous: record.title, title } satisfies RenameIntent, 0o600);
    let saved: { title: string };
    try {
      saved = await servers.call<{ title: string }>(type, 'POST', TYPE_SERVER_ROUTES.rename, {
        id, root, type: type.id, title, expectedTitle: source, workspaceDirectory: record.workspaceDirectory,
      }, undefined, ACTION_CALL_MS);
    } catch (error) {
      rmSync(pending, { force: true });
      throw error;
    }
    const current = store.require(id);
    if (saved?.title !== title || current.remote || current.root !== record.root ||
        (current.title !== record.title && current.title !== title) ||
        contentTitle(new WorkspaceDirectory(store.authorizedRoot(current)), type.titleFrom) !== title) {
      rmSync(pending, { force: true });
      throw new OpenArtifactsError('conflict', 'The title changed while the artifact was being renamed. Try again.', { status: 409 });
    }
    const at = new Date().toISOString();
    store.update(id, {
      title, manualTitleSource: undefined,
      ...(title !== source ? { lastUserEditAt: at, userEdits: userEditsAfter(current, [marker.file], at) } : {}),
    });
    rmSync(pending, { force: true });
  }

  /** Repair interrupted updates without writing content or replaying an operation on a locked document. */
  recover(): void {
    const { store, typeOf, log } = this.services;
    for (const name of readdirSync(files.artifacts())) {
      if (!name.endsWith('.json.rename')) continue;
      const path = join(files.artifacts(), name);
      try {
        const record = store.get(name.slice(0, -'.json.rename'.length));
        const intent = readJson<RenameIntent | null>(path, null);
        if (record && !record.remote && intent && record.title === intent.previous && typeof intent.title === 'string') {
          const type = typeOf(record);
          if (type?.scope === 'builtin' && type.titleFrom && titleSource(new WorkspaceDirectory(store.authorizedRoot(record)), type.titleFrom) === intent.title) {
            store.update(record.id, { title: intent.title });
          }
        }
        rmSync(path, { force: true });
      } catch (error) {
        log(`Could not finish renaming ${name}: ${String(error)}`);
      }
    }
  }
}
