import { uiText } from '../i18n/labels.ts';
import type { ReactElement } from 'react';
import { create } from 'zustand';
import { BookOpen, Ellipsis, FileText, Link, Palette, Plus, Minus, SquareArrowOutUpRight } from 'lucide-react';
import { Menu, MenuItem, toast } from '@openartifactsai/ui';
import {
  CONTEXT_KINDS,
  SOURCE_LIST_PATH,
  SOURCE_SELECTION_PATH,
  contextItemRequest,
  contextItems,
  type ContextItem,
} from '@openartifactsai/motion-core';
import { sendAgentRequest } from '../agent/send.ts';
import { filmSaveState, filmSource, storedFilmDocuments, whenFilmWritten, writeStoredFilmDocuments } from '../host/live-film.ts';
import { session } from '../host/session.ts';
import { useWorking } from '../stores/working.ts';

const icons = { system: Palette, file: FileText, work: BookOpen, link: Link };
const useContextList = create<{ items: ContextItem[] }>()(() => ({ items: [] }));

export function installContextList(): () => void {
  const { viewer, inline } = session();
  const publish = viewer.role === 'owner' && !inline;
  let previous: unknown;
  let writing = false;
  let stopped = false;
  let tries = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const update = (): void => {
    const docs = storedFilmDocuments();
    const list = docs.get(SOURCE_LIST_PATH);
    if (previous !== list) {
      previous = list;
      useContextList.setState({ items: contextItems(list) });
    }
    if (!publish || writing || stopped || !filmSaveState().live || docs.has(SOURCE_SELECTION_PATH)) return;
    writing = true;
    const wrote = writeStoredFilmDocuments(new Map([[SOURCE_SELECTION_PATH, { v: 1 }]]));
    const result = wrote ? whenFilmWritten([SOURCE_SELECTION_PATH]) : Promise.resolve('refused');
    void result.then((status) => {
      if (stopped || status === 'saved') return;
      const delay = [2, 8, 30][tries++];
      if (delay)
        retry = setTimeout(() => {
          writing = false;
          update();
        }, delay * 1000);
    });
  };
  const off = filmSource.subscribe(update);
  const onSync = useWorking.subscribe(update);
  update();
  return () => {
    stopped = true;
    clearTimeout(retry);
    off();
    onSync();
    useContextList.setState({ items: [] });
  };
}

function askAboutItem(item: ContextItem, more: boolean): void {
  const list = useContextList.getState().items;
  const current = list.find((entry) => (item.id ? item.id === entry.id : item.number === entry.number));
  if (current?.title !== item.title || item.kind !== current.kind || item.url !== current.url) {
    toast.add({ title: uiText('{0} is off the list', item.title) });
    return;
  }
  void sendAgentRequest(contextItemRequest(current, more));
}

export function ContextList(): ReactElement | null {
  const items = useContextList((s) => s.items);
  const canAsk = useWorking((s) => s.canAsk || !s.readOnlyReason);
  if (items.length === 0 || !['owner', 'editor'].includes(session().viewer.role)) return null;
  return (
    <div data-motion-sources="" className="px-3 py-2">
      <h3 className="py-1.5 text-xs font-semibold">{uiText('Context')}</h3>
      <ul className="flex flex-col gap-2">
        {items.map((item) => {
          const Icon = icons[item.kind];
          const kind = CONTEXT_KINDS[item.kind];
          const host = item.url && new URL(item.url).hostname.replace(/^www\./, '');
          return (
            <li key={item.number} className="flex min-w-0 gap-2 text-xs">
              <Icon className="mt-0.5 size-4 shrink-0 text-chrome-muted" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                {item.url ? (
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={uiText('{0} ({1}, {2}), opens in a new tab', item.title, kind, host ?? item.url)}
                    className="inline-flex max-w-full items-center gap-1 rounded-sm hover:underline"
                  >
                    <span className="truncate">{item.title}</span>
                    <SquareArrowOutUpRight className="size-3 shrink-0" />
                  </a>
                ) : (
                  <span className="block truncate" title={kind + ' \u00b7 ' + item.title}>
                    {item.title}
                  </span>
                )}
                <div className="mt-0.5 break-words text-chrome-muted">{item.for ?? host ?? kind}</div>
              </div>
              {canAsk && item.id ? (
                <Menu
                  align="end"
                  trigger={
                    <button
                      type="button"
                      className="flex size-6 items-center justify-center rounded-md hover:bg-chrome-hover"
                      aria-label={uiText('More for {0}', item.title)}
                    >
                      <Ellipsis className="size-4" />
                    </button>
                  }
                >
                  <MenuItem icon={<Plus className="size-4" />} onSelect={() => askAboutItem(item, true)}>
                    {uiText('Use more')}
                  </MenuItem>
                  <MenuItem icon={<Minus className="size-4" />} onSelect={() => askAboutItem(item, false)}>
                    {uiText('Stop using')}
                  </MenuItem>
                </Menu>
              ) : null}
            </li>
          );
        })}
      </ul>
      <h3 className="mt-4 border-t border-chrome-line pt-3 text-xs font-semibold">{uiText('Uploads')}</h3>
    </div>
  );
}
