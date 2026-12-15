import { closeHistory } from 'prosemirror-history';
import { Mark, type Node as PMNode } from 'prosemirror-model';
import { type EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { isSuggestionMark, schema } from '../editor/schema.ts';

interface Line {
  from: number;
  to: number;
  text: string;
  marks: readonly Mark[];
}

export interface Passage {
  doc: PMNode;
  lines: Line[];
  before: string;
  after: string;
}

/** Each paragraph keeps its identity and styling. A rewrite never flattens a chip, link or proposed change. */
export function passageOf({ doc, selection }: EditorState, insert: boolean): Passage | null {
  if (!(selection instanceof TextSelection) || selection.empty !== insert) return null;
  const { from, to, $from } = selection;
  const lines: Line[] = [];
  let safe = true;
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.attrs.suggestId || node.isLeaf) safe = false;
    if (!node.isTextblock) return safe;
    if (node.type !== schema.nodes.paragraph) safe = false;
    const start = Math.max(pos + 1, from);
    const end = Math.min(pos + node.nodeSize - 1, to);
    let marks: readonly Mark[] | null = null;
    doc.nodesBetween(start, end, child => {
      if (!child.isInline) return true;
      if (!child.isText || child.marks.some(isSuggestionMark) || (marks && !Mark.sameSet(marks, child.marks))) safe = false;
      marks = child.marks;
      return false;
    });
    lines.push({ from: start, to: end, text: doc.textBetween(start, end), marks: marks ?? [] });
    return false;
  });
  if (insert && $from.marks().some(isSuggestionMark)) return null;
  if (!safe || !lines.length || (!insert && lines.some(line => !line.text.trim()))) return null;
  return { doc, lines, before: doc.textBetween(0, from, '\n', ' ').slice(-1200), after: doc.textBetween(to, doc.content.size, '\n', ' ').slice(0, 800) };
}

/** A single undo step, separate from typing on both sides. */
export function applyWording(state: EditorState, passage: Passage, replacements: readonly string[]): Transaction | null {
  if (state.doc !== passage.doc || passage.lines.length !== replacements.length) return null;
  const tr = closeHistory(state.tr);
  for (let i = replacements.length - 1; i >= 0; i--) {
    const line = passage.lines[i]!;
    let text = replacements[i]!.trim();
    if (!text || /[\r\n]/.test(text)) return null;
    if (line.from === line.to) {
      const { parent, parentOffset } = state.doc.resolve(line.from);
      const left = parent.textBetween(0, parentOffset);
      const right = parent.textBetween(parentOffset, parent.content.size);
      if (/[\p{Script=Latin}\d.!?]$/u.test(left) && /^[\p{Script=Latin}\d]/u.test(text)) text = ' ' + text;
      if (/[\p{Script=Latin}\d.!?]$/u.test(text) && /^[\p{Script=Latin}\d]/u.test(right)) text += ' ';
    } else {
      text = line.text.match(/^\s*/)![0] + text + line.text.match(/\s*$/)![0];
    }
    if (text !== line.text) tr.replaceWith(line.from, line.to, schema.text(text, line.marks));
  }
  if (!tr.docChanged) return null;
  const end = tr.mapping.map(passage.lines.at(-1)!.to, 1);
  return tr.setSelection(TextSelection.create(tr.doc, end)).scrollIntoView();
}

/** Only jump to a review note's exact words when they point to a single place. */
export function uniqueQuote(doc: PMNode, quote: string): { from: number; to: number } | null {
  if (!quote) return null;
  const hits: number[] = [];
  doc.descendants((node, pos) => {
    if (hits.length > 1 || !node.isTextblock) return hits.length <= 1;
    const text = node.textBetween(0, node.content.size, '', '\ufffc');
    const first = text.indexOf(quote);
    if (first >= 0) {
      hits.push(pos + 1 + first);
      if (text.lastIndexOf(quote) !== first) hits.push(-1);
    }
    return false;
  });
  return hits.length === 1 ? { from: hits[0]!, to: hits[0]! + quote.length } : null;
}
