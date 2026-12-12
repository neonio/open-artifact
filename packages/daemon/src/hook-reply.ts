/**
 * Reading the agent's final reply from a harness's `Stop` hook input, so an Ask-pane request (`ask_…`) handled in that
 * turn gets the agent's answer back in Desktop and the Shell even when the agent wrote its reply in normal conversation
 * prose instead of calling `ArtifactComments {action: "reply"}`.
 *
 * Checked in order:
 * 1. Direct fields on the hook's stdin JSON (`last_assistant_message`, `lastAssistantMessage`, `assistant_message`,
 *    `assistantMessage`, `response`, and Kimi Work's `response_text`).
 * 2. The tail of `transcriptPath` / `transcript_path` (JSONL), bounded to the latest turn so an interrupted or empty
 *    turn never echoes an earlier turn's answer:
 *    - Antigravity (`source: "MODEL"`, `type: "PLANNER_RESPONSE"`, `content`);
 *    - Claude Code / Cursor / Grok (`type: "assistant"` or `message.role === "assistant"`);
 *    - Codex (`event_msg` `agent_message` or `response_item` `assistant` `output_text`).
 */

import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { COMMENT_HEADER, REQUEST_HEADER } from '@openartifactsai/protocol';
import type { HookInput } from './hook-dialects.ts';

/** Longest reply kept on a request, UTF-8 bytes (matches `ArtifactComments` `REPLY_MAX_BYTES`). */
export const HOOK_REPLY_MAX_BYTES = 16 * 1024;

/** Most bytes read from the end of a transcript JSONL file on `Stop`. */
const TRANSCRIPT_TAIL_BYTES = 256 * 1024;

/** Terminal/bidi control characters stripped from untrusted transcript strings. */
const UNSAFE_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g;

const DIRECT_REPLY_FIELDS = [
  'last_assistant_message',
  'lastAssistantMessage',
  'assistant_message',
  'assistantMessage',
  'response',
  'response_text',
] as const;

/** Cleans and clamps a reply string to {@link HOOK_REPLY_MAX_BYTES} UTF-8 bytes; `null` when empty. */
export function cleanReplyText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.replace(/\r\n?/g, '\n').replace(UNSAFE_CONTROLS, '').trim();
  if (!text) return null;
  if (Buffer.byteLength(text, 'utf8') <= HOOK_REPLY_MAX_BYTES) return text;
  const limit = HOOK_REPLY_MAX_BYTES - Buffer.byteLength('…', 'utf8');
  const chars = [...text];
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (Buffer.byteLength(chars.slice(0, mid).join(''), 'utf8') <= limit) lo = mid;
    else hi = mid - 1;
  }
  const clamped = chars.slice(0, lo).join('').trimEnd();
  return clamped ? `${clamped}…` : null;
}

/** Reads the last `maxBytes` of `path` as complete lines (dropping a partial leading line when truncated). */
function readTailLines(path: string, maxBytes = TRANSCRIPT_TAIL_BYTES): string[] {
  let fd: number | null = null;
  try {
    fd = openSync(path, 'r');
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size <= 0) return [];
    const length = Math.min(stat.size, maxBytes);
    const offset = stat.size - length;
    const buf = Buffer.allocUnsafe(length);
    const bytesRead = readSync(fd, buf, 0, length, offset);
    if (bytesRead <= 0) return [];
    let chunk = buf.subarray(0, bytesRead).toString('utf8');
    if (offset > 0) {
      const nl = chunk.indexOf('\n');
      if (nl < 0) return [];
      chunk = chunk.slice(nl + 1);
    }
    return chunk.split(/\r?\n/).filter(Boolean);
  } catch {
    return [];
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        /* ignore close errors */
      }
    }
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Extracts text from a Claude/Cursor/Codex content value (a string, or an array of text/output_text blocks). */
function contentBlocksText(content: unknown, blockTypes: readonly string[] = ['text', 'output_text']): string | null {
  if (typeof content === 'string') return cleanReplyText(content);
  if (!Array.isArray(content)) return null;
  const parts: string[] = [];
  for (const item of content) {
    if (!isRecord(item)) continue;
    const type = typeof item.type === 'string' ? item.type : '';
    if (blockTypes.includes(type) && typeof item.text === 'string' && item.text.trim()) {
      parts.push(item.text.trim());
    }
  }
  return parts.length ? cleanReplyText(parts.join('\n\n')) : null;
}

/** Whether a JSONL entry marks the start of the current turn (a user prompt or a hook/nudge wake injection). */
function isTurnBoundary(entry: Record<string, unknown>): boolean {
  // Antigravity transcript.jsonl
  if (entry.source === 'USER') return true;
  if ((entry.source === 'SYSTEM_SDK' || entry.source === 'SYSTEM') && typeof entry.content === 'string') {
    if (
      entry.content.includes(COMMENT_HEADER) ||
      entry.content.includes(REQUEST_HEADER) ||
      entry.content.includes('Open Artifacts: the person sent comments or requests')
    ) {
      return true;
    }
  }
  // Codex rollout JSONL
  if (entry.type === 'event_msg' && isRecord(entry.payload) && entry.payload.type === 'user_message') return true;
  if (entry.type === 'response_item' && isRecord(entry.payload) && entry.payload.role === 'user') return true;
  // Claude Code / Cursor / Grok JSONL: user entries with actual prompt text (not pure tool_result arrays)
  const msg = isRecord(entry.message) ? entry.message : null;
  const role = entry.role ?? msg?.role ?? (entry.type === 'user' ? 'user' : null);
  if (role === 'user') {
    const content = msg?.content ?? entry.content;
    if (typeof content === 'string' && content.trim()) return true;
    if (Array.isArray(content) && content.some((b) => isRecord(b) && (b.type === 'text' || b.type === 'input_text'))) return true;
  }
  return false;
}

/** Extracts an assistant reply from one JSONL entry, and whether it is a final (tool-free) response step. */
function assistantReplyOf(entry: Record<string, unknown>): { text: string; final: boolean } | null {
  // Antigravity: {"source":"MODEL","type":"PLANNER_RESPONSE","content":"...","tool_calls":[...]}
  if (entry.source === 'MODEL' && entry.type === 'PLANNER_RESPONSE') {
    const text = cleanReplyText(entry.content);
    if (!text) return null;
    const hasTools = Array.isArray(entry.tool_calls) && entry.tool_calls.length > 0;
    return { text, final: !hasTools };
  }
  // Codex: {"type":"event_msg","payload":{"type":"agent_message","message":"..."}}
  if (entry.type === 'event_msg' && isRecord(entry.payload) && entry.payload.type === 'agent_message') {
    const text = cleanReplyText(entry.payload.message);
    return text ? { text, final: true } : null;
  }
  // Codex: {"type":"response_item","payload":{"role":"assistant","content":[{"type":"output_text","text":"..."}]}}
  if (entry.type === 'response_item' && isRecord(entry.payload) && entry.payload.role === 'assistant') {
    const text = contentBlocksText(entry.payload.content);
    return text ? { text, final: true } : null;
  }
  // Claude Code / Cursor / Grok: {"type":"assistant","message":{"role":"assistant","content":[...]}}
  const msg = isRecord(entry.message) ? entry.message : null;
  const role = entry.role ?? msg?.role ?? (entry.type === 'assistant' ? 'assistant' : null);
  if (role === 'assistant') {
    const raw = msg?.content ?? entry.content;
    const text = contentBlocksText(raw);
    if (!text) return null;
    const hasTools = Array.isArray(raw) && raw.some((b) => isRecord(b) && (b.type === 'tool_use' || b.type === 'tool_call'));
    return { text, final: !hasTools };
  }
  return null;
}

/** Reads the latest turn's assistant reply from a JSONL transcript file, or `null` when none is found. */
export function extractReplyFromTranscript(path: string): string | null {
  const lines = readTailLines(path);
  if (!lines.length) return null;
  let fallback: string | null = null;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    let entry: unknown;
    try {
      entry = JSON.parse(lines[i]!);
    } catch {
      continue;
    }
    if (!isRecord(entry)) continue;
    const reply = assistantReplyOf(entry);
    if (reply) {
      if (reply.final) return reply.text;
      fallback ??= reply.text;
      continue;
    }
    if (isTurnBoundary(entry)) break;
  }
  return fallback;
}

/**
 * Extracts the assistant's reply from a `Stop` hook's stdin payload (`input`), or `null` when unavailable or when the
 * turn was canceled by the user.
 */
export function extractHookReply(input: HookInput): string | null {
  if (!isRecord(input)) return null;
  const reason = typeof input.terminationReason === 'string' ? input.terminationReason : typeof input.reason === 'string' ? input.reason : '';
  if (reason === 'USER_CANCELED' || reason === 'cancelled' || reason === 'canceled' || reason === 'channel_closed' || reason === 'shutdown') {
    return null;
  }
  for (const field of DIRECT_REPLY_FIELDS) {
    const direct = cleanReplyText(input[field]);
    if (direct) return direct;
  }
  const transcript = typeof input.transcriptPath === 'string' ? input.transcriptPath : typeof input.transcript_path === 'string' ? input.transcript_path : '';
  if (transcript) return extractReplyFromTranscript(transcript);
  return null;
}
