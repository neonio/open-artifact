/** Clipboard input for a text selection. Keep the document's words and supported marks only. */
import { isWebLink, normalizeTypedLink } from './link-card.ts';

const blocks = new Set(['P', 'DIV', 'UL', 'OL', 'LI', 'BLOCKQUOTE']);
const paragraph = 'p,li,h1,h2,h3,h4,h5,h6,blockquote,td,th';
const invisible = '[hidden], [aria-hidden="true"], script, style, noscript, template, head, iframe, object, embed, svg, math';

export function plainPaste(text: string, html: string, code: boolean): boolean {
  return !html || code || /(?:`|\*\*|\]\()|^[>#]/m.test(text) || /<(?:pre|code)\b/i.test(html) || (text !== '' && /<table\b/i.test(html));
}

function visible(text: string): boolean {
  return /[^\s\u200b-\u200d\ufeff]/u.test(text);
}

/** Compare the words *and* the boundaries between them. textContent by itself
 * loses spaces between cells, block breaks and the gaps under <br>. */
function copiedText(node: Node): string {
  if (!(node instanceof HTMLElement)) return node.nodeValue ?? '';
  if (node.tagName === 'BR') return '\n';
  const text = Array.from(node.childNodes, copiedText).join('');
  return blocks.has(node.tagName) ? `\n${text}\n` : text;
}

function normalized(text: string): string {
  return text.replace(/\u00a0/g, ' ').replace(/[ \t]*\n[\n \t]*/g, '\n').trim();
}

type Resolve = (path: string) => string | null;

function appendWords(source: Node, target: HTMLElement, resolve: Resolve): void {
  if (source.nodeType === Node.TEXT_NODE) {
    target.append(source.nodeValue ?? '');
    return;
  }
  if (!(source instanceof HTMLElement) || source.matches(invisible)) return;
  const { style, tagName } = source;
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return;
  if (tagName === 'BR') {
    target.append(document.createElement('br'));
    return;
  }
  if (source instanceof HTMLImageElement) {
    target.append(source.alt);
    return;
  }
  if (tagName === 'TD' || tagName === 'TH') {
    if (source.previousElementSibling) target.append('\t');
  }
  const block = blocks.has(tagName) ? tagName
    : /^(?:TR|SECTION|ARTICLE)$/.test(tagName) ? 'DIV' : /^H[1-6]$/.test(tagName) ? 'P' : null;
  if (block) {
    const box = document.createElement(block);
    for (const child of source.childNodes) appendWords(child, box, resolve);
    if (visible(box.textContent) || box.querySelector('br')) target.append(box);
    return;
  }

  const wrap = (parent: HTMLElement, tag: string): HTMLElement => {
    const child = document.createElement(tag);
    parent.append(child);
    return child;
  };
  let content = target;
  if (tagName === 'A' && visible(source.textContent)) {
    const label = normalizeTypedLink(source.getAttribute('href') ?? '');
    const href = label && (isWebLink(label) ? label : resolve(label));
    if (href && label) {
      content = wrap(target, 'a');
      content.setAttribute('href', href);
      content.dataset.target = label;
    }
  }
  // A Markdown link owns its words. It cannot keep style wrappers inside the address.
  if (!content.closest('a')) {
    if (tagName === 'B' || tagName === 'STRONG' || style.fontWeight === 'bold' || Number(style.fontWeight) >= 600) content = wrap(content, 'b');
    if (tagName === 'I' || tagName === 'EM' || style.fontStyle === 'italic') content = wrap(content, 'i');
    if (['DEL', 'S', 'STRIKE'].includes(tagName) || style.textDecorationLine.includes('line-through')) content = wrap(content, 's');
  }
  for (const node of source.childNodes) appendWords(node, content, resolve);
  if (content !== target && !visible(content.textContent)) content.replaceWith(content.textContent);
}

/** The HTML is parsed in an inert template. Only a fresh tree of text, safe links and marks is inserted. */
export function formattedPaste(text: string, html: string, resolve: Resolve): string | null {
  const source = document.createElement('template');
  source.innerHTML = html;
  const clean = document.createElement('div');
  for (const child of source.content.childNodes) appendWords(child, clean, resolve);
  if (!visible(clean.textContent)) return null;
  if (text && normalized(copiedText(clean)) !== normalized(text)) {
    // Some applications put list markers in the plain flavor only.
    const withoutMarkers = text.replace(/^[ \t]*(?:[-*\u2022]|\d+[.)])[ \t]+/gm, '');
    if (!clean.querySelector('li') || normalized(copiedText(clean)) !== normalized(withoutMarkers)) return null;
  }
  // A single pasted paragraph should flow into the current sentence.
  for (;;) {
    for (const child of Array.from(clean.childNodes)) {
      if (child.nodeType !== Node.TEXT_NODE || child.textContent?.trim() || !child.textContent?.includes('\n')) continue;
      if (!child.previousSibling || !child.nextSibling || [child.previousSibling, child.nextSibling].some((node) =>
        node instanceof HTMLElement && blocks.has(node.tagName))) child.remove();
      else child.replaceWith(document.createElement('br'));
    }
    const only = clean.firstElementChild;
    if (clean.childNodes.length !== 1 || !only?.matches('p,div')) break;
    only.replaceWith(...Array.from(only.childNodes));
  }
  if (text.endsWith('\n') && !clean.lastChild?.nodeName.match(/^(BR|P|DIV|UL|OL)$/)) clean.append(document.createElement('br'));
  return clean.innerHTML;
}

/** Drop a terminal break when replacing to the end of a paragraph. In the
 * middle of a paragraph it separates the inserted words from what follows. */
export function pasteText(box: HTMLElement, text: string, inCode: boolean): string {
  const selection = box.ownerDocument.getSelection();
  if (!text.endsWith('\n') || !text.trim() || !selection?.rangeCount || selection.isCollapsed) return text;
  const range = selection.getRangeAt(0);
  const end = range.endContainer;
  const block = (end instanceof Element ? end : end.parentElement)?.closest(paragraph);
  if (!block || !box.contains(block)) return text;
  const remaining = range.cloneRange();
  remaining.collapse(false);
  remaining.setEnd(block, block.childNodes.length);
  return inCode || !remaining.toString().trim() ? text.trimEnd() : text;
}

/** A selection made with three clicks can include the boundary before the next paragraph. */
export function trimBlockSelection(box: HTMLElement): void {
  const selection = box.ownerDocument.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  const first = range.startContainer;
  const block = (first instanceof Element ? first : first.parentElement)?.closest(paragraph);
  if (!block || !box.contains(block) || block.contains(range.endContainer)) return;
  const within = range.cloneRange();
  within.setEnd(block, block.childNodes.length);
  if (within.toString().trimEnd() !== range.toString().trimEnd()) return;
  selection.removeAllRanges();
  selection.addRange(within);
}
