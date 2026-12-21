import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { levelFile } from '../../core/schemas/unreal-operation.mjs';

// Local verification of the actual installed-host production fixture. An optional
// explicit test-owner rollback runs only after lifecycle/state verification.
const workspace = resolve(process.argv[2]);
const fixture = JSON.parse(readFileSync(join(workspace, 'asset-fixture.json')));
const ids = JSON.parse(readFileSync(join(workspace, 'external-host-fixture.json')));
assert(ids.asset, 'Use the disposable asset-aware installed-host fixture');
const memory = new GameMemory(fixture.memory.grantFile), unreal = new UnrealProject(fixture.editor.grantFile);
const store = new ProductionStore(memory, { unreal });
const read = jobId => store.evidence(ids.projectId, jobId);
try {
  const placed = read(ids.createJobId), inspected = read(ids.inspectJobId);
  assert.equal(placed.job.status, 'succeeded'); assert.equal(inspected.job.status, 'succeeded');
  assert(placed.externalVerified && inspected.externalVerified);
  const p = placed.artifacts[0].payload, i = inspected.artifacts[0].payload;
  assert.deepEqual(p.assetDependencies, [ids.asset]); assert.deepEqual(i.assetDependencies, p.assetDependencies);
  assert.deepEqual(i.resourceDigests, p.resourceDigests);
  assert.deepEqual(i.receipt.levels, p.receipt.levels);
  assert.equal(p.receipt.levels[0].actors[0].actorId, ids.actorId);
  assert.equal(unreal.state().revision, ids.expectedRevision);
  assert.equal(unreal.evidence(ids.unrealProjectId, p.operationId).status, 'committed');
  assert.equal(placed.externalAttempts.length, 1); assert.equal(inspected.externalAttempts.length, 1);
  assert(!unreal.pending());
  if (ids.independentJobId) {
    const independent = read(ids.independentJobId);
    assert.equal(independent.job.status, 'succeeded');
    assert(independent.externalVerified);
  }
  const readMemory = new GameMemory(fixture.memory.grantFile, { readOnly: true });
  const readEditor = new UnrealProject(fixture.editor.grantFile, { readOnly: true });
  try {
    const readOnly = new ProductionStore(readMemory, { unreal: readEditor });
    assert.equal(readOnly.evidence(ids.projectId, ids.createJobId).externalVerified, false);
    assert.equal(readOnly.evidence(ids.projectId, ids.inspectJobId).externalVerified, false);
  } finally { readEditor.close(); readMemory.close(); }
  console.log('PASS same accepted registered asset binding, actor, map fingerprint and two distinct operation identities persisted across both installed hosts');
  if (process.argv.includes('--rollback')) {
    const prior = unreal.observe(), map = levelFile(ids.levelId);
    await unreal.rollback({ projectId: ids.unrealProjectId, operationId: id(), expectedRevision: ids.expectedRevision,
      checkpointId: p.checkpointId });
    assert.equal(read(ids.createJobId).job.status, 'invalidated');
    assert.equal(read(ids.inspectJobId).job.status, 'invalidated');
    assert.equal(read(ids.createJobId).artifacts.length, 1);
    const after = unreal.observe();
    assert.notEqual(after[map], prior[map]);
    assert.deepEqual(Object.entries(after).filter(([name]) => name !== map), Object.entries(prior).filter(([name]) => name !== map));
    assert.equal(unreal.assetRegistry.read(ids.unrealProjectId, ids.asset.assetId).recordDigest, ids.asset.recordDigest);
    if (ids.independentJobId) assert.equal(read(ids.independentJobId).job.status, 'succeeded');
    console.log('PASS actual map rollback invalidates both installed-host jobs, retains history and preserves all other resources');
  }
} finally { unreal.close(); memory.close(); }
