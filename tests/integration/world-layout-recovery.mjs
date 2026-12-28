import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { QualityStore } from '../../core/state/quality-store.mjs';
import { assertEditorIdle } from '../../bridges/unreal/production-editor.mjs';
import { equalInventory } from '../../core/state/unreal-inventory.mjs';

const workspace = resolve(process.argv[2]), fixture = JSON.parse(readFileSync(join(workspace, 'obj-import-fixture.json'))), ids = JSON.parse(readFileSync(join(workspace, 'world-host-fixture.json')));
const memory = new GameMemory(fixture.memory.grantFile), unreal = new UnrealProject(fixture.editor.grantFile), store = new ProductionStore(memory, { unreal });
const quality = new QualityStore(memory, unreal, store), projectId = memory.grant.projectId;
if (process.argv[3] === '--child') {
  try { await store.runNext(JSON.parse(process.argv[4])); } finally { unreal.close(); memory.close(); }
  process.exit(0);
}
const profile = quality.profile(projectId, ids.profile.profileId, ids.profile.version);
function plan() {
  const planId = id(), proposalId = id(), requirementId = id(), taskId = id(), artifactId = id();
  const task = { id: taskId, title: 'Spatial quality recovery', description: 'Actual plan-bound independent reopen', requirementIds: [requirementId], dependsOnTaskIds: [],
    executor: 'unreal.inspect', requiredCapabilities: ['unreal.inspect'], authorizationScopes: ['bible.read','evidence.write','unreal.read','unreal.execute'],
    bibleInputs: { game: false, worldRules: true, entityIds: [] }, expectedArtifacts: [{ id: artifactId, kind: 'unreal_receipt', description: 'Verified spatial evidence' }],
    acceptanceCriteria: [{ id: id(), description: 'Quality passes', check: 'artifact_value', artifactId, field: 'qualityOutcome', equals: 'passed' }], maxAttempts: 2, timeoutMs: 180_000,
    external: { schemaVersion: 1, unrealProjectId: unreal.project.id, workspace, expectedEditorRevision: unreal.state().revision, levelIds: [ids.levelId], operation: { kind: 'inspect' } },
    qualityProfile: { profileId: profile.profileId, version: profile.version, profileDigest: profile.profileDigest } };
  store.propose({ projectId, planId, proposalId, expectedPlanRevision: null, bibleRevision: profile.bibleRevision, reason: 'Authorized disposable recovery test', plan: { schemaVersion: 1, title: 'Spatial inspection recovery', requirements: [{ id: requirementId, description: 'Exact approved spatial profile', bibleEntityIds: [] }], tasks: [task] } });
  new ProductionStore(memory).decide(proposalId, profile.bibleRevision, true);
  const job = store.listJobs(projectId, planId, 0).jobs[0]; store.queue({ projectId, jobId: job.id, requestId: id() });
  return { jobId: job.id, input: { projectId, planId, planRevision: 0, requestId: id() } };
}
async function launched(jobId) {
  for (let i = 0; i < 400; i++) {
    const operation = memory.db.prepare("SELECT operation_id FROM production_external_attempts WHERE job_id=? AND status='pending'").get(jobId);
    if (operation && existsSync(join(unreal.directory(operation.operation_id), 'inspect/request.json'))) return operation.operation_id;
    await delay(25);
  }
  throw new Error('Actual plan-bound inspection did not launch');
}
async function idle() {
  for (let i = 0; i < 180; i++) { try { assertEditorIdle(); return; } catch { await delay(500); } }
  assertEditorIdle();
}
try {
  const before = unreal.observe(), interrupted = plan();
  const child = spawn(process.execPath, [resolve('tests/integration/world-layout-recovery.mjs'), workspace, '--child', JSON.stringify(interrupted.input)], { windowsHide: true, stdio: 'ignore' });
  const closed = once(child, 'close'), operationId = await launched(interrupted.jobId); child.kill(); await closed; await idle();
  const recovered = store.recover({ projectId, jobId: interrupted.jobId, requestId: id() }); assert.equal(recovered.status, 'failed');
  assert.equal(quality.readRun(projectId, operationId).result.report.outcome, 'blocked');
  assert.equal((await store.runNext(interrupted.input)).replayed, true);
  store.retry({ projectId, jobId: interrupted.jobId, requestId: id() });
  const retry = await store.runNext({ ...interrupted.input, requestId: id() }); assert.equal(retry.status, 'succeeded');
  assert.equal(store.evidence(projectId, interrupted.jobId).artifacts[0].payload.qualityOutcome, 'passed');
  const cancellation = plan(), pending = store.runNext(cancellation.input), cancelledOperation = await launched(cancellation.jobId);
  assert.equal(store.cancel({ projectId, jobId: cancellation.jobId, requestId: id() }).status, 'reconciling');
  const stopped = await pending; await idle();
  if (stopped.status === 'reconciling') store.recover({ projectId, jobId: cancellation.jobId, requestId: id() });
  assert.equal(store.requireJob(cancellation.jobId).status, 'cancelled');
  assert.equal(quality.readRun(projectId, cancelledOperation).result.report.outcome, 'blocked');
  assert(equalInventory(unreal.observe(), before));
  console.log('PASS actual plan-bound spatial job interruption, failed receipt reconciliation, exact duplicate replay, successful retry and cancellation');
} finally { unreal.close(); memory.close(); }
