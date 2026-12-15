import type { Node as PMNode } from 'prosemirror-model';
import { create } from 'zustand';
import { maybeSession } from '../app/session.ts';
import { getDocs } from '../app/store.ts';
import { useEditor } from '../editor/format.ts';
import { useSuggestMode } from '../suggest/mode.ts';
import { passageOf, type Passage } from './passage.ts';
import { WRITING, type Tool } from './requests.ts';

export interface Work {
  id: number;
  tab: string;
  doc: PMNode;
  tool: Tool;
  passage: Passage | null;
}

export const useWork = create<{ current: Work | null }>(() => ({ current: null }));
let serial = 0;

export function openWork(tool: Tool): void {
  const { tab, view } = useEditor.getState();
  if (!tab || !view || getDocs().activeTab !== tab || !maybeSession()?.sample) return;
  const edit = tool in WRITING;
  if (edit && (!view.editable || !getDocs().writable || useSuggestMode.getState().suggesting)) return;
  const passage = edit ? passageOf(view.state, tool === 'continue') : null;
  useWork.setState({ current: { id: ++serial, tab, tool, passage, doc: view.state.doc } });
}

export function closeWork(focus = true): void {
  useWork.setState({ current: null });
  if (focus) useEditor.getState().view?.focus();
}
