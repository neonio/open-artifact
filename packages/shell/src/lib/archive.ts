/** Small folder exports stay cancellable until the ZIP has arrived. Large
 * folders and hosts without size information use the browser's download
 * manager, which streams directly to disk. */
export const ARCHIVE_BUFFER = 32 * 1024 * 1024;

export interface ArchiveSummary {
  files: number;
  bound: number;
  omitted: number;
}

export function archiveSummary(headers: Headers): ArchiveSummary | null {
  const match = /^(\d{1,5}),(\d{1,10}),(\d{1,10})$/.exec(headers.get('X-Open-Artifacts-Zip') ?? '');
  if (!match) return null;
  const files = Number(match[1]);
  const bound = Number(match[2]);
  if (files > 65535 || bound < 22 || bound > 0xffffffff) return null;
  return { files, bound, omitted: Number(match[3]) };
}

/** A server may supply a name, never a path or a different file type. */
export function archiveName(name: string): string {
  const clean = name.replace(/[\\/:*?"<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '_').trim();
  return /^.+\.zip$/i.test(clean) && !clean.startsWith('.') ? clean : 'folder.zip';
}

/** A file may have vanished after the listing was made. The local archive
 * writer always ends with the fixed size ZIP end record, without a comment. */
export async function readArchive(response: Response, progress: (received: number) => void): Promise<{ blob: Blob; files: number } | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: BlobPart[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > ARCHIVE_BUFFER) {
        await reader.cancel();
        return null;
      }
      chunks.push(new Uint8Array(value));
      progress(total);
    }
  } finally {
    reader.releaseLock();
  }
  const blob = new Blob(chunks, { type: 'application/zip' });
  const end = new DataView(await blob.slice(-22).arrayBuffer());
  if (end.byteLength !== 22 || end.getUint32(0, true) !== 0x06054b50 || end.getUint16(20, true)) return null;
  const files = end.getUint16(10, true);
  if (files !== end.getUint16(8, true) || end.getUint32(12, true) + end.getUint32(16, true) !== total - 22) return null;
  return { blob, files };
}
