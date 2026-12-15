/**
 * frame-host by name (`serve({localNames: true})`): the daemon passes a page's requests on through its own port as
 * `<label>.type.localhost:<port>` (the inner shell) and `<id>.frame.localhost:<port>` (the page), Host as the browser
 * sent it. A request by name is answered with that pair of origins alone: the inner shell trusts only its own origin
 * on that port, the page is told that shell, and the CSP names them. The server's own addresses keep the fixed pair,
 * and `/__open-artifacts/*` is never answered by name.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request, type IncomingHttpHeaders } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { frameActions, mountFrameSite, type FrameSession } from '../src/frame/index.ts';
import { TypeApi, TypeServer } from '../src/index.ts';

const SECRET = 'test-secret-0123456789';
const ID = 'art_namedframe1';
/** The port a forward gives the daemon on the person's computer. */
const AWAY = 4801;

function writeFixtureType(dir: string): void {
  mkdirSync(join(dir, 'artifact-type'), { recursive: true });
  writeFileSync(
    join(dir, 'index.html'),
    `<!doctype html><html><head><meta charset="utf-8"><title>t</title><script>(() => {
  // artifact.json
  var key = "named";
  var capabilities = { artifact: {}, db: { rules: [{ path: "", write: "admin" }] } };

  // the rest of the page
  window.named = true;
})();</script></head><body>named</body></html>
`,
  );
  writeFileSync(join(dir, 'SKILL.md'), '---\nname: named\ndescription: test\n---\n');
}

interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  text: string;
  json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

function http(port: number, opts: { method?: string; path: string; host: string; headers?: Record<string, string>; body?: unknown }): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const data = opts.body === undefined ? undefined : Buffer.from(JSON.stringify(opts.body));
    const req = request(
      { host: '127.0.0.1', port, method: opts.method ?? 'GET', path: opts.path, headers: { Host: opts.host, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': String(data.length) } : {}), ...opts.headers } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: unknown;
          try {
            json = JSON.parse(text);
          } catch {
            json = undefined;
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json });
        });
      },
    );
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

async function started(localNames: boolean, typeDir: string): Promise<TypeServer> {
  const server = new TypeServer({
    mountSite: (r, ctx) => mountFrameSite(r, { ...ctx, typeDir }),
    actions: frameActions,
    type: 'named',
    port: 0,
    secret: SECRET,
    idleMs: 0,
    contentHosts: true,
    localNames,
    // No daemon: its calls fail, which the frame core takes as no agent.
    daemon: new TypeApi({ url: 'http://127.0.0.1:9', token: 'x' }),
    log: () => undefined,
  });
  return server.listen();
}

describe('frame-host by name', () => {
  let tmp: string;
  let typeDir: string;
  let root: string;
  let server: TypeServer;
  let plain: TypeServer;
  let port: number;
  let page: string;
  const shellName = `named.type.localhost:${AWAY}`;
  const pageName = `${ID}.frame.localhost:${AWAY}`;

  before(async () => {
    tmp = mkdtempSync(join(tmpdir(), 'open-artifacts-frame-names-'));
    typeDir = join(tmp, 'type');
    writeFixtureType(typeDir);
    root = join(tmp, 'artifact');
    mkdirSync(root, { recursive: true });
    server = await started(true, typeDir);
    plain = await started(false, typeDir);
    port = server.port;
    const opened = await http(port, { method: 'POST', path: '/__open-artifacts/open', host: `127.0.0.1:${port}`, headers: { Authorization: `Bearer ${SECRET}` }, body: { id: ID, root, title: 'Named' } });
    assert.equal(opened.status, 200, opened.text);
    page = new URL(opened.json.url).pathname;
  });

  after(() => {
    server.close();
    plain.close();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('says so in its ready line, only when it does', () => {
    assert.equal(server.readyLine().localNames, true);
    assert.equal(plain.readyLine().localNames, undefined);
  });

  it("the inner shell by name: that port's page origin, CSP and nothing else", async () => {
    const html = await http(port, { path: page, host: shellName });
    assert.equal(html.status, 200, html.text);
    const csp = String(html.headers['content-security-policy']);
    assert.match(csp, new RegExp(`frame-src http://\\*\\.frame\\.localhost:${AWAY}(;|$)`));
    assert.match(csp, new RegExp(`connect-src 'self' ws://named\\.type\\.localhost:${AWAY}(;|$)`));

    const session = await http(port, { path: `${page}api/frame/session`, host: shellName, headers: { Origin: `http://${shellName}` } });
    assert.equal(session.status, 200, session.text);
    assert.equal((session.json as FrameSession).contentOrigin, `http://${pageName}`);
    assert.equal((session.json as FrameSession).shellOrigin, `http://${shellName}`);
    // One request, one pair: the server's own shell origin is not trusted for a request by name, nor the other way.
    assert.equal((await http(port, { path: `${page}api/frame/session`, host: shellName, headers: { Origin: `http://127.0.0.1:${port}` } })).status, 403);
    assert.equal((await http(port, { path: `${page}api/frame/session`, host: `127.0.0.1:${port}`, headers: { Origin: `http://${shellName}` } })).status, 403);
    assert.equal((await http(port, { path: `${page}api/frame/session`, host: `named.type.localhost:${AWAY + 1}`, headers: { Origin: `http://${shellName}` } })).status, 403, 'another port');
  });

  it('the page by name is told the shell on its port; on the server port the fixed one', async () => {
    const frame = { 'Sec-Fetch-Dest': 'iframe', 'Sec-Fetch-Site': 'cross-site' };
    const named = await http(port, { path: '/_f/v/', host: pageName, headers: { ...frame, Referer: `http://${shellName}/` } });
    assert.equal(named.status, 200, named.text);
    assert.ok(named.text.includes(`"origins":["http://${shellName}"]`), 'the preamble names the shell on that port');
    assert.ok(named.text.includes(`"shellOrigin":"http://${shellName}"`));
    assert.equal((await http(port, { path: '/_f/v/', host: pageName, headers: { ...frame, Referer: `http://127.0.0.1:${port}/` } })).status, 403, 'framed by the fixed shell');

    const direct = await http(port, { path: '/_f/v/', host: `${ID}.frame.localhost:${port}`, headers: { ...frame, Referer: `http://127.0.0.1:${port}/` } });
    assert.equal(direct.status, 200, direct.text);
    assert.ok(direct.text.includes(`"origins":["http://127.0.0.1:${port}"]`));
  });

  it('never its own routes by name, and not another type’s name', async () => {
    const auth = { Authorization: `Bearer ${SECRET}` };
    assert.equal((await http(port, { path: '/__open-artifacts/health', host: shellName, headers: auth })).status, 401);
    assert.equal((await http(port, { path: '/__open-artifacts/health', host: `localhost:${port}`, headers: auth })).status, 200);
    assert.equal((await http(port, { path: page, host: `other.type.localhost:${AWAY}` })).status, 421);
  });

  it('a server without localNames answers no name', async () => {
    assert.equal((await http(plain.port, { path: '/', host: shellName })).status, 421);
    assert.equal((await http(plain.port, { path: '/', host: pageName })).status, 421);
    assert.equal((await http(plain.port, { path: '/__open-artifacts/health', host: `127.0.0.1:${plain.port}`, headers: { Authorization: `Bearer ${SECRET}` } })).status, 200);
  });
});
