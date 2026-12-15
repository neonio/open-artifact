import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyOps,
  blockXml,
  blocksToMarkdown,
  committed,
  DecisionJournal,
  type Block,
  type DocState,
  parseMarkdown,
  proposalIds,
  readSettingChanges,
  Refusal,
  type Session,
  settingOp,
} from "../src/index.ts";

// The person's own suggestions that change a document's shape or a picture's settings: a quote, list or caption put
// round blocks or taken off them, and a picture's crop, size or alignment.

const idsFor = (session: Session) => ({ take: () => `${session.sess}.${session.next++}` });

function start(markdown: string): { doc: DocState; session: Session } {
  const session: Session = { sess: "s1", next: 1 };
  return { doc: { rev: 1, blocks: parseMarkdown(markdown, idsFor(session)) }, session };
}

const refusalCode = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof Refusal, String(error));
    return error.code;
  }
  assert.fail("expected a refusal");
};

const shape = (blocks: Block[]): unknown[] =>
  blocks.map((block) => (block.children ? { [block.type]: shape(block.children), ...(block.suggest ? { s: block.suggest.op } : {}) } : block.type));

function picture(): { doc: DocState; session: Session; media: string } {
  const session: Session = { sess: "s1", next: 1 };
  const doc: DocState = {
    rev: 1,
    blocks: [
      { id: "p1", type: "paragraph", inline: [{ id: "m1", atom: "media", attrs: { blob: "blob/abc", width: "medium" } }] },
      { id: "p2", type: "paragraph", inline: [{ id: "c1", ch: "A" }] },
    ],
  };
  return { doc, session, media: "m1" };
}

test("a quote proposed round two paragraphs: they stand outside it until it is accepted", () => {
  const { doc, session } = start("One\n\nTwo\n\nThree");
  const [one, two] = doc.blocks;
  const { doc: after } = applyOps(
    doc,
    [{ op: "wrap", target: { kind: "blocks", ids: [one!.id, two!.id] }, in: { type: "blockquote" }, ids: { from: "s9.1", count: 1 }, suggest: "sg_q" }],
    session,
    { author: "u1" },
  );
  assert.deepEqual(shape(after.blocks), [{ blockquote: ["paragraph", "paragraph"], s: "wrap" }, "paragraph"]);
  assert.equal(after.blocks[0]!.id, "s9.1");
  assert.equal(after.suggestions?.sg_q?.by, "u1");
  assert.equal(blocksToMarkdown(committed(after).blocks), "One\n\nTwo\n\nThree");
  assert.match(blockXml(after.blocks[0]!, { form: "agent" }), /suggest="wrap" s="sg_q"|suggest='wrap' s='sg_q'/);

  const accepted = applyOps(after, [{ op: "decide", suggestId: "sg_q", verdict: "accept" }], session).doc;
  assert.deepEqual(shape(accepted.blocks), [{ blockquote: ["paragraph", "paragraph"] }, "paragraph"]);
  assert.deepEqual(proposalIds(accepted.blocks), []);

  const rejected = applyOps(after, [{ op: "decide", suggestId: "sg_q", verdict: "reject" }], session).doc;
  assert.deepEqual(shape(rejected.blocks), ["paragraph", "paragraph", "paragraph"]);
  assert.deepEqual(rejected.blocks.map((block) => block.id), [one!.id, two!.id, doc.blocks[2]!.id]);
});

test("a list proposed round paragraphs: its new items go with it when it is rejected", () => {
  const { doc, session } = start("One\n\nTwo");
  const ids = doc.blocks.map((block) => block.id);
  const { doc: after } = applyOps(
    doc,
    [{ op: "wrap", target: { kind: "blocks", ids }, in: { type: "list", kind: "bullet" }, ids: { from: "s9.1", count: 3 }, suggest: "sg_l" }],
    session,
    { author: "u1" },
  );
  assert.deepEqual(shape(after.blocks), [{ list: [{ listItem: ["paragraph"], s: "wrap" }, { listItem: ["paragraph"], s: "wrap" }], s: "wrap" }]);
  assert.equal(blocksToMarkdown(committed(after).blocks), "One\n\nTwo");
  const rejected = applyOps(after, [{ op: "decide", suggestId: "sg_l", verdict: "reject" }], session).doc;
  assert.deepEqual(rejected.blocks.map((block) => block.id), ids);
  const accepted = applyOps(after, [{ op: "decide", suggestId: "sg_l", verdict: "accept" }], session).doc;
  assert.equal(blocksToMarkdown(accepted.blocks), "- One\n- Two");
});

test("a quote proposed to go: accepted, its paragraphs stand on their own; one the person proposed goes at once", () => {
  const { doc, session } = start("> One\n> \n> Two\n\nThree");
  const quote = doc.blocks[0]!;
  const { doc: after } = applyOps(doc, [{ op: "unwrap", target: { kind: "blocks", ids: [quote.id] }, suggest: "sg_u" }], session, { author: "u1" });
  assert.equal(after.blocks[0]!.suggest?.op, "unwrap");
  assert.equal(blocksToMarkdown(committed(after).blocks), blocksToMarkdown(doc.blocks));
  const accepted = applyOps(after, [{ op: "decide", suggestId: "sg_u", verdict: "accept" }], session).doc;
  assert.deepEqual(shape(accepted.blocks), ["paragraph", "paragraph", "paragraph"]);
  const rejected = applyOps(after, [{ op: "decide", suggestId: "sg_u", verdict: "reject" }], session).doc;
  assert.deepEqual(shape(rejected.blocks), shape(doc.blocks));

  const plain = start("One\n\nTwo");
  const wrapped = applyOps(
    plain.doc,
    [{ op: "wrap", target: { kind: "blocks", ids: [plain.doc.blocks[0]!.id] }, in: { type: "blockquote" }, ids: { from: "s9.1", count: 1 }, suggest: "sg_w" }],
    plain.session,
    { author: "u1" },
  ).doc;
  const undone = applyOps(wrapped, [{ op: "unwrap", target: { kind: "blocks", ids: ["s9.1"] }, suggest: "sg_w" }], plain.session, { author: "u1" }).doc;
  assert.deepEqual(shape(undone.blocks), ["paragraph", "paragraph"]);
  assert.deepEqual(proposalIds(undone.blocks), []);
});

test("a caption area proposed under a picture: the figure and its empty caption are one suggestion", () => {
  const { doc, session } = picture();
  const { doc: after } = applyOps(
    doc,
    [
      { op: "wrap", target: { kind: "blocks", ids: ["p1"] }, in: { type: "figure" }, ids: { from: "s9.1", count: 1 }, suggest: "sg_c" },
      { op: "insert", target: { kind: "blocks", ids: ["s9.1"] }, side: "end", ids: { from: "s9.2", count: 1 }, with: { as: "blocks", from: { kind: "blocks", content: [{ type: "paragraph" }] } }, suggest: "sg_c" },
    ],
    session,
    { author: "u1" },
  );
  assert.deepEqual(shape(after.blocks), [{ figure: ["paragraph", "paragraph"], s: "wrap" }, "paragraph"]);
  assert.equal(after.blocks[0]!.children![1]!.suggest?.op, "ins");
  const rejected = applyOps(after, [{ op: "decide", suggestId: "sg_c", verdict: "reject" }], session).doc;
  assert.deepEqual(rejected.blocks.map((block) => block.id), ["p1", "p2"]);
});

test("someone else’s suggestion is not wrapped or unwrapped, and a list item is not lifted as a suggestion", () => {
  const { doc, session } = start("One\n\nTwo");
  const first = doc.blocks[0]!;
  const withTheirs = applyOps(doc, [{ op: "delete", target: { kind: "blocks", ids: [first.id] }, suggest: "sg_x" }], session, { author: "u2" }).doc;
  assert.equal(
    refusalCode(() => applyOps(withTheirs, [{ op: "wrap", target: { kind: "blocks", ids: [first.id] }, in: { type: "blockquote" }, suggest: "sg_y" }], session, { author: "u1" })),
    "others_pending",
  );
  const list = start("- One\n- Two");
  const item = list.doc.blocks[0]!.children![0]!;
  assert.equal(refusalCode(() => applyOps(list.doc, [{ op: "unwrap", target: { kind: "blocks", ids: [item.id] }, suggest: "sg_z" }], list.session, { author: "u1" })), "op_not_proposable");
});

test("a picture’s alignment and size proposed: it keeps its own until accepted; back to its own drops the change", () => {
  const { doc, session, media } = picture();
  const target = { kind: "chars", range: [media, media] };
  const once = applyOps(doc, [{ op: "set", target, attrs: { align: "center" }, suggest: "sg_s" }], session, { author: "u1" }).doc;
  const atom = once.blocks[0]!.inline![0]!;
  assert.equal(atom.suggest?.op, settingOp({ align: "center" }));
  assert.deepEqual("attrs" in atom ? atom.attrs : null, { blob: "blob/abc", width: "medium" });
  const twice = applyOps(once, [{ op: "set", target, attrs: { width: "small" }, suggest: "sg_s" }], session, { author: "u1" }).doc;
  assert.deepEqual(readSettingChanges(twice.blocks[0]!.inline![0]!.suggest?.op), { align: "center", width: "small" });
  const accepted = applyOps(twice, [{ op: "decide", suggestId: "sg_s", verdict: "accept" }], session).doc;
  const kept = accepted.blocks[0]!.inline![0]!;
  assert.deepEqual("attrs" in kept ? kept.attrs : null, { blob: "blob/abc", width: "small", align: "center" });
  assert.equal(kept.suggest, undefined);
  const rejected = applyOps(twice, [{ op: "decide", suggestId: "sg_s", verdict: "reject" }], session).doc;
  const left = rejected.blocks[0]!.inline![0]!;
  assert.deepEqual("attrs" in left ? left.attrs : null, { blob: "blob/abc", width: "medium" });

  const back = applyOps(twice, [{ op: "set", target, attrs: { align: null, width: "medium" }, suggest: "sg_s" }], session, { author: "u1" }).doc;
  assert.deepEqual(proposalIds(back.blocks), []);
  assert.equal(refusalCode(() => applyOps(doc, [{ op: "set", target, attrs: { blob: "blob/other" }, suggest: "sg_s" }], session, { author: "u1" })), "op_not_proposable");
  assert.match(blockXml(once.blocks[0]!, { form: "agent" }), /<attr s='sg_s' proposed='\{&quot;align&quot;:&quot;center&quot;\}'>|<attr s='sg_s' proposed='{"align":"center"}'>/);
});

test("undoing the decision on a proposed quote puts it back as it was", () => {
  const { doc, session } = start("One\n\nTwo");
  const after = applyOps(
    doc,
    [{ op: "wrap", target: { kind: "blocks", ids: [doc.blocks[0]!.id] }, in: { type: "blockquote" }, ids: { from: "s9.1", count: 1 }, suggest: "sg_q" }],
    session,
    { author: "u1" },
  ).doc;
  const journal = new DecisionJournal();
  const decided = applyOps(after, [{ op: "decide", suggestId: "sg_q", verdict: "reject" }], session);
  for (const decision of decided.decisions ?? []) journal.put("t", decision);
  assert.deepEqual(shape(decided.doc.blocks), ["paragraph", "paragraph"]);
  const undone = applyOps(decided.doc, [{ op: "undecide", suggestId: "sg_q" }], session, { decisions: (id) => journal.get("t", id) }).doc;
  assert.deepEqual(shape(undone.blocks), [{ blockquote: ["paragraph"], s: "wrap" }, "paragraph"]);
  assert.equal(undone.suggestions?.sg_q?.by, "u1");
});

test("an agent's plain write leaves a proposed quote and a proposed picture setting alone", () => {
  const { doc, session } = start("One\n\nTwo");
  const quoted = applyOps(
    doc,
    [{ op: "wrap", target: { kind: "blocks", ids: [doc.blocks[0]!.id] }, in: { type: "blockquote" }, ids: { from: "s9.1", count: 1 }, suggest: "sg_q" }],
    session,
    { author: "u1" },
  ).doc;
  const quote = quoted.blocks[0]!;
  const agent = { guards: true, author: "agent" };
  assert.equal(refusalCode(() => applyOps(quoted, [{ op: "delete", target: { kind: "blocks", ids: [quote.id] }, force: true }], session, agent)), "others_pending");
  assert.equal(
    refusalCode(() => applyOps(quoted, [{ op: "insert", target: { kind: "blocks", ids: [quote.id] }, side: "end", source: { markdown: "More" } }], session, agent)),
    "in_suggestion",
  );
  // The words in it were in the doc already: writing them is a plain edit.
  const inner = quote.children![0]!;
  const reworded = applyOps(quoted, [{ op: "replace", target: { kind: "find", text: "One" }, source: { text: "First" } }], session, agent).doc;
  assert.equal(reworded.blocks[0]!.suggest?.op, "wrap");
  assert.equal(reworded.blocks[0]!.children![0]!.id, inner.id);

  const { doc: pic, media } = picture();
  const target = { kind: "chars", range: [media, media] };
  const proposed = applyOps(pic, [{ op: "set", target, attrs: { align: "center" }, suggest: "sg_s" }], session, { author: "u1" }).doc;
  assert.equal(refusalCode(() => applyOps(proposed, [{ op: "set", target, attrs: { width: "large" } }], session, agent)), "in_suggestion");
  assert.equal(refusalCode(() => applyOps(proposed, [{ op: "delete", target }], session, agent)), "in_suggestion");
});
