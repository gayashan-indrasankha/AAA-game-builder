import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFileSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { bindingForAsset } from '../../core/schemas/asset-registry.mjs';
import { equalInventory } from '../../core/state/unreal-inventory.mjs';
import { digest } from '../../core/state/production-journal.mjs';

const workspace = resolve(process.argv[2]);
const fixture = JSON.parse(readFileSync(join(workspace, 'asset-fixture.json')));
const memory = new GameMemory(fixture.memory.grantFile), unreal = new UnrealProject(fixture.editor.grantFile);
const store = new ProductionStore(memory, { unreal }), registry = unreal.assetRegistry;
const projectId = memory.grant.projectId, unrealProjectId = unreal.project.id;
const [sphere, cone, cylinder] = fixture.assets.map(asset => registry.read(unrealProjectId, asset.id));
const baseline = unreal.observe();
function propose(record) {
  const pin = bindingForAsset(record), artifactId = id(), requirementId = id(), planId = id(), proposalId = id();
  const task = { id: id(), title: 'Independent asset inspection', description: 'Verify current registered geometry and dependency proof',
    requirementIds: [requirementId], dependsOnTaskIds: [], executor: 'unreal.inspect_registered_assets', requiredCapabilities: ['unreal.inspect_registered_assets'],
    authorizationScopes: ['bible.read', 'evidence.write', 'unreal.read', 'unreal.execute'], bibleInputs: { game: false, worldRules: false, entityIds: [pin.assetId] },
    expectedArtifacts: [{ id: artifactId, kind: 'unreal_receipt', description: 'Verified mesh receipt' }],
    acceptanceCriteria: [{ id: id(), description: 'Receipt exists', check: 'artifact_present', artifactId }], maxAttempts: 1, timeoutMs: 240_000,
    external: { schemaVersion: 2, unrealProjectId, workspace, expectedEditorRevision: unreal.state().revision,
      levelIds: [], assets: [pin], operation: { kind: 'inspect_assets' } } };
  const bibleRevision = memory.current().revision;
  store.propose({ projectId, planId, proposalId, expectedPlanRevision: null, bibleRevision, reason: 'Synthetic integrity test',
    plan: { schemaVersion: 1, title: task.title, requirements: [{ id: requirementId, description: 'Verify registry state', bibleEntityIds: [] }], tasks: [task] } });
  return { planId, proposalId, bibleRevision };
}
async function accept(record) {
  const { planId, proposalId, bibleRevision } = propose(record);
  store.decide(proposalId, bibleRevision, true);
  const jobId = store.listJobs(projectId, planId, 0).jobs[0].id;
  store.queue({ projectId, jobId, requestId: id() });
  assert.equal((await store.runNext({ projectId, planId, planRevision: 0, requestId: id() })).status, 'succeeded');
  return jobId;
}
const evidence = jobId => store.evidence(projectId, jobId);
try {
  const coneJob = await accept(cone), cylinderJob = await accept(cylinder), sphereJob = await accept(sphere);
  const mesh = join(workspace, 'Content', cone.source.file), held = mesh + '.controlled-test-hold';
  try {
    renameSync(mesh, held);
    assert.equal(evidence(coneJob).job.status, 'invalidated');
    assert.equal(evidence(sphereJob).job.status, 'succeeded');
    assert.equal(evidence(cylinderJob).job.status, 'succeeded');
    assert.equal(evidence(coneJob).externalVerified, false);
  } finally { renameSync(held, mesh); }
  assert(equalInventory(unreal.observe(), baseline));
  assert.equal(evidence(coneJob).job.status, 'invalidated');
  console.log('PASS missing registered mesh invalidates its own accepted inspection, preserving unrelated shared-material and independent mesh evidence');

  const original = memory.db.prepare('SELECT artifact_id,payload,digest FROM production_artifacts WHERE job_id=?').get(cylinderJob);
  const changed = JSON.parse(original.payload); changed.editorRevision += 100;
  // Controlled local test changes the payload and recomputes its row digest.
  // The independent successful attempt evidence and receipt must still fence it.
  try {
    memory.db.prepare('UPDATE production_artifacts SET payload=?,digest=? WHERE job_id=? AND artifact_id=?').run(JSON.stringify(changed), digest(changed), cylinderJob, original.artifact_id);
    assert.equal(evidence(cylinderJob).job.status, 'invalidated');
    assert.equal(evidence(sphereJob).job.status, 'succeeded');
  } finally { memory.db.prepare('UPDATE production_artifacts SET payload=?,digest=? WHERE job_id=? AND artifact_id=?').run(original.payload, original.digest, cylinderJob, original.artifact_id); }
  assert.equal(evidence(cylinderJob).job.status, 'invalidated');
  console.log('PASS controlled accepted asset receipt corruption invalidates the exact job while preserving unrelated accepted evidence');

  const { revision, bible } = memory.read(projectId);
  const revised = bible.assets.find(asset => asset.id === sphere.assetId);
  revised.provenance.source += ' Revised by the disposable owner.';
  const proposalId = id();
  memory.propose({ projectId, proposalId, expectedRevision: revision, reason: 'Synthetic provenance change', candidate: bible });
  memory.decide(proposalId, revision, true);
  assert.throws(() => registry.read(unrealProjectId, sphere.assetId), { code: 'STALE_ASSET' });
  assert.throws(() => propose(sphere), { code: 'STALE_ASSET' });
  assert.equal(registry.read(unrealProjectId, cone.assetId).recordDigest, cone.recordDigest);
  assert.equal(evidence(sphereJob).job.status, 'invalidated');
  assert(equalInventory(unreal.observe(), baseline));
  console.log('PASS approved provenance change fences stale asset binding and preserves unrelated registered bytes and history');
} finally { unreal.close(); memory.close(); }
