/**
 * Images in the Ask pane's box: the button that adds them, the row of what was added, and the state behind them.
 * Each one is kept by the daemon as soon as it is added (`artifacts.attach`), so sending only names it; the box holds
 * them while the pane is hidden, like its words. Only on this computer: a cloud host has nowhere to keep them for the
 * agent.
 */

import { ImageIcon, ImagePlus, LoaderCircle, X } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { ASK_ATTACHMENT_MAX, ASK_ATTACHMENT_TYPES } from '@openartifactsai/protocol';
import { IconButton, PictureViewer } from '@openartifactsai/ui';
import { api, errorText } from '../../lib/api.ts';
import { t } from '../../lib/i18n.ts';
import type { SentImages } from '../actions.ts';
import { useShell } from '../store.ts';
import { pickAskImages } from '../ask-images.ts';

/** An image in the box: being kept (`attachment` unset), or kept under the id a message names it by. */
export interface AskImage {
  key: number;
  name: string;
  /** The picture, for its thumbnail (this page's own copy). */
  url: string;
  attachment?: string;
}

let next = 0;

/** The box's images. `sent()` is what goes with a message now (none until each one is kept); `clear(ids)` drops those sent. */
export function useAskImages() {
  const [list, setList] = useState<AskImage[]>([]);
  const [problem, setProblem] = useState('');
  const live = useRef<AskImage[]>([]);
  const set = (images: AskImage[]): void => {
    live.current = images;
    setList(images);
  };
  useEffect(() => () => live.current.forEach((image) => URL.revokeObjectURL(image.url)), []);

  const drop = (keys: (image: AskImage) => boolean): void => {
    for (const image of live.current) if (keys(image)) URL.revokeObjectURL(image.url);
    set(live.current.filter((image) => !keys(image)));
  };

  const add = (files: File[]): void => {
    const id = useShell.getState().boot?.id;
    if (!id || !files.length) return;
    const { take, problem: said } = pickAskImages(files, live.current.length);
    setProblem(said ? t(said.key, said.vars) : '');
    const added = take.map((file) => ({ file, image: { key: ++next, name: file.name || 'image', url: URL.createObjectURL(file) } }));
    set([...live.current, ...added.map(({ image }) => image)]);
    for (const { file, image } of added) {
      api.attach(id, file, image.name).then(
        (kept) => {
          // Removed meanwhile: the daemon lets an image no message named go by itself.
          if (live.current.some((had) => had.key === image.key)) set(live.current.map((had) => (had.key === image.key ? { ...had, attachment: kept.attachment, name: kept.name } : had)));
        },
        (error: unknown) => {
          drop((had) => had.key === image.key);
          setProblem(t('askImageNotSaved', { name: image.name, error: errorText(error) }));
        },
      );
    }
  };

  return {
    list,
    problem,
    add,
    remove(key: number): void {
      setProblem('');
      drop((image) => image.key === key);
    },
    /** What goes with a message now; `undefined` without images. */
    sent(): SentImages | undefined {
      const kept = live.current.filter((image) => image.attachment);
      return kept.length ? { ids: kept.map((image) => image.attachment!), names: kept.map((image) => image.name) } : undefined;
    },
    /** The message went: the images it took leave the box (one added meanwhile stays). */
    clear(sent: SentImages | undefined): void {
      if (!sent) return;
      setProblem('');
      drop((image) => !!image.attachment && sent.ids.includes(image.attachment));
    },
  };
}

export type AskImages = ReturnType<typeof useAskImages>;

/** The button that adds images, and the file picker behind it. */
export function AddAskImages({ images, field }: { images: AskImages; field: RefObject<HTMLTextAreaElement | null> }) {
  const picker = useRef<HTMLInputElement>(null);
  const full = images.list.length >= ASK_ATTACHMENT_MAX;
  return (
    <>
      <IconButton
        data-testid="ask-add-images"
        label={full ? t('askImagesTooMany', { count: ASK_ATTACHMENT_MAX }) : t('askAddImages')}
        icon={<ImagePlus className="size-4" />}
        disabled={full}
        onClick={() => picker.current?.click()}
      />
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        accept={ASK_ATTACHMENT_TYPES.join(',')}
        data-testid="ask-images-input"
        onChange={(event) => {
          images.add([...(event.target.files ?? [])]);
          event.target.value = '';
          field.current?.focus();
        }}
      />
    </>
  );
}

/** An image in the box, small; one the browser cannot draw (its first bytes are an image's, the rest is not) shows an icon. */
function Thumbnail({ url }: { url: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <ImageIcon aria-hidden className="size-5 text-fg-muted" />;
  return <img src={url} alt="" className="size-full object-cover" onError={() => setBroken(true)} />;
}

/** The images added to the box, each with a way to look at it and to take it out. */
export function AskImageTray({ images }: { images: AskImages }) {
  const [viewing, setViewing] = useState<AskImage | null>(null);
  if (!images.list.length && !images.problem) return null;
  return (
    <div className="mb-2">
      {images.list.length ? (
        <ul data-testid="ask-images" aria-label={t('askImagesAdded', { count: images.list.length })} className="m-0 flex list-none flex-wrap gap-2 p-0">
          {images.list.map((image) => (
            <li key={image.key} className="group/image relative size-14 shrink-0">
              <button
                type="button"
                aria-label={t('askViewImage', { name: image.name })}
                title={image.name}
                onClick={() => setViewing(image)}
                className="grid size-full place-items-center overflow-hidden rounded-lg border border-line bg-surface-2 outline-none focus-visible:border-accent"
              >
                <Thumbnail url={image.url} />
              </button>
              {image.attachment ? null : (
                <span role="status" aria-label={t('askImageLoadingOne')} className="pointer-events-none absolute inset-0 grid place-items-center rounded-lg bg-surface/60">
                  <LoaderCircle aria-hidden className="size-4 animate-spin text-fg-muted motion-reduce:animate-none" />
                </span>
              )}
              <button
                type="button"
                aria-label={t('askRemoveImage', { name: image.name })}
                onClick={() => images.remove(image.key)}
                className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full border border-line bg-surface text-fg-muted shadow-sm outline-none hover:text-fg focus-visible:border-accent"
              >
                <X aria-hidden className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {images.problem ? (
        <p role="alert" className="mb-0 mt-1.5 text-xs text-danger">
          {images.problem}
        </p>
      ) : null}
      {viewing ? <PictureViewer src={viewing.url} alt={viewing.name} title={viewing.name} loadingLabel={t('loading')} onClose={() => setViewing(null)} /> : null}
    </div>
  );
}
