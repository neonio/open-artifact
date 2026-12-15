import { isPlainObject } from './json.ts';
import { readVersionOneRecord } from './records/common.ts';
import type { VideoAgentRequest } from './requests/common.ts';

export const CONTEXT_KINDS = { system: 'Design system', work: 'Work', link: 'Link', file: 'File' };
export type ContextKind = keyof typeof CONTEXT_KINDS;
export interface ContextItem {
  number: number;
  id?: string;
  kind: ContextKind;
  title: string;
  for?: string;
  url?: string;
}

function caption(value: unknown, limit: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const plain = value
    .replace(/\p{Cf}/gu, (c) => (c === '\u200d' || c === '\u200c' ? c : ''))
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim();
  const letters = Array.from(plain);
  if (!letters.length) return undefined;
  return letters.length > limit
    ? letters
        .slice(0, limit - 1)
        .join('')
        .trimEnd() + '\u2026'
    : plain;
}

export function publicContextLink(input: unknown): string | undefined {
  if (typeof input !== 'string' || input.length > 2048 || !URL.canParse(input)) return;
  const link = new URL(input);
  if (link.protocol !== 'https:' || link.username || link.password) return;
  link.hash = '';
  link.search = '';
  return link.href;
}

function isKind(kind: unknown): kind is ContextKind {
  return typeof kind === 'string' && Object.hasOwn(CONTEXT_KINDS, kind);
}

export function contextItems(input: unknown): ContextItem[] {
  const list = readVersionOneRecord(input, 'items')?.items;
  const rows: ContextItem[] = [];
  if (!Array.isArray(list)) return rows;
  for (const [i, entry] of list.slice(0, 12).entries()) {
    if (!isPlainObject(entry) || !isKind(entry.kind)) continue;
    const title = caption(entry.title, 80);
    if (!title) continue;
    const item: ContextItem = { title, kind: entry.kind, number: i + 1 };
    const url = publicContextLink(entry.url);
    const note = caption(entry.for, 60);
    if (url) item.url = url;
    if (note) item.for = note;
    if (typeof entry.id === 'string' && /^[1-9]\d{0,2}$/.test(entry.id)) item.id = entry.id;
    rows.push(item);
  }
  return rows;
}

/** Only the row reference is an instruction. Text from the source, including a link, stays off the request. */
export function contextItemRequest(item: ContextItem, more: boolean): VideoAgentRequest {
  const key = item.id ?? String(item.number);
  const row = `context item ${key}`;
  return {
    title: more ? 'Use a context item more' : 'Stop using a context item',
    text: more
      ? `Use ${row} more, and remake the scenes it helps.`
      : `Stop using ${row}. Remove it from the film\u2019s context list and remake the scenes that used it.`,
    context: { source: item.id ?? item.number, sources: 'on' },
  };
}
