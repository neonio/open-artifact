/**
 * The dots beside a picture, a code block or a panel, while the pointer is over it or it is selected: dragged, they
 * move it to where it is dropped; clicked, they open its menu (the picture's menu, the code block's More actions, the
 * panel's actions). Only for writers, and only where the page has room for them left of the block.
 */
import { announce } from '@openartifactsai/editor-kit';
import { ChromeMenuItem, ChromeMenuSeparator, Tip } from '@openartifactsai/editor-kit/react';
import { NodeSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { type SelectionActionKey, useSelectionActions } from '../app/selection-actions.ts';
import { calloutKind, deleteCallout } from '../callout/callout.ts';
import { CODE_MENU_EVENT } from '../code/CodeBar.tsx';
import { openPictureMenu, pictureTarget } from '../images/actions.ts';
import { AnchoredMenu } from '../tables/AnchoredMenu.tsx';
import { followBlockDrag, startBlockDrag } from '../editor/block-drag.ts';
import { useEditor } from '../editor/format.ts';
import { schema } from '../editor/schema.ts';
import { FROM_BLOCK_MENU } from '../suggest/whole-blocks.ts';
import { pictureHasDots } from './places.ts';

/** The dots' side, and the room kept between them and the block (more for a finger). */
const DOTS = 26;
const GAP = 6;
const GAP_COARSE = 11;
/** The least room left of the dots, inside the pane, for them to show at all. */
const ROOM = 16;
/** A picture shorter than this has its dots beside its middle, a taller one beside its top. */
const SHORT = 40;
/** A panel's dots sit this far below its top. */
const PANEL_TOP = 10;
/** How long the dots stay once the pointer has left the block (on its way to them). */
const LINGER = 250;

type DotsKind = 'picture' | 'code' | 'panel';
const TARGETS = '.doc-media, .code-block, blockquote.doc-callout';

interface Spot {
  kind: DotsKind;
  pos: number;
  element: HTMLElement;
  /** Against the page. */
  left: number;
  top: number;
}

const coarse = (): boolean => globalThis.matchMedia?.('(pointer: coarse)').matches === true;

/** The block `element` draws, and where its dots go; null when it has none or there is no room for them. */
function spotOf(view: EditorView, tab: string | null, element: HTMLElement): Spot | null {
  const page = view.dom.closest('.doc-page');
  const pane = view.dom.closest('[data-doc-scroll]');
  if (!page || !view.dom.contains(element)) return null;
  let kind: DotsKind;
  let pos: number;
  if (element.matches('.doc-media')) {
    const target = tab ? pictureTarget(view, tab, element) : null;
    if (!target || !pictureHasDots(view.state.doc, target.pos)) return null;
    kind = 'picture';
    pos = target.pos;
  } else {
    let at: number;
    try {
      at = view.posAtDOM(element, 0) - 1;
    } catch {
      return null;
    }
    const node = at >= 0 ? view.state.doc.nodeAt(at) : null;
    if (!node || view.nodeDOM(at) !== element || view.state.doc.resolve(at).depth !== 0) return null;
    if (node.type === schema.nodes.codeBlock) kind = 'code';
    else if (node.type === schema.nodes.blockquote && calloutKind(node)) kind = 'panel';
    else return null;
    pos = at;
  }
  const box = element.getBoundingClientRect();
  if (box.width === 0) return null;
  const left = box.left - (coarse() ? GAP_COARSE : GAP) - DOTS;
  const room = (pane ?? page).getBoundingClientRect().left;
  if (left - ROOM < room) return null;
  let top = box.top;
  if (kind === 'picture' && box.height < SHORT) top += (box.height - DOTS) / 2;
  if (kind === 'panel') top += PANEL_TOP;
  if (kind === 'code') {
    const bar = element.querySelector(':scope > .code-block-bar')?.getBoundingClientRect();
    if (bar && bar.height) top = bar.top + (bar.height - DOTS) / 2;
  }
  const pageBox = page.getBoundingClientRect();
  return { kind, pos, element, left: left - pageBox.left, top: top - pageBox.top };
}

/** The block the selection holds whole, when it is one with dots. */
function selectedSpot(view: EditorView, tab: string | null): Spot | null {
  const { selection } = view.state;
  if (!(selection instanceof NodeSelection) || !view.hasFocus()) return null;
  const dom = view.nodeDOM(selection.from);
  return dom instanceof HTMLElement && dom.matches(TARGETS) ? spotOf(view, tab, dom) : null;
}

function selectBlock(view: EditorView, pos: number): void {
  if (!(view.state.selection instanceof NodeSelection && view.state.selection.from === pos))
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)).setMeta('pointer', true));
  view.focus();
}

/** Comment and React, as the selection toolbar offers them, for the whole panel. */
const PANEL_ACTIONS: readonly SelectionActionKey[] = ['comment', 'react'];

/** A panel's actions, opened from its dots. */
function PanelMenu({ view, pos, at, onClose }: { view: EditorView; pos: number; at: { left: number; top: number }; onClose(): void }): ReactNode {
  const actions = useSelectionActions(each => each.actions);
  useEditor(hold => hold.state);
  const node = view.state.doc.nodeAt(pos);
  if (!node || !calloutKind(node)) return null;
  const offered = PANEL_ACTIONS.flatMap(key => {
    const action = actions[key];
    return action ? [{ key, action }] : [];
  });
  return (
    <AnchoredMenu left={at.left} top={at.top} open side="bottom" align="start" label="Panel actions" onClose={onClose}>
      {offered.map(({ key, action }) => {
        const Icon = action.icon;
        return (
          <ChromeMenuItem
            key={key}
            icon={<Icon className="size-4" />}
            onSelect={() => {
              selectBlock(view, pos);
              if (action.available()) action.run(view.dom);
            }}
          >
            {action.label}
          </ChromeMenuItem>
        );
      })}
      <ChromeMenuSeparator />
      <ChromeMenuItem
        danger
        onSelect={() => {
          const tr = deleteCallout(view.state, pos);
          if (!tr) return;
          const before = view.state.doc;
          view.dispatch(tr.setMeta(FROM_BLOCK_MENU, true));
          view.focus();
          if (!view.state.doc.eq(before)) announce('Panel deleted');
        }}
      >
        Delete
      </ChromeMenuItem>
    </AnchoredMenu>
  );
}

export function BlockDots(): ReactNode {
  const view = useEditor(hold => hold.view);
  const tab = useEditor(hold => hold.tab);
  useEditor(hold => hold.state);
  const [hovered, setHovered] = useState<HTMLElement | null>(null);
  const [held, setHeld] = useState(false);
  const [menu, setMenu] = useState<{ pos: number; left: number; top: number } | null>(null);
  const dragging = useRef(false);
  const stopPassing = useRef<(() => void) | null>(null);

  useEffect(() => {
    const scroller = view?.dom.closest('[data-doc-scroll]');
    if (!view || !scroller) return undefined;
    let lingering = 0;
    const over = (event: Event) => {
      if (dragging.current || (event as PointerEvent).pointerType === 'touch') return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[data-block-dots]')) {
        window.clearTimeout(lingering);
        return;
      }
      const block = target?.closest<HTMLElement>(TARGETS) ?? null;
      if (block && view.dom.contains(block)) {
        window.clearTimeout(lingering);
        setHovered(block);
        return;
      }
      window.clearTimeout(lingering);
      lingering = window.setTimeout(() => setHovered(null), LINGER);
    };
    const leave = () => {
      if (dragging.current) return;
      window.clearTimeout(lingering);
      lingering = window.setTimeout(() => setHovered(null), LINGER);
    };
    scroller.addEventListener('pointerover', over);
    scroller.addEventListener('pointerleave', leave);
    return () => {
      window.clearTimeout(lingering);
      scroller.removeEventListener('pointerover', over);
      scroller.removeEventListener('pointerleave', leave);
    };
  }, [view]);

  // The Menu key (or Shift+F10) with a panel selected whole opens the panel's actions under the caret.
  useEffect(() => {
    if (!view) return undefined;
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
      if (!view.editable || view.composing) return;
      const { selection } = view.state;
      if (!(selection instanceof NodeSelection) || !calloutKind(selection.node) || view.state.doc.resolve(selection.from).depth !== 0) return;
      const page = view.dom.closest('.doc-page')?.getBoundingClientRect();
      if (!page) return;
      event.preventDefault();
      const caret = view.coordsAtPos(selection.from);
      setMenu({ pos: selection.from, left: caret.left - page.left, top: caret.bottom - page.top });
    };
    view.dom.addEventListener('keydown', key);
    return () => view.dom.removeEventListener('keydown', key);
  }, [view]);

  useEffect(() => setHovered(null), [view]);
  useEffect(() => () => stopPassing.current?.(), []);

  const panelMenu =
    menu && view ? (
      <PanelMenu
        view={view}
        pos={menu.pos}
        at={{ left: menu.left, top: menu.top }}
        onClose={() => {
          setMenu(null);
          requestAnimationFrame(() => {
            if (!view.isDestroyed && view.editable) view.focus();
          });
        }}
      />
    ) : null;
  if (!view || !view.editable) return panelMenu;
  const spot = (hovered?.isConnected ? spotOf(view, tab, hovered) : null) ?? selectedSpot(view, tab);
  if (!spot) return panelMenu;

  const open = () => {
    const now = spotOf(view, tab, spot.element);
    if (!now) return;
    const below = { left: now.left, top: now.top + DOTS + 4 };
    if (now.kind === 'picture') {
      const target = tab ? pictureTarget(view, tab, now.element) : null;
      if (target) openPictureMenu(view, target, below);
      return;
    }
    selectBlock(view, now.pos);
    if (now.kind === 'code') now.element.querySelector(':scope > .code-block-bar')?.dispatchEvent(new CustomEvent(CODE_MENU_EVENT));
    else setMenu({ pos: now.pos, ...below });
  };

  return (
    <>
      <div className="absolute z-20" style={{ left: spot.left, top: spot.top }} data-block-dots="">
        <Tip label="More actions" side="left" disabled={held || menu !== null}>
          <button
            type="button"
            tabIndex={-1}
            draggable
            aria-label="More actions"
            aria-haspopup="menu"
            data-testid="block-dots"
            data-kind={spot.kind}
            className="block-dots"
            data-dragging={held || menu ? '' : undefined}
            onMouseDown={event => {
              event.stopPropagation();
              if (event.button === 0 && spot.kind !== 'picture') selectBlock(view, spot.pos);
            }}
            onClick={open}
            onDragStart={event => {
              const now = spotOf(view, tab, spot.element);
              if (!now) {
                event.preventDefault();
                return;
              }
              dragging.current = true;
              setHeld(true);
              startBlockDrag(view, now.pos, now.element, event);
              stopPassing.current?.();
              stopPassing.current = followBlockDrag(view, () => {
                stopPassing.current = null;
                dragging.current = false;
                setHeld(false);
                setHovered(null);
              });
            }}
            onDragEnd={() => {
              stopPassing.current?.();
              view.dragging = null;
            }}
          />
        </Tip>
      </div>
      {panelMenu}
    </>
  );
}
