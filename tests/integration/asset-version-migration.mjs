import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { AssetRegistry } from '../../core/state/asset-registry.mjs';
import { equalInventory } from '../../core/state/unreal-inventory.mjs';

// Use an existing disposable schema-3 fixture with previously registered v1
// assets. The explicit owner CLI must fence both journals without altering data.
const workspace = resolve(process.argv[2]);
const fixture = JSON.parse(readFileSync(join(workspace, 'asset-fixture.json')));
let memory = new GameMemory(fixture.memory.grantFile);
const before = new UnrealProject(fixture.editor.grantFile);
assert.equal(before.project.schemaVersion, 3);
const registry = new AssetRegistry(before, memory);
const records = fixture.assets.map(asset => registry.row(asset.id)).filter(Boolean);
assert(records.length > 0);
const inventory = before.observe(), state = before.state(), permissions = before.project.permissions, generation = before.project.generation;
const bible = memory.current();
const oldGrant = memory.grant;
before.close();
function migrate() {
  const result = spawnSync(process.execPath, [resolve('scripts/unreal-project.mjs'), 'enable-asset-versions', '--grant', fixture.editor.grantFile,
    '--memory-grant', fixture.memory.grantFile], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
try {
  const migrated = migrate();
  assert.equal(migrated.schemaVersion, 4); assert.equal(migrated.generation, generation + 1);
  assert.throws(() => memory.authorize(oldGrant.projectId), { code: 'UNAUTHORIZED' });
  memory.close(); memory = new GameMemory(fixture.memory.grantFile);
  assert.equal(memory.grant.grantRevision, oldGrant.grantRevision + 1);
  assert.equal(memory.grant.allowJobs, oldGrant.allowJobs); assert.equal(memory.grant.allowProposals, oldGrant.allowProposals);
  assert.deepEqual(migrate(), migrated);
  assert.equal(memory.db.prepare('SELECT schema_version FROM production_meta').get().schema_version, 4);
  const next = new UnrealProject(fixture.editor.grantFile);
  try {
    assert.deepEqual(next.project.permissions, permissions);
    assert.deepEqual(next.state(), state);
    assert(equalInventory(next.observe(), inventory));
    const reopened = new AssetRegistry(next, memory);
    for (const [index, asset] of fixture.assets.filter(asset => records.some(row => row.asset_id === asset.id)).entries())
      assert.deepEqual(reopened.row(asset.id), records[index]);
  } finally { next.close(); }
  assert.deepEqual(memory.current(), bible);
  const prior = resolve('dist/0.1.4-final/codex-marketplace/plugins/aaa-game-builder/runtime');
  const { UnrealProject: OldEditor } = await import(pathToFileURL(join(prior, 'core/state/unreal-project.mjs')));
  const { GameMemory: OldMemory } = await import(pathToFileURL(join(prior, 'core/state/game-memory.mjs')));
  const { ProductionStore: OldProduction } = await import(pathToFileURL(join(prior, 'core/orchestration/production-store.mjs')));
  assert.throws(() => new OldEditor(fixture.editor.grantFile));
  const old = new OldMemory(fixture.memory.grantFile);
  try { assert.throws(() => new OldProduction(old), { code: 'UNSUPPORTED_SCHEMA' }); }
  finally { old.close(); }
  console.log('PASS explicit owner migration of both journals, previous runtime rejected before new proposals, v1 records, permissions, Bible and editor inventory preserved');
} finally { memory.close(); }
