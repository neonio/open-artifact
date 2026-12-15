/**
 * Speaker notes of a slide: plain text (≤ 4,000 characters), edited under
 * the slide on stage and in the presenter views. Notes are never shown on
 * the slide; everyone who can open the deck can read them. Typing coalesces
 * into one undo step per pause, like other text edits.
 */

import { uiText } from '../i18n/locale.ts';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { LIMITS, setNotes } from '@openartifactsai/slides-core';
import { isComposingKey, toast } from '@openartifactsai/ui';
import { slideTitle } from '@openartifactsai/slides-core';
import { notesCutWords, notesFieldName } from '../lib/notes-size.ts';
import { useDeck } from '../state/deck.ts';
import { changeSlide, editableEntry } from '../services/commands.ts';
import { useFind } from '../services/find.ts';

/** Mirrors the wrapping of the auto-growing field while the search input has focus. */
function NoteHighlights({ id, text, className }: { id: string; text: string; className?: string }): ReactNode {
  const matches = useFind((s) => s.matches);
  const active = useFind((s) => s.matches[s.index]);
  const current = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  const hits = matches.filter((match) => match.slideId === id && !match.path.length);
  if (!hits.length) return null;
  const parts: ReactNode[] = [];
  let last = 0;
  for (const hit of hits) {
    parts.push(text.slice(last, hit.start));
    parts.push(
      <mark key={hit.start} ref={hit === active ? current : null} style={{ color: 'transparent', background: hit === active ? 'rgb(249 115 22 / .56)' : 'rgb(250 204 21 / .4)' }}>
        {text.slice(hit.start, hit.end)}
      </mark>,
    );
    last = hit.end;
  }
  return (
    <div aria-hidden="true" className={className} style={{ position: 'absolute', inset: 0, color: 'transparent', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', pointerEvents: 'none' }}>
      {parts}{text.slice(last)}
    </div>
  );
}

/** Props of {@link NotesEditor}. */
export interface NotesEditorProps {
  slideId: string;
  className?: string;
  autoFocus?: boolean;
  /** Grow with the text instead of filling the parent's height. */
  autoGrow?: boolean;
  /** The field's name; by default "Speaker notes for slide n: title". */
  label?: string;
}

/** The notes editor of one slide. */
export function NotesEditor({ slideId, className, autoFocus, autoGrow = false, label }: NotesEditorProps): ReactNode {
  const notes = useDeck((s) => s.slides[slideId]?.slide.notes ?? '');
  const name = useDeck((s) => {
    const slide = s.slides[slideId]?.slide;
    return label ?? notesFieldName(s.index.order.indexOf(slideId), slide ? slideTitle(slide) : undefined);
  });
  // Said once per toast: a held key past the limit does not stack them.
  const told = useRef(false);
  const editable = useDeck((s) => !s.readOnly) && editableEntry(slideId) !== null;
  // A local draft keeps the caret steady while saves and remote merges land.
  const [draft, setDraft] = useState(notes);
  const composing = useRef(false);
  const ended = useRef(-Infinity);
  const session = useRef(0);
  function save(typed: string): void {
    let text = typed.slice(0, LIMITS.notes);
    if (typed.length > text.length) {
      if (/[\ud800-\udbff]$/.test(text)) text = text.slice(0, -1);
      if (!told.current) {
        told.current = true;
        toast.add({ title: notesCutWords(LIMITS.notes), onClose: () => void (told.current = false) });
      }
    }
    setDraft(text);
    changeSlide(slideId, uiText('Edit notes'), (slide) => (slide.notes === text ? null : setNotes(slide, text)), { coalesce: `notes:${slideId}:${session.current}` });
  }
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!composing.current) setDraft(notes);
  }, [notes]);

  // Auto-grow: the height follows the text (and the width it wraps at).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!autoGrow || !el) return;
    const fit = (): void => {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [autoGrow, draft]);

  const input = (
    <textarea
      ref={ref}
      data-speaker-notes=""
      rows={autoGrow ? 1 : undefined}
      aria-label={name}
      autoFocus={autoFocus}
      readOnly={!editable}
      value={draft}
      placeholder={editable ? uiText('Speaker notes. Never shown on the slide.') : uiText('No speaker notes on this slide.')}
      className={className ?? 'h-full w-full resize-none bg-transparent px-4 py-2 text-[13px] leading-relaxed text-fg outline-none placeholder:text-fg-subtle'}
      onFocus={() => {
        session.current = performance.now();
      }}
      onBlur={(event) => {
        if (composing.current) save(event.currentTarget.value);
        composing.current = false;
        setDraft(useDeck.getState().slides[slideId]?.slide.notes ?? '');
      }}
      onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={(event) => {
        if (!composing.current) return;
        composing.current = false;
        ended.current = performance.now();
        save(event.currentTarget.value);
      }}
      onChange={(event) => {
        if (composing.current || (event.nativeEvent as InputEvent).isComposing) setDraft(event.target.value);
        else save(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        if (composing.current || isComposingKey(event.nativeEvent) || performance.now() - ended.current < 50) return;
        event.preventDefault();
        event.currentTarget.blur();
      }}
    />
  );
  if (!autoGrow) return input;
  return (
    <div className="relative">
      <NoteHighlights id={slideId} text={draft} className={className} />
      {input}
    </div>
  );
}
