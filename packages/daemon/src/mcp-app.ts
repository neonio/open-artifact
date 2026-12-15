/**
 * The MCP App: an artifact's live page inside the conversation, for MCP clients that show MCP Apps
 * (the `io.modelcontextprotocol/ui` extension).
 *
 * A client that declares the extension in `initialize` (the `open-artifacts mcp` bridge then sends
 * {@link MCP_HEADERS}`.ui` with every request) gets:
 * - the `ShowArtifact {url}` tool, whose `_meta.ui.resourceUri` is {@link VIEW_URI};
 * - the view resource: a bar with the artifact's title, Full screen, Open in browser and Send comments, over a frame
 *   of the artifact's page (the Shell on the daemon's loopback origin, which its CSP `frameDomains` allows and its
 *   `openai/ui` network permission asks the host to let through);
 * - a note in the instructions saying when to call it.
 * The view knows the page showed when the Shell greets it (`shell_hello`). When the host's content policy refuses the
 * frame (Codex frames only https pages in its cards, so it drops the loopback `frameDomains`), the view says so at once,
 * with Open in browser and the address to copy. When no greeting comes in time (the host may ask the person to allow the
 * page first), it says so with Retry as well. When the host does not open the link, the view points to the address.
 * Other clients see none of this: their tools and instructions stay as they were.
 */

/** The MCP Apps extension id. */
export const MCP_APP_EXTENSION = 'io.modelcontextprotocol/ui';
/** MCP Apps' HTML resource type. */
export const MCP_APP_MIME = 'text/html;profile=mcp-app';
/** The view's resource. */
export const VIEW_URI = 'ui://open-artifacts/view.html';
/** The MCP Apps protocol version the view speaks. */
const APP_PROTOCOL = '2026-01-26';

/** Whether an `initialize` request's client capabilities show MCP Apps. */
export function clientShowsApps(capabilities: unknown): boolean {
  const extensions = (capabilities as { extensions?: Record<string, unknown> } | null | undefined)?.extensions;
  const ui = extensions?.[MCP_APP_EXTENSION] as { mimeTypes?: unknown } | undefined;
  if (!ui || typeof ui !== 'object') return false;
  return !Array.isArray(ui.mimeTypes) || ui.mimeTypes.includes(MCP_APP_MIME);
}

/** What the agent is told when its app shows MCP Apps. */
export const MCP_APP_NOTE = [
  'This app shows MCP Apps in the conversation:',
  '- If your app has a built-in browser (browser panel, tab, or browser subagent), open view_url there by default once the artifact is filled and checked — or right after the first playable batch when the type\'s instructions ask to show progress live (such as motion\'s rough cut). Do not use ShowArtifact in place of the built-in browser: ShowArtifact only renders an inline card in the conversation (which can collapse or scroll out of view in multi-step builds) and does not open a browser tab.',
  '- When your app has no built-in browser (or in addition when an inline card is helpful), call ShowArtifact {url} to embed the artifact\'s live page in the conversation, where the person can look, edit and comment, go full screen or open it in a browser. Always include view_url in your final reply, and if you have no built-in browser and your app does not visibly render MCP Apps cards inline, call Artifact {action: "open", url} once.',
  '- When the person presses "Send comments" there, a message asks you to read the comments: read them with ArtifactComments {action: "read", url}, handle them and reply.',
].join('\n');

/** The `ShowArtifact` tool. */
export const SHOW_TOOL = {
  name: 'ShowArtifact',
  title: 'Open Artifacts',
  description:
    "Show an Open Artifacts (or the Open Artifacts library when `url` is omitted) as an MCP App view, where the person can look, edit and comment without leaving the app, with buttons to go full screen, open it in a browser and send their comments back to you. If your app has a built-in browser (browser panel, tab, or browser subagent), open view_url there by default instead of relying on ShowArtifact alone — ShowArtifact does not open a browser tab and an inline card can collapse or scroll out of view in multi-step builds. Always include view_url in your final reply too (and call Artifact {action: \"open\", url} if you have no built-in browser and no preview opened visibly).",
  inputSchema: {
    type: 'object',
    properties: {
      url: {
        type: 'string',
        description: 'The artifact: open-artifacts://artifact/<id>. Omit to open the Open Artifacts library.',
      },
    },
    additionalProperties: false,
  },
  annotations: { title: 'Open Artifacts', readOnlyHint: true, openWorldHint: false },
  _meta: {
    ui: { resourceUri: VIEW_URI },
    'com.google.antigravity/ui': {
      entrypoints: [
        { type: 'aux_pane', title: 'Open Artifacts' },
        { type: 'global', title: 'Open Artifacts' },
      ],
    },
  },
} as const;

/**
 * The network permission a host's sandbox needs to frame pages from `origin`, as the `openai/ui` extension of
 * `_meta` declares it (Codex reads it there; the standard `ui.permissions` has no such key). Chromium's Local Network
 * Access blocks a page on a public address (the host's sandbox) from framing one on this computer (`loopbackNetwork`)
 * or the local network (`localNetwork`) unless the host grants it, and hosts grant only what the app declares.
 * Null for a public origin.
 */
export function networkPermission(origin: string): 'loopbackNetwork' | 'localNetwork' | null {
  let host: string;
  try {
    host = new URL(origin).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    return null;
  }
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1' || /^127\.\d+\.\d+\.\d+$/.test(host)) return 'loopbackNetwork';
  if (/^(10|192\.168|169\.254|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+/.test(host) || /^f[cd][0-9a-f]{2}:|^fe[89ab][0-9a-f]:/.test(host) || host.endsWith('.local')) return 'localNetwork';
  return null;
}

/**
 * The view's `_meta`: it frames pages from the daemon's origin and fetches nothing itself. A host that keeps MCP Apps
 * on a public origin needs the network permission too, or Chromium blocks the frame (Codex reads it, though it does
 * not frame http pages at all yet).
 */
function viewMeta(origin: string): Record<string, unknown> {
  const permission = networkPermission(origin);
  return {
    ui: { prefersBorder: false, csp: { connectDomains: [], resourceDomains: [], frameDomains: [origin] } },
    ...(permission ? { 'openai/ui': { permissions: { [permission]: {} } } } : {}),
  };
}

/** `resources/list`'s entry. */
export function viewListing(origin: string): Record<string, unknown> {
  return { uri: VIEW_URI, name: 'open-artifacts-view', title: 'Open Artifacts', mimeType: MCP_APP_MIME, _meta: viewMeta(origin) };
}

/** `resources/read`'s contents. */
export function viewContents(origin: string, version: string): Record<string, unknown> {
  return { uri: VIEW_URI, mimeType: MCP_APP_MIME, text: VIEW_HTML.replace('__OPEN_ARTIFACTS_VERSION__', () => JSON.stringify(version)), _meta: viewMeta(origin) };
}

/**
 * The view. It speaks the MCP Apps messages: `ui/initialize` (theme and display modes from the host context),
 * `ui/notifications/tool-result` (the artifact to show), `ui/request-display-mode`, `ui/open-link`, `ui/message`
 * and `ui/notifications/size-changed`. From its frame it hears a greeting (the Shell's `shell_hello`, the library
 * page's `home_hello`), which says the page showed; a `securitypolicyviolation` for the frame says the host refused it.
 * With no artifact (`ShowArtifact` from an app's sidebar or side pane) it frames the library page without the bar,
 * answers its `home_hello` with `host_hello` (`caps.artifacts`, the view's theme), and shows the artifact a card or a
 * type tile asks for (`open_artifact`) in the same frame.
 * An artifact shown from the library has no bar either: the view answers its Shell's `shell_hello` with `host_hello`
 * (`caps.home`, `caps.browser`, the view's theme), so the Shell's own bar starts with a home button (its `close` takes
 * the view back to the library) and its title menu offers Open in browser (`open_browser`, opened with `ui/open-link`).
 * The bar stays away while the Shell has not answered, and comes back, with its Library button, when the Shell says no
 * `shell_ready` in time (it took no host: another app's adapter declared its hosts) or the page did not show.
 * The page may go elsewhere by itself (the Shell's Switch artifact, All artifacts or close button): the view follows
 * what the frame says without loading it again. A `shell_hello` for another artifact puts that artifact in the bar, Open
 * in browser and Send comments; a `home_hello` while an artifact shows takes the view back to its library, or, for a card
 * that had none, makes the home page it reached its library.
 */
export const VIEW_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Open Artifacts</title>
<style>
:root{--bg:#fff;--fg:#1d1d1f;--muted:#6b6b70;--line:#e3e3e8;--accent:#2f5bb7;--accent-fg:#fff;color-scheme:light}
:root[data-theme=dark]{--bg:#1f1f22;--fg:#f2f2f4;--muted:#a0a0a8;--line:#36363b;--accent:#7f9fe6;--accent-fg:#111;color-scheme:dark}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#1f1f22;--fg:#f2f2f4;--muted:#a0a0a8;--line:#36363b;--accent:#7f9fe6;--accent-fg:#111;color-scheme:dark}}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
body{display:flex;flex-direction:column;min-height:100vh}
body.full,body.library{height:100vh}
.bar{display:flex;gap:10px;align-items:center;padding:8px 12px;border-bottom:1px solid var(--line);flex-wrap:wrap}
body.library .bar,body.bare .bar{display:none}
.icon{width:28px;height:28px;flex:none}
.text{flex:1;min-width:140px}
.title{font-weight:600;overflow-wrap:anywhere}
.meta{color:var(--muted);font-size:12px;overflow-wrap:anywhere}
.actions{display:flex;gap:6px;flex-wrap:wrap}
button{font:inherit;font-size:13px;font-weight:550;border-radius:7px;padding:5px 10px;cursor:pointer;border:1px solid var(--line);background:transparent;color:var(--fg)}
button.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-fg)}
button:disabled{opacity:.55;cursor:default}
button[hidden]{display:none}
.stage{position:relative;flex:1;min-height:560px}
body.full .stage,body.library .stage{min-height:0}
.stage>p{position:absolute;inset:0;margin:0;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;color:var(--muted)}
iframe{position:absolute;inset:0;display:block;border:0;width:100%;height:100%;background:transparent}
iframe:not([src]){display:none}
.notice{position:absolute;left:12px;right:12px;top:12px;z-index:1;display:flex;flex-direction:column;gap:8px;padding:12px 14px;border:1px solid var(--line);border-radius:10px;background:var(--bg);box-shadow:0 4px 18px rgba(0,0,0,.14)}
.notice[hidden],.notice .row[hidden]{display:none}
.notice .row{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.notice input{flex:1;min-width:180px;font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;padding:5px 8px;border:1px solid var(--line);border-radius:7px;background:transparent;color:var(--fg)}
.stage.blocked>p,.stage.blocked iframe{visibility:hidden}
</style></head><body>
<div class="bar">
<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" style="color:var(--accent)" aria-hidden="true"><path d="M8.51 17.57L8.46 17.58A2.75 2.75 0 0 1 5.27 15.35L3.89 7.47A2.75 2.75 0 0 1 6.12 4.29L11.04 3.42A2.75 2.75 0 0 1 14.23 5.65L14.41 6.71"/><path d="M12.71 6.47L17.67 7.16A2.75 2.75 0 0 1 20.01 10.27L18.89 18.19A2.75 2.75 0 0 1 15.79 20.53L10.83 19.84A2.75 2.75 0 0 1 8.49 16.73L9.61 8.81A2.75 2.75 0 0 1 12.71 6.47Z"/><circle cx="14.25" cy="13.5" r="1.5" fill="currentColor" stroke="none"/></svg>
<div class="text"><div class="title" id="title">Open Artifacts</div><div class="meta" id="meta">Loading…</div></div>
<div class="actions">
<button id="back" hidden title="Back to the Open Artifacts library">Library</button>
<button id="full" hidden>Full screen</button>
<button id="open" disabled title="Open the page in your browser">Open in browser</button>
<button id="send" class="primary" disabled title="Ask the agent to read the comments you left on the page">Send comments</button>
</div>
</div>
<div class="stage" id="stage"><p id="note">The page shows here once the artifact is ready. If it stays empty, use Open in browser.</p><iframe id="page" title="Artifact page" allow="clipboard-read; clipboard-write; fullscreen"></iframe>
<div class="notice" id="notice" role="status" hidden>
<div id="why"></div>
<div class="row" id="where" hidden><input id="addr" readonly aria-label="Page address"><button id="copy">Copy</button></div>
<div class="row"><button id="retry" hidden>Retry</button><button id="open2" class="primary" hidden>Open in browser</button><button id="close" hidden>Close</button></div>
</div></div>
<script>
(function(){
  var VERSION=__OPEN_ARTIFACTS_VERSION__;
  /* How long the page has to greet the view once its frame loaded, to load at all, and the host to open a link. */
  var HELLO_MS=4000,LOAD_MS=15000,LINK_MS=3000;
  var data=null,home=null,libOrigin='',nextId=1,pending={},mode='inline',modes=[],told=0,caps=null,library=false;
  /* An artifact shown under a library: the origin its Shell said hello from (the view answered it), whether that Shell
     took the view as its host (null while it has not said; false when it did not in time or the page did not show), and
     the wait for its answer. */
  var shellOrigin='',hosted=null,hostTimer=0;
  /* The address the host was last asked to open, for the notice when it did not. */
  var linkAt='';
  /* The address in the frame: what frame() loaded, or where the page said it went since; '' when not known. */
  var framed='';
  var shown=false,stuck=false,blocked=false,linkOff=false,timer=0;
  var root=document.documentElement,$=function(id){return document.getElementById(id);};
  function post(m){window.parent.postMessage(m,'*');}
  function rpc(method,params){var id=nextId++;post({jsonrpc:'2.0',id:id,method:method,params:params||{}});return new Promise(function(ok,fail){pending[id]={ok:ok,fail:fail};});}
  function notify(method,params){post({jsonrpc:'2.0',method:method,params:params||{}});}
  function size(){
    if(mode!=='inline'||library)return;
    var h=Math.ceil(document.body.getBoundingClientRect().height);
    if(h!==told){told=h;notify('ui/notifications/size-changed',{height:h});}
  }
  function syncSend(){
    $('send').hidden=!(data&&data.url)||(!!caps&&!caps.message);
  }
  function setMode(m){mode=m||'inline';told=0;document.body.classList.toggle('full',mode==='fullscreen');$('full').textContent=mode==='fullscreen'?'Exit full screen':'Full screen';size();}
  function scheme(){
    var th=root.getAttribute('data-theme');
    if(th==='light'||th==='dark')return th;
    return window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';
  }
  /* The library page's host_hello: it shows artifacts here (open_artifact), in this view's theme. */
  function helloLibrary(){
    var f=$('page').contentWindow;
    if(f&&libOrigin)f.postMessage({openArtifacts:'host_hello',caps:{artifacts:true},protocol:1,theme:{scheme:scheme()}},libOrigin);
  }
  /* The Shell of an artifact shown under a library: its bar starts with a home button (caps.home: its close comes back
     here) and its title menu opens the page in the browser through this view (caps.browser). */
  function helloShell(){
    var f=$('page').contentWindow;
    if(f&&shellOrigin)f.postMessage({openArtifacts:'host_hello',caps:{home:true,browser:true},protocol:1,theme:{scheme:scheme()}},shellOrigin);
  }
  /* The bar goes while the Shell under a library draws the way back itself (or has not said yet). */
  function bare(){
    var on=!library&&!!home&&hosted!==false;
    if(document.body.classList.contains('bare')===on)return;
    document.body.classList.toggle('bare',on);
    size();
  }
  function context(c){
    if(!c)return;
    if(c.theme==='light'||c.theme==='dark'){root.setAttribute('data-theme',c.theme);if(library)helloLibrary();else if(home&&hosted)helloShell();}
    if(Array.isArray(c.availableDisplayModes))modes=c.availableDisplayModes;
    $('full').hidden=modes.indexOf('fullscreen')<0;
    if(c.displayMode)setMode(c.displayMode);
  }
  function hostOf(url){try{return new URL(url).host;}catch(e){return url;}}
  /* The notice over the page: the app's policy keeps the page out (blocked), the page did not show (stuck), or the
     host did not open the link (linkOff). It shows the address whenever the page is not here. */
  function render(){
    var n=$('notice');
    $('stage').classList.toggle('blocked',blocked);
    n.hidden=!stuck&&!linkOff;
    if(n.hidden)return;
    var host=hostOf(data.view_url),why='';
    if(blocked)why='Your app does not let pages from '+host+' show inside the conversation. Open the page in your browser, or copy its address:';
    else if(stuck)why='The page did not show here: your app may keep '+host+' out of the conversation. If it asks you to allow it, allow it and press Retry. You can also open the page in your browser, or copy its address:';
    if(linkOff)why+=(why?' ':'')+'If the page did not open, copy its address into your browser.';
    $('why').textContent=why;
    $('where').hidden=false;
    var at=(linkOff&&!stuck&&linkAt)||data.view_url;
    if($('addr').value!==at)$('addr').value=at;
    $('retry').hidden=!stuck||blocked;
    $('open2').hidden=!stuck||linkOff;
    $('close').hidden=stuck;
  }
  function fail(){if(!shown){stuck=true;hosted=false;clearTimeout(hostTimer);bare();render();}}
  /* The page's Shell greets its parent (shell_hello) once it runs: then the page shows. */
  function landed(){shown=true;stuck=false;blocked=false;clearTimeout(timer);render();}
  function loaded(){if(!shown){clearTimeout(timer);timer=setTimeout(fail,HELLO_MS);}}
  /* Frames the page anew (a fresh frame, so Retry loads it again even at the same address). */
  function frame(url){
    var old=$('page'),f=old.cloneNode(false);
    f.removeAttribute('src');
    old.parentNode.replaceChild(f,old);
    f.addEventListener('load',loaded);
    shown=false;stuck=false;blocked=false;clearTimeout(timer);render();
    hosted=null;shellOrigin='';clearTimeout(hostTimer);
    timer=setTimeout(fail,LOAD_MS);
    framed=url;
    f.setAttribute('src',url);
  }
  /* The host's content policy refused the frame (Codex keeps http pages out of its cards): no wait, and no Retry. */
  document.addEventListener('securitypolicyviolation',function(e){
    var d=String(e.effectiveDirective||e.violatedDirective||''),at;
    if(shown||!data||!data.view_url||!/^(frame|child|default)-src/.test(d))return;
    try{at=new URL(e.blockedURI).origin;}catch(x){return;}
    if(at!==new URL(data.view_url,location.href).origin)return;
    blocked=true;clearTimeout(timer);fail();
  });
  /* Shows an artifact, or the library (no url). With here, the frame is already there: the bar follows, the frame stays. */
  function show(d,here){
    if(!d||(!d.url&&!d.view_url))return;
    data=d;
    library=!d.url;
    if(library){home=d;libOrigin='';}
    $('back').hidden=library||!home;
    document.body.classList.toggle('library',library);
    $('title').textContent=d.title||(library?'Open Artifacts':'Untitled artifact');
    $('meta').textContent=(d.type?d.type+' · ':'')+(d.view_url||d.url);
    $('open').disabled=!d.view_url;
    $('send').disabled=library;
    syncSend();
    if(here!==undefined)framed=here;
    else if(d.view_url&&framed!==d.view_url)frame(d.view_url);
    bare();
    size();
  }
  function linkFailed(){linkOff=true;render();}
  /* Asks the host to open the page (or url, the Shell's address at its place); when it says no, fails, or does not
     answer, shows the address to copy. */
  function openPage(url){
    if(!data||!data.view_url)return;
    linkAt=typeof url==='string'?url:data.view_url;
    if(caps&&!caps.openLinks)return linkFailed();
    var settled=false,t=setTimeout(function(){settle(false);},LINK_MS);
    function settle(ok){if(settled)return;settled=true;clearTimeout(t);if(!ok)linkFailed();}
    rpc('ui/open-link',{url:linkAt}).then(function(r){settle(!(r&&r.isError));},function(){settle(false);});
  }
  window.addEventListener('message',function(e){
    var m=e.data;
    if(e.source&&e.source===$('page').contentWindow){
      if(!m||typeof m.openArtifacts!=='string')return;
      landed();
      if(!data||!data.view_url||e.origin!==new URL(data.view_url,location.href).origin)return;
      var str=function(v){return typeof v==='string'?v:'';},art=function(id){return typeof id==='string'&&/^art_[0-9a-z]+$/.test(id);};
      /* A home page says hello: the library page, or the home page the Shell went to (its close button, All artifacts).
         Away from the library, the view goes back to it where the frame now is; with no library of its own (a card in
         the conversation), that page becomes its library. */
      if(m.openArtifacts==='home_hello'){
        if(!library)show(home||{title:'Open Artifacts',view_url:new URL('/',e.origin).href},'');
        libOrigin=e.origin;helloLibrary();
      }
      /* The Shell says which artifact it shows (it may have switched in the frame): the bar, Open in browser and Send
         comments follow it. */
      else if(m.openArtifacts==='shell_hello'&&art(m.id)){
        var url='open-artifacts://artifact/'+m.id,at=new URL('/a/'+m.id,e.origin).href;
        if(library||data.url!==url)show({url:url,view_url:at,title:str(m.title),type:str(m.type)},at);
        /* Under a library, the Shell is asked to draw the way back itself; the bar comes back if it does not take it. */
        if(home){
          shellOrigin=e.origin;hosted=null;helloShell();
          clearTimeout(hostTimer);
          hostTimer=setTimeout(function(){if(!hosted){hosted=false;bare();}},HELLO_MS);
        }
      }
      else if(m.openArtifacts==='shell_ready'&&home&&!library&&e.origin===shellOrigin){hosted=true;clearTimeout(hostTimer);bare();}
      /* The Shell's home button (or Delete): back to the library. */
      else if(m.openArtifacts==='close'&&home&&!library&&e.origin===shellOrigin)show(home);
      /* The Shell's Open in browser: its own address, on the page's origin. */
      else if(m.openArtifacts==='open_browser'&&!library&&typeof m.url==='string'){
        var to;try{to=new URL(m.url);}catch(x){return;}
        if(to.origin===e.origin&&to.pathname.indexOf('/a/')===0&&art(to.pathname.slice(3)))openPage(to.href);
      }
      /* The library page asks for the artifact a card or a tile opens. */
      else if(library&&m.openArtifacts==='open_artifact'&&art(m.id)){
        show({url:'open-artifacts://artifact/'+m.id,view_url:new URL('/a/'+m.id,data.view_url).href,title:str(m.title),type:str(m.type)});
      }
      return;
    }
    if(e.source!==window.parent)return;
    if(!m||m.jsonrpc!=='2.0')return;
    if(m.method===undefined){var p=pending[m.id];if(p){delete pending[m.id];if(m.error)p.fail(m.error);else p.ok(m.result);}return;}
    if(m.id!==undefined&&m.id!==null){
      if(m.method==='ui/resource-teardown'||m.method==='ping')post({jsonrpc:'2.0',id:m.id,result:{}});
      else post({jsonrpc:'2.0',id:m.id,error:{code:-32601,message:'Method not found: '+m.method}});
      return;
    }
    if(m.method==='ui/notifications/tool-result'&&m.params)show(m.params.structuredContent);
    else if(m.method==='ui/notifications/host-context-changed')context(m.params);
  });
  rpc('ui/initialize',{appInfo:{name:'open-artifacts',version:VERSION},appCapabilities:{availableDisplayModes:['inline','fullscreen']},protocolVersion:'${APP_PROTOCOL}'})
    .then(function(r){caps=(r&&r.hostCapabilities)||null;syncSend();context(r&&r.hostContext);notify('ui/notifications/initialized');size();},function(){});
  $('full').onclick=function(){
    rpc('ui/request-display-mode',{mode:mode==='fullscreen'?'inline':'fullscreen'}).then(function(r){if(r&&r.mode)setMode(r.mode);},function(){});
  };
  $('back').onclick=function(){if(home)show(home);};
  $('open').onclick=openPage;
  $('open2').onclick=openPage;
  $('retry').onclick=function(){if(data&&data.view_url)frame(data.view_url);};
  $('close').onclick=function(){linkOff=false;linkAt='';render();};
  $('addr').onfocus=function(){this.select();};
  $('copy').onclick=function(){
    var a=$('addr'),b=$('copy');
    function done(ok){b.textContent=ok?'Copied':'Select and copy';setTimeout(function(){b.textContent='Copy';},2000);}
    function legacy(){a.focus();a.select();var ok=false;try{ok=document.execCommand('copy');}catch(e){}done(ok);}
    if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(a.value).then(function(){done(true);},legacy);
    else legacy();
  };
  $('send').onclick=function(){
    if(!data)return;
    var text='[Artifact comments sent to agent] Read the comments and requests on the artifact "'+(data.title||data.url)+'" ('+data.url+') with ArtifactComments {action: "read", url: "'+data.url+'"}, handle them, and reply to each.';
    var b=$('send');b.disabled=true;b.textContent='Sent';
    rpc('ui/message',{role:'user',content:[{type:'text',text:text}]}).catch(function(){});
    setTimeout(function(){b.disabled=false;b.textContent='Send comments';},4000);
  };
  window.addEventListener('resize',size);
})();
</script></body></html>`;
