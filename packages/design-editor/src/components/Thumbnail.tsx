/** The library asks its own window for a clean view of the chosen artboard. */
import { useEffect, useState } from 'react';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { BoardFrame } from './BoardFrame.tsx';

export function useThumbnail() {
  const path = useDocument(s => s.canvas.cover);
  const [requested, request] = useState(false);
  useEffect(() => {
    if (!path) return;
    const show = () => request(true);
    document.addEventListener('showthumbnailframe', show, true);
    return () => document.removeEventListener('showthumbnailframe', show, true);
  }, [path]);
  return { path, requested };
}

export function Thumbnail({ path }: { path: string }) {
  const entry = useDocument(s => s.canvas.boards[path]);
  const ready = useView(s => s.frames[path]?.booted);
  if (!entry) return null;
  const scale = Math.min(innerWidth / entry.w, innerHeight / entry.h);
  return (
    <div data-design-cover={ready ? 'ready' : 'loading'} style={{ width: entry.w, height: entry.h, transformOrigin: '0 0', transform: `scale(${scale})` }}>
      <BoardFrame path={path} width={entry.w} height={entry.h} mode="static" interactive={false} />
    </div>
  );
}
