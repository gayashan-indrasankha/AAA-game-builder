import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject, updateUnrealPermissions } from '../../core/state/unreal-project.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { equalInventory, publishResource } from '../../core/state/unreal-inventory.mjs';
import { assertEditorIdle } from '../../bridges/unreal/production-editor.mjs';

const { values } = parseArgs({ options: { 'memory-grant': { type: 'string' }, 'unreal-grant': { type: 'string' },
  child: { type: 'string' }, request: { type: 'string' }, 'bible-only': { type: 'boolean' } } });
const memoryGrant = resolve(values['memory-grant']), unrealGrant = resolve(values['unreal-grant']);
const id = randomUUID;
const script = resolve('tests/integration/external-production-fencing.mjs');
const full = { read: true, execute: true, write: true, rollback: true };
if (values.child === 'revoke') {
  // This must lose to the short publication grant lock.
  assert.throws(() => updateUnrealPermissions(unrealGrant, { ...full, write: false }));
  process.exit(0);
}
let memory = new GameMemory(memoryGrant), unreal = new UnrealProject(unrealGrant);
let store = new ProductionStore(memory, { unreal });
const projectId = memory.grant.projectId;
if (values.child) {
  try {
    const request = JSON.parse(values.request);
    if (values.child === 'cancel') {
      assert.throws(() => store.cancel(request), { code: 'BUSY' });
    } else await store.runNext(request);
  } finally { unreal.close(); memory.close(); }
  process.exit(0);
}
// These flags are explicit test-owner actions on the disposable fixture only.
unreal.close();
updateUnrealPermissions(unrealGrant, full);
unreal = new UnrealProject(unrealGrant);
store = new ProductionStore(memory, { unreal });
const req = { id: id(), description: 'Original failure fixture', bibleEntityIds: [] };
function approve(kind, levelIds, changes, dependencies = [], local = false) {
  const rev = unreal.state().revision;
  const task = { id: id(), title: kind, description: 'Controlled owner-approved external lifecycle test', requirementIds: [req.id],
    dependsOnTaskIds: dependencies, executor: kind, requiredCapabilities: [kind],
    authorizationScopes: ['bible.read', 'evidence.write', 'unreal.read', 'unreal.execute', ...(changes ? ['unreal.write'] : [])],
    bibleInputs: { game: true, worldRules: false, entityIds: [] },
    expectedArtifacts: [{ id: id(), kind: 'unreal_receipt', description: 'Verified receipt' }],
    acceptanceCriteria: [], maxAttempts: 2, timeoutMs: 180_000, external: { schemaVersion: 1,
      unrealProjectId: unreal.project.id, workspace: memory.grant.workspace, expectedEditorRevision: rev,
      levelIds, operation: changes ? { kind: 'apply', changes } : { kind: 'inspect' } } };
  task.acceptanceCriteria.push({ id: id(), description: 'Receipt exists', check: 'artifact_present', artifactId: task.expectedArtifacts[0].id });
  const tasks = [task];
  if (local) {
    const localTask = { id: id(), title: 'Dependent canon snapshot', description: 'Read accepted dependency', executor: 'canon.snapshot',
      requirementIds: [req.id], dependsOnTaskIds: [task.id], requiredCapabilities: ['canon.snapshot'],
      authorizationScopes: ['bible.read', 'evidence.write'], bibleInputs: { game: true, worldRules: false, entityIds: [] },
      expectedArtifacts: [{ id: id(), kind: 'canon_snapshot', description: 'Local snapshot' }], acceptanceCriteria: [],
      maxAttempts: 1, timeoutMs: 1000 };
    localTask.acceptanceCriteria.push({ id: id(), description: 'Snapshot exists', check: 'artifact_present', artifactId: localTask.expectedArtifacts[0].id });
    tasks.push(localTask);
  }
  const planId = id(), proposalId = id(), bibleRevision = memory.current().revision;
  store.propose({ projectId, planId, proposalId, expectedPlanRevision: null, bibleRevision, reason: 'Synthetic owner approval',
    plan: { schemaVersion: 1, title: kind, requirements: [req], tasks } });
  // Test the owner CLI-compatible approval path without granting execution
  // to an implicit editor binding.
  new ProductionStore(memory).decide(proposalId, bibleRevision, true);
  const jobs = store.listJobs(projectId, planId, 0).jobs;
  const job = jobs.find(row => row.task_id === task.id);
  store.queue({ projectId, jobId: job.id, requestId: id() });
  return { job, jobs, planId, task, input: () => ({ projectId, planId, planRevision: 0, requestId: id() }) };
}
const childArgs = (kind, request) => [script, '--child', kind, '--memory-grant', memoryGrant, '--unreal-grant', unrealGrant,
  ...(request ? ['--request', JSON.stringify(request)] : [])];
async function launched(job) {
  for (let tick = 0; tick < 200; tick++) {
    const row = memory.db.prepare('SELECT operation_id FROM production_external_attempts WHERE job_id=? ORDER BY rowid DESC').get(job.id);
    if (row && unreal.db.prepare('SELECT pid FROM operation_leases WHERE operation_id=?').get(row.operation_id)?.pid) return row.operation_id;
    await delay(100);
  }
  throw new Error('Actual commandlet PID was not recorded');
}
async function idle() {
  for (let tick = 0; tick < 100; tick++) {
    try { assertEditorIdle(); return; } catch { await delay(2000); }
  }
  throw new Error('Unreal process ownership remains uncertain');
}
const recover = jobId => store.recover({ projectId, jobId, requestId: id() });
try {
  if (values['bible-only']) {
    const level = id(), request = approve('unreal.create_level', [level], [{ kind: 'create_level', levelId: level }]);
    const baseline = unreal.observe(), revision = unreal.state().revision;
    const running = store.runNext(request.input());
    await launched(request.job);
    const owner = new GameMemory(memoryGrant);
    try {
      const { revision: bibleRevision, bible } = owner.read(projectId);
      bible.game.premise += ' Revised by the disposable fixture owner.';
      const proposalId = id();
      owner.propose({ projectId, proposalId, expectedRevision: bibleRevision, reason: 'Controlled owner Bible change', candidate: bible });
      owner.decide(proposalId, bibleRevision, true);
    } finally { owner.close(); }
    assert.equal((await running).status, 'failed');
    assert.equal(unreal.state().revision, revision);
    assert(equalInventory(unreal.observe(), baseline));
    assert.throws(() => store.retry({ projectId, jobId: request.job.id, requestId: id() }), { code: 'STALE_BIBLE' });
    console.log('PASS actual Bible approval during editor staging fences the external attempt and prevents publication');
    unreal.close(); memory.close(); process.exit(0);
  }
  const level = id(), request = approve('unreal.create_level', [level], [{ kind: 'create_level', levelId: level }]);
  const baseline = unreal.observe(), revision = unreal.state().revision;
  const child = spawn(process.execPath, childArgs('run', request.input()), { stdio: 'ignore', windowsHide: true });
  const exited = once(child, 'close');
  const operationId = await launched(request.job);
  await assert.rejects(store.runNext(request.input()), { code: 'NO_READY_JOB' });
  await assert.rejects(unreal.apply({ projectId: unreal.project.id, operationId: id(), expectedRevision: revision,
    changes: [{ kind: 'create_level', levelId: id() }] }), { code: 'BUSY' });
  assert.throws(() => recover(request.job.id));
  child.kill();
  await exited;
  assert.equal(unreal.evidence(unreal.project.id, operationId).status, 'staging');
  await idle();
  assert.equal(recover(request.job.id).status, 'reconciling');
  assert.throws(() => store.retry({ projectId, jobId: request.job.id, requestId: id() }), { code: 'INVALID_STATE' });
  await unreal.recover();
  assert(equalInventory(unreal.observe(), baseline));
  assert.equal(recover(request.job.id).status, 'failed');
  console.log('PASS actual controller crash during UE staging, cross-process job/editor exclusion, verified owner recovery before retry');

  store.retry({ projectId, jobId: request.job.id, requestId: id() });
  let competed = false;
  const fenced = new UnrealProject(unrealGrant, { publisher: (...args) => {
    publishResource(...args);
    const cancelled = spawnSync(process.execPath, childArgs('cancel', { projectId, jobId: request.job.id, requestId: id() }), { encoding: 'utf8', timeout: 20_000 });
    assert.equal(cancelled.status, 0, cancelled.stderr);
    const revoked = spawnSync(process.execPath, childArgs('revoke'), { encoding: 'utf8', timeout: 20_000 });
    assert.equal(revoked.status, 0, revoked.stderr);
    competed = true;
  } });
  try {
    const runner = new ProductionStore(memory, { unreal: fenced });
    const result = await runner.runNext(request.input());
    assert.equal(result.status, 'succeeded', JSON.stringify(result)); assert(competed);
  } finally { fenced.close(); }
  assert.equal(unreal.state().revision, revision + 1);
  assert.throws(() => store.cancel({ projectId, jobId: request.job.id, requestId: id() }), { code: 'INVALID_STATE' });
  console.log('PASS actual publication linearization: concurrent cancellation and Unreal grant change blocked by publication fence');

  const never = id(), before = approve('unreal.create_level', [never], [{ kind: 'create_level', levelId: never }]);
  assert.equal(store.cancel({ projectId, jobId: before.job.id, requestId: id() }).status, 'cancelled');
  await assert.rejects(store.runNext(before.input()), { code: 'NO_READY_JOB' });
  assert.equal(unreal.state().revision, revision + 1);
  console.log('PASS cancellation before execution prevents editor invocation');

  const inspect = approve('unreal.inspect', [level], null, [], true);
  const dependent = inspect.jobs.find(row => row.id !== inspect.job.id);
  store.queue({ projectId, jobId: dependent.id, requestId: id() });
  assert.equal((await store.runNext(inspect.input())).status, 'succeeded');
  const unbound = new ProductionStore(memory);
  await assert.rejects(unbound.runNext(inspect.input()), { code: 'NO_READY_JOB' });
  assert.equal((await store.runNext(inspect.input())).status, 'succeeded');
  // Roll back the latest real mutation, which invalidates the inspection and
  // its local dependent along with the mutation receipt.
  const result = store.evidence(projectId, request.job.id).artifacts[0].payload.receipt;
  await unreal.rollback({ projectId: unreal.project.id, operationId: id(), expectedRevision: revision + 1, checkpointId: result.checkpointId });
  const states = store.listJobs(projectId, inspect.planId, 0).jobs;
  assert(states.every(row => row.status === 'invalidated'));
  console.log('PASS memory-only consumption fenced, real inspection and local dependent accepted and cascaded rollback invalidation');

  const revokeLevel = id(), revocation = approve('unreal.create_level', [revokeLevel], [{ kind: 'create_level', levelId: revokeLevel }]);
  const run = store.runNext(revocation.input());
  await launched(revocation.job);
  const owner = new GameMemory(memoryGrant);
  try { owner.setJobAuthorization(false); } finally { owner.close(); }
  assert.equal((await run).status, 'failed');
  assert.equal(unreal.state().revision, revision + 2);
  memory.close();
  memory = new GameMemory(memoryGrant);
  memory.setJobAuthorization(true);
  memory.close();
  memory = new GameMemory(memoryGrant);
  store = new ProductionStore(memory, { unreal });
  console.log('PASS memory grant revoked during actual commandlet, no publication');
} finally { unreal.close(); memory.close(); }
