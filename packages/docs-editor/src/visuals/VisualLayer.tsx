import { announce } from '@openartifactsai/editor-kit';
import { Card, ChromeButton, ChromeMenu, ChromeMenuItem, TipButton } from '@openartifactsai/editor-kit/react';
import { Button, Dialog, isComposingKey, toast } from '@openartifactsai/ui';
import { AlignCenter, AlignLeft, AlignRight, Code, Maximize2, MessageSquare, Pencil, RefreshCw, Trash2 } from 'lucide-react';
import { NodeSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { type ReactNode, useState } from 'react';
import { useStore } from 'zustand';
import { docClient } from '../app/doc-client.ts';
import { useDocs } from '../app/store.ts';
import { commentOnSelection } from '../comments/actions.ts';
import { canComment } from '../comments/store.ts';
import { useEditor } from '../editor/format.ts';
import { IMAGE_ALIGNS } from '../images/actions.ts';
import { IMAGE_SIZES, sizeOf } from '../images/geometry.ts';
import { type MediaBox, useMediaBox } from '../images/useMediaBox.ts';
import { useSuggestMode } from '../suggest/mode.ts';
import { FROM_BLOCK_MENU } from '../suggest/whole-blocks.ts';
import type { Publication } from './model.ts';
import { Source } from './ReviewDialog.tsx';
import { type VisualView, views } from './view.ts';

interface Label {
  id: string;
  text: string;
  item: Publication;
}

function EditLabel({ label, close, refresh, writable }: { label: Label; close: () => void; refresh: () => void; writable: boolean }): ReactNode {
  const [value, setValue] = useState(label.text);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const allowed = writable && !busy && value.trim() && value !== label.text;
  const save = async () => {
    if (!allowed) return;
    setBusy(true);
    try {
      await docClient().call({
        member: {
          verb: 'update', ref: { object: 'node', id: label.item.id }, engine: 'widget',
          payload: { kind: 'text', id: label.id, value, basePub: label.item.pub },
        },
      });
      refresh();
      announce('Label updated');
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Couldn’t update the label.');
      setBusy(false);
    }
  };
  return (
    <Dialog open title="Edit text" description="Change this label wherever the chart or diagram appears." onOpenChange={open => { if (!open) close(); }}
      footer={<>
        <Button onClick={close}>Cancel</Button>
        <Button variant="primary" disabled={!allowed} onClick={() => void save()}>Save</Button>
      </>}>
      <input autoFocus aria-label="Label text" value={value} disabled={busy} maxLength={1024}
        className="block w-full rounded-control border border-line bg-surface-2 px-2 py-1.5 text-sm text-fg outline-none focus:border-accent"
        onFocus={event => event.currentTarget.select()}
        onChange={event => setValue(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || isComposingKey(event.nativeEvent)) return;
          event.preventDefault();
          void save();
        }} />
      {error && <p className="mt-2 text-sm text-danger" role="alert">{error}</p>}
    </Dialog>
  );
}

const icons = { left: AlignLeft, center: AlignCenter, right: AlignRight };

function Toolbar({ drawing, view, selected, box }: { drawing: VisualView; view: EditorView; selected: NodeSelection; box: MediaBox }): ReactNode {
  const { item, part, label, title } = useStore(drawing.store);
  const writable = useDocs(state => state.writable) && view.editable && !selected.node.attrs.suggestId;
  const editing = !useSuggestMode(state => state.suggesting) && writable;
  const [edit, setEdit] = useState<Label | null>(null);
  const [source, setSource] = useState(false);
  const { data } = selected.node.attrs;
  const Align = data.align === 'center' ? icons.center : data.align === 'right' ? icons.right : icons.left;
  const size = sizeOf(data.width) ?? 'full';
  const sourceLabel = part && 'row' in part ? label : null;
  const update = (key: 'width' | 'align', value: string, words: string) => {
    const { selection, tr } = view.state;
    if (!editing || !(selection instanceof NodeSelection) || selection.node !== selected.node)
      return void toast.add({ title: 'The widget changed or was deleted.' });
    const pos = selection.from;
    if (data[key] !== value) {
      tr.setNodeAttribute(pos, 'data', { ...data, [key]: value });
      view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)));
      announce(words);
    }
    view.focus();
  };
  const remove = () => {
    const { selection, tr } = view.state;
    if (!writable || !(selection instanceof NodeSelection) || selection.node !== selected.node) return;
    const { $from } = selection;
    if ($from.parent.type.name === 'figure') tr.replaceWith($from.before(), $from.after(), $from.parent.children.slice(1));
    else tr.deleteSelection();
    view.dispatch(tr.setMeta(FROM_BLOCK_MENU, true).scrollIntoView());
    view.focus();
  };
  return (
    <>
      <Card role="toolbar" aria-label="Widget actions" data-visual-bar=""
        className="absolute z-30 flex max-w-[calc(100%-12px)] flex-col items-center gap-1 p-1"
        style={{ left: `clamp(min(50%, 136px), ${box.left + box.width / 2}px, max(50%, 100% - 136px))`, top: box.top - 8, transform: 'translate(-50%, -100%)' }}
        onMouseDown={event => event.preventDefault()}
        onKeyDown={event => { if (event.key === 'Escape') view.focus(); }}>
        {sourceLabel && <div className="max-w-60 truncate px-1 text-xs" title={sourceLabel}>{sourceLabel}</div>}
        <div className="flex items-center">
          {editing && item?.visual != null && part && 'text' in part && (
            <TipButton square tip="Edit text" aria-label="Edit text" onClick={() => setEdit({ id: part.text, text: label ?? '', item })}>
              <Pencil className="size-4" />
            </TipButton>
          )}
          {editing && <>
            <ChromeMenu mark="data-visual-bar" tip={{ label: 'Align' }} trigger={<ChromeButton square aria-label="Align"><Align className="size-4" /></ChromeButton>}>
              {IMAGE_ALIGNS.map(row => <ChromeMenuItem key={row.value} checked={(data.align ?? 'left') === row.value} onSelect={() => update('align', row.value, row.label)}>{row.label}</ChromeMenuItem>)}
            </ChromeMenu>
            <ChromeMenu mark="data-visual-bar" tip={{ label: 'Set widget size' }} trigger={<ChromeButton square aria-label="Set size"><Maximize2 className="size-4" /></ChromeButton>}>
              {IMAGE_SIZES.map(row => <ChromeMenuItem key={row.width} checked={size === row.width} onSelect={() => update('width', row.width, `Size set to ${row.label}`)}>{row.label}</ChromeMenuItem>)}
            </ChromeMenu>
          </>}
          {canComment() && <TipButton square tip="Comment" aria-label="Comment" onClick={() => void commentOnSelection()}><MessageSquare className="size-4" /></TipButton>}
          {item?.code && <TipButton square tip="View code" aria-label="View code" onClick={() => setSource(true)}><Code className="size-4" /></TipButton>}
          <TipButton square tip="Refresh" aria-label="Refresh" onClick={() => void drawing.load()}><RefreshCw className="size-4" /></TipButton>
          {writable && <TipButton square tip="Delete widget" aria-label="Delete widget" onClick={remove}><Trash2 className="size-4" /></TipButton>}
        </div>
      </Card>
      {source && item?.code && <Dialog open title="View code" description={title} onOpenChange={setSource}><Source item={item} /></Dialog>}
      {edit && <EditLabel label={edit} refresh={() => void drawing.load()} close={() => setEdit(null)} writable={editing} />}
    </>
  );
}

export function VisualLayer(): ReactNode {
  const view = useEditor(hold => hold.view);
  const selection = useEditor(hold => hold.state?.selection);
  const selected = selection instanceof NodeSelection && selection.node.type.name === 'embed' ? selection : null;
  const { box, element } = useMediaBox(view, selected?.from ?? null);
  const drawing = element && views.get(element);
  if (!view || !selected || !box || !drawing) return null;
  return <Toolbar key={selected.node.attrs.bid} drawing={drawing} view={view} selected={selected} box={box} />;
}
