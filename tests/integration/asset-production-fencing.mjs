import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject, updateUnrealPermissions } from '../../core/state/unreal-project.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { bindingForAsset } from '../../core/schemas/asset-registry.mjs';
import { equalInventory, publishResource } from '../../core/state/unreal-inventory.mjs';
import { assertEditorIdle } from '../../bridges/unreal/production-editor.mjs';

const workspace = resolve(process.argv[2]);
const fixture = JSON.parse(readFileSync(join(workspace, 'asset-fixture.json')));
let memory = new GameMemory(fixture.memory.grantFile);
let unreal = new UnrealProject(fixture.editor.grantFile), store = new ProductionStore(memory, { unreal });
const projectId = memory.grant.projectId, unrealProjectId = unreal.project.id;
const memoryOnly = process.argv[3] === '--memory-revoke-only';
const conflictOnly = process.argv[3] === '--committed-conflict-only';
if (process.argv[3] && !memoryOnly && !conflictOnly) {
  try { await store.runNext(JSON.parse(process.argv[3])); } finally { unreal.close(); memory.close(); }
  process.exit(0);
}
const registry = unreal.assetRegistry;
const records = fixture.assets.map(asset => registry.read(unrealProjectId, asset.id));
const [sphere, cone] = records.map(bindingForAsset);
const levels = Object.values(JSON.parse(unreal.state().levels));
const references = [sphere, cone].map(asset => {
  const level = levels.find(item => item.actors.some(actor => actor.assetId === asset.assetId));
  return { levelId: level.levelId, actorId: level.actors.find(actor => actor.assetId === asset.assetId).actorId };
});
const baseline = unreal.observe(), revision = unreal.state().revision;
const request = planId => ({ projectId, planId, planRevision: 0, requestId: id() });
const action = jobId => ({ projectId, jobId, requestId: id() });
const state = jobId => store.evidence(projectId, jobId).job.status;
function approve(assets = [sphere], refs = [references[0]], expectedRevision = revision) {
  const artifactId = id(), requirementId = id(), planId = id(), proposalId = id();
  const task = { id: id(), title: 'Asset transform fault fixture', description: 'Disposable owner-approved operation', requirementIds: [requirementId],
    dependsOnTaskIds: [], executor: 'unreal.set_asset_transform', requiredCapabilities: ['unreal.set_asset_transform'],
    authorizationScopes: ['bible.read', 'evidence.write', 'unreal.read', 'unreal.execute', 'unreal.write'],
    bibleInputs: { game: false, worldRules: false, entityIds: assets.map(asset => asset.assetId) },
    expectedArtifacts: [{ id: artifactId, kind: 'unreal_receipt', description: 'Required editor receipt' }],
    acceptanceCriteria: [{ id: id(), description: 'Receipt exists', check: 'artifact_present', artifactId }], maxAttempts: 2, timeoutMs: 240_000,
    external: { schemaVersion: 2, unrealProjectId, workspace, expectedEditorRevision: expectedRevision, levelIds: refs.map(ref => ref.levelId), assets,
      operation: { kind: 'apply', changes: refs.map(ref => ({ ...ref, kind: 'set_transform', transform: { position: [600, 80, 100], rotation: [15, 20, 30], scale: [1, 1, 1] } })) } } };
  store.propose({ projectId, planId, proposalId, expectedPlanRevision: null, bibleRevision: memory.current().revision,
    reason: 'Explicit disposable owner fault test', plan: { schemaVersion: 1, title: task.title,
      requirements: [{ id: requirementId, description: 'Verify authorization and reconciliation', bibleEntityIds: [] }], tasks: [task] } });
  store.decide(proposalId, memory.current().revision, true);
  const jobId = store.listJobs(projectId, planId, 0).jobs[0].id;
  store.queue(action(jobId));
  return { planId, jobId };
}
async function launched(jobId) {
  for (let tick = 0; tick < 200; tick++) {
    const row = memory.db.prepare('SELECT operation_id FROM production_external_attempts WHERE job_id=? ORDER BY rowid DESC').get(jobId);
    if (row && unreal.db.prepare('SELECT pid FROM operation_leases WHERE operation_id=?').get(row.operation_id)?.pid) return row.operation_id;
    await delay(100);
  }
  throw new Error('Actual editor process did not launch');
}
async function idle() {
  for (let tick = 0; tick < 100; tick++) {
    try { assertEditorIdle(); return; } catch { await delay(1000); }
  }
  throw new Error('Editor process remains active');
}
const unchanged = () => { assert.equal(unreal.state().revision, revision); assert(equalInventory(unreal.observe(), baseline)); };
async function memoryRevocation() {
  const revoke = approve(), running = store.runNext(request(revoke.planId));
  await launched(revoke.jobId);
  const owner = new GameMemory(fixture.memory.grantFile);
  try { owner.setJobAuthorization(false); } finally { owner.close(); }
  assert.equal((await running).status, 'reconciling'); unchanged();
  memory.close();
  const current = new GameMemory(fixture.memory.grantFile);
  try { current.setJobAuthorization(true); } finally { current.close(); }
  memory = new GameMemory(fixture.memory.grantFile);
  store = new ProductionStore(memory, { unreal });
  assert.equal(store.recover(action(revoke.jobId)).status, 'failed'); unchanged();
  console.log('PASS actual memory job grant revocation during asset execution, unchanged editor state and fresh-grant reconciliation');
}
async function committedConflict() {
  const work = approve(), input = request(work.planId);
  const child = spawnSync(process.execPath, [resolve('tests/integration/asset-production.mjs'), workspace, JSON.stringify(input)],
    { encoding: 'utf8', timeout: 300_000 });
  assert.equal(child.status, 91, child.stderr);
  const link = memory.db.prepare('SELECT * FROM production_external_attempts WHERE job_id=?').get(work.jobId);
  const saved = unreal.db.prepare('SELECT expected,status FROM operations WHERE id=?').get(link.operation_id);
  assert.equal(saved.status, 'committed');
  const committed = unreal.observe();
  try {
    unreal.db.prepare('UPDATE operations SET expected=? WHERE id=?').run(saved.expected + 1, link.operation_id);
    assert.equal(store.recover(action(work.jobId)).status, 'invalidated');
    assert.equal((await store.runNext(input)).operationId, link.operation_id);
    assert.equal(unreal.state().revision, revision + 1);
    assert(equalInventory(unreal.observe(), committed));
  } finally { unreal.db.prepare('UPDATE operations SET expected=? WHERE id=?').run(saved.expected, link.operation_id); }
  console.log('PASS controlled mismatch in committed asset operation baseline rejects lost-ack acceptance without replay or overwriting live maps');
}
async function editorFencing() {
  const stale = approve([sphere], [references[0]], revision - 1);
  assert.equal((await store.runNext(request(stale.planId))).status, 'invalidated'); unchanged();
  const before = approve();
  assert.equal(store.cancel(action(before.jobId)).status, 'cancelled');
  await assert.rejects(store.runNext(request(before.planId)), { code: 'NO_READY_JOB' }); unchanged();
  const cancel = approve(), running = store.runNext(request(cancel.planId));
  await launched(cancel.jobId);
  assert.equal(store.cancel(action(cancel.jobId)).status, 'reconciling');
  assert.equal((await running).status, 'cancelled'); unchanged();
  console.log('PASS stale editor revision and actual asset job cancellation before launch and during staging');

  const interrupted = approve(), input = request(interrupted.planId);
  const child = spawn(process.execPath, [resolve('tests/integration/asset-production-fencing.mjs'), workspace, JSON.stringify(input)], { stdio: 'ignore', windowsHide: true });
  const exited = once(child, 'close');
  await launched(interrupted.jobId);
  await assert.rejects(store.runNext(request(interrupted.planId)), { code: 'NO_READY_JOB' });
  child.kill(); await exited; await idle();
  assert.equal(store.recover(action(interrupted.jobId)).status, 'reconciling');
  assert.throws(() => store.retry(action(interrupted.jobId)), { code: 'INVALID_STATE' });
  await unreal.recover(); unchanged();
  assert.equal(store.recover(action(interrupted.jobId)).status, 'failed');
  console.log('PASS actual controller interruption, concurrent claim fencing and owner reconciliation before retry');

  const partial = approve([sphere, cone], references);
  const broken = new UnrealProject(fixture.editor.grantFile, { publisher: (...args) => {
    publishResource(...args); throw new Error('Controlled interruption after first real map replacement');
  } });
  try {
    const faulty = new ProductionStore(memory, { unreal: broken });
    assert.equal((await faulty.runNext(request(partial.planId))).status, 'reconciling');
    assert(!equalInventory(unreal.observe(), baseline));
    assert.equal(store.recover(action(partial.jobId)).status, 'reconciling');
    assert.throws(() => store.retry(action(partial.jobId)), { code: 'INVALID_STATE' });
  } finally { broken.close(); }
  await unreal.recover(); unchanged();
  assert.equal(store.recover(action(partial.jobId)).status, 'failed');
  console.log('PASS real two-map asset-aware candidate partial publication, fail-closed retry and byte-exact restoration');

  const drift = approve(), driftRun = store.runNext(request(drift.planId));
  await launched(drift.jobId);
  const material = join(workspace, 'Content', records[0].dependencies.find(dep => dep.class === 'Material').resource.file);
  const saved = readFileSync(material);
  try {
    writeFileSync(material, 'Controlled material modification while actual editor is staging');
    const result = await driftRun;
    assert.equal(result.status, 'reconciling');
    assert.equal(unreal.state().revision, revision);
    assert.throws(() => store.retry(action(drift.jobId)), { code: 'INVALID_STATE' });
    if (unreal.pending()) await assert.rejects(unreal.recover(), { code: 'RECOVERY_CONFLICT' });
  } finally { writeFileSync(material, saved); }
  if (unreal.pending()) await unreal.recover();
  assert.equal(store.recover(action(drift.jobId)).status, 'failed'); unchanged();
  console.log('PASS material drift during real editor staging prevents publication and blocks retry pending reconciliation');

  const revoke = approve(), revokedRun = store.runNext(request(revoke.planId));
  await launched(revoke.jobId);
  updateUnrealPermissions(fixture.editor.grantFile, { read: true, execute: true, write: false, rollback: true });
  assert.equal((await revokedRun).status, 'reconciling');
  unreal.close();
  // The revoked session cannot validate asset evidence under its old grant.
  // A new session with the current read grant can settle the unchanged state.
  unreal = new UnrealProject(fixture.editor.grantFile); store = new ProductionStore(memory, { unreal });
  assert.equal(store.recover(action(revoke.jobId)).status, 'failed');
  unreal.close();
  updateUnrealPermissions(fixture.editor.grantFile, { read: true, execute: true, write: true, rollback: true });
  unreal = new UnrealProject(fixture.editor.grantFile); store = new ProductionStore(memory, { unreal }); unchanged();
  assert.equal(state(revoke.jobId), 'failed');
  console.log('PASS actual editor grant revocation during asset-aware execution prevents unauthorized publication');
}
try {
  if (conflictOnly) await committedConflict();
  else {
    if (!memoryOnly) await editorFencing();
    await memoryRevocation();
  }
} finally { unreal.close(); memory.close(); }
