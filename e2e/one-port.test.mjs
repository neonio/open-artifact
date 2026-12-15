// End-to-end test of reaching everything through one port, as from a laptop with `ssh -L` to a computer without a
// screen: a real daemon (in this process, from source, in a temporary home), and Chrome whose every request goes
// through a proxy that lets through one port only. Twice: the daemon's own port, as `ssh -L 4800:127.0.0.1:4800` gives
// it, and another one, through a TCP forward, as `ssh -L 4801:127.0.0.1:4800` does. The Shell, an editor (slides, the
// type server) and a page (frame-host, its inner shell and the page's own origin) all load, and a change the agent
// makes reaches the open page, without the browser ever asking for another port of this computer.
//
// EVIDENCE_DIR=<folder>: also saves a screenshot of each page there, and what the proxy saw (`<case>-<page>.json`).
//
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { findChrome, launch } from './lib/browser.mjs';
import { browserOff, removeTmp, repoRoot, skipFor, tmpDir } from './lib/target.mjs';

const T = { timeout: 90000 };
/** The page's own frame (its shell's document holds `#stage`). */
const IN_PAGE = "location.hostname.endsWith('.frame.localhost') && !document.getElementById('stage')";
const RAIL = '[data-open-artifacts-thumbs] [data-slide-index]';

function skip() {
  if (browserOff || !findChrome()) return 'no browser (E2E_BROWSER=0 or no Chrome)';
  if (!fs.existsSync(path.join(repoRoot, 'dist', 'daemon', 'shell', 'index.html'))) return 'the Shell is not built (npm run build)';
  return skipFor('slides');
}

/** Listens on a free loopback port; resolves to it. */
function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

/** `ssh -L <port>:127.0.0.1:<to>`: bytes both ways, nothing read. */
function forward(to) {
  const sockets = new Set();
  const server = net.createServer((socket) => {
    const upstream = net.connect(to, '127.0.0.1');
    for (const s of [socket, upstream]) {
      sockets.add(s);
      s.on('close', () => sockets.delete(s));
      s.on('error', () => {});
    }
    socket.pipe(upstream).pipe(socket);
  });
  server.closeAll = () => {
    for (const s of sockets) s.destroy();
    server.close();
  };
  return server;
}

/** A name of this computer: `127.0.0.1`, `localhost`, `*.localhost`, `[::1]`. */
const local = (hostname) => /^(127\.\d+\.\d+\.\d+|\[::1\]|localhost|.+\.localhost)$/i.test(hostname);

/**
 * The browser's only way out: an HTTP proxy that passes requests (and CONNECT tunnels, for WebSockets) for port `only`
 * to that port on this computer, and refuses every other, noting in `refused` those for this computer (Chrome's own
 * calls to its services are refused too, and not noted). `hosts`: every host name it passed.
 */
function proxy(only) {
  const refused = [];
  const hosts = new Set();
  const sockets = new Set();
  const track = (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
    s.on('error', () => {});
  };
  const server = http.createServer((req, res) => {
    let url;
    try {
      url = new URL(req.url);
    } catch {
      return void res.writeHead(400).end();
    }
    if (Number(url.port || 80) !== only()) {
      if (local(url.hostname)) refused.push(url.host);
      return void res.writeHead(403).end('refused by the test proxy');
    }
    hosts.add(url.hostname);
    const headers = { ...req.headers };
    delete headers['proxy-connection'];
    const upstream = http.request({ host: '127.0.0.1', port: only(), method: req.method, path: url.pathname + url.search, headers, agent: false }, (answer) => {
      res.writeHead(answer.statusCode, answer.statusMessage, answer.headers);
      answer.pipe(res);
    });
    upstream.on('error', () => res.destroy());
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  });
  server.on('connect', (req, socket, head) => {
    track(socket);
    const [host, port] = String(req.url).split(':');
    if (Number(port) !== only()) {
      if (local(host)) refused.push(req.url);
      return void socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    }
    hosts.add(host);
    const upstream = net.connect(only(), '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      upstream.pipe(socket).pipe(upstream);
    });
    track(upstream);
  });
  server.on('connection', track);
  server.refused = refused;
  server.hosts = hosts;
  server.closeAll = () => {
    for (const s of sockets) s.destroy();
    server.close();
  };
  return server;
}

describe('everything through one forwarded port', { skip: skip() }, () => {
  const ctx = {};
  const tool = async (args) => {
    const out = await ctx.daemon.tools.call('Artifact', args, ctx.caller);
    assert.equal(out.error, undefined, JSON.stringify(out.error));
    return out;
  };

  before(async () => {
    const tmp = tmpDir('one-port');
    const workspace = path.join(tmp, 'workspace');
    fs.mkdirSync(workspace, { recursive: true });
    for (const name of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION', 'OPEN_ARTIFACTS_EDITOR_ADDRESSES']) delete process.env[name];
    Object.assign(process.env, {
      OPEN_ARTIFACTS_HOME: path.join(tmp, 'home'),
      OPEN_ARTIFACTS_USER_TYPES: path.join(tmp, 'types'),
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(tmp, 'servers'),
    });
    const { startDaemon } = await import('../packages/daemon/src/daemon.ts');
    ctx.daemon = await startDaemon({ port: 0, idleMs: 0, quiet: true, browse: null });
    ctx.caller = { harness: 'dsh', session: 'e2e-one-port', workspace };

    const deck = await tool({ action: 'publish', type_url: 'open-artifacts://type/slides', title: 'One port deck', open: 'never' });
    ctx.deck = ctx.daemon.store.require(deck.url);
    const project = path.join(ctx.deck.root, 'project');
    fs.mkdirSync(path.join(project, 'slides'), { recursive: true });
    fs.writeFileSync(
      path.join(project, 'deck.json'),
      JSON.stringify({ v: 5, lists: 'css', size: '16:9', title: 'One port deck', order: ['cover'], cover: 'cover', format: { v: 1, shared: [] }, sections: {}, faces: {}, designSystems: [] }),
    );
    fs.writeFileSync(path.join(project, 'slides', 'cover.html'), '<section id="cover"><h1>Through one port</h1></section>');

    const page = await tool({ action: 'publish', type_url: 'open-artifacts://type/page', title: 'One port page', open: 'never' });
    ctx.page = ctx.daemon.store.require(page.url);
  });

  after(async () => {
    await ctx.daemon?.close();
    removeTmp();
  });

  for (const [name, label, forwarded] of [
    ['same', "the daemon's own port, forwarded as it is", false],
    ['other', 'another port, forwarded to the daemon', true],
  ]) {
    describe(label, () => {
      const run = {};
      const opened = (id, ready) => run.browser.load(`http://127.0.0.1:${run.port}/a/${id}`, { ready, ignore: [/favicon\.ico/, /open-artifacts\.artifact\.share/] });
      const evidence = async (tab, what) => {
        const dir = process.env.EVIDENCE_DIR;
        if (!dir) return;
        const { data } = await tab.cdp('Page.captureScreenshot', { format: 'png' });
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `${name}-${what}.png`), Buffer.from(data, 'base64'));
        fs.writeFileSync(path.join(dir, `${name}-${what}.json`), JSON.stringify({ port: run.port, daemon: ctx.daemon.port, refused: run.proxy.refused, hosts: [...run.proxy.hosts], problems: tab.problems }, null, 2));
      };

      before(async () => {
        if (forwarded) {
          run.forward = forward(ctx.daemon.port);
          run.port = await listen(run.forward);
        } else run.port = ctx.daemon.port;
        run.proxy = proxy(() => run.port);
        const proxyPort = await listen(run.proxy);
        // `<-loopback>`: this computer's own addresses go through the proxy too (Chrome sends them directly otherwise).
        run.browser = await launch({ width: 1200, height: 800, args: [`--proxy-server=http://127.0.0.1:${proxyPort}`, '--proxy-bypass-list=<-loopback>'] });
        await tool({ action: 'publish', url: `open-artifacts://artifact/${ctx.page.id}`, files: { 'index.html': '<!doctype html><title>p</title><h1 id="word">first</h1>' } });
      });

      after(async () => {
        await run.browser?.close();
        run.proxy?.closeAll();
        run.forward?.closeAll();
      });

      it('opens an editor of a type server: the Shell, the editor and its streams on the one port', T, async () => {
        const tab = await opened(ctx.deck.id, `document.querySelectorAll('${RAIL}').length === 1`);
        try {
          await evidence(tab, 'slides');
          assert.deepEqual(run.proxy.refused, [], 'the browser asked for another port');
          assert.ok(run.proxy.hosts.has('slides.type.localhost'), [...run.proxy.hosts].join(' '));
          assert.deepEqual(tab.problems, []);
        } finally {
          await tab.close();
        }
      });

      it("opens a page: its inner shell and its own origin on the one port, and the agent's change reaches it", T, async () => {
        const tab = await opened(ctx.page.id, `(${IN_PAGE}) && document.getElementById('word')?.textContent === 'first'`);
        try {
          await evidence(tab, 'page');
          assert.ok(run.proxy.hosts.has('page.type.localhost'), [...run.proxy.hosts].join(' '));
          assert.ok(run.proxy.hosts.has(`${ctx.page.id}.frame.localhost`), [...run.proxy.hosts].join(' '));
          await tool({ action: 'publish', url: `open-artifacts://artifact/${ctx.page.id}`, files: { 'index.html': '<!doctype html><title>p</title><h1 id="word">second</h1>' } });
          assert.ok(await tab.waitFor(`(${IN_PAGE}) && document.getElementById('word')?.textContent === 'second'`, 20000), 'the change did not reach the open page');
          await evidence(tab, 'page-changed');
          assert.deepEqual(run.proxy.refused, [], 'the browser asked for another port');
          assert.deepEqual(tab.problems, []);
        } finally {
          await tab.close();
        }
      });
    });
  }
});
