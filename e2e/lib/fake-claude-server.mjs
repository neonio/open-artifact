// A fake of claude.ai's shared artifacts, in-process, for the end-to-end suites: what `open-artifacts import <link>`
// and `Artifact {action: "import"}` read to copy a design canvas, a slide deck, a design system or a page shared on
// claude.ai (packages/daemon/src/claude-artifact.ts), and to tell another kind of artifact from them.
//
// The artifact pages (`/artifact/<id>`, `/code/artifact/<id>`) are on the fake's own origin, on 127.0.0.1. A page names
// its artifact's content origin on its `<html>` (`data-frame-uuid`, `data-frame-uchost`), as claude.ai's do; each
// artifact's content origin is a listener of its own on 127.0.0.1, which serves:
//
//   /_f/current/              302 to the live version's folder `/_f/<ver>/` (or the status `current` gives: 403 for an
//                             artifact that is not shared publicly)
//   /_f/<ver>/_files.json     `{ver, files: {<path>: {sha256, size, contentType}…}, narrowed: true}`, every file of the
//                             version, Claude's own editor (`index.html`, `SKILL.md`, `artifact-type/…`) beside the
//                             `project/` files, each file's size and sha256 those of the file as it was written; for a
//                             page of one file (`document`), 403 with claude.ai's "Unavailable" page
//   /_f/<ver>/                a page of one file: its document (`text/html`), as claude.ai serves it
//   /_f/<ver>/<path>          each file; an HTML file (`.html`, `.htm`) with claude.ai's runtime (`CLAUDE_RUNTIME`) right
//                             after its `<head>`, or at its very start when it has none, which the listing does not count
//   /_blob/<id>               each upload, with its media type; 404 for one it does not have
//
// claude.ai answers a page for any id, so an id the fake does not know gets a page too, naming a content origin that
// refuses everything (403). Every request is listed (`requests`), with whether it carried a token or a cookie. Nothing
// here talks to any other host.
//
// Types: fake-claude-server.d.mts.

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

/** Media types of the files a version holds, by extension. */
const TYPES = {
  html: 'text/html; charset=utf-8',
  json: 'application/json',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
};
const typeOf = path => TYPES[/\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ''] ?? 'application/octet-stream';

/**
 * What claude.ai puts right after the `<head>` of every HTML file it serves of a version: its runtime, which asks for
 * capabilities of its own and leaves a mark on `window` (`__claudeRuntimeE2E`) that a copy must not keep.
 */
export const CLAUDE_RUNTIME =
  '<!-- frame-runtime --><script>window.__FRAME_PREAMBLE={"v":1,"capabilities":{"db":"db.js"}};window.__claudeRuntimeE2E=true;window.claude={use:async()=>({claude:true})};</script><script src="/_runtime/frame.e2e.js"></script><!-- /frame-runtime -->';

/**
 * A file of a version as claude.ai serves it: an HTML file with its runtime right after `<head>`, or at its very start
 * when it has none, anything else as it is.
 */
const served = (path, bytes) => {
  if (!/\.html?$/i.test(path)) return bytes;
  const head = /<head\b[^>]*>/i.exec(bytes.toString('latin1'));
  const at = head ? head.index + head[0].length : 0;
  return Buffer.concat([bytes.subarray(0, at), Buffer.from(CLAUDE_RUNTIME), bytes.subarray(at)]);
};

/** What claude.ai's content origin answers `_files.json` with for a page of one file (403). */
const UNAVAILABLE = '<!doctype html><html lang="en"><meta charset=utf-8><title>Unavailable</title><p>Couldn’t load this artifact.</p><script>parent.postMessage({__frame_denied:true},"*")</script>';

/** An id like claude.ai's artifact ids: 22 letters and digits. */
const pageId = () => randomBytes(24).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 22);

/** Claude's own editor, served beside an artifact's `project/` files (a canvas's, a deck's): never part of a copy. */
const EDITOR = {
  'index.html': '<!doctype html><html lang="en"><head><title>Claude design</title><script type="module" src="./artifact-type/app.js"></script></head><body></body></html>\n',
  'SKILL.md': '# Claude design\n\nThe editor of a design canvas.\n',
  'artifact-type/app.js': 'document.body.textContent = "editor";\n',
};

const bytesOf = value => (Buffer.isBuffer(value) ? value : Buffer.from(String(value)));

/**
 * Starts a fake claude.ai on 127.0.0.1 (free ports).
 * @returns {Promise<import('./fake-claude-server.d.mts').FakeClaudeServer>}
 */
export async function startFakeClaudeServer() {
  const servers = [];
  /** @type {import('./fake-claude-server.d.mts').FakeClaudeRequest[]} */
  const requests = [];
  /** page id → { artifact, frame } */
  const artifacts = new Map();

  const listen = server =>
    new Promise((resolve, reject) => {
      servers.push(server);
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
    });

  const pathOf = req => (req.url ?? '/').split('?')[0];
  const note = (req, at, artifact) => {
    const path = pathOf(req);
    requests.push({ at, artifact, method: req.method ?? 'GET', path, auth: Boolean(req.headers.authorization), cookie: Boolean(req.headers.cookie) });
    return path;
  };

  const send = (res, status, type, body, headers = {}) => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...headers });
    res.end(body);
  };

  /** One artifact's content origin. */
  const contentOrigin = artifact =>
    listen(
      createServer((req, res) => {
        const path = note(req, 'content', artifact.id);
        if (req.method !== 'GET') return send(res, 405, 'text/plain', 'Method not allowed');
        if (path === '/_f/current/') {
          if (artifact.current) return send(res, artifact.current, 'text/plain', 'Forbidden');
          return send(res, 302, 'text/html', 'Found', { location: `/_f/${artifact.version}/` });
        }
        const folder = `/_f/${artifact.version}/`;
        if (path === `${folder}_files.json`) {
          if (artifact.current) return send(res, artifact.current, 'text/plain', 'Forbidden');
          if (artifact.document) return send(res, 403, 'text/html; charset=utf-8', UNAVAILABLE);
          const files = Object.fromEntries(
            Object.entries(artifact.files).map(([file, bytes]) => [file, { sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.byteLength, contentType: typeOf(file).split(';')[0] }]),
          );
          return send(res, 200, 'application/json', JSON.stringify({ ver: artifact.version, files, narrowed: true }));
        }
        if (path === folder && artifact.document && !artifact.current) return send(res, 200, 'text/html; charset=utf-8', artifact.document);
        if (path.startsWith(folder)) {
          let file;
          try {
            file = path.slice(folder.length).split('/').map(decodeURIComponent).join('/');
          } catch {
            return send(res, 400, 'text/plain', 'Bad request');
          }
          const bytes = artifact.current ? undefined : artifact.files[file];
          return bytes ? send(res, 200, typeOf(file), served(file, bytes)) : send(res, 404, 'text/plain', 'Not found');
        }
        const blob = /^\/_blob\/([^/]+)$/.exec(path)?.[1];
        const upload = blob && !artifact.current ? artifact.blobs[blob] : undefined;
        if (upload) return send(res, 200, upload.type, upload.bytes);
        send(res, 404, 'text/plain', 'Not found');
      }),
    );

  // The content origin a page names for an id the fake does not know: it refuses everything.
  const nobody = await listen(
    createServer((req, res) => {
      note(req, 'content', null);
      send(res, 403, 'text/plain', 'Forbidden');
    }),
  );

  const origin = await listen(
    createServer((req, res) => {
      const id = /^\/(?:code\/)?artifact\/([^/]+)\/?$/.exec(pathOf(req))?.[1];
      const found = id ? artifacts.get(id) : undefined;
      note(req, 'page', found ? id : null);
      if (!id) return send(res, 404, 'text/html; charset=utf-8', '<!doctype html><title>Not found</title>');
      const uchost = new URL(found ? found.frame : nobody).host;
      const uuid = found?.artifact.uuid ?? randomUUID();
      const html = `<!doctype html><html lang="en" data-frame-uuid="${uuid}" data-frame-uchost="${uchost}"><head><meta charset="utf-8"><title>Claude</title></head><body><div id="root"></div></body></html>`;
      send(res, 200, 'text/html; charset=utf-8', html);
    }),
  );

  return {
    origin,
    requests,
    async add(options = {}) {
      const id = options.id ?? pageId();
      const artifact = {
        id,
        uuid: randomUUID(),
        version: options.version ?? `${Math.floor(Date.now() / 1000)}-${randomBytes(2).readUInt16BE(0)}`,
        // A page of one file has no files to list: only its document.
        files: options.document === undefined ? Object.fromEntries(Object.entries({ ...(options.editor === false ? {} : EDITOR), ...options.files }).map(([path, value]) => [path, bytesOf(value)])) : {},
        document: options.document === undefined ? null : bytesOf(options.document),
        blobs: Object.fromEntries(Object.entries(options.blobs ?? {}).map(([blob, { bytes, type }]) => [blob, { bytes: bytesOf(bytes), type }])),
        current: options.current ?? null,
      };
      const frame = await contentOrigin(artifact);
      artifacts.set(id, { artifact, frame });
      const pageUrl = `${origin}/artifact/${id}`;
      // The link as the Share menu copies it: a canvas's page in its fragment, which a copy leaves out.
      return { id, uuid: artifact.uuid, version: artifact.version, pageUrl, link: `${pageUrl}#page-${randomBytes(6).toString('hex')}`, frame };
    },
    close: () =>
      Promise.all(
        servers.map(
          server =>
            new Promise(resolve => {
              server.close(() => resolve());
              server.closeAllConnections();
            }),
        ),
      ).then(() => undefined),
  };
}
