// A fake share service, in-process: the API of `docs/spec/share-service.md` (version 1) over `node:http`, kept in
// memory, for the daemon's unit tests and the end-to-end suites. It checks what the real service checks where the
// client can tell (the manifest's path rules, sizes and sha256s, the limits, the viewer, who owns a share) and lets a
// test steer it: approve, refuse or let a device sign-in run out, fail the next requests of a route, see every request
// (and whether it carried a token), and look at what was uploaded.
//
// Share pages are served on the fake's own origin too (`share_origin` is the fake's origin): `/a/<id>` answers 200 while
// the share is live, 410 once it was taken down and 404 otherwise, and `/device` is a page that says the code, so a
// browser test can open both.
//
// The copy link is served there as well: `/a/<id>/copy` (plain text) and `/a/<id>/copy.json` (what Open Artifacts
// reads), with the protocol's refusals (`not_found`, `removed`, `copy_not_allowed`). A live revision's files are served
// from a content origin of its own, a second listener on 127.0.0.1 started the first time a copy link names it: each
// file at its path and the manifest at `/_share/manifest.json`. Like the real content zone, it refuses a request for a
// page (`.html`, `.svg`, …) without `sec-fetch-dest: empty`.
//
// Content is kept by sha256 per share: a new revision lists as `missing` only the files whose bytes the share's live
// revision does not have (the service's copy of unchanged files). Nothing here talks to any other host.
//
// With `folders`, it also keeps shared folders (`/api/v1/folders*` of the spec): each share's `visibility` (`POST
// /shares`, `PATCH /shares/<id>`, said in every share it answers), the folder limit and usage in `/me`, a share of
// `visibility: 'folder'` that a change of a folder leaves in no live folder ended (as the service does), `/a/<id>`
// answering 404 for a share with no page of its own, and a folder's page at `/f/<id>` (a plain list of what is in it,
// 410 once it stopped) with each of its artifacts at `/f/<id>/<share>`.
//
// Types: fake-share-server.d.mts.

import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

/** Paths a browser would show as a page: the content origin serves them only to `sec-fetch-dest: empty`. */
const PAGE_PATH = /\.(?:html?|xhtml|xml|svg)$/i;

/** What the service accepts as a preview, by its first bytes: PNG or JPEG. */
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
function previewTypeOf(bytes) {
  if (bytes.length >= PNG.length && PNG.every((b, i) => bytes[i] === b)) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  return null;
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const id20 = () => randomBytes(10).toString('hex');

/** Why the service refuses a manifest path, or null (the protocol's rules). */
function pathProblem(path) {
  if (typeof path !== 'string') return 'not a string';
  const bytes = Buffer.byteLength(path);
  if (bytes < 1 || bytes > 512) return 'length';
  if (/[\u0000-\u001f\u007f\\]/.test(path)) return 'character';
  if (path.startsWith('/') || path.endsWith('/')) return 'slash';
  const steps = path.split('/');
  for (const step of steps) if (!step || step === '.' || step === '..' || step.startsWith('.')) return 'step';
  if (['_oa', '_share'].includes(steps[0].toLowerCase())) return 'reserved';
  return null;
}

const compare = (a, b) => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) < (pb[i] || 0) ? -1 : 1;
  return 0;
};

/**
 * Starts a fake share service on 127.0.0.1 (a free port).
 * @param {import('./fake-share-server.d.mts').FakeShareOptions} [options]
 * @returns {Promise<import('./fake-share-server.d.mts').FakeShareServer>}
 */
export async function startFakeShareServer(options = {}) {
  const meta = {
    protocol: 1,
    viewers: options.viewers ?? ['0.0.0', '99.0.0'],
    types: options.types ?? ['slides', 'design', 'whiteboard', 'docs', 'page', 'data', 'sheet', 'motion', 'design-system'],
    limits: { share_bytes: 50 * 1024 * 1024, file_bytes: 25 * 1024 * 1024, files: 2000, ...options.limits },
    share_origin: '', // the fake's origin, once it listens
    terms_url: '',
    privacy_url: '',
  };
  const accountLimits = { shares: 100, total_bytes: 1024 * 1024 * 1024, share_bytes: meta.limits.share_bytes, file_bytes: meta.limits.file_bytes, files: meta.limits.files, new_shares_per_day: 50, ...options.accountLimits };
  /** `capabilities` in `GET /api/v1/me`: changed with `setCapabilities` (a plan that changed). */
  let capabilities = options.capabilities;
  const user = options.user ?? { id: 'usr_1', name: 'Pat' };
  /** device_code → { user_code, state: 'pending'|'approved'|'denied'|'expired', name } */
  const devices = new Map();
  /** token → { user, device } */
  const tokens = new Map();
  /** share id → share */
  const shares = new Map();
  /** Requests, in order. */
  const requests = [];
  /** Injected failures: { match(method, path) → bool, status, body, headers, times } */
  const failures = [];
  /** `holdUploads`: file uploads past the first `after` wait here until released. */
  let hold = null;
  const uploads = [];
  let origin = '';
  /** content id → its listener: `{ server, origin }` (copy links, started when first named). */
  const contentServers = new Map();
  /** Requests to the content origins, in order. */
  const contentRequests = [];
  /** Shared folders (`options.folders`): folder id → folder. */
  const folders = new Map();
  /** share id → `link` | `folder`, as the share was made or last changed (`options.folders`). */
  const visibility = new Map();
  /** Every folder call, in order (`options.folders`). */
  const folderCalls = [];
  const withFolders = !!options.folders;
  const maxFolders = (typeof options.folders === 'object' && options.folders?.max) || 50;

  /** The manifest the service keeps for a live revision (`/_share/manifest.json`). */
  const storedManifest = (s) => ({
    share: s.id,
    title: s.title,
    type: s.type,
    ...(s.live.type_release ? { type_release: s.live.type_release } : {}),
    viewer: s.live.viewer,
    updated_at: s.updated_at,
    allow_copy: s.allow_copy,
    files: s.live.files.map((f) => ({ path: f.path, source: f.source ?? null, size: f.size, sha256: f.sha256, content_type: f.content_type ?? null })),
  });

  /** The content origin of a share's live revision, listening from now on. */
  async function contentOrigin(s) {
    const content = s.live;
    const known = contentServers.get(content.id);
    if (known) return known.origin;
    const server = createServer((req, res) => {
      const path = new URL(req.url, 'http://content').pathname;
      const dest = req.headers['sec-fetch-dest'];
      contentRequests.push({ content: content.id, method: req.method, path, dest: dest ?? null, auth: !!req.headers.authorization, cookie: !!req.headers.cookie });
      req.resume();
      // The share's files go when it stops being live.
      const live = s.status === 'live' && s.live === content;
      if (!live) return res.writeHead(404, { 'content-type': 'text/plain' }).end('Not here.');
      if (path === '/_share/manifest.json') return send(res, 200, storedManifest(s), { 'cache-control': 'no-store' });
      const filePath = path.slice(1).split('/').map(decodeURIComponent).join('/');
      const entry = content.files.find((f) => f.path === filePath);
      const bytes = entry && content.stored.get(entry.path);
      if (!entry || !bytes) return res.writeHead(404, { 'content-type': 'text/plain' }).end('Not here.');
      if (PAGE_PATH.test(filePath) && dest !== 'empty') return res.writeHead(403, { 'content-type': 'text/plain' }).end('Not as a page.');
      res.writeHead(200, { 'content-type': entry.content_type ?? 'application/octet-stream', 'content-length': String(bytes.length) }).end(bytes);
    });
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    const at = `http://127.0.0.1:${server.address().port}`;
    contentServers.set(content.id, { server, origin: at });
    return at;
  }

  /** `/a/<id>/copy` and `/a/<id>/copy.json`. */
  async function copyLink(res, id, json) {
    const s = shares.get(id);
    const refusal =
      !s || (s.status !== 'live' && s.status !== 'removed') || (s.status === 'live' && !s.live)
        ? [404, 'not_found', 'No such share.']
        : s.status === 'removed'
          ? [410, 'removed', 'This share was taken down.']
          : !s.allow_copy
            ? [403, 'copy_not_allowed', 'The owner of this share does not allow copies.']
            : null;
    const headers = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' };
    if (refusal) {
      if (json) return fail(res, refusal[0], refusal[1], refusal[2], {}, headers);
      return res.writeHead(refusal[0], { 'content-type': 'text/plain; charset=utf-8', ...headers }).end(`${refusal[2]}\n`);
    }
    const page = `${meta.share_origin}/a/${s.id}`;
    if (!json) {
      const text = `# A copy link\n\nThe ${s.type} artifact "${s.title.replace(/[\r\n"]/g, ' ')}", shared at ${page}.\n\nArtifact {action: "import", source: "${page}/copy"}\n`;
      return res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', ...headers }).end(text);
    }
    const content = await contentOrigin(s);
    return send(res, 200, { share: s.id, url: page, title: s.title, type: s.type, updated_at: s.updated_at, content, manifest: `${content}/_share/manifest.json` }, headers);
  }

  const shareView = (s) => ({
    id: s.id,
    url: `${meta.share_origin}/a/${s.id}`,
    title: s.title,
    type: s.type,
    status: s.status,
    allow_copy: s.allow_copy,
    created_at: s.created_at,
    updated_at: s.updated_at,
    content: s.status === 'live' && s.live ? { id: s.live.id, origin: `http://${s.live.id}.share.localhost`, viewer: s.live.viewer, files: s.live.files.length, bytes: s.live.files.reduce((n, f) => n + f.size, 0) } : null,
    ...(s.removed_reason ? { removed_reason: s.removed_reason } : {}),
    // Where its page redirects (a snapshot turned into a live artifact); an older service (`liveUrl: false`) has no field.
    ...(options.liveUrl === false ? {} : { live_url: s.live_url ?? null }),
    ...(withFolders ? { visibility: visibility.get(s.id) ?? 'link' } : {}),
  });

  const escape = (text) => String(text).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);
  const liveShare = (id) => shares.get(id)?.status === 'live';
  /** A folder as the service answers it: only the items whose share is live. */
  const folderView = (f) => ({
    id: f.id,
    url: `${origin}/f/${f.id}`,
    title: f.title,
    description: f.description,
    home: f.home,
    status: f.status,
    folders: f.folders,
    items: f.items
      .filter((i) => liveShare(i.share))
      .map((i) => {
        const one = shares.get(i.share);
        return { share: i.share, title: one.title, type: one.type, folder: i.folder, url: `${origin}/f/${f.id}/${i.share}`, updated_at: f.updated_at };
      }),
    created_at: f.created_at,
    updated_at: f.updated_at,
  });
  /** Ends the shares of `visibility: 'folder'` that are in no live folder (the service's rule); answers their ids. */
  const sweep = () => {
    const held = new Set();
    for (const f of folders.values()) if (f.status === 'live') for (const i of f.items) held.add(i.share);
    const revoked = [];
    for (const [id, v] of visibility) {
      const one = shares.get(id);
      if (v !== 'folder' || !one || one.status !== 'live' || held.has(id)) continue;
      one.status = 'revoked';
      one.live = null;
      revoked.push(id);
    }
    return revoked;
  };
  /** Checks a folder's tree; false when it answered a refusal. */
  const checkTree = (res, body) => {
    if (!Array.isArray(body?.items)) {
      fail(res, 400, 'invalid_request', 'items: an array.');
      return false;
    }
    const keys = new Set((body.folders ?? []).map((f) => f.key));
    for (const f of body.folders ?? []) {
      if (f.parent !== undefined && f.parent !== null && !keys.has(f.parent)) {
        fail(res, 400, 'invalid_request', `Unknown parent ${f.parent}.`);
        return false;
      }
    }
    const seen = new Set();
    for (const item of body.items) {
      if (seen.has(item.share)) {
        fail(res, 400, 'invalid_request', `The share ${item.share} twice.`);
        return false;
      }
      seen.add(item.share);
      const one = shares.get(item.share);
      if (!one) {
        fail(res, 404, 'not_found', 'No such share.', { share: item.share });
        return false;
      }
      if (one.status !== 'live') {
        fail(res, 409, 'conflict', 'That share is not live.', { share: item.share, status: one.status });
        return false;
      }
      if (item.folder !== undefined && item.folder !== null && !keys.has(item.folder)) {
        fail(res, 400, 'invalid_request', `Unknown folder ${item.folder}.`);
        return false;
      }
    }
    return true;
  };
  const treeOf = (body) => ({
    folders: (body.folders ?? []).map((f) => ({ key: f.key, name: f.name, parent: f.parent ?? null })),
    items: body.items.map((i) => ({ share: i.share, folder: i.folder ?? null })),
  });

  /** `/api/v1/folders*`, signed in. */
  async function foldersCall(req, res, path, body) {
    folderCalls.push({ method: req.method, path, body });
    const now = new Date().toISOString();
    if (path === '/api/v1/folders' && req.method === 'POST') {
      if ([...folders.values()].filter((f) => f.status === 'live').length >= maxFolders) return fail(res, 403, 'quota_exceeded', 'Too many shared folders.', { limit: 'folders' });
      if (typeof body?.title !== 'string' || !body.title) return fail(res, 400, 'invalid_request', 'title.');
      if (!checkTree(res, body)) return;
      const f = { id: id20(), title: body.title, description: body.description ?? null, home: body.home ?? null, status: 'live', ...treeOf(body), created_at: now, updated_at: now };
      folders.set(f.id, f);
      return send(res, 201, { folder: folderView(f) });
    }
    if (path === '/api/v1/folders' && req.method === 'GET') return send(res, 200, { folders: [...folders.values()].map(folderView) });
    const m = /^\/api\/v1\/folders\/([^/]+)(\/items)?$/.exec(path);
    const f = m ? folders.get(decodeURIComponent(m[1])) : undefined;
    if (!m || !f) return fail(res, 404, 'not_found', 'No such folder.');
    if (!m[2] && req.method === 'GET') return send(res, 200, { folder: folderView(f) });
    if (f.status !== 'live') return fail(res, 409, 'conflict', 'The folder is not live.', { status: f.status });
    if (!m[2] && req.method === 'PATCH') {
      if (typeof body?.title === 'string') f.title = body.title;
      if (body?.description !== undefined) f.description = body.description;
      if (body?.home !== undefined) f.home = body.home;
      f.updated_at = now;
      return send(res, 200, { folder: folderView(f) });
    }
    if (m[2] && req.method === 'PUT') {
      if (!checkTree(res, body)) return;
      Object.assign(f, treeOf(body));
      if (body.home !== undefined) f.home = body.home;
      else if (f.home && !f.items.some((i) => i.share === f.home && i.folder === null)) f.home = null;
      f.updated_at = now;
      return send(res, 200, { folder: folderView(f), revoked: sweep() });
    }
    if (!m[2] && req.method === 'DELETE') {
      f.status = 'revoked';
      f.updated_at = now;
      return send(res, 200, { folder: folderView(f), revoked: sweep() });
    }
    return fail(res, 405, 'invalid_request', 'Not that method.');
  }

  /** A folder's page (`/f/<id>`), or one artifact of it (`/f/<id>/<share>`): plain HTML, for a browser test to open. */
  function folderPage(res, id, item) {
    const f = folders.get(id);
    const html = (status, body) => res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><meta charset="utf-8">${body}`);
    if (!f) return html(404, '<p>Not here.</p>');
    if (f.status !== 'live') return html(410, '<p>This folder is no longer shared.</p>');
    const view = folderView(f);
    if (item !== undefined) {
      const one = view.items.find((i) => i.share === item);
      return one ? html(200, `<title>${escape(one.title)}</title><h1 data-artifact="${escape(one.share)}">${escape(one.title)}</h1>`) : html(404, '<p>Not here.</p>');
    }
    const list = (parent) => {
      const subfolders = view.folders.filter((sub) => sub.parent === parent);
      const items = view.items.filter((i) => i.folder === parent);
      if (!subfolders.length && !items.length) return '';
      return `<ul>${subfolders.map((sub) => `<li data-folder="${escape(sub.key)}"><span>${escape(sub.name)}</span>${list(sub.key)}</li>`).join('')}${items
        .map((i) => `<li data-share="${escape(i.share)}"><a href="${escape(i.url)}">${escape(i.title)}</a></li>`)
        .join('')}</ul>`;
    };
    return html(200, `<title>${escape(view.title)}</title><h1 data-folder-page="${escape(view.id)}">${escape(view.title)}</h1>${view.description ? `<p class="description">${escape(view.description)}</p>` : ''}${list(null)}`);
  }

  const send = (res, status, body, headers = {}) => {
    if (body === undefined) {
      res.writeHead(status, headers).end();
      return;
    }
    res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
  };
  const fail = (res, status, code, message, extra = {}, headers = {}) => send(res, status, { error: { code, message, ...extra } }, headers);

  const readBody = (req) =>
    new Promise((done, failed) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => done(Buffer.concat(chunks)));
      req.on('error', failed);
    });

  function checkManifest(manifest, res) {
    if (!manifest || typeof manifest !== 'object' || !Array.isArray(manifest.files) || typeof manifest.type !== 'string' || typeof manifest.runtime !== 'string') {
      fail(res, 400, 'invalid_request', 'manifest: { type, runtime, files }');
      return null;
    }
    if (!meta.types.includes(manifest.type)) {
      fail(res, 422, 'unsupported_type', `${manifest.type} cannot be shared yet.`, { types: meta.types });
      return null;
    }
    // The lowest viewer at least the runtime; a runtime newer than every one is shown with the newest.
    const sorted = [...meta.viewers].sort(compare);
    const viewer = sorted.find((v) => compare(v, manifest.runtime) >= 0) ?? sorted[sorted.length - 1];
    if (!viewer) {
      fail(res, 409, 'viewer_too_new', 'The service has no viewer yet.', { viewers: meta.viewers });
      return null;
    }
    if (manifest.files.length > meta.limits.files) {
      fail(res, 413, 'too_large', 'Too many files.', { limit: 'files', value: manifest.files.length });
      return null;
    }
    const seen = new Set();
    let total = 0;
    for (const f of manifest.files) {
      const problem = pathProblem(f?.path);
      const key = typeof f?.path === 'string' ? f.path.normalize('NFC').toLowerCase() : '';
      if (problem || seen.has(key) || typeof f.size !== 'number' || f.size < 0 || !/^[0-9a-f]{64}$/.test(String(f.sha256))) {
        fail(res, 422, 'invalid_manifest', `Refused: ${f?.path}`, { path: String(f?.path) });
        return null;
      }
      // An upload (`_blob/<id>`) declares its media type, bare and lowercase; any entry may name its folder path.
      const badType = f.content_type !== undefined && !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(String(f.content_type));
      const untyped = /^_blob\/[0-9a-f]{32}$/.test(f.path) && f.content_type === undefined;
      if (badType || untyped || (f.source !== undefined && pathProblem(f.source))) {
        fail(res, 422, 'invalid_manifest', `Refused: ${f.path}`, { path: f.path });
        return null;
      }
      seen.add(key);
      if (f.size > meta.limits.file_bytes) {
        fail(res, 413, 'too_large', `${f.path} is too large.`, { limit: 'file_bytes', value: f.size });
        return null;
      }
      total += f.size;
    }
    if (total > meta.limits.share_bytes) {
      fail(res, 413, 'too_large', 'The share is too large.', { limit: 'share_bytes', value: total });
      return null;
    }
    return { viewer, total };
  }

  function pending(share, manifest, viewer) {
    const have = new Set((share.live?.files ?? []).map((f) => f.sha256));
    const content = { id: id20(), viewer, files: manifest.files.map((f) => ({ ...f })), stored: new Map(), preview: null, type_release: manifest.type_release ?? null };
    // The live revision's bytes are copied, not uploaded again.
    for (const f of content.files) if (have.has(f.sha256)) content.stored.set(f.path, share.blobs.get(f.sha256));
    share.pending = content;
    return {
      id: content.id,
      origin: `http://${content.id}.share.localhost`,
      viewer,
      missing: content.files.filter((f) => !content.stored.has(f.path)).map((f) => f.path),
      upload_url: `${origin}/api/v1/shares/${share.id}/contents/${content.id}/files`,
      expires_at: new Date(Date.now() + 24 * 3600_000).toISOString(),
    };
  }

  async function handle(req, res) {
    const url = new URL(req.url, origin);
    const path = url.pathname;
    const method = req.method;
    const auth = String(req.headers.authorization ?? '');
    requests.push({ method, path: path + url.search, auth: auth.startsWith('Bearer ') });
    const injected = failures.find((f) => f.times > 0 && f.method === method && f.path.test(path));
    if (injected) {
      injected.times--;
      req.resume();
      if (injected.destroy) {
        req.socket.destroy();
        return;
      }
      return send(res, injected.status, injected.body, injected.headers);
    }
    const json = async () => {
      const raw = await readBody(req);
      try {
        return raw.length ? JSON.parse(raw.toString('utf8')) : {};
      } catch {
        return null;
      }
    };
    if (method === 'GET' && path === '/api/v1/meta') return send(res, 200, meta);
    // A site's discovery document (`/.well-known/open-artifacts`): served only when the test gives one (a function gets
    // this server's origin), as an older share service has none.
    if (method === 'GET' && path === '/.well-known/open-artifacts' && options.discovery) {
      return send(res, 200, typeof options.discovery === 'function' ? options.discovery(origin) : options.discovery);
    }
    if (method === 'GET' && path === '/device') {
      const code = String(url.searchParams.get('code') ?? '').replace(/[^0-9A-Z-]/g, '');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>Sign in</title><p>Code ${code}</p>`);
      return;
    }
    const copy = /^\/a\/([^/]+)\/(copy|copy\.json)\/?$/.exec(path);
    if ((method === 'GET' || method === 'HEAD') && copy) return copyLink(res, decodeURIComponent(copy[1]), copy[2] === 'copy.json');
    const shownFolder = withFolders ? /^\/f\/([^/]+)(?:\/([^/]+))?\/?$/.exec(path) : null;
    if (method === 'GET' && shownFolder) return folderPage(res, decodeURIComponent(shownFolder[1]), shownFolder[2] === undefined ? undefined : decodeURIComponent(shownFolder[2]));
    const page = /^\/a\/([^/]+)$/.exec(path);
    if (method === 'GET' && page) {
      const s = shares.get(decodeURIComponent(page[1]));
      if (s && visibility.get(s.id) === 'folder') {
        res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><p>Not here.</p>');
        return;
      }
      const status = s?.status === 'live' ? 200 : s?.status === 'removed' ? 410 : 404;
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }).end(status === 200 ? `<!doctype html><title>${s.title.replace(/[<&]/g, '')}</title><p>Shared.</p>` : '<!doctype html><p>Not here.</p>');
      return;
    }
    if (method === 'POST' && path === '/api/v1/device/start') {
      const body = await json();
      const device_code = randomBytes(16).toString('hex');
      const user_code = `${randomBytes(2).toString('hex').toUpperCase()}-${randomBytes(2).toString('hex').toUpperCase()}`;
      devices.set(device_code, { user_code, state: options.autoApprove ? 'approved' : 'pending', name: body?.client?.name ?? 'computer', client: body?.client ?? null });
      return send(res, 200, {
        device_code,
        user_code,
        verification_uri: `${origin}/device`,
        verification_uri_complete: `${origin}/device?code=${user_code}`,
        expires_in: 600,
        interval: options.interval ?? 0.05,
      });
    }
    if (method === 'POST' && path === '/api/v1/device/token') {
      const body = await json();
      const device = devices.get(body?.device_code);
      if (!device) return fail(res, 400, 'invalid_request', 'device_code');
      if (device.state === 'pending') return fail(res, 428, 'authorization_pending', 'Not approved yet.');
      if (device.state === 'denied') return fail(res, 403, 'denied', 'Refused.');
      if (device.state === 'expired') return fail(res, 410, 'expired', 'The code ran out.');
      devices.delete(body.device_code);
      const token = `oat_${randomBytes(24).toString('hex')}`;
      const dev = { id: `dev_${id20()}`, name: device.name };
      tokens.set(token, { user, device: dev });
      return send(res, 200, { token, user, device: dev });
    }
    // Everything else needs a token.
    const who = tokens.get(auth.replace(/^Bearer /, ''));
    if (!who) {
      req.resume();
      return fail(res, 401, 'unauthorized', 'Sign in again.');
    }
    if (method === 'GET' && path === '/api/v1/me') {
      const mine = [...shares.values()].filter((s) => s.status === 'live' || s.status === 'pending');
      const liveFolders = [...folders.values()].filter((f) => f.status === 'live').length;
      return send(res, 200, {
        user: who.user,
        device: who.device,
        limits: withFolders ? { ...accountLimits, folders: maxFolders } : accountLimits,
        ...(capabilities !== undefined ? { capabilities } : {}),
        usage: { shares: mine.length, bytes: mine.reduce((n, s) => n + (s.live?.files ?? []).reduce((m, f) => m + f.size, 0), 0), ...(withFolders ? { folders: liveFolders } : {}) },
      });
    }
    if (method === 'POST' && path === '/api/v1/device/revoke') {
      tokens.delete(auth.replace(/^Bearer /, ''));
      return send(res, 204);
    }
    if (withFolders && path.startsWith('/api/v1/folders')) {
      const body = method === 'GET' || method === 'DELETE' ? (req.resume(), undefined) : await json();
      return foldersCall(req, res, path, body);
    }
    if (method === 'POST' && path === '/api/v1/shares') {
      const body = await json();
      if (!body || typeof body.title !== 'string') return fail(res, 400, 'invalid_request', 'title');
      const live = [...shares.values()].filter((s) => s.status !== 'revoked');
      if (live.length >= accountLimits.shares) return fail(res, 403, 'quota_exceeded', 'You have as many shares as your account allows.', { limit: 'shares', value: live.length + 1 });
      const checked = checkManifest(body.manifest, res);
      if (!checked) return;
      const now = new Date().toISOString();
      const share = { id: id20(), title: body.title.slice(0, 200), type: body.manifest.type, status: 'pending', allow_copy: body.allow_copy !== false, created_at: now, updated_at: now, live: null, pending: null, blobs: new Map() };
      shares.set(share.id, share);
      if (withFolders) visibility.set(share.id, body.visibility === 'folder' ? 'folder' : 'link');
      const content = pending(share, body.manifest, checked.viewer);
      return send(res, 201, { share: shareView(share), content });
    }
    if (method === 'GET' && path === '/api/v1/shares') {
      const all = url.searchParams.get('all') === '1';
      return send(res, 200, { shares: [...shares.values()].filter((s) => all || s.status !== 'revoked').reverse().map(shareView) });
    }
    let m = /^\/api\/v1\/shares\/([^/]+)(\/.*)?$/.exec(path);
    const share = m ? shares.get(decodeURIComponent(m[1])) : null;
    if (!m || !share) {
      req.resume();
      return fail(res, 404, 'not_found', 'No such share.');
    }
    const rest = m[2] ?? '';
    if (rest === '' && method === 'GET') return send(res, 200, { share: shareView(share) });
    if (rest === '' && method === 'PATCH') {
      const body = await json();
      if (share.status === 'revoked') return fail(res, 409, 'conflict', 'Revoked.');
      if (typeof body?.title === 'string') share.title = body.title.slice(0, 200);
      if (typeof body?.allow_copy === 'boolean') share.allow_copy = body.allow_copy;
      if (body?.live_url !== undefined) {
        // An older service does not know the field.
        if (options.liveUrl === false) return fail(res, 400, 'invalid_request', 'Unknown field: live_url.');
        if (body.live_url !== null && (typeof body.live_url !== 'string' || !/^https?:\/\//.test(body.live_url))) return fail(res, 400, 'invalid_request', 'live_url: an http(s) address or null');
        share.live_url = body.live_url;
      }
      if (withFolders && (body?.visibility === 'folder' || body?.visibility === 'link')) visibility.set(share.id, body.visibility);
      return send(res, 200, { share: shareView(share) });
    }
    if (rest === '' && method === 'DELETE') {
      req.resume();
      share.status = 'revoked';
      share.live = null;
      share.pending = null;
      return send(res, 204);
    }
    if (rest === '/contents' && method === 'POST') {
      const body = await json();
      // A pending share takes a new revision too (one created and not committed yet, or one the service restored).
      if (share.status !== 'live' && share.status !== 'pending') return fail(res, 409, 'conflict', `This share is ${share.status}; it cannot be updated.`, { status: share.status });
      const checked = checkManifest(body?.manifest, res);
      if (!checked) return;
      if (typeof body.title === 'string') share.title = body.title.slice(0, 200);
      const content = pending(share, body.manifest, checked.viewer);
      return send(res, 201, { share: shareView(share), content });
    }
    m = /^\/contents\/([^/]+)\/(files\/(.+)|preview|commit)$/.exec(rest);
    const content = m && share.pending?.id === m[1] ? share.pending : null;
    if (!m || !content) {
      req.resume();
      return fail(res, 404, 'not_found', 'No such content.');
    }
    if (m[2].startsWith('files/') && method === 'PUT') {
      const filePath = m[3].split('/').map(decodeURIComponent).join('/');
      const entry = content.files.find((f) => f.path === filePath);
      const bytes = await readBody(req);
      if (hold && hold.passed++ >= hold.after) await hold.released;
      if (!entry) return fail(res, 404, 'not_found', `${filePath} is not in the manifest.`);
      if (bytes.length !== entry.size || sha256(bytes) !== entry.sha256 || req.headers['x-oa-sha256'] !== entry.sha256) {
        return fail(res, 422, 'checksum_mismatch', `${filePath}: the bytes are not what the manifest says.`, { path: filePath });
      }
      content.stored.set(filePath, bytes);
      share.blobs.set(entry.sha256, bytes);
      uploads.push({ share: share.id, content: content.id, path: filePath, bytes: bytes.length });
      return send(res, 204);
    }
    if (m[2] === 'preview' && method === 'PUT') {
      const bytes = await readBody(req);
      if (bytes.length > 1024 * 1024) return fail(res, 413, 'too_large', 'The preview is at most 1 MiB.', { limit: 'preview', value: bytes.length });
      // PNG or JPEG, and the bytes must be what the content type says.
      const said = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      const found = previewTypeOf(bytes);
      if (!['image/png', 'image/jpeg'].includes(said) || found !== said) return fail(res, 400, 'invalid_request', 'The preview is a PNG or a JPEG, with its content type.');
      content.preview = bytes;
      content.previewType = found;
      return send(res, 204);
    }
    if (m[2] === 'commit' && method === 'POST') {
      req.resume();
      const missing = content.files.filter((f) => !content.stored.has(f.path)).map((f) => f.path);
      if (missing.length) return fail(res, 409, 'incomplete', `${missing.length} file(s) are missing.`, { missing });
      share.live = content;
      share.pending = null;
      share.status = 'live';
      share.updated_at = new Date().toISOString();
      return send(res, 200, { share: shareView(share) });
    }
    req.resume();
    return fail(res, 404, 'not_found', 'No such route.');
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      if (!res.headersSent) fail(res, 500, 'server_failed', String(error?.message ?? error));
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${server.address().port}`;
  meta.share_origin = origin;
  meta.terms_url = `${origin}/terms`;
  meta.privacy_url = `${origin}/privacy`;

  const pendingDevice = () => [...devices.values()].find((d) => d.state === 'pending');
  return {
    origin,
    meta,
    requests,
    uploads,
    contentRequests,
    shares,
    tokens,
    folders,
    visibility,
    folderCalls,
    setCapabilities: (next) => {
      capabilities = next;
    },
    approve: () => {
      const d = pendingDevice();
      if (d) d.state = 'approved';
      return !!d;
    },
    deny: () => {
      const d = pendingDevice();
      if (d) d.state = 'denied';
      return !!d;
    },
    expire: () => {
      const d = pendingDevice();
      if (d) d.state = 'expired';
      return !!d;
    },
    devices: () => [...devices.values()].map((d) => ({ user_code: d.user_code, state: d.state, client: d.client })),
    failNext: (method, path, answer = {}) => {
      failures.push({ method, path, status: answer.status ?? 500, body: answer.body ?? { error: { code: answer.code ?? 'server_failed', message: answer.message ?? 'Injected failure.', ...answer.extra } }, headers: answer.headers ?? {}, times: answer.times ?? 1, destroy: answer.destroy === true });
    },
    revokeAll: () => tokens.clear(),
    holdUploads: ({ after = 0 } = {}) => {
      let release = () => {};
      const released = new Promise((resolve) => (release = resolve));
      hold = { after, passed: 0, released };
      return () => {
        hold = null;
        release();
      };
    },
    takeDown: (id, reason = 'Taken down for a test.') => {
      const s = shares.get(id);
      if (!s) return false;
      // As the service does: nothing is served from then on; the live revision's files are kept aside (the service's
      // quarantine), the rest deleted.
      s.status = 'removed';
      s.removed_reason = reason;
      s.quarantined = s.live ? { live: s.live, blobs: s.blobs } : null;
      s.live = null;
      s.pending = null;
      s.blobs = new Map();
      return true;
    },
    restore: (id, { kept = false } = {}) => {
      const s = shares.get(id);
      if (!s || s.status !== 'removed') return false;
      delete s.removed_reason;
      if (kept && s.quarantined) {
        // Its files were still kept: live again, on the same revision and link.
        s.status = 'live';
        s.live = s.quarantined.live;
        s.blobs = s.quarantined.blobs;
      } else {
        // Its files are gone (the days they are kept passed): back to pending, live again once its owner shares it again.
        s.status = 'pending';
        s.updated_at = new Date().toISOString();
      }
      s.quarantined = null;
      return true;
    },
    close: async () => {
      const servers = [server, ...[...contentServers.values()].map((c) => c.server)];
      await Promise.all(
        servers.map(
          (one) =>
            new Promise((done) => {
              one.closeAllConnections?.();
              one.close(() => done());
            }),
        ),
      );
    },
  };
}
