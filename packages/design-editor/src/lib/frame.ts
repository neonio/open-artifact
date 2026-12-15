/**
 * Building the document an artboard iframe loads, and the source of a new
 * artboard.
 */

import { attributeValue, parseDcDocument, parseTemplate, SUPPORT_SCRIPT_TAG, supportScriptTag, escapeAttribute, escapeText } from '@openartifactsai/dc';

/** URLs the frame document needs. */
export interface FrameUrls {
  /** Absolute URL of the board runtime (`support.js`). */
  runtime: string;
  /** Absolute URL of `project/` (with trailing slash). */
  project: string;
}

/** Marks a canvas frame: its viewport never scrolls. */
const CANVAS_FRAME = '<style>html[data-dc-canvas]{overflow:hidden}</style><script>document.documentElement.setAttribute("data-dc-canvas","")</script>';

/** The folder part of a project path (`sub/A.dc.html` → `sub/`). */
export function dirOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '' : path.slice(0, slash + 1);
}

/** Sibling component files used by the artboard template, in document order. */
export function componentFiles(source: string): string[] {
  if (!/<dc-import\b/i.test(source)) return [];
  const template = parseDcDocument(source).template;
  const files = new Set<string>();
  if (template) {
    for (const element of parseTemplate(template.text).elements) {
      if (element.tag !== 'dc-import') continue;
      const name = attributeValue(element, 'name');
      if (name && /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(name)) files.add(name + '.dc.html');
    }
  }
  return [...files];
}

/**
 * The `srcdoc` of an artboard frame: its source with the runtime script
 * pointing at the served runtime and a `<base>` so relative URLs (images,
 * fonts, `ds/` styles) resolve inside `project/`.
 *
 * A frame on the canvas (`canvas`) clips what overflows its artboard
 * instead of scrolling: the artboard is a fixed-size picture there. Play
 * frames keep scrolling.
 */
export function frameDocument(path: string, source: string, urls: FrameUrls, options: { canvas?: boolean } = {}): string {
  const base = `<base href="${escapeAttribute(new URL(dirOf(path), urls.project).toString())}">${options.canvas ? CANVAS_FRAME : ''}`;
  const runtime = `<script src="${escapeAttribute(urls.runtime)}"></script>`;
  const tag = supportScriptTag(source);
  let html = tag ? source.replace(tag, () => runtime) : source;
  const head = /<head(\s[^>]*)?>/i.exec(html);
  if (head) {
    const at = head.index + head[0].length;
    html = `${html.slice(0, at)}${base}${tag ? '' : runtime}${html.slice(at)}`;
  } else {
    html = `${base}${tag ? '' : runtime}${html}`;
  }
  return html;
}

/**
 * Whether updating a running artboard frame from `previous` to `next` requires
 * rebooting the iframe instead of patching in place with `setSource`.
 *
 * Normal `<x-dc>` template/script edits update in place so interactive state
 * survives without flashing. Reboot only when `<x-dc>` is missing in either
 * version (plain HTML fallback or recovering to `<x-dc>`) or when `<head>`
 * markup outside `<x-dc>` changed.
 */
export function needsFrameReboot(previous: string, next: string): boolean {
  if (previous === next) return false;
  const prevDoc = parseDcDocument(previous);
  const nextDoc = parseDcDocument(next);
  if (!prevDoc.template || !nextDoc.template) return true;
  const headOf = (src: string): string => /<head\b[^>]*>[\s\S]*?<\/head>/i.exec(src)?.[0] ?? '';
  return headOf(previous) !== headOf(next);
}

/** Options of {@link newBoardSource}. */
export interface NewBoardOptions {
  title: string;
  width: number;
  height: number;
  /** Background of the root element. */
  background?: string;
  lang?: string;
  /** Markup inside the root, already escaped (a starter's heading and lines). */
  content?: string;
}

/** The source of a new, empty artboard: a root of exactly its size, on a body without margins. */
export function newBoardSource({ title, width, height, background = '#ffffff', lang = 'en', content = '' }: NewBoardOptions): string {
  const props = JSON.stringify({ $preview: { width, height } });
  return `<!doctype html>
<html lang="${escapeAttribute(lang)}">
<head>
<meta charset="utf-8">
<title>${escapeText(title)}</title>
${SUPPORT_SCRIPT_TAG}
</head>
<body>
<x-dc>
<helmet><style>body { margin: 0; }</style></helmet>
<div style="width: ${width}px; height: ${height}px; background: ${background}; position: relative; overflow: hidden;">${content}</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='${props}'>
class Component extends DCLogic {}
</script>
</body>
</html>
`;
}

/** A free board file name next to `taken` (`Untitled.dc.html`, `Untitled 2.dc.html`, …). */
export function freeBoardName(stem: string, taken: ReadonlySet<string>): string {
  const clean = stem.replace(/[^A-Za-z0-9 _.-]/g, '').trim().replace(/^[.-]+/, '').trim() || 'Artboard';
  for (let n = 1; ; n++) {
    const name = `${n === 1 ? clean : `${clean} ${n}`}.dc.html`.replace(/ /g, '-');
    if (!taken.has(name)) return name;
  }
}
