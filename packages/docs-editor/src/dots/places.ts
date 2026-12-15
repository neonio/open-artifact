/** Which pictures get the dots beside them. */
import type { Node as PMNode, NodeType } from 'prosemirror-model';
import { schema } from '../editor/schema.ts';

/** A picture inside one of these has no dots: they have handles of their own, or no room left of them. */
const NO_DOTS_INSIDE = (type: NodeType): boolean => type === schema.nodes.blockquote || 'tableRole' in type.spec;

/** A picture gets dots unless it sits in a heading, a table, a quote or a panel, or opens a list item's first line. */
export function pictureHasDots(doc: PMNode, pos: number): boolean {
  const picture = doc.nodeAt(pos);
  if (picture?.type !== schema.nodes.media) return false;
  const $at = doc.resolve(pos);
  const holders: PMNode[] = [];
  for (let depth = 1; depth <= $at.depth; depth++) holders.push($at.node(depth));
  if (holders.some(holder => NO_DOTS_INSIDE(holder.type))) return false;
  const line = holders[holders.length - 1];
  if (line?.attrs.heading != null) return false;
  const item = holders[holders.length - 2];
  if (item?.type !== schema.nodes.listItem) return true;
  return !(item.firstChild === line && $at.parentOffset === 0);
}
