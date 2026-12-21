import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';

// Controlled test only, exclusively against the disposable installed-host fixture.
const [memoryGrant, unrealGrant] = process.argv.slice(2).map(value => resolve(value));
const memory = new GameMemory(memoryGrant), unreal = new UnrealProject(unrealGrant);
try {
  const ids = JSON.parse(readFileSync(join(memory.grant.workspace, 'external-host-fixture.json'), 'utf8'));
  const store = new ProductionStore(memory, { unreal });
  const artifact = memory.db.prepare('SELECT * FROM production_artifacts WHERE job_id=?').get(ids.createJobId);
  assert(artifact && unreal.state().revision === ids.expectedRevision);
  try {
    memory.db.prepare('UPDATE production_artifacts SET payload=? WHERE job_id=? AND artifact_id=?')
      .run(JSON.stringify({ deliberatelyCorrupted: true }), ids.createJobId, artifact.artifact_id);
    await assert.rejects(store.runNext({ projectId: ids.projectId, planId: ids.planId, planRevision: 0,
      requestId: ids.inspectRequestId }), { code: 'DEPENDENCY_CHANGED' });
    assert.equal(unreal.state().revision, ids.expectedRevision);
  } finally {
    memory.db.prepare('UPDATE production_artifacts SET payload=? WHERE job_id=? AND artifact_id=?')
      .run(artifact.payload, ids.createJobId, artifact.artifact_id);
  }
  console.log('PASS controlled dependency receipt corruption rejected before editor launch; original fixture evidence restored');
} finally { unreal.close(); memory.close(); }
