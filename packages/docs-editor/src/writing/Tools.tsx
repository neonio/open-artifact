import { ChromeButton, ChromeMenu, ChromeMenuItem, ChromeMenuLabel, ChromeMenuSeparator, ChromeSubmenu } from '@openartifactsai/editor-kit/react';
import { BookOpenCheck, Sparkles } from 'lucide-react';
import { TextSelection } from 'prosemirror-state';
import { type ReactNode } from 'react';
import { PHONE_QUERY, useMedia } from '../app/media.ts';
import { maybeSession } from '../app/session.ts';
import { useDocs } from '../app/store.ts';
import { useEditor } from '../editor/format.ts';
import type { MenuHold } from '../selbar/FormatControls.tsx';
import { useSuggestMode } from '../suggest/mode.ts';
import { LABELS, type Tool } from './requests.ts';
import { openWork } from './store.ts';

function item(tool: Tool, reason?: string): ReactNode {
  return (
    <ChromeMenuItem key={tool} disabled={!!reason} reason={reason} onSelect={() => openWork(tool)}>
      {LABELS[tool]}
    </ChromeMenuItem>
  );
}

function SelectionItems(): ReactNode {
  return (
    <>
      {item('clear')}
      {item('spell')}
      {item('short')}
      {item('versions')}
      {item('steel')}
      <ChromeMenuSeparator />
      {item('change')}
    </>
  );
}

/** Phones have no foot toolbar, so keep the writing commands beside the selection there. */
export function PhoneWritingMenu({ hold }: { hold: MenuHold }): ReactNode {
  const phone = useMedia(PHONE_QUERY);
  const suggesting = useSuggestMode(state => state.suggesting);
  if (!phone || !maybeSession()?.sample || suggesting) return null;
  const label = 'Ask Agent about the selection';
  return (
    <ChromeMenu
      side={hold.side}
      tip={{ label }}
      onOpenChange={open => hold.onMenu('writing', open)}
      trigger={
        <ChromeButton square aria-label={label}>
          <Sparkles className="size-4 text-chrome-accent" />
        </ChromeButton>
      }
    >
      <SelectionItems />
    </ChromeMenu>
  );
}

export function ReviewSubmenu(): ReactNode {
  const ready = useEditor(state => !!state.view);
  const selection = useEditor(state => state.state?.selection);
  const writable = useDocs(state => state.writable);
  const suggesting = useSuggestMode(state => state.suggesting);
  if (!ready || !maybeSession()?.sample) return null;
  const passage = writable && !suggesting && selection instanceof TextSelection && !selection.empty &&
    !selection.$from.parent.type.spec.code && !selection.$to.parent.type.spec.code;
  return (
    <ChromeSubmenu label="Review" icon={<BookOpenCheck className="size-4" strokeWidth={1.5} />}>
      {passage && (
        <>
          <ChromeMenuLabel>Selection</ChromeMenuLabel>
          <SelectionItems />
          <ChromeMenuSeparator />
        </>
      )}
      <ChromeMenuLabel>This tab</ChromeMenuLabel>
      {item('review')}
      {item('facts')}
      {item('second')}
      {item('summary')}
      <ChromeMenuSeparator />
      {item('catchUp')}
      {item('turn')}
      <ChromeMenuSeparator />
      {item('continue', suggesting ? 'Switch to Editing to continue writing' : writable && selection?.empty ? undefined : 'Put the cursor in an editable paragraph')}
    </ChromeSubmenu>
  );
}
