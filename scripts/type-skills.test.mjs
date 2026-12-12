/**
 * The built-in types' instructions (`artifact-types/<type>/SKILL.md` and `reference/`).
 *
 * A host returns a type's whole SKILL.md with every artifact it creates, so the file holds only what every artifact of
 * the type needs; the rest is in `reference/`, one file per kind of work, read when that work comes up. These checks
 * keep it that way: a size budget for SKILL.md, and every reference file reachable by name from it.
 *
 * Run: node --test scripts/type-skills.test.mjs
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = join(REPO, 'artifact-types');

/**
 * The most characters a type's SKILL.md body (without its front matter) may hold: about 5,500 tokens. Past it, move
 * what only some artifacts need into `reference/` instead of raising the number.
 */
export const SKILL_BUDGET = 22_000;

const body = (text) => text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
/**
 * The `reference/<file>` names a text mentions: the type's own folder, not a path that ends in one (the page type's
 * `artifact-type/reference/`, which travels inside each artifact).
 */
const named = (text) => new Set([...text.matchAll(/(?<![\w/.-])reference\/([A-Za-z0-9][A-Za-z0-9._-]*\.(?:md|json|txt))/g)].map((m) => m[1]));

const types = readdirSync(TYPES, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(join(TYPES, entry.name, 'SKILL.md')))
  .map((entry) => entry.name)
  .sort();

describe('type skills', () => {
  it('finds the built-in types', () => {
    assert.ok(types.length >= 9, types.join(', '));
  });

  for (const type of types) {
    const dir = join(TYPES, type);
    const skill = readFileSync(join(dir, 'SKILL.md'), 'utf8');
    const files = existsSync(join(dir, 'reference')) ? readdirSync(join(dir, 'reference')).filter((name) => !name.startsWith('.')).sort() : [];

    it(`${type}: SKILL.md stays within its budget`, () => {
      const size = body(skill).length;
      assert.ok(
        size <= SKILL_BUDGET,
        `artifact-types/${type}/SKILL.md holds ${size} characters, over the budget of ${SKILL_BUDGET}: every artifact of the type is created with all of it. Move what only some artifacts need into reference/<topic>.md and leave a line saying when to read it.`,
      );
    });

    it(`${type}: every reference file it names exists`, () => {
      const texts = [['SKILL.md', skill], ...files.filter((name) => name.endsWith('.md')).map((name) => [`reference/${name}`, readFileSync(join(dir, 'reference', name), 'utf8')])];
      for (const [from, text] of texts) {
        for (const name of named(text)) assert.ok(files.includes(name), `artifact-types/${type}/${from} names reference/${name}, which is not there`);
      }
    });

    it(`${type}: every reference file can be reached from SKILL.md`, () => {
      const reached = new Set();
      const queue = [...named(skill)];
      while (queue.length) {
        const name = queue.shift();
        if (reached.has(name) || !files.includes(name)) continue;
        reached.add(name);
        if (name.endsWith('.md')) queue.push(...named(readFileSync(join(dir, 'reference', name), 'utf8')));
      }
      const lost = files.filter((name) => !reached.has(name));
      assert.deepEqual(lost, [], `artifact-types/${type}/reference has files no instruction names (an agent never learns to read them): ${lost.join(', ')}`);
    });
  }
});
