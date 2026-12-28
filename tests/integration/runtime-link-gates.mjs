import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { QualityStore } from '../../core/state/quality-store.mjs';
import { RuntimeLinkStore } from '../../core/state/runtime-link-store.mjs';
import { equalInventory } from '../../core/state/unreal-inventory.mjs';
import { assertEditorIdle } from '../../bridges/unreal/production-editor.mjs';
import { levelFile } from '../../core/schemas/unreal-operation.mjs';

const workspace = resolve(process.argv[2]), fixture = JSON.parse(readFileSync(join(workspace,'obj-import-fixture.json'))), metadata = join(workspace,'runtime-link-fixture.json'), data = JSON.parse(readFileSync(metadata));
const { projectId, editorId, link } = data;
const memory = new GameMemory(fixture.memory.grantFile), unreal = new UnrealProject(fixture.editor.grantFile), store = new ProductionStore(memory,{ unreal });
const quality = new QualityStore(memory,unreal,store), runtime = new RuntimeLinkStore(memory,unreal,store);
if (process.argv[3] === '--child') {
  try { await store.runNext(JSON.parse(process.argv[4])); } finally { unreal.close(); memory.close(); }
  process.exit(0);
}
const apply = changes => unreal.apply({ projectId: editorId, operationId: id(), expectedRevision: unreal.state().revision, changes });
const run = planId => store.runNext({ projectId,planId,planRevision:0,requestId:id() });
const jobOperation = jobId => memory.db.prepare('SELECT operation_id FROM production_external_attempts WHERE job_id=? ORDER BY rowid DESC LIMIT 1').get(jobId).operation_id;
function plan(overrideTimeout = null) {
  const compiled = runtime.compile({ projectId,link,editorRevision:unreal.state().revision,requestId:id() });
  let { planId,proposalId } = compiled;
  if (overrideTimeout !== null) {
    planId=id(); proposalId=id(); const proposed=structuredClone(compiled.plan); proposed.tasks[0].timeoutMs=overrideTimeout;
    store.propose({ projectId,planId,proposalId,expectedPlanRevision:null,bibleRevision:1,reason:'Synthetic owner-authorized runtime timeout test',plan:proposed });
  }
  new ProductionStore(memory).decide(proposalId,1,true);
  const jobs=store.listJobs(projectId,planId,0).jobs;
  assert.equal(jobs.length,2);
  for(const job of jobs) store.queue({ projectId,jobId:job.id,requestId:id() });
  return { planId, jobs };
}
async function validate(expected) {
  const candidate=plan(), result=await run(candidate.planId);
  assert.equal(result.jobId,candidate.jobs[0].id); assert.equal(result.status,expected,JSON.stringify(result));
  const measured=runtime.run(projectId,jobOperation(result.jobId));
  if(expected==='succeeded') { assert.equal(measured.result.report.outcome,'passed'); assert.equal((await run(candidate.planId)).status,'succeeded'); }
  else { assert.equal(result.reason,'RUNTIME_QUALITY_GATE_UNRESOLVED'); assert.equal(measured.result.report.outcome,'failed'); assert.equal(store.listJobs(projectId,candidate.planId,0).jobs[1].status,'blocked'); }
  return measured;
}
async function launched(jobId) {
  for(let i=0;i<200;i++) {
    const row=memory.db.prepare("SELECT operation_id FROM production_external_attempts WHERE job_id=? AND status='pending'").get(jobId);
    if(row && existsSync(join(unreal.directory(row.operation_id),'play/request.json')) && existsSync(join(unreal.directory(row.operation_id),'play/editor.log'))) {
      try { assertEditorIdle(); } catch { return row.operation_id; }
    }
    await delay(100);
  }
  throw new Error('Actual Unreal runtime process did not launch');
}
async function idle() {
  for(let i=0;i<240;i++) { try { assertEditorIdle(); return; } catch { await delay(500); } }
  assertEditorIdle();
}
function unchanged() {
  assert.equal(unreal.observe()[levelFile(data.levelIds[2])],data.independentHash);
  assert.equal(unreal.observe()[levelFile(data.request.routeId)],data.routeHash);
  assert.equal(quality.readRun(projectId,data.independentRun).validity,'current');
  assert.equal(unreal.assetRegistry.read(editorId,data.asset.assetId,data.asset.version).recordDigest,data.asset.recordDigest);
}
try {
  unchanged();
  if (process.argv[3] !== '--recovery-only') {
  const obstacle=JSON.parse(unreal.state().levels)[data.levelIds[0]].actors.find(actor=>actor.actorId===data.obstacleId), defective={ ...obstacle.transform,position:[200,0,100],scale:[0.5,6,2] };
  await apply([{ kind:'set_transform',levelId:data.levelIds[0],actorId:data.obstacleId,transform:defective }]);
  assert.equal(runtime.run(projectId,data.baselineRun).validity,'stale');
  const failed=await validate('failed');
  const clearance=failed.result.report.results.find(item=>item.metric==='runtime.capsule_clearance');
  assert.equal(clearance.outcome,'failed'); assert.equal(clearance.actual.actorId,data.obstacleId);
  unchanged();
  console.log('PASS actual obstruction capsule hit and blocked dependent runtime quality gate');
  const profile=data.profiles[0], spatial=await quality.validate({ projectId,runId:id(),profileId:profile.profileId,version:profile.version,bibleRevision:1,editorRevision:unreal.state().revision,timeoutMs:180_000 });
  assert.equal(spatial.result.report.outcome,'failed');
  const correctionId=id(); quality.proposeCorrection({ projectId,correctionId,runId:spatial.runId,runDigest:spatial.runDigest,actorId:data.obstacleId });
  await assert.rejects(run(correctionId), { code:'PLAN_NOT_APPROVED' });
  new ProductionStore(memory).decide(correctionId,1,true);
  const correction=store.listJobs(projectId,correctionId,0).jobs[0]; store.queue({ projectId,jobId:correction.id,requestId:id() });
  assert.equal((await run(correctionId)).status,'succeeded');
  const receipt=quality.correctionReceipt(correctionId), repaired=await validate('succeeded');
  assert.equal(JSON.parse(unreal.state().levels)[data.levelIds[0]].actors.find(actor=>actor.actorId===data.obstacleId).engineGuid,obstacle.engineGuid);
  assert.equal(runtime.run(projectId,failed.runId).validity,'stale'); unchanged();
  const rollback=await unreal.rollback({ projectId:editorId,operationId:id(),expectedRevision:unreal.state().revision,checkpointId:receipt.checkpointId });
  assert.equal(runtime.run(projectId,repaired.runId).validity,'stale'); unchanged();
  await unreal.rollback({ projectId:editorId,operationId:id(),expectedRevision:unreal.state().revision,checkpointId:rollback.checkpointId });
  assert.deepEqual(JSON.parse(unreal.state().levels)[data.levelIds[0]].actors.find(actor=>actor.actorId===data.obstacleId).transform,obstacle.transform);
  unchanged(); console.log('PASS owner-approved minimal correction, genuine traversal revalidation, rollback and rollback reversal with independent evidence preserved');
  writeFileSync(metadata,JSON.stringify({ ...data, failedRun:failed.runId, repairedRun:repaired.runId }));
  }
  if (process.argv[3] !== '--quality-only') {
  const before=unreal.observe(), cancelled=plan(), pending=run(cancelled.planId), cancelledId=await launched(cancelled.jobs[0].id);
  assert.equal(store.cancel({ projectId,jobId:cancelled.jobs[0].id,requestId:id() }).status,'reconciling');
  const stopped=await pending; await idle(); if(stopped.status==='reconciling') store.recover({ projectId,jobId:cancelled.jobs[0].id,requestId:id() });
  assert.equal(store.requireJob(cancelled.jobs[0].id).status,'cancelled'); assert.equal(runtime.run(projectId,cancelledId).result.report.outcome,'blocked'); assert(equalInventory(unreal.observe(),before));
  const interrupted=plan(), input={ projectId,planId:interrupted.planId,planRevision:0,requestId:id() };
  const child=spawn(process.execPath,[resolve('tests/integration/runtime-link-gates.mjs'),workspace,'--child',JSON.stringify(input)],{ windowsHide:true,stdio:'ignore' });
  const closed=once(child,'close'), interruptedId=await launched(interrupted.jobs[0].id); child.kill(); await closed; await idle();
  assert.equal(store.recover({ projectId,jobId:interrupted.jobs[0].id,requestId:id() }).status,'failed');
  assert.equal(runtime.run(projectId,interruptedId).result.report.outcome,'blocked'); assert((await store.runNext(input)).replayed);
  store.retry({ projectId,jobId:interrupted.jobs[0].id,requestId:id() }); assert.equal((await run(interrupted.planId)).status,'succeeded');
  const timeout=plan(12_000), timing=run(timeout.planId), timedId=await launched(timeout.jobs[0].id), timed=await timing; await idle();
  if(timed.status==='reconciling') store.recover({ projectId,jobId:timeout.jobs[0].id,requestId:id() });
  assert.equal(store.requireJob(timeout.jobs[0].id).status,'failed'); assert.equal(runtime.run(projectId,timedId).result.report.outcome,'blocked'); assert(equalInventory(unreal.observe(),before));
  unchanged(); console.log('PASS actual runtime cancellation, controller interruption, bounded retry and process timeout without live package writes');
  writeFileSync(metadata,JSON.stringify({ ...JSON.parse(readFileSync(metadata)), correctedBaseline: jobOperation(interrupted.jobs[0].id) }));
  }
} finally { unreal.close(); memory.close(); }
