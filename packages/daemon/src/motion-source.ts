/**
 * A Motion film's source ZIP made into an artifact archive of the `motion` type (`open-artifacts import <file.zip>`,
 * and the `artifacts.import` route with a zip, which Open Artifacts Desktop's Import sends too), which the caller
 * imports as it imports any archive (`artifact-import.ts`).
 *
 * Two exports write one: the Motion type's own (its page's Export, `motion-export`'s `source/layout.ts`: `cut.js`,
 * `film.json`, `modules/`, `assets/`, `fonts/`, `README.txt`, the standalone `index.html`, the score as `score.mid`) and
 * Motion on claude.ai (`film/meta.json`, `film/script.js`, `modules/`, `README.md`). A zip is one when its one folder
 * holds `modules/scenes.json` and `film/meta.json`, or `modules/scenes.json`, `film.json` and `cut.js`, and no
 * `.artifact.json`. Its files become the documents the film is stored as (`docs/types/motion.md`, Storage model), by
 * the type's own names, shapes and split (`@openartifactsai/motion-core/film-store`), each written as the store writes
 * it (its JSON on one line, then a line break):
 *
 *   film/meta.json, or film.json's title and created   db/film/meta.json     {"v": 1, "title", "updatedAt"}
 *   film/script.js, or cut.js                          db/film/script.json   {"code"}
 *   modules/<name>                                     db/modules/<name>.json  {"kind", "text"}, the kind from the
 *                                                      name's ending; over 200 KiB, as <name>~1 … ~99
 *   assets/<name>                                      db/assets/<name>.json   {"ref", "mime"}, the mime from the
 *                                                      name's ending; the bytes an upload, _blobs/<id>.<ext> (the
 *                                                      first 32 hex digits of their sha256), or an SVG's a data: ref
 *
 * What the film is made from again is left out without a word: the readme, the standalone page, `score.mid` (the score
 * is `modules/score.js`) and `fonts/` (the player has its own typefaces, and the page fetches the Google Fonts families
 * a film names again). Anything else is left out and named in the notes. A file that cannot be one of the film's
 * documents (a name the store refuses, an ending that names no kind, text that is not UTF-8, a module too large even
 * in parts) refuses the zip, naming the file (`invalid_argument`, `too_large`); what the film's own check reports (its
 * scenes, its code, the store's totals) is left to that check, as for any import. Nothing in the zip is run.
 */

import { createHash } from 'node:crypto';
import { MEDIA_TYPES, OpenArtifactsError } from '@openartifactsai/protocol';
import { checkZip, unpackZipFile, zipBytes, ZipRefusal, type ArchiveEntry, type CheckedZipFile } from '@openartifactsai/server-sdk/zip';
import {
  ASSETS_COLLECTION,
  FILM_META_PATH,
  FILM_SCHEMA_VERSION,
  FILM_SCRIPT_PATH,
  MAX_DOC_BYTES,
  MAX_TITLE_CHARS,
  MODULES_COLLECTION,
  SCENES_MODULE,
  assetMimeOfFile,
  documentProblem,
  fileInterval,
  isPlainObject,
  moduleKindOfFile,
  splitModule,
  storeBytes,
  type JsonObject,
} from '@openartifactsai/motion-core/film-store';
import { ARTIFACT_IMPORT_LIMITS } from './artifact-import.ts';

/** The type a source ZIP becomes. */
export const MOTION_TYPE = 'motion';

/** A source ZIP as an artifact archive, and what it left out, in a sentence. */
export interface MotionSource {
  archive: Buffer;
  notes: string[];
}

/** Where each export puts the film's title and its cut. */
const LAYOUTS = [
  { meta: 'film/meta.json', script: 'film/script.js', updated: 'updatedAt' },
  { meta: 'film.json', script: 'cut.js', updated: 'created' },
] as const;

/** Files the film is made from again (the score, the page, the typefaces): left out without a word. */
const MADE_AGAIN = new Set(['README.md', 'README.txt', 'index.html', 'score.mid', 'transcript.txt']);

/** A computer's own files: in a dot folder or a dot file, or a folder's picture cache. */
const OWN_FILE = /(?:^|\/)(?:\.|(?:Thumbs\.db|desktop\.ini)$)/i;

/** The extension an upload of each media type is stored under: the first of the table's for it, as the type server picks. */
const EXTENSION_OF: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  for (const [ext, type] of Object.entries(MEDIA_TYPES)) {
    const bare = type.split(';')[0]!.trim().toLowerCase();
    if (!map.has(bare)) map.set(bare, ext);
  }
  return map;
})();

const MODULE_ENDINGS = '.js, .css, .html, .json, .txt, .md or .svg';
const ASSET_ENDINGS = '.png, .jpg, .gif, .webp, .svg, .woff2, .woff, .ttf, .otf, .mp4, .webm, .pdf, .mp3 or .wav';

/**
 * The source ZIP `bytes` as an artifact archive of the film, or null when it is not one (an artifact archive, or no
 * zip at all: the archive's import says what it is). `source` names it in messages. Throws `invalid_argument` or
 * `too_large`, naming the file, for one that is a film's but cannot be stored as one.
 */
export async function motionSourceArchive(bytes: Uint8Array, source: string): Promise<MotionSource | null> {
  if (bytes.byteLength > ARTIFACT_IMPORT_LIMITS.zipBytes) return null;
  let top: string;
  let files: CheckedZipFile[];
  try {
    ({ top, files } = checkZip(bytes, { noun: 'a source ZIP', maxFiles: ARTIFACT_IMPORT_LIMITS.files, maxBytes: ARTIFACT_IMPORT_LIMITS.totalBytes, maxFileBytes: ARTIFACT_IMPORT_LIMITS.fileBytes, folders: true }));
  } catch (error) {
    if (error instanceof ZipRefusal) return null;
    throw error;
  }
  const byPath = new Map(files.map((file) => [file.path, file]));
  const layout = LAYOUTS.find((one) => byPath.has(one.meta) && (one.meta === 'film/meta.json' || byPath.has(one.script)));
  if (byPath.has('.artifact.json') || !byPath.has(`${MODULES_COLLECTION}/${SCENES_MODULE}`) || !layout) return null;

  const invalid = (message: string): OpenArtifactsError => new OpenArtifactsError('invalid_argument', `${source}: ${message}`);
  const tooLarge = (message: string): OpenArtifactsError => new OpenArtifactsError('too_large', `${source}: ${message}`, { status: 413 });
  const read = async (file: CheckedZipFile): Promise<Buffer> => {
    try {
      return await unpackZipFile(bytes, file);
    } catch (error) {
      if (error instanceof ZipRefusal) throw new OpenArtifactsError('bad_archive', `${source}: ${error.message}`);
      throw error;
    }
  };
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  const text = async (file: CheckedZipFile): Promise<string> => {
    const data = await read(file);
    try {
      return utf8.decode(data);
    } catch {
      throw invalid(`${file.path} is not UTF-8 text.`);
    }
  };

  /** The film's documents (path under `db/`, less `.json` → data), and the file each came from. */
  const documents = new Map<string, { data: JsonObject; from: string }>();
  /** Uploads by their file name under `_blobs/`. */
  const uploads = new Map<string, Buffer>();
  const leftOut: string[] = [];
  const put = (path: string, data: JsonObject, from: string): void => {
    const problem = documentProblem(path.split('/'), data);
    if (problem !== null) throw invalid(`${from}: ${problem.startsWith(`${path}:`) ? problem.slice(path.length + 1).trim() : problem}`);
    documents.set(path, { data, from });
  };

  let meta: unknown = null;
  try {
    meta = JSON.parse(await text(byPath.get(layout.meta)!));
  } catch (error) {
    if (error instanceof OpenArtifactsError) throw error;
  }
  if (!isPlainObject(meta)) throw invalid(`${layout.meta} is not a JSON object.`);
  if (typeof meta.title !== 'string' || !meta.title.trim()) throw invalid(`${layout.meta} has no title: it is what people call the film.`);
  if (Array.from(meta.title).length > MAX_TITLE_CHARS) throw invalid(`${layout.meta}: the title is over ${MAX_TITLE_CHARS} characters.`);
  const updated = meta[layout.updated];
  put(FILM_META_PATH, { v: FILM_SCHEMA_VERSION, title: meta.title, updatedAt: typeof updated === 'string' && updated ? updated : new Date().toISOString() }, layout.meta);

  const script = byPath.get(layout.script);
  if (!script) throw invalid(`it has no ${layout.script}, the film's cut.`);
  put(FILM_SCRIPT_PATH, { code: await text(script) }, layout.script);

  for (const file of files) {
    const path = file.path;
    if (path === layout.meta || path === layout.script || MADE_AGAIN.has(path) || path.startsWith('fonts/') || OWN_FILE.test(path)) continue;
    const [folder, name, deeper] = path.split('/');
    if (folder === MODULES_COLLECTION && name && deeper === undefined) {
      const kind = moduleKindOfFile(name);
      if (kind === null) throw invalid(`${path}: a module's name ends with ${MODULE_ENDINGS}, which says what kind of module it is.`);
      const parts = splitModule(name, kind, await text(file));
      if (parts === null) throw tooLarge(`${path} is too large for the film: a module is kept in at most 99 documents of ${MAX_DOC_BYTES / 1024} KiB (a record the page keeps whole, in one).`);
      for (const part of parts) put(`${MODULES_COLLECTION}/${part.name}`, { ...part.document }, path);
    } else if (folder === ASSETS_COLLECTION && name && deeper === undefined) {
      const mime = assetMimeOfFile(name);
      if (mime === null) throw invalid(`${path}: an asset's name ends with ${ASSET_ENDINGS}, which says what kind of file it is.`);
      const data = await read(file);
      let ref: string;
      if (mime === 'image/svg+xml') {
        // An SVG is never an upload: it is kept inside its document.
        ref = `data:${mime};base64,${data.toString('base64')}`;
        if (storeBytes({ ref, mime }) > MAX_DOC_BYTES) throw tooLarge(`${path} is too large for the film: an SVG is kept inside its document, ${MAX_DOC_BYTES / 1024} KiB at most.`);
      } else {
        const id = createHash('sha256').update(data).digest('hex').slice(0, 32);
        uploads.set(`${id}.${EXTENSION_OF.get(mime) ?? 'bin'}`, data);
        ref = `/_blob/${id}`;
      }
      const range = isPlainObject(meta.previews) ? meta.previews[name] : undefined;
      const excerpt = fileInterval(range);
      if (range !== undefined && (!excerpt || !mime.startsWith('video/')))
        throw invalid(`${path}: the preview in ${layout.meta} must be a video range in seconds.`);
      put(`${ASSETS_COLLECTION}/${name}`, { ref, mime, ...(excerpt ? { excerpt } : {}) }, path);
    } else {
      leftOut.push(path);
    }
  }

  const mtime = new Date();
  const entries: ArchiveEntry[] = [];
  const add = (path: string, data: Buffer): void => void entries.push({ name: `${top}/${path}`, file: '', data, size: data.byteLength, mode: 0o644, mtime });
  for (const [path, { data }] of documents) add(`db/${path}.json`, Buffer.from(`${JSON.stringify(data)}\n`));
  for (const [name, data] of uploads) add(`_blobs/${name}`, data);
  add('.artifact.json', Buffer.from(`${JSON.stringify({ type: MOTION_TYPE }, null, 2)}\n`));
  const shown = leftOut.slice(0, 10).join(', ') + (leftOut.length > 10 ? ` and ${leftOut.length - 10} more` : '');
  const notes = leftOut.length ? [`Left out ${leftOut.length === 1 ? 'a file' : `${leftOut.length} files`} of the source ZIP that a Motion film does not keep: ${shown}.`] : [];
  return { archive: await zipBytes(entries), notes };
}
