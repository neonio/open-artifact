import { renderVisual } from '@openartifactsai/docs-core';
import type { Node as PMNode } from 'prosemirror-model';
import { NodeSelection, Plugin } from 'prosemirror-state';
import type { Decoration, EditorView, NodeView } from 'prosemirror-view';
import { createStore } from 'zustand/vanilla';
import { useDocs } from '../app/store.ts';
import { docComments, setActive } from '../comments/store.ts';
import { currentView } from '../editor/format.ts';
import { blockDropped } from '../history/preview-doc.ts';
import { sizeOf } from '../images/geometry.ts';
import { readVisual } from './review.ts';
import { type Publication, type VisualPart, record, visualId, visualPart, visualPartName } from './model.ts';

interface Drawing {
  title: string;
  item: Publication | null;
  part?: VisualPart;
  label?: string;
}

let serial = 0;
const partSelector = '[data-text-id], [data-row][data-column], [data-anchor]';

function partOf(element: Element): VisualPart | undefined {
  const row = element.getAttribute('data-row');
  return visualPart({
    text: element.getAttribute('data-text-id'),
    anchor: element.getAttribute('data-anchor'),
    source: element.getAttribute('data-source') ?? 'rows',
    row: row === null ? null : Number(row),
    column: element.getAttribute('data-column'),
  });
}

function findPart(root: HTMLElement, part?: VisualPart): Element | null {
  if (!part) return null;
  const wanted = JSON.stringify(part);
  return [...root.querySelectorAll(partSelector)].find(element => JSON.stringify(partOf(element)) === wanted) ?? null;
}

/** Only the local renderer's output becomes nodes. Keep marker ids local to this instance of the drawing. */
function draw(item: Publication): SVGSVGElement | HTMLImageElement {
  if (!item.visual) {
    if (!item.drawing) throw new Error('No published chart.');
    const image = document.createElement('img');
    image.alt = item.description || item.drawing.title;
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(item.drawing.svg);
    return image;
  }
  const result = renderVisual(item.visual);
  const root = new DOMParser().parseFromString(result.svg, 'image/svg+xml').documentElement;
  if (!(root instanceof SVGSVGElement)) throw new Error('The drawing did not render.');
  const prefix = `doc-visual-${++serial}-`;
  for (const el of root.querySelectorAll('[id]')) el.id = prefix + el.id;
  for (const el of root.querySelectorAll('[marker-start], [marker-end], [marker-mid]')) {
    for (const attr of ['marker-start', 'marker-end', 'marker-mid']) {
      const value = el.getAttribute(attr);
      if (value) el.setAttribute(attr, value.replace('url(#', 'url(#' + prefix));
    }
  }
  root.setAttribute('aria-label', item.description || result.title);
  return document.importNode(root, true);
}

export const views = new WeakMap<HTMLElement, VisualView>();

export class VisualView implements NodeView {
  readonly dom = document.createElement('div');
  readonly store = createStore<Drawing>(() => ({ title: 'Widget', item: null }));
  private readonly frame = document.createElement('div');
  private readonly caption = document.createElement('div');
  private readonly stop: () => void;
  private node: PMNode;
  private request = 0;
  private readonly deletedPreview: boolean;
  private readonly version?: { tab: string; atRev: number };

  constructor(node: PMNode, view: EditorView, getPos: () => number | undefined, decorations: readonly Decoration[]) {
    this.node = node;
    this.deletedPreview = !!view.dom.closest('[data-testid="deleted-tab-preview"]');
    const preview = view.dom.closest<HTMLElement>('[data-visual-tab]')?.dataset;
    const atRev = Number(preview?.visualBefore && blockDropped(decorations) ? preview.visualBefore : preview?.visualRev);
    if (preview?.visualTab && Number.isSafeInteger(atRev)) this.version = { tab: preview.visualTab, atRev };
    this.dom.className = 'doc-embed';
    this.dom.contentEditable = 'false';
    this.dom.dataset.visual = visualId(node.attrs.data?.ref) ?? '';
    this.frame.className = 'doc-visual-frame';
    this.caption.className = 'doc-visual-caption';
    this.dom.append(this.frame, this.caption);
    views.set(this.dom, this);
    this.update(node);
    const stopProject = useDocs.subscribe((state, before) => {
      if (state.project !== before.project) void this.load();
      if (state.comments !== before.comments) this.highlight();
    });
    const stopThreads = docComments.store.subscribe(() => this.highlight());
    this.stop = () => { stopProject(); stopThreads(); };
    this.dom.onmousedown = event => {
      if (view === currentView() && event.button === 0) event.preventDefault();
    };
    this.dom.onclick = event => {
      if (view !== currentView() || view.isDestroyed) return;
      const pos = getPos();
      if (pos === undefined) return;
      const target = event.target instanceof Element ? event.target.closest(partSelector) : null;
      this.choose(target);
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
      if (view.editable) view.focus();
      const part = this.store.getState().part;
      const match = docComments.store.getState().threads.find(thread => {
        if (thread.status === 'resolved') return false;
        const anchor = docComments.anchorOf(thread);
        return anchor.kind === 'block' && anchor.tab === useDocs.getState().activeTab && anchor.block === this.node.attrs.bid && JSON.stringify(anchor.visual) === JSON.stringify(part);
      });
      if (useDocs.getState().comments !== 'hidden') setActive(match?.id ?? null);
    };
    void this.load();
  }

  private choose(target: Element | null): void {
    const part = target ? partOf(target) : undefined;
    const { item } = this.store.getState();
    const label = part && 'text' in part ? target?.textContent ?? '' : part ? visualPartName(part, item?.visual) : undefined;
    this.store.setState({ part, label });
    this.highlight();
  }

  private highlight(): void {
    this.frame.querySelector('[data-pointed]')?.removeAttribute('data-pointed');
    const { active, threads } = docComments.store.getState();
    const thread = active && useDocs.getState().comments !== 'hidden' ? threads.find(t => t.id === active) : null;
    const anchor = thread && docComments.anchorOf(thread);
    const part = anchor?.kind === 'block' && anchor.tab === useDocs.getState().activeTab && anchor.block === this.node.attrs.bid ? anchor.visual : this.store.getState().part;
    findPart(this.frame, part)?.setAttribute('data-pointed', '');
  }

  async load(): Promise<void> {
    const request = ++this.request;
    const id = this.dom.dataset.visual;
    if (!id || this.deletedPreview) {
      this.frame.textContent = this.node.attrs.data?.title || 'Embedded content';
      return;
    }
    if (!this.frame.childNodes.length) this.frame.textContent = 'Loading…';
    this.frame.setAttribute('aria-busy', 'true');
    let item: Publication | null = null;
    try {
      item = await readVisual(id, this.version);
      if (request !== this.request) return;
      if (item.pending || this.node.attrs.suggestOp === 'ins') {
        this.frame.textContent = this.version || !useDocs.getState().writable ? 'New widget' : 'This adds a widget. Press Accept to review its code.';
        this.store.setState({ title: 'New widget', item, part: undefined, label: undefined });
        return;
      }
      const content = draw(item);
      this.frame.replaceChildren(content);
      const title = content instanceof HTMLImageElement ? content.alt : content.getAttribute('aria-label');
      this.store.setState({ title: title || 'Widget', item });
      this.choose(findPart(this.frame, this.store.getState().part));
    } catch {
      if (request !== this.request) return;
      this.frame.textContent = record(item?.visual) && item.visual.definition ? 'A chart couldn’t be drawn.' : 'A widget couldn’t be shown.';
      this.store.setState({ title: 'Widget', item, part: undefined, label: undefined });
    } finally {
      if (request === this.request) this.frame.removeAttribute('aria-busy');
    }
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type || node.attrs.data?.ref !== this.node.attrs.data?.ref || node.attrs.suggestOp !== this.node.attrs.suggestOp) return false;
    this.node = node;
    if (node.attrs.bid) this.dom.dataset.bid = node.attrs.bid;
    const data = node.attrs.data ?? {};
    this.caption.textContent = typeof data.caption === 'string' ? data.caption : '';
    this.dom.dataset.align = data.align === 'center' || data.align === 'right' ? data.align : 'left';
    this.dom.dataset.size = sizeOf(data.width) ?? 'full';
    this.dom.style.width = typeof data.width === 'number' && data.width > 0 && Number.isFinite(data.width) ? `${data.width}px` : '';
    return true;
  }

  ignoreMutation(): boolean { return true; }

  stopEvent(event: Event): boolean {
    return event.type === 'mousedown' || event.type === 'click';
  }

  selectNode(): void { this.dom.classList.add('doc-selected'); }
  deselectNode(): void {
    this.dom.classList.remove('doc-selected');
    this.choose(null);
  }
  destroy(): void {
    this.request++;
    views.delete(this.dom);
    this.stop();
  }
}

export function visualKeys(): Plugin {
  return new Plugin({
    props: {
      handleKeyDown(view, event) {
        if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
        const { selection } = view.state;
        if (!(selection instanceof NodeSelection) || selection.node.type.name !== 'embed') return false;
        const button = view.dom.ownerDocument.querySelector<HTMLButtonElement>('[data-visual-bar] button:not(:disabled)');
        button?.focus();
        return !!button;
      },
    },
  });
}
