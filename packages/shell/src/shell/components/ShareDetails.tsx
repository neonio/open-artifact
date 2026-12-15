/**
 * The Share panel's details card (the artifact's thumbnail and title, with Edit details) and Edit details itself: the
 * title, and the thumbnail made from a picture of the current view or from an image uploaded, dropped or pasted (moved
 * in its frame by dragging or with the arrow keys), or the captured one again with Use original.
 */

import { ArrowLeft, Camera, Image as ImageIcon, LoaderCircle, Pencil, RotateCcw, Upload, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button, IconButton, TextInput, cn, errorToast, toast } from '@openartifactsai/ui';
import { api } from '../../lib/api.ts';
import { mayEdit } from '../../lib/cloud.ts';
import { t } from '../../lib/i18n.ts';
import {
  CENTER,
  PICTURE_TYPES,
  arrowMove,
  canReposition,
  moveFocus,
  pictureOf,
  placementStyle,
  refusedFile,
  sameFocus,
  spare,
  type Focus,
  type Size,
} from '../../lib/thumbnail-picture.ts';
import { saveDetails } from '../actions.ts';
import { frameSize } from '../bridge.ts';
import { detailsRights, hostViewPicture, useDetailsHost, type DetailsRights, type DetailsShown } from '../details-host.ts';
import { useCloud, useRole, useTitle } from '../hooks.ts';
import { actionOf, pageAddress } from '../model.ts';
import { useBoot, useShell, type ShareDetails } from '../store.ts';

/** The longest title the Library keeps. */
const TITLE_MAX = 200;

/** What the person may change in Edit details ({@link detailsRights}), or `null` when they may not change the details at all. */
export function useDetailsRights(): DetailsRights | null {
  const boot = useBoot();
  const role = useRole();
  const cloud = !!useCloud();
  const docRenames = useShell((state) => !!actionOf(state.report, 'rename_doc'));
  const host = useDetailsHost((state) => state.host);
  return detailsRights({ typeServer: !!boot.typeServer, mayEdit: mayEdit(role), cloud, docs: boot.type === 'docs', docRenames, host });
}

/** The thumbnail shown now, and whether it was picked: the Library's, or on a type server's own Shell the page's. */
function useThumbnail(): DetailsShown {
  const hosted = !!useBoot().typeServer;
  const thumbnail = useShell((state) => state.artifact?.thumbnail ?? null);
  const picked = useShell((state) => !!state.artifact?.thumbnailPicked);
  const hostThumbnail = useDetailsHost((state) => state.thumbnail);
  const hostPicked = useDetailsHost((state) => state.thumbnailPicked);
  return hosted ? { thumbnail: hostThumbnail, thumbnailPicked: hostPicked } : { thumbnail, thumbnailPicked: picked };
}

/** A thumbnail's box, in the thumbnail's shape: the picture, a note in its place, or an image sign. */
function PictureBox({ src, note, dim, busy, over, className, children }: { src: string | null; note?: string; dim?: boolean; busy?: boolean; over?: boolean; className?: string; children?: ReactNode }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return (
    <span className={cn('relative block aspect-[1200/630] shrink-0 overflow-hidden bg-surface-2 text-fg-muted', className)}>
      {children ??
        (src && !failed ? (
          <img src={src} alt="" draggable={false} onError={() => setFailed(true)} className={cn('absolute inset-0 size-full object-cover', dim && 'opacity-40')} />
        ) : note ? (
          <span className="absolute inset-0 flex items-center justify-center px-4 text-center text-xs">{note}</span>
        ) : (
          <span className="absolute inset-0 grid place-items-center">
            <ImageIcon className="size-5" />
          </span>
        ))}
      {busy ? (
        <span className="pointer-events-none absolute inset-0 grid place-items-center text-fg">
          <LoaderCircle className="size-5 animate-spin" />
        </span>
      ) : null}
      <span aria-hidden className={cn('pointer-events-none absolute inset-0 rounded-[inherit] border', over ? 'border-2 border-accent' : 'border-line')} />
    </span>
  );
}

/** The details card at the top of the Share panel. `focusEdit`: Edit details just closed, so its button takes the focus. */
export function DetailsCard({ saved, focusEdit }: { saved: boolean; focusEdit: boolean }) {
  const title = useTitle();
  const { thumbnail } = useThumbnail();
  const edit = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusEdit) edit.current?.focus({ preventScroll: true });
  }, [focusEdit]);
  return (
    <>
      <div data-details-card="" className="mt-3 flex items-center gap-3 rounded-xl border border-line p-2">
        <PictureBox src={thumbnail} className="w-[120px] rounded-md" />
        <span dir="auto" className="min-w-0 flex-1 truncate text-[13px] font-medium">
          {title}
        </span>
        <IconButton ref={edit} data-details-edit="" label={t('detailsEdit')} icon={<Pencil className="size-4" />} className="self-start" onClick={() => useShell.getState().openDetails('all')} />
      </div>
      <span role="status" aria-live="polite" className="sr-only">
        {saved ? t('detailsSaved') : ''}
      </span>
    </>
  );
}

/** An image the person gave, moved in the thumbnail's frame by dragging it or with the arrow keys. */
function Reposition({ source, focus, disabled, dim, onFocus }: { source: Blob; focus: Focus; disabled: boolean; dim: boolean; onFocus(next: Focus): void }) {
  const how = useId();
  const [address, setAddress] = useState<string | null>(null);
  const [size, setSize] = useState<Size | null>(null);
  const [moving, setMoving] = useState<Focus | null>(null);
  const drag = useRef<{ pointer: number; x: number; y: number; width: number; height: number; from: Focus; to: Focus } | null>(null);
  useEffect(() => {
    const url = URL.createObjectURL(source);
    setAddress(url);
    setSize(null);
    return () => URL.revokeObjectURL(url);
  }, [source]);
  const shown = moving ?? focus;
  const end = (pointer: number, keep: boolean): void => {
    const at = drag.current;
    if (at?.pointer !== pointer) return;
    drag.current = null;
    setMoving(null);
    if (keep && !sameFocus(at.to, at.from)) onFocus(at.to);
  };
  return (
    <>
      {address ? (
        <img
          src={address}
          alt=""
          dir="ltr"
          draggable={false}
          onLoad={(event) => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
          className={cn('pointer-events-none absolute max-w-none', size ? 'bg-white' : 'inset-0 size-full object-cover', dim && 'opacity-40')}
          style={size ? placementStyle(size, shown) : undefined}
        />
      ) : null}
      {size && canReposition(size) ? (
        <button
          type="button"
          data-thumbnail-crop=""
          aria-label={t('detailsCrop')}
          aria-describedby={how}
          aria-disabled={disabled || undefined}
          className={cn(
            'absolute inset-0 select-none rounded-[inherit] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent',
            spare(size).x > 0 ? 'touch-pan-y' : 'touch-pan-x',
            !disabled && (moving ? 'cursor-grabbing' : 'cursor-grab'),
          )}
          onPointerDown={(event) => {
            const held = drag.current?.pointer;
            if (disabled || event.button !== 0 || (held !== undefined && held !== event.pointerId)) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            event.currentTarget.focus({ preventScroll: true });
            const box = event.currentTarget.getBoundingClientRect();
            drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, width: box.width, height: box.height, from: focus, to: focus };
            setMoving(focus);
          }}
          onPointerMove={(event) => {
            const at = drag.current;
            if (at?.pointer !== event.pointerId) return;
            if (!(event.buttons & 1)) return end(event.pointerId, true);
            at.to = moveFocus(at.from, size, (event.clientX - at.x) / at.width, (event.clientY - at.y) / at.height);
            setMoving(at.to);
          }}
          onPointerUp={(event) => end(event.pointerId, true)}
          onPointerCancel={(event) => end(event.pointerId, false)}
          onLostPointerCapture={(event) => end(event.pointerId, true)}
          onKeyDown={(event) => {
            const step = arrowMove(event.key, event.shiftKey);
            if (!step || event.ctrlKey || event.metaKey || event.altKey) return;
            const next = moveFocus(focus, size, step[0], step[1]);
            if (disabled || drag.current || sameFocus(next, focus)) return;
            event.preventDefault();
            onFocus(next);
          }}
        >
          <span id={how} hidden>
            {t('detailsCropHow')}
          </span>
        </button>
      ) : null}
    </>
  );
}

/** A new thumbnail not saved yet: the picture (`''`: the captured one again), and the image it is cut from, if given. */
interface Staged {
  picture: string;
  source?: Blob;
  focus?: Focus;
}

/** The view's size for a picture of it: the page frame's, within what the Library takes. */
function viewSize(): Size | null {
  const size = frameSize();
  if (!size || size.width <= 0 || size.height <= 0) return null;
  const within = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, Math.round(value)));
  return { width: within(size.width, 320, 3840), height: within(size.height, 240, 2160) };
}

/**
 * Edit details, in place of the panel's tabs. `only` `'thumbnail'` (the title menu's Edit thumbnail) shows the
 * thumbnail alone and no way back. `onDone` is told whether something was saved.
 */
export function DetailsEditor({ only, rights, onClose, onDone }: { only: ShareDetails; rights: DetailsRights; onClose(): void; onDone(saved: boolean): void }) {
  const boot = useBoot();
  const current = useTitle();
  const { thumbnail, thumbnailPicked: picked } = useThumbnail();
  // Follow a rename in another window until this person starts typing. A thumbnail alone leaves the title alone.
  const [draft, setTitle] = useState<string>();
  const title = draft ?? current;
  const [staged, setStaged] = useState<Staged | undefined>();
  const [busy, setBusy] = useState<'view' | 'file' | undefined>();
  const [saving, setSaving] = useState(false);
  const [over, setOver] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const group = useRef<HTMLDivElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  const ids = { title: useId(), noTitle: useId(), thumbnail: useId(), paste: useId() };
  const showsTitle = only === 'all' && rights.title;
  const showsThumbnail = rights.thumbnail;
  const locked = saving || busy !== undefined;
  const empty = title.trim() === '';
  const canView = rights.view && !!boot.page && viewSize() !== null;

  useEffect(() => {
    mounted.current = true;
    const field = titleField.current;
    if (field) {
      field.focus({ preventScroll: true });
      field.select();
    } else group.current?.focus({ preventScroll: true });
    return () => {
      mounted.current = false;
    };
  }, []);

  /** Makes the staged picture from the page's current view or from an image. */
  const make = async (from: Blob | 'view'): Promise<void> => {
    setBusy(from === 'view' ? 'view' : 'file');
    let picture: string | undefined;
    if (from === 'view') {
      const size = viewSize();
      const hash = new URL(pageAddress(boot, location.href) ?? location.href).hash;
      try {
        if (size) {
          const request = { ...size, ...(hash ? { hash } : {}) };
          picture = await pictureOf(await (boot.typeServer ? hostViewPicture(request) : api.thumbnailView({ id: boot.id, ...request })));
        }
      } catch {
        picture = undefined;
      }
    } else picture = await pictureOf(from);
    if (!mounted.current) return;
    setBusy(undefined);
    if (picture === undefined) {
      errorToast(t(from === 'view' ? 'detailsNoViewUpload' : 'detailsUnreadable'));
      return;
    }
    setStaged(from === 'view' ? { picture } : { picture, source: from, focus: CENTER });
  };

  /** An image file given: taken when it is a PNG or JPEG under the size limit. */
  const take = (file: File | undefined): void => {
    if (!file || locked || !showsThumbnail) return;
    const refused = refusedFile(file);
    if (refused) {
      errorToast(t(refused === 'wrongType' ? 'detailsWrongType' : 'detailsTooLarge'));
      return;
    }
    void make(file);
  };
  const taking = useRef(take);
  taking.current = take;

  // A pasted image is the thumbnail while Edit details is open, unless the paste goes into a text field.
  useEffect(() => {
    if (!showsThumbnail) return;
    const onPaste = (event: ClipboardEvent): void => {
      const data = event.clipboardData;
      const file = data?.files[0];
      const active = document.activeElement ?? document.body;
      const here = active === document.body || !!form.current?.closest('[data-share-pop]')?.contains(active);
      if (!data || !file || !here) return;
      if ((data.types.includes('text/plain') || !PICTURE_TYPES.includes(file.type)) && active.matches('input, textarea')) return;
      event.preventDefault();
      event.stopPropagation();
      group.current?.scrollIntoView({ block: 'nearest' });
      if (active.matches('button')) group.current?.focus({ preventScroll: true });
      taking.current(file);
    };
    document.addEventListener('paste', onPaste, true);
    return () => document.removeEventListener('paste', onPaste, true);
  }, [showsThumbnail]);

  const save = async (): Promise<void> => {
    const words = showsTitle ? draft?.trim() : undefined;
    let picture = staged?.picture;
    if (staged?.source && staged.focus && !sameFocus(staged.focus, CENTER)) {
      setSaving(true);
      picture = (await pictureOf(staged.source, staged.focus)) ?? staged.picture;
    }
    if (words === undefined && picture === undefined) return onDone(false);
    setSaving(true);
    const ok = await saveDetails({ ...(words !== undefined ? { title: words } : {}), ...(picture !== undefined ? { picture, uploaded: !!staged?.source } : {}) });
    if (!mounted.current) return;
    setSaving(false);
    if (!ok) return;
    if (only === 'thumbnail') toast.add({ title: t('detailsSaved') });
    onDone(true);
  };

  const original =
    showsThumbnail && (staged ? staged.picture !== '' : picked) ? (
      <Button
        variant="ghost"
        size="sm"
        icon={<RotateCcw className="size-3.5" />}
        className={cn('gap-1.5', only === 'all' ? '-mr-2 ml-auto' : '-ml-2 mr-auto')}
        disabled={locked}
        onClick={() => {
          group.current?.focus({ preventScroll: true });
          setStaged(picked ? { picture: '' } : undefined);
        }}
      >
        {t('detailsOriginal')}
      </Button>
    ) : null;

  return (
    <form
      ref={form}
      data-details-form=""
      className="contents"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (showsTitle && empty) titleField.current?.focus();
        else if (!locked) void save();
      }}
    >
      <div className="mb-1.5 flex items-center gap-1">
        {only === 'all' ? <IconButton label={t('detailsBack')} icon={<ArrowLeft className="size-[18px]" />} size="lg" className="-ml-2" disabled={saving} onClick={() => onDone(false)} /> : null}
        <h2 className="m-0 min-w-0 flex-1 truncate text-[17px] font-semibold tracking-[-0.01em]">{t(only === 'all' ? 'detailsEdit' : 'detailsEditThumbnail')}</h2>
        <IconButton label={t('close')} icon={<X className="size-[18px]" />} size="lg" noTooltip onClick={onClose} />
      </div>
      <div
        data-details-scroller=""
        onDragOver={(event) => {
          if (!showsThumbnail || !event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={(event) => {
          // Moving onto the title, a field or a button is not leaving the form.
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
        }}
        onDrop={(event) => {
          const file = event.dataTransfer.files[0];
          if (file) event.preventDefault();
          setOver(false);
          take(file);
        }}
      >
        {showsTitle ? (
          <>
            <label htmlFor={ids.title} className="mb-1.5 mt-3 block text-[13px] font-medium">
              {t('title')}
            </label>
            <TextInput
              ref={titleField}
              id={ids.title}
              data-details-title=""
              value={title}
              maxLength={TITLE_MAX}
              readOnly={saving}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={empty || undefined}
              aria-describedby={empty ? ids.noTitle : undefined}
              className={cn('h-9 w-full text-[13px]', empty && 'border-danger')}
              onChange={(event) => setTitle(event.target.value)}
            />
            {empty ? (
              <div id={ids.noTitle} className="mt-1.5 text-xs text-danger">
                {t('detailsNoTitle')}
              </div>
            ) : null}
          </>
        ) : null}
        {showsThumbnail ? (
          <div
            ref={group}
            data-thumbnail=""
            role="group"
            tabIndex={-1}
            aria-labelledby={ids.thumbnail}
            aria-describedby={ids.paste}
            className={cn('flex flex-col gap-2 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-accent', showsTitle ? 'mt-4' : 'mt-2')}
          >
            <span className="flex min-h-8 flex-wrap items-center justify-between gap-x-2">
              <span id={ids.thumbnail} className="text-[13px] font-medium">
                {t('detailsThumbnail')}
              </span>
              {only === 'all' ? original : null}
            </span>
            <PictureBox
              src={staged ? staged.picture || null : thumbnail}
              note={staged?.picture === '' ? t('detailsOriginalLater') : undefined}
              dim={busy !== undefined}
              busy={busy !== undefined}
              over={over && !locked}
              className="w-full rounded-[10px]"
            >
              {staged?.source ? (
                <Reposition
                  source={staged.source}
                  focus={staged.focus ?? CENTER}
                  disabled={locked}
                  dim={busy !== undefined}
                  onFocus={(focus) => setStaged((now) => (now?.source ? { ...now, focus } : now))}
                />
              ) : undefined}
            </PictureBox>
            <span className="flex flex-wrap gap-2">
              {canView ? (
                <Button
                  data-details-view=""
                  className="flex-1 gap-1.5"
                  icon={busy === 'view' ? <LoaderCircle className="size-4 animate-spin" /> : <Camera className="size-4" />}
                  aria-label={busy === 'view' ? t('detailsLoading') : undefined}
                  aria-busy={busy === 'view' || undefined}
                  disabled={saving || busy === 'file'}
                  onClick={() => {
                    if (!locked) void make('view');
                  }}
                >
                  {t('detailsCurrentView')}
                </Button>
              ) : null}
              <Button
                data-details-upload=""
                className="flex-1 gap-1.5"
                icon={busy === 'file' ? <LoaderCircle className="size-4 animate-spin" /> : <Upload className="size-4" />}
                aria-label={busy === 'file' ? t('detailsLoading') : undefined}
                aria-busy={busy === 'file' || undefined}
                disabled={saving || busy === 'view'}
                onClick={() => {
                  if (!locked) files.current?.click();
                }}
              >
                {t('detailsUpload')}
              </Button>
            </span>
            <p id={ids.paste} className="m-0 text-xs text-fg-muted">
              {t('detailsCanPaste')}
            </p>
            <input
              ref={files}
              type="file"
              accept={PICTURE_TYPES.join(',')}
              disabled={locked}
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                take(file);
              }}
            />
            <span role="status" aria-live="polite" className="sr-only">
              {!locked && staged ? t('detailsStaged') : ''}
            </span>
          </div>
        ) : null}
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
        {only === 'thumbnail' ? original : null}
        <Button disabled={saving} onClick={() => onDone(false)}>
          {t('cancel')}
        </Button>
        <Button data-details-save="" type="submit" variant="primary" aria-busy={saving || undefined} disabled={busy !== undefined}>
          {saving ? t('saving') : t('save')}
        </Button>
      </div>
    </form>
  );
}
