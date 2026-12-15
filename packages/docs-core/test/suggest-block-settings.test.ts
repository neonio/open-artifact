import assert from "node:assert/strict";
import { test } from "node:test";
import { applyOps, blockXml, blocksToMarkdown, breaksKeptApart, committed, type DocState, leadsHeld, parseMarkdown, readSettingChanges, Refusal, type Session } from "../src/index.ts";

// A block's settings proposed: a heading level, a paragraph turned into a code block, a list's kind, a task's tick, a
// code block's language. The block keeps its own until the suggestion is accepted.

const idsFor = (session: Session) => ({ take: () => `${session.sess}.${session.next++}` });

function start(markdown: string): { doc: DocState; session: Session } {
  const session: Session = { sess: "s1", next: 1 };
  return { doc: { rev: 1, blocks: parseMarkdown(markdown, idsFor(session)) }, session };
}

const refusal = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof Refusal, String(error));
    return `${error.code}: ${error.message}`;
  }
  assert.fail("expected a refusal");
};

const blocks = (id: string) => ({ kind: "blocks", ids: [id] });

test("a heading level proposed: the paragraph keeps its look until accepted; back to its own drops the change", () => {
  const { doc, session } = start("Plan\n\nBody");
  const plan = doc.blocks[0]!;
  const after = applyOps(doc, [{ op: "set", target: blocks(plan.id), attrs: { heading: 2 }, suggest: "sg_h" }], session, { author: "u1" }).doc;
  assert.deepEqual(readSettingChanges(after.blocks[0]!.suggest?.op), { heading: 2 });
  assert.equal(after.blocks[0]!.attrs?.heading, undefined);
  assert.equal(blocksToMarkdown(committed(after).blocks), "Plan\n\nBody");
  assert.match(blockXml(after.blocks[0]!, { form: "agent" }), /suggest='attr' s='sg_h' proposed='\{&quot;heading&quot;:2\}'/);
  assert.equal(blocksToMarkdown(applyOps(after, [{ op: "decide", suggestId: "sg_h", verdict: "accept" }], session).doc.blocks), "## Plan\n\nBody");
  assert.equal(blocksToMarkdown(applyOps(after, [{ op: "decide", suggestId: "sg_h", verdict: "reject" }], session).doc.blocks), "Plan\n\nBody");
  const back = applyOps(after, [{ op: "set", target: blocks(plan.id), attrs: { heading: null }, suggest: "sg_h" }], session).doc;
  assert.equal(back.blocks[0]!.suggest, undefined);
});

test("a heading turned back into normal text, and a list's kind, proposed by the agent", () => {
  const { doc, session } = start("## Plan\n\n- One\n- Two");
  const [heading, list] = doc.blocks;
  const after = applyOps(
    doc,
    [
      { op: "set", target: blocks(heading!.id), attrs: { heading: null }, suggest: "sg_a" },
      { op: "set", target: blocks(list!.children![0]!.id), attrs: { kind: "ordered" }, suggest: "sg_b" },
    ],
    session,
    { author: "agent" },
  ).doc;
  assert.deepEqual(readSettingChanges(after.blocks[0]!.suggest?.op), { heading: null });
  assert.deepEqual(readSettingChanges(after.blocks[1]!.suggest?.op), { kind: "ordered" });
  const accepted = applyOps(after, [{ op: "decide", suggestId: "sg_a", verdict: "accept" }, { op: "decide", suggestId: "sg_b", verdict: "accept" }], session).doc;
  assert.equal(blocksToMarkdown(accepted.blocks), "Plan\n\n1. One\n2. Two");
});

test("a task's tick and a paragraph turned into a code block, accepted", () => {
  const { doc, session } = start("- [ ] Ship it\n\nnpm test");
  const [list, para] = doc.blocks;
  const item = list!.children![0]!;
  const after = applyOps(
    doc,
    [
      { op: "set", target: blocks(item.children![0]!.id), attrs: { checked: true }, suggest: "sg_t" },
      { op: "set", target: blocks(para!.id), attrs: { type: "codeBlock" }, suggest: "sg_c" },
    ],
    session,
    { author: "u1" },
  ).doc;
  assert.equal(after.blocks[0]!.children![0]!.suggest?.op, 'set:{"checked":true}');
  assert.equal(after.blocks[1]!.type, "paragraph");
  const accepted = applyOps(after, [{ op: "decide", suggestId: "sg_t", verdict: "accept" }, { op: "decide", suggestId: "sg_c", verdict: "accept" }], session).doc;
  assert.equal(blocksToMarkdown(accepted.blocks), "- [x] Ship it\n\n```\nnpm test\n```");
});

test("what a block setting suggestion refuses", () => {
  const { doc, session } = start("Plan\n\nBody");
  const plan = doc.blocks[0]!;
  const theirs = applyOps(doc, [{ op: "set", target: blocks(plan.id), attrs: { heading: 1 }, suggest: "sg_x" }], session, { author: "u2" }).doc;
  assert.match(refusal(() => applyOps(theirs, [{ op: "set", target: blocks(plan.id), attrs: { heading: 3 }, suggest: "sg_y" }], session, { author: "u1" })), /^others_pending/);
  // A paragraph holding words someone proposed is not turned into a code block until they are decided.
  const words = applyOps(doc, [{ op: "insert", target: { kind: "find", text: "Plan" }, side: "after", source: { text: " now" }, suggest: "sg_w" }], session, { author: "u2" }).doc;
  assert.match(refusal(() => applyOps(words, [{ op: "set", target: blocks(plan.id), attrs: { type: "codeBlock" }, suggest: "sg_z" }], session, { author: "u1" })), /can't be turned into or out of a code block/);
  assert.match(refusal(() => applyOps(doc, [{ op: "set", target: blocks(plan.id), attrs: { align: "center" }, suggest: "sg_z" }], session, { author: "u1" })), /^op_not_proposable/);
});

test("a picture struck in a captioned figure leaves its caption as text once accepted", () => {
  const session: Session = { sess: "s1", next: 1 };
  const doc: DocState = {
    rev: 1,
    blocks: [
      {
        id: "f",
        type: "figure",
        children: [
          { id: "p1", type: "paragraph", inline: [{ id: "m1", atom: "media", attrs: { src: "https://example.com/a.png" } }] },
          { id: "p2", type: "paragraph", inline: [{ id: "c1", ch: "H" }, { id: "c2", ch: "i" }] },
        ],
      },
    ],
  };
  const struck = applyOps(doc, [{ op: "delete", target: blocks("f"), suggest: "sg_fig" }], session, { author: "u1" }).doc;
  const accepted = applyOps(struck, [{ op: "decide", suggestId: "sg_fig", verdict: "accept" }], session).doc;
  assert.deepEqual(accepted.blocks.map(block => block.id), ["p2"]);
  assert.equal(blocksToMarkdown(accepted.blocks), "Hi");
});

test("a struck first line of a list item that holds more isn't accepted; a join beside a struck line keeps its break", () => {
  const start_ = start("- First\n\n  More\n\nOne\n\nTwo");
  let doc = start_.doc;
  const { session } = start_;
  const item = doc.blocks[0]!.children![0]!;
  const lead = item.children![0]!;
  doc = applyOps(doc, [{ op: "delete", target: blocks(lead.id), suggest: "sg_lead" }], session, { author: "u1" }).doc;
  assert.deepEqual(leadsHeld(doc.blocks, "sg_lead"), [item.id]);
  assert.match(refusal(() => applyOps(doc, [{ op: "decide", suggestId: "sg_lead", verdict: "accept" }], session)), /^lead_delete_takes_item/);
  const [one, two] = doc.blocks.slice(1);
  doc = applyOps(doc, [{ op: "join", target: { kind: "blocks", ids: [one!.id, two!.id] }, suggest: "sg_join" }], session, { author: "u1" }).doc;
  doc = applyOps(doc, [{ op: "delete", target: blocks(one!.id), suggest: "sg_del" }], session, { author: "u2" }).doc;
  assert.deepEqual(breaksKeptApart(doc.blocks, "sg_join"), [two!.id]);
  const after = applyOps(doc, [{ op: "decide", suggestId: "sg_join", verdict: "accept" }], session);
  assert.ok(after.notices.some(notice => notice.code === "kept_apart"));
  assert.equal(after.doc.blocks.length, 3);
});

test("a cell's alignment, colour, header and column width proposed: several cells in one set, each its own until accepted", () => {
  const { doc, session } = start("| A | B |\n| --- | --- |\n| 1 | 2 |");
  const rows = doc.blocks[0]!.children!;
  const column = rows.map(row => row.children![1]!.id);
  const after = applyOps(doc, [{ op: "set", target: { kind: "blocks", ids: column }, attrs: { align: "center", background: "#f9bebe" }, suggest: "sg_c" }], session, { author: "u1" }).doc;
  for (const row of after.blocks[0]!.children!) assert.deepEqual(readSettingChanges(row.children![1]!.suggest?.op), { align: "center", background: "#f9bebe" });
  assert.equal(after.blocks[0]!.children![1]!.children![1]!.attrs?.align, undefined);
  const accepted = applyOps(after, [{ op: "decide", suggestId: "sg_c", verdict: "accept" }], session).doc;
  for (const row of accepted.blocks[0]!.children!) assert.deepEqual({ align: row.children![1]!.attrs?.align, background: row.children![1]!.attrs?.background, open: row.children![1]!.suggest }, { align: "center", background: "#f9bebe", open: undefined });
  const rejected = applyOps(after, [{ op: "decide", suggestId: "sg_c", verdict: "reject" }], session).doc;
  assert.equal(rejected.blocks[0]!.children![1]!.children![1]!.attrs?.align, undefined);
  const header = applyOps(doc, [{ op: "set", target: blocks(rows[1]!.children![0]!.id), attrs: { header: true, colwidth: [200] }, suggest: "sg_h" }], session, { author: "u1" }).doc;
  assert.deepEqual(readSettingChanges(header.blocks[0]!.children![1]!.children![0]!.suggest?.op), { header: true, colwidth: [200] });
  assert.match(refusal(() => applyOps(doc, [{ op: "set", target: { kind: "blocks", ids: [doc.blocks[0]!.id, column[0]!] }, attrs: { align: "center" }, suggest: "sg_x" }], session)), /op_not_proposable/);
});
