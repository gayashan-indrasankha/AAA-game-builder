import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { AssetImporter } from '../../core/state/asset-import.mjs';
import { equalInventory } from '../../core/state/unreal-inventory.mjs';
import { assertBlenderIdle } from '../../bridges/blender/geometry.mjs';

const workspace = resolve(process.argv[2]), fixture = JSON.parse(readFileSync(join(workspace, 'obj-import-fixture.json')));
const memory = new GameMemory(fixture.memory.grantFile), unreal = new UnrealProject(fixture.editor.grantFile);
const projectId = memory.grant.projectId, editorId = unreal.project.id, assetId = fixture.independentId;
let injected = false;
const store = new ProductionStore(memory, { unreal, afterEditorCommit: () => { injected = true; throw new Error('Controlled acknowledgement loss after durable Blender/Unreal review'); } });
const registry = unreal.assetRegistry, importer = new AssetImporter(registry);
const materialPackage = '/Game/AAAAssets/IndependentMaterial';
function proposal(version, active, dimensions) {
  const spec = { schemaVersion: 1, kind: 'right_tetrahedron', origin: [-10, 5, 20], dimensions };
  const preview = importer.inspectBlenderSpec(editorId, id(), spec, materialPackage);
  const requirement = { id: id(), description: 'Generate original local prop', bibleEntityIds: [assetId] };
  const snapshotArtifact = id(), reviewArtifact = id();
  const snapshot = { id: id(), title: 'Read approved asset canon', description: 'Local prerequisite', requirementIds: [requirement.id], dependsOnTaskIds: [],
    executor: 'canon.snapshot', requiredCapabilities: ['canon.snapshot'], authorizationScopes: ['bible.read', 'evidence.write'],
    bibleInputs: { game: false, worldRules: false, entityIds: [assetId] }, expectedArtifacts: [{ id: snapshotArtifact, kind: 'canon_snapshot', description: 'Canon' }],
    acceptanceCriteria: [{ id: id(), description: 'Snapshot present', check: 'artifact_present', artifactId: snapshotArtifact }], maxAttempts: 1, timeoutMs: 5000 };
  const generate = { id: id(), title: 'Prepare original Blender import', description: 'Real Blender and Unreal staged review', requirementIds: [requirement.id], dependsOnTaskIds: [snapshot.id],
    executor: 'blender.prepare_import', requiredCapabilities: ['blender.prepare_import'], authorizationScopes: ['bible.read', 'evidence.write', 'blender.execute', 'unreal.read', 'unreal.execute', 'unreal.write'],
    bibleInputs: { game: false, worldRules: false, entityIds: [assetId] }, expectedArtifacts: [{ id: reviewArtifact, kind: 'blender_review', description: 'Verified review receipt' }],
    acceptanceCriteria: [{ id: id(), description: 'Review present', check: 'artifact_present', artifactId: reviewArtifact }], maxAttempts: 2, timeoutMs: 420_000,
    external: { schemaVersion: 3, unrealProjectId: editorId, workspace, expectedEditorRevision: preview.editorRevision, levelIds: [],
      operation: { kind: 'prepare_blender_import', assetId, version, expectedActiveVersion: active, blender: preview.blender,
        materialPackage, materialDigest: preview.materialDigest, sourceDigest: preview.source.digest } } };
  return { planId: id(), proposalId: id(), projectId, expectedPlanRevision: null, bibleRevision: preview.bibleRevision, reason: 'Explicit owner-approved disposable plan',
    plan: { schemaVersion: 1, title: 'Blender review production fixture', requirements: [requirement], tasks: [snapshot, generate] } };
}
function approve(req) {
  store.propose(req);
  new ProductionStore(memory).decide(req.proposalId, req.bibleRevision, true);
  const [snapshot, generate] = store.listJobs(projectId, req.planId, 0).jobs;
  return { snapshot, generate };
}
const queue = job => store.queue({ projectId, jobId: job.id, requestId: id() });
const run = (req, requestId = id()) => store.runNext({ projectId, planId: req.planId, planRevision: 0, requestId });
const decision = review => ({ proposalId: review.proposalId, proposalDigest: review.proposalDigest, operationId: id() });
async function waitLaunch(jobId) {
  for (let i = 0; i < 400; i++) {
    const row = memory.db.prepare("SELECT operation_id FROM production_external_attempts WHERE job_id=? AND status='pending'").get(jobId);
    if (row && unreal.db.prepare('SELECT pid FROM operation_leases WHERE operation_id=?').get(row.operation_id)?.pid) return row.operation_id;
    await delay(25);
  }
  throw new Error('Blender job launch not observed');
}
async function waitIdle() {
  for (let i = 0; i < 90; i++) { try { assertBlenderIdle(); return; } catch { await delay(500); } }
  assertBlenderIdle();
}
try {
  if (process.argv[3] === '--child-run') {
    await store.runNext({ projectId, planId: process.argv[4], planRevision: 0, requestId: process.argv[5] });
  } else if (process.argv[3] === '--recovery') {
    const req = proposal(2, 1, [55, 78, 97]), jobs = approve(req);
    queue(jobs.snapshot); queue(jobs.generate); await run(req);
    const baseline = unreal.observe(), revision = unreal.state().revision;
    const controller = spawn(process.execPath, [resolve('tests/integration/blender-plan.mjs'), workspace, '--child-run', req.planId, id()], { windowsHide: true, stdio: 'ignore' });
    const closed = once(controller, 'close'), stopped = await waitLaunch(jobs.generate.id);
    controller.kill(); await closed; await waitIdle();
    assert.equal(unreal.pending().id, stopped);
    assert.equal(store.recover({ projectId, jobId: jobs.generate.id, requestId: id() }).status, 'reconciling');
    assert.throws(() => store.retry({ projectId, jobId: jobs.generate.id, requestId: id() }));
    await unreal.recover();
    assert.equal(store.recover({ projectId, jobId: jobs.generate.id, requestId: id() }).status, 'failed');
    assert.equal(store.retry({ projectId, jobId: jobs.generate.id, requestId: id() }).status, 'queued');
    const executing = run(req), second = await waitLaunch(jobs.generate.id);
    assert.notEqual(second, stopped);
    assert.equal(store.cancel({ projectId, jobId: jobs.generate.id, requestId: id() }).status, 'reconciling');
    await executing; await waitIdle();
    if (unreal.pending()) await unreal.recover();
    if (store.evidence(projectId, jobs.generate.id).job.status === 'reconciling') store.recover({ projectId, jobId: jobs.generate.id, requestId: id() });
    assert.equal(store.evidence(projectId, jobs.generate.id).job.status, 'cancelled');
    assert.equal(store.evidence(projectId, jobs.generate.id).externalAttempts.length, 2);
    assert.throws(() => store.retry({ projectId, jobId: jobs.generate.id, requestId: id() }));
    assert.equal(unreal.state().revision, revision); assert(equalInventory(unreal.observe(), baseline));
    assert.equal(registry.row(assetId, 2), null);
    console.log('PASS actual plan-bound Blender controller interruption, pending reconciliation, bounded retry with distinct operation and verified cancellation');
  } else {
  const req = proposal(1, 0, [42, 65, 73]), malformed = structuredClone(req);
  malformed.plan.tasks[1].external.operation.sourceDigest = '0'.repeat(64);
  assert.throws(() => store.propose(malformed));
  store.propose(req);
  assert.equal(store.proposal(projectId, req.proposalId).status, 'pending');
  await assert.rejects(run(req));
  const { snapshot, generate } = approve(req);
  assert.equal(queue(generate).status, 'blocked'); queue(snapshot);
  assert.equal((await run(req)).status, 'succeeded');
  const baseline = unreal.observe(), expected = unreal.state().revision, requestId = id();
  const result = await run(req, requestId);
  assert(injected); assert.equal(result.status, 'reconciling', JSON.stringify(result));
  const beforeRecovery = store.evidence(projectId, generate.id);
  const binding = beforeRecovery.externalAttempts[0].binding, review = registry.versionProposal(editorId, binding.operationId);
  assert.equal(review.status, 'pending'); assert.equal(review.candidate.productionBinding.jobId, generate.id);
  assert.throws(() => importer.approve(decision(review)), { code: 'BLENDER_REVIEW_CHANGED' });
  assert.equal((await run(req, requestId)).replayed, true);
  const recovered = store.recover({ projectId, jobId: generate.id, requestId: id() });
  assert.equal(recovered.status, 'succeeded', JSON.stringify(recovered)); assert(recovered.recovered);
  assert.equal(unreal.state().revision, expected); assert(equalInventory(unreal.observe(), baseline));
  const evidence = store.evidence(projectId, generate.id);
  assert.equal(evidence.artifacts[0].kind, 'blender_review'); assert.equal(evidence.externalAttempts.length, 1);
  const receipt = importer.approve(decision(review)), record = registry.read(editorId, assetId, 1);
  assert.equal(record.recordDigest, receipt.assetImport.recordDigest); assert.equal(record.productionBinding.planId, req.planId);
  assert.equal(store.evidence(projectId, generate.id).job.status, 'succeeded');
  console.log('PASS approved dependency-ordered genuine Blender/Unreal production review, exact operation ID, rejected premature publication, lost acknowledgement recovery and local immutable publication');

  const downstream = proposal(2, 1, [50, 77, 93]);
  const jobs = approve(downstream); queue(jobs.snapshot); queue(jobs.generate); await run(downstream);
  const reviewing = await run(downstream); assert.equal(reviewing.status, 'reconciling');
  const pending = store.evidence(projectId, jobs.generate.id).externalAttempts[0].binding;
  const pendingReview = registry.versionProposal(editorId, pending.operationId);
  const artifact = join(unreal.directory(pending.operationId), 'blender/mesh.blend'), bytes = readFileSync(artifact);
  try {
    writeFileSync(artifact, 'Controlled generated evidence drift after real review');
    assert.equal(store.recover({ projectId, jobId: jobs.generate.id, requestId: id() }).status, 'invalidated');
    assert.throws(() => importer.approve(decision(pendingReview)), { code: 'BLENDER_REVIEW_CHANGED' });
  } finally { writeFileSync(artifact, bytes); }
  assert.equal(registry.row(assetId, 2), null);
  assert.equal(registry.read(editorId, assetId, 1).recordDigest, record.recordDigest);
  console.log('PASS real second review with controlled evidence drift, fail-closed recovery, historical version preservation');
  }
} finally { unreal.close(); memory.close(); }
