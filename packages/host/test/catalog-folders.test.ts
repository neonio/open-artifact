/**
 * Migration 14 (library folders) over a catalog at version 13: the tables come, the artifacts, shares, links and their
 * members already there stay as they were, every artifact is at the top level, and nothing about who may open them
 * changes.
 */

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { effectiveRole } from '../src/core/authz/roles.ts';
import { Catalog } from '../src/core/catalog/catalog.ts';
import { MIGRATIONS, migrate } from '../src/core/catalog/schema.ts';
import { openSqlite } from '../src/node/sqlite.ts';

const KEYS = ['k'.repeat(32)];
const CONFIG = { linkMaxRole: 'editor' as const, publicAccess: false };

test('migration 14 comes on a catalog at 13 and leaves its artifacts, shares and links as they were', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'open-artifacts-host-folders-migration-'));
  const driver = openSqlite(join(dir, 'catalog.db'));
  try {
    await migrate(driver, MIGRATIONS.filter((m) => m.version <= 13));
    const old = new Catalog(driver, { signingKeys: KEYS });
    const ada = await old.createUser({ name: 'Ada', email: 'ada@example.com', emailVerified: true });
    const bob = await old.createUser({ name: 'Bob', email: 'bob@example.com', emailVerified: true });
    // At 13 the row has no folder column: insert it as a catalog of that version would.
    await driver.run(
      "INSERT INTO artifacts (id, type, title, owner_user, general_access, settings_json, grants_version, created_at, updated_at) VALUES ('art_migrated0000000001', 'whiteboard', 'Old', ?, 'link', '{}', 3, '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z')",
      [ada.id],
    );
    await old.upsertGrant({ artifactId: 'art_migrated0000000001', subjectKind: 'user', subject: bob.id, role: 'commenter', createdBy: ada.id });
    const { link } = await old.createLink('art_migrated0000000001', 'viewer');
    const before = await old.getArtifact('art_migrated0000000001');

    assert.deepEqual(await migrate(driver), [14, 15, 16, 17, 18]);
    assert.deepEqual(await migrate(driver), [], 'once');
    const catalog = new Catalog(driver, { signingKeys: KEYS });
    assert.deepEqual(await catalog.getArtifact('art_migrated0000000001'), before);
    assert.equal(await catalog.artifactFolderId('art_migrated0000000001'), null);
    assert.equal((await catalog.listGrants('art_migrated0000000001')).length, 1);
    assert.equal((await catalog.listLinks('art_migrated0000000001'))[0]?.id, link.id);
    for (const table of ['folders', 'folder_grants', 'folder_links', 'folder_guests', 'folder_pins']) {
      assert.deepEqual(await driver.all(`SELECT * FROM ${table}`), [], table);
    }

    // Bob's list and role read as before: no folder anywhere.
    const listed = await catalog.listArtifactsWithAccess({ id: bob.id, email: bob.email, emailVerified: true });
    assert.deepEqual(listed.rows.map((r) => [r.id, r.folderId]), [['art_migrated0000000001', null]]);
    assert.deepEqual(listed.folders, { folders: [], grants: [], links: [], guests: [] });
    const principal = { kind: 'user' as const, id: bob.id, name: 'Bob', email: 'bob@example.com', emailVerified: true, siteRole: 'member' as const };
    assert.equal(effectiveRole(principal, listed.rows[0]!, listed.grants, CONFIG), 'commenter');
    assert.deepEqual((await catalog.listArtifactsFor({ id: bob.id })).map((r) => r.id), ['art_migrated0000000001']);

    // And the new tables take folders.
    const folder = await catalog.createFolder({ name: 'Kept', createdBy: ada.id });
    await catalog.moveArtifactToFolder('art_migrated0000000001', folder.id);
    assert.equal(await catalog.artifactFolderId('art_migrated0000000001'), folder.id);
  } finally {
    driver.close();
    await rm(dir, { recursive: true, force: true });
  }
});
