import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { GameMemory, initializeMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject, registerUnrealProject, updateUnrealPermissions } from '../../core/state/unreal-project.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { levelFile } from '../../core/schemas/unreal-operation.mjs';
import { fileDigest, publishResource, equalInventory } from '../../core/state/unreal-inventory.mjs';

const { values } = parseArgs({ options: { 'unreal-root': { type: 'string' }, child: { type: 'string' },
  'memory-grant': { type: 'string' }, 'unreal-grant': { type: 'string' }, request: { type: 'string' },
  'lost-ack-only': { type: 'boolean' } } });
const id = randomUUID;
if (values.child) {
  const memory = new GameMemory(values['memory-grant']), unreal = new UnrealProject(values['unreal-grant']);
  try {
    const store = new ProductionStore(memory, { unreal,
      afterEditorCommit: values.child === 'lost-ack' ? () => process.exit(91) : undefined });
    await store.runNext(JSON.parse(values.request));
  } finally { unreal.close(); memory.close(); }
  process.exit(0);
}
if (!values['unreal-root']) throw new Error('Supply verified Unreal root');
const workspace = resolve('.phase0-local', 'External Production ' + id());
mkdirSync(join(workspace, 'Content'), { recursive: true });
const descriptor = join(workspace, 'ExternalProduction.uproject');
const plugins = { PythonScriptPlugin: true, EditorScriptingUtilities: true, ModelContextProtocol: false,
  AllToolsets: false, EditorToolset: false, FileSystemToolset: false, ShellToolset: false, AndroidFileServer: false };
writeFileSync(descriptor, JSON.stringify({ FileVersion: 3, Description: 'Original production executor fixture',
  Plugins: Object.entries(plugins).map(([Name, Enabled]) => ({ Name, Enabled })) }));
const note = join(workspace, 'Content/OwnerNote.txt');
writeFileSync(note, 'Original unrelated resource');
const engine = registerUnrealProject(descriptor, resolve(values['unreal-root']), { read: true, execute: true, write: true, rollback: true });
const bible = { schemaVersion: 1, game: { title: 'External production coast', premise: 'Original fixture',
  genre: 'Adventure', creativePillars: ['Exploration'], mechanics: [], artDirection: 'Minimal',
  audioDirection: 'Wind', targetPlatforms: ['Windows'], ratingTarget: null, performanceTarget: null },
world: { coordinateSystem: 'Engine', units: 'centimeters', rules: [], locations: [], connections: [] },
characters: [], chapters: [], scenes: [], assets: [] };
const memoryGrant = initializeMemory(workspace, bible, { allowProposals: true, allowJobs: true });
const projectId = memoryGrant.projectId;
let memory = new GameMemory(memoryGrant.grantFile), unreal = new UnrealProject(engine.grantFile);
let store = new ProductionStore(memory, { unreal });
console.log('Disposable grants:', memoryGrant.grantFile, engine.grantFile);
const req = { id: id(), description: 'Build managed original scene', bibleEntityIds: [] };
const levelA = id(), levelB = id(), cube = id();
const transform = { position: [10, 20, 30], rotation: [0, 0, 0], scale: [1, 1, 1] };
const changed = { position: [120, -40, 80], rotation: [10, 15, 30], scale: [2, 1, 1] };
function external(name, rev, levels, changes, dependencies = [], timeoutMs = 180_000) {
  const artifact = id();
  return { id: id(), title: name, description: 'Locally approved Unreal work', requirementIds: [req.id],
    dependsOnTaskIds: dependencies.map(task => task.id), executor: name, requiredCapabilities: [name],
    authorizationScopes: ['bible.read', 'evidence.write', 'unreal.read', 'unreal.execute', ...(changes ? ['unreal.write'] : [])],
    bibleInputs: { game: true, worldRules: false, entityIds: [] },
    expectedArtifacts: [{ id: artifact, kind: 'unreal_receipt', description: 'Verified resource receipt' }],
    acceptanceCriteria: [{ id: id(), description: 'Receipt exists', check: 'artifact_present', artifactId: artifact }],
    maxAttempts: 2, timeoutMs, external: { schemaVersion: 1, unrealProjectId: engine.projectId,
      workspace, expectedEditorRevision: rev, levelIds: levels,
      operation: changes ? { kind: 'apply', changes } : { kind: 'inspect' } } };
}
function approve(tasks, title) {
  const planId = id(), proposalId = id();
  store.propose({ projectId, proposalId, planId, expectedPlanRevision: null, bibleRevision: 0, reason: 'Synthetic local owner approval',
    plan: { schemaVersion: 1, title, requirements: [req], tasks } });
  store.decide(proposalId, 0, true);
  return planId;
}
const jobs = planId => store.listJobs(projectId, planId, 0).jobs;
const job = (planId, task) => jobs(planId).find(row => row.task_id === task.id);
const queue = (planId, task) => store.queue({ projectId, jobId: job(planId, task).id, requestId: id() });
const input = planId => ({ projectId, planId, planRevision: 0, requestId: id() });
const recover = jobId => store.recover({ projectId, jobId, requestId: id() });
const detail = jobId => store.evidence(projectId, jobId);
const script = resolve('tests/integration/external-production.mjs');
const childArgs = (kind, request) => [script, '--child', kind, '--memory-grant', memoryGrant.grantFile,
  '--unreal-grant', engine.grantFile, '--request', JSON.stringify(request)];
const createA = external('unreal.create_level', 0, [levelA], [{ kind: 'create_level', levelId: levelA }]);
const createB = external('unreal.create_level', 1, [levelB], [{ kind: 'create_level', levelId: levelB }]);
const place = external('unreal.place_cube', 2, [levelA], [{ kind: 'place_cube', levelId: levelA, actorId: cube, transform }], [createA]);
const move = external('unreal.set_transform', 3, [levelA], [{ kind: 'set_transform', levelId: levelA, actorId: cube, transform: changed }], [place]);
const verify = external('unreal.inspect', 4, [levelA], null, [move]);
try {
  const planId = approve([createA, createB, place, move, verify], 'Approved real editor production');
  assert.equal(queue(planId, move).status, 'blocked');
  queue(planId, createA); queue(planId, createB); queue(planId, place); queue(planId, verify);
  const firstRequest = input(planId);
  // Actual separate process exits immediately after Unreal's durable COMMIT,
  // before the production database transaction can commit.
  const worker = spawnSync(process.execPath, childArgs('lost-ack', firstRequest), { encoding: 'utf8', timeout: 240_000 });
  assert.equal(worker.status, 91, worker.stderr);
  assert.equal(unreal.state().revision, 1);
  const firstJob = job(planId, createA);
  const link = detail(firstJob.id).externalAttempts[0];
  assert.equal(link.status, 'pending');
  assert.equal(unreal.evidence(engine.projectId, link.operation_id).status, 'committed');
  assert.equal((await store.runNext(firstRequest)).operationId, link.operation_id);
  const recoveryRequest = { projectId, jobId: firstJob.id, requestId: id() };
  assert.equal(store.recover(recoveryRequest).status, 'succeeded');
  assert(store.recover(recoveryRequest).replayed);
  assert.equal(unreal.state().revision, 1);
  assert.equal(detail(firstJob.id).artifacts.length, 1);
  assert.equal((await store.runNext(firstRequest)).status, 'succeeded');
  console.log('PASS real job-to-editor commit, actual controller exit, lost acknowledgement reconciliation and idempotent replay');
  if (values['lost-ack-only']) { unreal.close(); memory.close(); process.exit(0); }
  for (const task of [createB, place, move, verify]) {
    const result = await store.runNext(input(planId));
    assert.equal(result.jobId, job(planId, task).id);
    assert.equal(result.status, 'succeeded', JSON.stringify(result));
  }
  assert.equal(unreal.state().revision, 4);
  const receipt = detail(job(planId, verify).id).artifacts[0].payload.receipt;
  assert.equal(receipt.levels[0].actors[0].actorId, cube);
  assert.deepEqual(receipt.levels[0].actors[0].transform.position, changed.position);
  const unrelatedDigest = fileDigest(join(workspace, levelFile(levelB)));
  assert.equal(receipt.levels.length, 1);
  console.log('PASS actual dependency-ordered create/place/transform/reopen, independent accepted resource and verified artifact digests');
  const moved = detail(job(planId, move).id).artifacts[0].payload.receipt;
  await unreal.rollback({ projectId: engine.projectId, operationId: id(), expectedRevision: 4, checkpointId: moved.checkpointId });
  assert.equal(job(planId, move).status, 'invalidated');
  assert.equal(job(planId, verify).status, 'invalidated');
  assert.equal(job(planId, createB).status, 'succeeded');
  assert.equal(fileDigest(join(workspace, levelFile(levelB))), unrelatedDigest);
  console.log('PASS rollback invalidates relevant accepted chain and preserves unrelated accepted map');

  const stale = external('unreal.create_level', 4, [id()], null);
  stale.executor = 'unreal.inspect'; stale.requiredCapabilities = ['unreal.inspect'];
  stale.external.operation = { kind: 'inspect' }; stale.authorizationScopes = ['bible.read', 'evidence.write', 'unreal.read', 'unreal.execute'];
  const stalePlan = approve([stale], 'Stale editor check');
  queue(stalePlan, stale);
  const staleResult = await store.runNext(input(stalePlan));
  assert.equal(staleResult.status, 'invalidated');
  assert.equal(unreal.state().revision, 5);
  console.log('PASS stale editor revision denied before mutation');

  // Actual UE-generated two-map candidate, with controlled publication failure
  // after the first real replacement. Local owner reconciles then retries.
  const p1 = id(), p2 = id();
  const partial = external('unreal.create_level', 5, [p1, p2], [{ kind: 'create_level', levelId: p1 }, { kind: 'create_level', levelId: p2 }]);
  const partialPlan = approve([partial], 'Partial publication recovery');
  queue(partialPlan, partial);
  const baseline = unreal.observe();
  const broken = new UnrealProject(engine.grantFile, { publisher: (...args) => { publishResource(...args); throw new Error('Controlled interruption'); } });
  try {
    const faulty = new ProductionStore(memory, { unreal: broken });
    const result = await faulty.runNext(input(partialPlan));
    assert.equal(result.status, 'reconciling');
    assert(!equalInventory(baseline, unreal.observe()));
    assert.equal(recover(result.jobId).status, 'reconciling');
    assert.throws(() => store.retry({ projectId, jobId: result.jobId, requestId: id() }), { code: 'INVALID_STATE' });
  } finally { broken.close(); }
  await unreal.recover();
  assert(equalInventory(baseline, unreal.observe()));
  const partialJob = job(partialPlan, partial);
  assert.equal(recover(partialJob.id).status, 'failed');
  store.retry({ projectId, jobId: partialJob.id, requestId: id() });
  const retry = input(partialPlan);
  assert.equal((await store.runNext(retry)).status, 'succeeded');
  assert((await store.runNext(retry)).replayed);
  assert.equal(unreal.state().revision, 6);
  assert.equal(detail(partialJob.id).externalAttempts.length, 2);
  console.log('PASS actual partial publication, retry blocked until owner reconciliation, new attempt and duplicate protection');

  const c = id(), cancelTask = external('unreal.create_level', 6, [c], [{ kind: 'create_level', levelId: c }]);
  const cancelPlan = approve([cancelTask], 'Cancellation');
  queue(cancelPlan, cancelTask);
  const cancelledRun = store.runNext(input(cancelPlan));
  let activeJob;
  for (let i = 0; i < 150; i++) {
    activeJob = job(cancelPlan, cancelTask);
    const link = detail(activeJob.id).externalAttempts[0];
    if (link && unreal.db.prepare('SELECT pid FROM operation_leases WHERE operation_id=?').get(link.operation_id)?.pid) break;
    await delay(100);
  }
  assert.equal(store.cancel({ projectId, jobId: activeJob.id, requestId: id() }).status, 'reconciling');
  assert.equal((await cancelledRun).status, 'cancelled');
  assert.equal(unreal.state().revision, 6);
  console.log('PASS actual commandlet cancellation with terminal reconciliation');

  const r = id(), revokeTask = external('unreal.create_level', 6, [r], [{ kind: 'create_level', levelId: r }]);
  const revokePlan = approve([revokeTask], 'Grant revocation');
  queue(revokePlan, revokeTask);
  const revokedRun = store.runNext(input(revokePlan));
  for (let i = 0; i < 150; i++) {
    const link = detail(job(revokePlan, revokeTask).id).externalAttempts[0];
    if (link && unreal.db.prepare('SELECT pid FROM operation_leases WHERE operation_id=?').get(link.operation_id)?.pid) break;
    await delay(100);
  }
  updateUnrealPermissions(engine.grantFile, { read: true, execute: true, write: false, rollback: true });
  const revokedResult = await revokedRun;
  assert.equal(revokedResult.status, 'failed');
  assert.equal(unreal.state().revision, 6);
  unreal.close();
  unreal = new UnrealProject(engine.grantFile);
  store = new ProductionStore(memory, { unreal });
  assert.equal(fileDigest(join(workspace, levelFile(levelB))), unrelatedDigest);
  console.log('PASS actual Unreal grant revocation during execution, no unauthorized publication');
  const levelBFile = join(workspace, levelFile(levelB));
  const originalB = readFileSync(levelBFile);
  writeFileSync(levelBFile, 'Controlled external drift');
  assert.equal(job(planId, createB).status, 'invalidated');
  assert.equal(readFileSync(note, 'utf8'), 'Original unrelated resource');
  writeFileSync(levelBFile, originalB);
  console.log('PASS external drift invalidates matching resource without overwriting unrelated content');
} finally { unreal.close(); memory.close(); }
