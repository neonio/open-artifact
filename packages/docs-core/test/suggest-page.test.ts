import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyOps,
  blocksToMarkdown,
  blockXml,
  committed,
  type DocState,
  isBreak,
  parseMarkdown,
  proposalIds,
  readFormatChanges,
  Refusal,
  type Session,
} from "../src/index.ts";

// What a page writes in Suggesting mode: `suggest` on each op, the server naming the author.

const idsFor = (session: Session) => ({
  take: () => `${session.sess}.${session.next++}`,
});

function start(markdown: string): { doc: DocState; session: Session } {
  const session: Session = { sess: "s1", next: 1 };
  return {
    doc: { rev: 1, blocks: parseMarkdown(markdown, idsFor(session)) },
    session,
  };
}

const inline = (text: string) => ({
  as: "inline",
  from: { kind: "inline", content: [{ type: "text", text }] },
});
const firstBlock = (doc: DocState) => doc.blocks[0]!;
const charIds = (doc: DocState) =>
  firstBlock(doc).inline!.map((item) => item.id);
const refusalCode = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof Refusal, String(error));
    return error.code;
  }
  assert.fail("expected a refusal");
};

test("typed words go in as an addition recorded as the author’s", () => {
  const { doc, session } = start("Hello world");
  const ids = charIds(doc);
  const { doc: after } = applyOps(
    doc,
    [
      {
        op: "insert",
        target: { kind: "chars", range: [ids[4], ids[4]] },
        side: "after",
        with: inline(" there"),
        suggest: "sg_a",
      },
    ],
    session,
    {
      author: "u1",
    },
  );
  const items = firstBlock(after).inline!;
  assert.equal(
    items.map((item) => ("ch" in item ? item.ch : "")).join(""),
    "Hello there world",
  );
  assert.deepEqual(
    items.filter((item) => item.suggest).map((item) => item.suggest),
    Array.from({ length: 6 }, () => ({ id: "sg_a", op: "ins" })),
  );
  assert.equal(after.suggestions?.sg_a?.by, "u1");
  assert.equal(after.suggestions?.sg_a?.via, undefined);
  assert.deepEqual(proposalIds(after.blocks), ["sg_a"]);
});

test("deleted words stay, struck; the author’s own added words go outright", () => {
  const { doc, session } = start("Hello world");
  const ids = charIds(doc);
  const struck = applyOps(
    doc,
    [
      {
        op: "delete",
        target: { kind: "chars", range: [ids[6], ids[10]] },
        suggest: "sg_d",
      },
    ],
    session,
    { author: "u1" },
  ).doc;
  assert.equal(
    firstBlock(struck)
      .inline!.filter((item) => item.suggest?.op === "del")
      .map((item) => ("ch" in item ? item.ch : ""))
      .join(""),
    "world",
  );
  assert.equal(blocksToMarkdown(struck.blocks).includes("world"), true);
  // Words added, then deleted again by the same person: nothing is left of them.
  const added = applyOps(
    struck,
    [
      {
        op: "insert",
        target: { kind: "chars", range: [ids[5], ids[5]] },
        side: "after",
        with: inline("big "),
        suggest: "sg_d",
      },
    ],
    session,
    { author: "u1" },
  ).doc;
  const mine = firstBlock(added)
    .inline!.filter((item) => item.suggest?.op === "ins")
    .map((item) => item.id);
  assert.equal(mine.length, 4);
  const gone = applyOps(
    added,
    [
      {
        op: "delete",
        target: { kind: "chars", range: [mine[0], mine[3]] },
        suggest: "sg_d",
      },
    ],
    session,
    { author: "u1" },
  ).doc;
  assert.equal(
    firstBlock(gone)
      .inline!.map((item) => ("ch" in item ? item.ch : ""))
      .join(""),
    "Hello world",
  );
  assert.equal(
    firstBlock(gone).inline!.some((item) => item.suggest?.op === "ins"),
    false,
  );
});

test("a new block from Enter is an addition", () => {
  const { doc, session } = start("One\n\n- a\n- b");
  const first = firstBlock(doc).id;
  const { doc: after } = applyOps(
    doc,
    [
      {
        op: "insert",
        target: { kind: "blocks", ids: [first] },
        side: "after",
        ids: { from: "s1.50", count: 1 },
        with: {
          as: "blocks",
          from: { kind: "blocks", content: [{ type: "paragraph" }] },
        },
        suggest: "sg_p",
      },
    ],
    session,
    { author: "u1" },
  );
  assert.equal(after.blocks[1]!.id, "s1.50");
  assert.deepEqual(after.blocks[1]!.suggest, { id: "sg_p", op: "ins" });
  // In a list: a new item, its id first.
  const list = doc.blocks[1]!;
  const item = list.children![1]!.id;
  const inList = applyOps(
    doc,
    [
      {
        op: "insert",
        target: { kind: "blocks", ids: [item] },
        side: "after",
        ids: { from: "s1.60", count: 2 },
        with: {
          as: "blocks",
          from: { kind: "blocks", content: [{ type: "paragraph" }] },
        },
        suggest: "sg_i",
      },
    ],
    session,
    { author: "u1" },
  ).doc;
  const made = inList.blocks[1]!.children![2]!;
  assert.equal(made.type, "listItem");
  assert.equal(made.id, "s1.60");
  assert.equal(made.children![0]!.id, "s1.61");
  assert.equal(made.suggest?.id, "sg_i");
});

test("a page adds only to suggestions of its author", () => {
  const { doc, session } = start("Hello world");
  const ids = charIds(doc);
  const theirs = applyOps(
    doc,
    [
      {
        op: "delete",
        target: { kind: "chars", range: [ids[0], ids[0]] },
        suggest: "sg_x",
      },
    ],
    session,
    { author: "u2" },
  ).doc;
  const op = {
    op: "delete",
    target: { kind: "chars", range: [ids[1], ids[1]] },
    suggest: "sg_x",
  };
  assert.equal(
    refusalCode(() => applyOps(theirs, [op], session, { author: "u1" })),
    "not_yours",
  );
  // An agent's suggestion takes no additions from the page either.
  const agents = applyOps(
    doc,
    [{ op: "delete", target: { kind: "chars", range: [ids[0], ids[0]] } }],
    session,
    {
      suggest: {
        id: "sg_agent",
        info: { by: "u1", at: "2026-01-01T00:00:00Z", via: "agent" },
      },
    },
  ).doc;
  assert.equal(
    refusalCode(() =>
      applyOps(agents, [{ ...op, suggest: "sg_agent" }], session, {
        author: "u1",
      }),
    ),
    "not_yours",
  );
  // The same author adds to theirs.
  const more = applyOps(theirs, [op], session, { author: "u2" }).doc;
  assert.equal(
    firstBlock(more).inline!.filter((item) => item.suggest?.id === "sg_x")
      .length,
    2,
  );
});

test("a page suggestion takes no font size, a bad id, or an agent’s guards", () => {
  const { doc, session } = start("Hello world");
  const ids = charIds(doc);
  const target = { kind: "chars", range: [ids[0], ids[4]] };
  assert.equal(
    refusalCode(() =>
      applyOps(
        doc,
        [
          {
            op: "format",
            target,
            add: [{ type: "fontSize", size: "14" }],
            suggest: "sg_f",
          },
        ],
        session,
        { author: "u1" },
      ),
    ),
    "op_not_proposable",
  );
  assert.equal(
    refusalCode(() =>
      applyOps(doc, [{ op: "delete", target, suggest: "no spaces" }], session, {
        author: "u1",
      }),
    ),
    "bad_op",
  );
  assert.equal(
    refusalCode(() =>
      applyOps(doc, [{ op: "delete", target, suggest: "sg_g" }], session, {
        guards: true,
      }),
    ),
    "suggest_not_here",
  );
});

test("without an author (the page applying its own write) the record names no one yet", () => {
  const { doc, session } = start("Hello");
  const ids = charIds(doc);
  const { doc: after } = applyOps(
    doc,
    [
      {
        op: "delete",
        target: { kind: "chars", range: [ids[0], ids[0]] },
        suggest: "sg_n",
      },
    ],
    session,
  );
  assert.equal(after.suggestions?.sg_n?.by, "");
});

test("an agent’s suggestion is recorded as before", () => {
  const { doc, session } = start("Hello");
  const ids = charIds(doc);
  const info = { by: "u1", at: "2026-01-01T00:00:00Z", via: "agent" };
  const { doc: after } = applyOps(
    doc,
    [{ op: "delete", target: { kind: "chars", range: [ids[0], ids[0]] } }],
    session,
    { suggest: { id: "sg_ag", info } },
  );
  assert.deepEqual(after.suggestions?.sg_ag, info);
  assert.equal(firstBlock(after).inline![0]!.suggest?.op, "del");
});

// ---- the person's format changes, paragraph breaks and joins -----------------------------------------------------

const textOf = (doc: DocState, index: number) =>
  (doc.blocks[index]!.inline ?? []).map((item) => ("ch" in item ? item.ch : "")).join("");
const texts = (doc: DocState) => doc.blocks.map((_block, index) => textOf(doc, index));
const decide = (doc: DocState, session: Session, suggestId: string, verdict: string, author = "u1") =>
  applyOps(doc, [{ op: "decide", suggestId, verdict }], session, { author });

test("a format change waits on the words until it is accepted", () => {
  const { doc, session } = start("Hello world");
  const ids = charIds(doc);
  const { doc: proposed } = applyOps(
    doc,
    [
      {
        op: "format",
        target: { kind: "chars", range: [ids[0], ids[4]] },
        add: [{ type: "bold" }, { type: "highlight", color: "green" }],
        suggest: "sg_b",
      },
    ],
    session,
    { author: "u1" },
  );
  const words = firstBlock(proposed).inline!;
  assert.deepEqual(words[0]!.suggest, { id: "sg_b", op: "fmt:+bold +highlight=green" });
  assert.equal(words[0]!.marks, undefined, "the look waits");
  assert.equal(words[5]!.suggest, undefined);
  assert.deepEqual(readFormatChanges(words[0]!.suggest!.op), [
    { mark: "bold", on: true },
    { mark: "highlight", on: true, value: "green" },
  ]);
  assert.equal(proposed.suggestions?.sg_b?.by, "u1");
  assert.match(blockXml(firstBlock(proposed), { form: "agent" }), /<fmt s='sg_b' change='\+bold \+highlight=green'><t [^>]*>Hello<\/t><\/fmt>/);
  assert.equal(blocksToMarkdown(committed(proposed).blocks).trim(), "Hello world");
  // Adding to it: taking the bold back off leaves the highlight.
  const { doc: again } = applyOps(
    proposed,
    [{ op: "format", target: { kind: "chars", range: [ids[0], ids[4]] }, remove: [{ type: "bold" }], suggest: "sg_b" }],
    session,
    { author: "u1" },
  );
  assert.equal(firstBlock(again).inline![0]!.suggest?.op, "fmt:+highlight=green");
  // Struck by the same suggestion, the words drop the change and are struck; accepted, they go.
  const { doc: struck } = applyOps(
    proposed,
    [{ op: "delete", target: { kind: "chars", range: [ids[0], ids[1]] }, suggest: "sg_b" }],
    session,
    { author: "u1" },
  );
  assert.deepEqual(firstBlock(struck).inline!.slice(0, 3).map((word) => word.suggest?.op), ["del", "del", "fmt:+bold +highlight=green"]);
  assert.equal(textOf(decide(struck, session, "sg_b", "accept").doc, 0), "llo world");
  const accepted = decide(proposed, session, "sg_b", "accept").doc;
  assert.deepEqual(firstBlock(accepted).inline![0]!.marks, { bold: true, highlight: "green" });
  assert.equal(firstBlock(accepted).inline![0]!.suggest, undefined);
  const rejected = decide(proposed, session, "sg_b", "reject").doc;
  assert.equal(firstBlock(rejected).inline![0]!.marks, undefined);
  assert.deepEqual(proposalIds(rejected.blocks), []);
});

test("Enter inside a paragraph suggests a paragraph break; rejected, the words go back", () => {
  const { doc, session } = start("Hello world\n\nNext");
  const ids = charIds(doc);
  const { doc: broken } = applyOps(
    doc,
    [
      {
        op: "split",
        target: { kind: "chars", range: [ids[5], ids[5]] },
        side: "before",
        ids: { from: "s1.80", count: 1 },
        suggest: "sg_br",
      },
    ],
    session,
    { author: "u1" },
  );
  assert.deepEqual(texts(broken), ["Hello", " world", "Next"]);
  assert.deepEqual(broken.blocks[1]!.suggest, { id: "sg_br", op: "ins" });
  assert.equal(broken.blocks[1]!.inline![0]!.suggest, undefined, "the words are not added");
  assert.ok(isBreak(broken.blocks[1]!));
  assert.deepEqual(texts(committed(broken)), ["Hello world", "Next"]);
  assert.deepEqual(texts(decide(broken, session, "sg_br", "reject").doc), ["Hello world", "Next"]);
  const accepted = decide(broken, session, "sg_br", "accept").doc;
  assert.deepEqual(texts(accepted), ["Hello", " world", "Next"]);
  assert.equal(accepted.blocks[1]!.suggest, undefined);
  // Not in a code block, nor in words someone else added.
  const code = start("```\nlet a\n```");
  const codeIds = charIds(code.doc);
  assert.equal(
    refusalCode(() =>
      applyOps(code.doc, [{ op: "split", target: { kind: "chars", range: [codeIds[1], codeIds[1]] }, suggest: "sg_c" }], code.session, { author: "u1" }),
    ),
    "op_not_proposable",
  );
});

test("Backspace at a paragraph’s start suggests joining it to the one before", () => {
  const { doc, session } = start("# Title\n\nOne\n\nTwo\n\n- a\n- b");
  const [title, one, two] = doc.blocks.map((block) => block.id);
  const join = (a: string, b: string, id: string, from = doc) =>
    applyOps(from, [{ op: "join", target: { kind: "blocks", ids: [a, b] }, suggest: id }], session, { author: "u1" });
  const { doc: joining } = join(one!, two!, "sg_j");
  assert.deepEqual(joining.blocks[2]!.suggest, { id: "sg_j", op: "join" });
  assert.match(blockXml(joining.blocks[2]!, { form: "agent" }), /suggest='join' s='sg_j'/);
  assert.deepEqual(texts(committed(joining)).slice(1, 3), ["One", "Two"]);
  assert.deepEqual(texts(decide(joining, session, "sg_j", "accept").doc).slice(1, 2), ["OneTwo"]);
  assert.deepEqual(texts(decide(joining, session, "sg_j", "reject").doc).slice(1, 3), ["One", "Two"]);
  // A heading and a paragraph are not joined as a suggestion; nor blocks apart.
  assert.equal(refusalCode(() => join(title!, one!, "sg_h")), "op_not_proposable");
  assert.equal(refusalCode(() => join(title!, two!, "sg_x")), "op_not_proposable");
  // Two list items: accepting joins the second into the first, as a plain join would.
  const list = doc.blocks[3]!;
  const [a, b] = list.children!.map((item) => item.children![0]!.id);
  const items = decide(join(a!, b!, "sg_l").doc, session, "sg_l", "accept").doc;
  assert.equal(items.blocks[3]!.children!.length, 1);
  assert.equal(items.blocks[3]!.children![0]!.children![0]!.inline!.map((item) => ("ch" in item ? item.ch : "")).join(""), "ab");
});

test("words struck across two paragraphs and the break between them are one suggestion", () => {
  const { doc, session } = start("Hello world\n\nThe end");
  const a = doc.blocks[0]!.inline!.map((item) => item.id);
  const b = doc.blocks[1]!.inline!.map((item) => item.id);
  const { doc: struck } = applyOps(
    doc,
    [
      { op: "delete", target: { kind: "chars", range: [a[5], a[10]] }, suggest: "sg_x" },
      { op: "delete", target: { kind: "chars", range: [b[0], b[3]] }, suggest: "sg_x" },
      { op: "join", target: { kind: "blocks", ids: [doc.blocks[0]!.id, doc.blocks[1]!.id] }, suggest: "sg_x" },
    ],
    session,
    { author: "u1" },
  );
  assert.deepEqual(proposalIds(struck.blocks), ["sg_x"]);
  assert.deepEqual(texts(decide(struck, session, "sg_x", "accept").doc), ["Helloend"]);
  assert.deepEqual(texts(decide(struck, session, "sg_x", "reject").doc), ["Hello world", "The end"]);
});

test("only whoever made a suggestion withdraws it", () => {
  const { doc, session } = start("Hello world");
  const ids = charIds(doc);
  const { doc: proposed } = applyOps(doc, [{ op: "delete", target: { kind: "chars", range: [ids[0], ids[0]] }, suggest: "sg_w" }], session, { author: "u1" });
  assert.equal(refusalCode(() => decide(proposed, session, "sg_w", "withdraw", "u2")), "not_yours");
  assert.deepEqual(proposalIds(decide(proposed, session, "sg_w", "withdraw", "u1").doc.blocks), []);
  assert.deepEqual(proposalIds(decide(proposed, session, "sg_w", "reject", "u2").doc.blocks), []);
});

test("undoing an accepted join puts both paragraphs back and reopens it", () => {
  const { doc, session } = start("One\n\nTwo");
  const { doc: joining } = applyOps(
    doc,
    [{ op: "join", target: { kind: "blocks", ids: [doc.blocks[0]!.id, doc.blocks[1]!.id] }, suggest: "sg_u" }],
    session,
    { author: "u1" },
  );
  const accepted = decide(joining, session, "sg_u", "accept");
  assert.deepEqual(texts(accepted.doc), ["OneTwo"]);
  const decision = accepted.decisions[0]!;
  assert.deepEqual(decision.tops.map((top) => top.id).sort(), [doc.blocks[0]!.id, doc.blocks[1]!.id].sort());
  const undone = applyOps(accepted.doc, [{ op: "undecide", suggestId: "sg_u" }], session, { author: "u1", decisions: () => decision });
  assert.deepEqual(texts(undone.doc), ["One", "Two"]);
  assert.deepEqual(undone.doc.blocks[1]!.suggest, { id: "sg_u", op: "join" });
  assert.equal(undone.doc.suggestions?.sg_u?.by, "u1");
});
