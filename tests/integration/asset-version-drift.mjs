import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { equalInventory } from '../../core/state/unreal-inventory.mjs';

// Run after the completed disposable asset-versions fixture. Controlled drift
// affects only the new mesh package; the old mesh and other asset stay intact.
const workspace = resolve(process.argv[2]);
const fixture = JSON.parse(readFileSync(join(workspace, 'asset-fixture.json')));
const memory = new GameMemory(fixture.memory.grantFile), unreal = new UnrealProject(fixture.editor.grantFile);
const store = new ProductionStore(memory, { unreal }), registry = unreal.assetRegistry;
const [logical, , independent] = fixture.assets;
const projectId = memory.grant.projectId, editorId = unreal.project.id;
try {
  const before = unreal.observe(), old = registry.read(editorId, logical.id, 1), current = registry.read(editorId, logical.id, 2);
  const succeeded = memory.db.prepare("SELECT * FROM production_jobs WHERE status='succeeded'").all();
  const mixed = succeeded.find(job => store.task(job).external?.assets?.filter(asset => asset.assetId === logical.id).length === 2);
  const unrelated = succeeded.find(job => store.task(job).external?.assets?.some(asset => asset.assetId === independent.id));
  assert(mixed && unrelated);
  const file = join(workspace, 'Content', current.source.file), saved = readFileSync(file);
  try {
    writeFileSync(file, 'Controlled drift of version-2 mesh only');
    assert.equal(store.evidence(projectId, mixed.id).job.status, 'invalidated');
    assert.equal(store.evidence(projectId, unrelated.id).job.status, 'succeeded');
    assert.equal(registry.read(editorId, logical.id, 1).recordDigest, old.recordDigest);
    assert.throws(() => registry.read(editorId, logical.id, 2), { code: 'ASSET_INTEGRITY' });
  } finally { writeFileSync(file, saved); }
  assert(equalInventory(unreal.observe(), before));
  assert.equal(store.evidence(projectId, mixed.id).job.status, 'invalidated');
  assert.equal(registry.read(editorId, logical.id, 2).recordDigest, current.recordDigest);
  assert.deepEqual(registry.history(editorId, logical.id).map(item => item.recordDigest), [old.recordDigest, current.recordDigest]);
  console.log('PASS controlled version-specific package drift invalidates affected mixed-version evidence, preserves historical and independent asset evidence, does not revive invalidated work');
} finally { unreal.close(); memory.close(); }
