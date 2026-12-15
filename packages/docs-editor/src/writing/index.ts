import { fillSlot } from '../app/slots.ts';
import { addEditorExtension } from '../editor/DocEditor.tsx';
import { useEditor } from '../editor/format.ts';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { Plugin } from 'prosemirror-state';
import { rememberTab } from './Activity.tsx';
import { WritingPanel } from './Panel.tsx';
import { ReviewSubmenu } from './Tools.tsx';
import { closeWork, openWork } from './store.ts';
import { maybeSession } from '../app/session.ts';
import { suggestingNow } from '../suggest/mode.ts';

fillSlot('more', 'review', ReviewSubmenu, 94);
fillSlot('rail', 'writing', WritingPanel, 5);
let leave: (() => void) | undefined;
useEditor.subscribe(({ tab }, before) => {
  if (tab === before.tab) return;
  closeWork(false);
  leave?.();
  leave = tab ? rememberTab(tab) : undefined;
});

addEditorExtension({
  plugins: () => [
    new Plugin({
      props: {
        handleKeyDown(view, event) {
          if (
            event.key !== ' ' ||
            event.ctrlKey ||
            event.altKey ||
            event.metaKey ||
            event.shiftKey ||
            isComposingKey(event) ||
            view.composing ||
            !view.editable ||
            !maybeSession()?.sample ||
            suggestingNow()
          )
            return false;
          const { empty, $from } = view.state.selection;
          if (!empty || $from.parent.type.name !== 'paragraph' || $from.parent.content.size || $from.parent.attrs.heading || $from.parent.attrs.suggestId)
            return false;
          if (!event.repeat) openWork('continue');
          return true;
        },
      },
    }),
  ],
});
