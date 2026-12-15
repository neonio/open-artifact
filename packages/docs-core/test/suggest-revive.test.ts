import assert from "node:assert/strict";
import { test } from "node:test";
import { applyOps, blocksToMarkdown, type DocState, parseMarkdown, proposalIds, type Session, type SuggestionInfo } from "../src/index.ts";

// A suggestion the person's own edit took out whole comes back, with its record, when the undo writes its words again.

const idsFor = (session: Session) => ({ take: () => `${session.sess}.${session.next++}` });

function start(): { doc: DocState; session: Session; id: string } {
  const session: Session = { sess: "s1", next: 1 };
  let doc: DocState = { rev: 1, blocks: parseMarkdown("We meet on Monday.", idsFor(session)) };
  const other: Session = { sess: "s2", next: 1 };
  doc = applyOps(doc, [{ op: "replace", target: { kind: "find", text: "Monday" }, source: { text: "Tuesday" }, suggest: "sg_one" }], other, { author: "pat" }).doc;
  return { doc, session, id: "sg_one" };
}

const lineOf = (doc: DocState) => doc.blocks[0]!;

test("a page write that takes a suggestion out whole names it as erased, with its record", () => {
  const { doc, session, id } = start();
  const block = lineOf(doc);
  const all = block.inline!;
  const erased = applyOps(doc, [{ op: "delete", target: { kind: "chars", range: [all[0]!.id, all.at(-1)!.id] } }], session, {});
  assert.deepEqual(proposalIds(erased.doc.blocks), []);
  assert.equal(erased.erased[id]?.by, "pat");
});

test("words written back with the gone suggestion's marks bring it back, same id and record; without the record only its struck words come back, plain", () => {
  const { doc, session, id } = start();
  const block = lineOf(doc);
  const info: SuggestionInfo = doc.suggestions![id]!;
  const words = block.inline!.filter((item) => item.suggest);
  const struck = words.filter((item) => item.suggest!.op === "del");
  const added = words.filter((item) => item.suggest!.op === "ins");
  const all = block.inline!;
  const erased = applyOps(doc, [{ op: "delete", target: { kind: "chars", range: [all[0]!.id, all.at(-1)!.id] } }], session, {}).doc;
  const text = (items: typeof words) => items.map((item) => ("ch" in item ? item.ch : "")).join("");
  const back = (lookup: (id: string) => SuggestionInfo | undefined) =>
    applyOps(
      erased,
      [
        { op: "insert", target: { kind: "blocks", ids: [block.id] }, side: "start", with: { as: "inline", from: { kind: "inline", content: [{ type: "text", text: "We meet on " }] } } },
        { op: "insert", target: { kind: "blocks", ids: [block.id] }, side: "end", bringsBack: id, with: { as: "inline", from: { kind: "inline", content: [{ type: "text", text: text(struck), marks: [{ type: "suggest", attrs: { suggestId: id, op: "del" } }] }] } } },
        { op: "insert", target: { kind: "blocks", ids: [block.id] }, side: "end", bringsBack: id, with: { as: "inline", from: { kind: "inline", content: [{ type: "text", text: text(added), marks: [{ type: "suggest", attrs: { suggestId: id, op: "ins" } }] }] } } },
      ],
      session,
      { erased: lookup },
    );
  const revived = back((asked) => (asked === id ? info : undefined));
  assert.deepEqual(proposalIds(revived.doc.blocks), [id]);
  assert.deepEqual(revived.doc.suggestions?.[id], info);
  assert.ok(revived.results.some((result) => result.revived === id));
  assert.equal(blocksToMarkdown(revived.doc.blocks), "We meet on MondayTuesday");
  const plain = back(() => undefined);
  assert.deepEqual(proposalIds(plain.doc.blocks), []);
  assert.ok(plain.results.some((result) => result.notRevived === id));
  assert.equal(blocksToMarkdown(plain.doc.blocks), "We meet on Monday");
  assert.ok(plain.results.some((result) => result.leftOut?.length === added.length));
  // An agent's write can't bring one back.
  assert.throws(() =>
    applyOps(erased, [{ op: "insert", target: { kind: "blocks", ids: [block.id] }, side: "end", with: { as: "inline", from: { kind: "inline", content: [{ type: "text", text: "x", marks: [{ type: "suggest", attrs: { suggestId: id, op: "ins" } }] }] } } }], { sess: "a2", next: 1 }, { guards: true, erased: () => info }),
  );
});

test("without bringsBack, words marked with a suggestion that is gone are refused, as before", () => {
  const { doc, session, id } = start();
  const block = lineOf(doc);
  const info: SuggestionInfo = doc.suggestions![id]!;
  const all = block.inline!;
  const erased = applyOps(doc, [{ op: "delete", target: { kind: "chars", range: [all[0]!.id, all.at(-1)!.id] } }], session, {}).doc;
  const typed = (mark: "ins" | "del", more: Record<string, unknown> = {}) => ({
    op: "insert",
    target: { kind: "blocks", ids: [block.id] },
    side: "end",
    ...more,
    with: { as: "inline", from: { kind: "inline", content: [{ type: "text", text: "ab", marks: [{ type: "suggest", attrs: { suggestId: id, op: mark } }] }] } },
  });
  for (const mark of ["ins", "del"] as const) assert.throws(() => applyOps(erased, [typed(mark)], session, { erased: () => info }), /suggest/);
  // Not an agent's field.
  assert.throws(() => applyOps(erased, [typed("ins", { bringsBack: id })], { sess: "a2", next: 1 }, { guards: true, erased: () => info }), /bringsBack/);
});

test("struck words written back for a suggestion that is open again under another record go in plain", () => {
  const { doc, session, id } = start();
  const block = lineOf(doc);
  const info: SuggestionInfo = doc.suggestions![id]!;
  const op = {
    op: "insert",
    target: { kind: "blocks", ids: [block.id] },
    side: "end",
    bringsBack: id,
    with: { as: "inline", from: { kind: "inline", content: [{ type: "text", text: " again", marks: [{ type: "suggest", attrs: { suggestId: id, op: "del" } }] }] } },
  };
  const result = applyOps(doc, [op], session, { erased: () => ({ ...info, at: "2000-01-01T00:00:00.000Z" }) });
  assert.ok(result.results[0]!.notRevived === id);
  assert.match(blocksToMarkdown(result.doc.blocks), / again$/);
  const struckNow = lineOf(result.doc).inline!.filter((item) => item.suggest?.op === "del");
  assert.equal(struckNow.length, lineOf(doc).inline!.filter((item) => item.suggest?.op === "del").length);
});
