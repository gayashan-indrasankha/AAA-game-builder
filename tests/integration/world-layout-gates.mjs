import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { QualityStore } from '../../core/state/quality-store.mjs';
import { WorldLayoutStore } from '../../core/state/world-layout-store.mjs';
import { assertEditorIdle } from '../../bridges/unreal/production-editor.mjs';
import { equalInventory } from '../../core/state/unreal-inventory.mjs';
import { levelFile } from '../../core/schemas/unreal-operation.mjs';

const workspace = resolve(process.argv[2]), fixture = JSON.parse(readFileSync(join(workspace, 'obj-import-fixture.json')));
const memory = new GameMemory(fixture.memory.grantFile), unreal = new UnrealProject(fixture.editor.grantFile);
const store = new ProductionStore(memory, { unreal }), quality = new QualityStore(memory, unreal, store), world = new WorldLayoutStore(memory, unreal, store);
const projectId = memory.grant.projectId, editorId = unreal.project.id;
if (process.argv[3] === '--child') {
  try { await quality.validate(JSON.parse(process.argv[4])); } finally { memory.close(); unreal.close(); }
  process.exit(0);
}
const data = JSON.parse(readFileSync(join(workspace, 'world-layout-fixture.json'))), accepted = JSON.parse(readFileSync(join(workspace, 'world-layout-acceptance.json')));
const reference = { layoutId: data.reference.layoutId, version: data.reference.version, layoutDigest: data.reference.layoutDigest };
const query = runIds => world.connections({ projectId, layout: reference, runIds });
const sourceRuns = accepted.boundsRuns ?? accepted.baselineRuns, currentA = accepted.boundsRuns?.[0] ?? accepted.correctedRun;
const profile = quality.profile(projectId, (accepted.boundsProfiles ?? accepted.profileIds)[1], 1);
function newRun(extra = {}) { return { projectId, runId: id(), profileId: profile.profileId, version: profile.version, bibleRevision: 1, editorRevision: unreal.state().revision, timeoutMs: 180_000, ...extra }; }
async function launched(runId) {
  for (let i = 0; i < 400; i++) {
    if (existsSync(join(unreal.directory(runId), 'inspect/request.json'))) return;
    await delay(25);
  }
  throw new Error('Actual editor invocation was not launched');
}
async function idle() {
  for (let i = 0; i < 180; i++) { try { assertEditorIdle(); return; } catch { await delay(500); } }
  assertEditorIdle();
}
try {
  const pair = query([currentA, sourceRuns[1], sourceRuns[2]]);
  assert.equal(pair.outcome, 'passed'); assert.deepEqual(pair.constraints[0].separation, [0,0,0]);
  assert.throws(() => query([accepted.baselineRuns[0], accepted.baselineRuns[1]]), { code: 'STALE_QUALITY_RUN' });
  const client = new Client({ name: 'world-layout-source-test', version: '1.0.0' }, { capabilities: {} });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve('mcp-server/server.mjs'), '--memory-grant', fixture.memory.grantFile, '--unreal-grant', fixture.editor.grantFile, '--read-only'] }));
  try {
    const names = (await client.listTools()).tools.map(tool => tool.name);
    assert.ok(names.includes('world_layout_connections') && names.includes('world_layout_compile') && names.includes('world_layout_read'));
    assert.ok(!names.includes('world_layout_approve'));
    const response = await client.callTool({ name: 'world_layout_connections', arguments: { projectId, layout: reference, runIds: [currentA, sourceRuns[1]] } });
    assert.equal(response.isError, undefined); assert.equal(JSON.parse(response.content[0].text).outcome, 'passed');
    const unauthorized = await client.callTool({ name: 'world_layout_propose', arguments: { ...data.request, proposalId: id() } });
    assert.equal(unauthorized.isError, true); assert.equal(JSON.parse(unauthorized.content[0].text).code, 'UNAUTHORIZED');
    const foreign = await client.callTool({ name: 'world_layout_history', arguments: { projectId: id() } }); assert.equal(foreign.isError, true);
  } finally { await client.close(); }
  console.log('PASS actual saved paired endpoint evidence, read-only MCP discovery and permission fencing (source SDK client)');

  const levelId = data.levelIds[1], actorId = data.endpointIds[1], baseline = unreal.observe();
  const marker = JSON.parse(unreal.state().levels)[levelId].actors.find(actor => actor.actorId === actorId);
  const defective = { ...marker.transform, position: [-480,0,0] };
  await unreal.apply({ projectId: editorId, operationId: id(), expectedRevision: unreal.state().revision, changes: [{ kind: 'set_transform', levelId, actorId, transform: defective }] });
  const requirementId = id(), artifactId = id(), taskId = id(), downstreamArtifact = id(), planId = id(), proposalId = id();
  const task = { id: taskId, title: 'Validate measured spatial placement', description: 'Actual independent map reopen', requirementIds: [requirementId], dependsOnTaskIds: [],
    executor: 'unreal.inspect', requiredCapabilities: ['unreal.inspect'], authorizationScopes: ['bible.read','evidence.write','unreal.read','unreal.execute'],
    bibleInputs: { game: false, worldRules: true, entityIds: [data.locationIds[1]] }, expectedArtifacts: [{ id: artifactId, kind: 'unreal_receipt', description: 'Spatial quality receipt' }],
    acceptanceCriteria: [{ id: id(), description: 'Spatial quality passes', check: 'artifact_value', artifactId, field: 'qualityOutcome', equals: 'passed' }], maxAttempts: 1, timeoutMs: 180_000,
    external: { schemaVersion: 1, unrealProjectId: editorId, workspace, expectedEditorRevision: unreal.state().revision, levelIds: [levelId], operation: { kind: 'inspect' } },
    qualityProfile: { profileId: profile.profileId, version: profile.version, profileDigest: profile.profileDigest } };
  const downstream = { id: id(), title: 'Consume accepted spatial gate', description: 'Local dependent canon evidence', requirementIds: [requirementId], dependsOnTaskIds: [taskId],
    executor: 'canon.snapshot', requiredCapabilities: ['canon.snapshot'], authorizationScopes: ['bible.read','evidence.write'], bibleInputs: { game: false, worldRules: true, entityIds: [data.locationIds[1]] },
    expectedArtifacts: [{ id: downstreamArtifact, kind: 'canon_snapshot', description: 'Gate-dependent evidence' }], acceptanceCriteria: [{ id: id(), description: 'Present', check: 'artifact_present', artifactId: downstreamArtifact }], maxAttempts: 1, timeoutMs: 5000 };
  store.propose({ projectId, proposalId, planId, expectedPlanRevision: null, bibleRevision: 1, reason: 'Disposable spatial gate test', plan: { schemaVersion: 1, title: 'Measured route endpoint gate', requirements: [{ id: requirementId, description: 'Current endpoint geometry', bibleEntityIds: [data.locationIds[1]] }], tasks: [task, downstream] } });
  new ProductionStore(memory).decide(proposalId, 1, true);
  const [first, second] = store.listJobs(projectId, planId, 0).jobs;
  store.queue({ projectId, jobId: first.id, requestId: id() }); store.queue({ projectId, jobId: second.id, requestId: id() });
  const failedJob = await store.runNext({ projectId, planId, planRevision: 0, requestId: id() });
  assert.equal(failedJob.status, 'failed'); assert.equal(failedJob.reason, 'QUALITY_GATE_UNRESOLVED');
  assert.equal(store.listJobs(projectId, planId, 0).jobs[1].status, 'blocked');
  const runId = failedJob.operationId ?? memory.db.prepare('SELECT operation_id FROM production_external_attempts WHERE job_id=?').get(first.id).operation_id;
  const failed = quality.readRun(projectId, runId); assert.equal(failed.result.report.outcome, 'failed');
  const failedPair = query([currentA, failed.runId]); assert.equal(failedPair.outcome, 'failed'); assert.equal(failedPair.constraints[0].separation[0], 20);
  console.log('PASS actual 20 cm paired endpoint deviation and production quality gate blocks downstream job');

  const correctionId = id(); quality.proposeCorrection({ projectId, correctionId, runId: failed.runId, runDigest: failed.runDigest, actorId });
  new ProductionStore(memory).decide(correctionId, 1, true);
  const correctionJob = store.listJobs(projectId, correctionId, 0).jobs[0]; store.queue({ projectId, jobId: correctionJob.id, requestId: id() });
  assert.equal((await store.runNext({ projectId, planId: correctionId, planRevision: 0, requestId: id() })).status, 'succeeded');
  const fixed = await quality.validate(newRun({ correctionId })); assert.equal(fixed.result.report.outcome, 'passed');
  assert.equal(query([currentA, fixed.runId]).outcome, 'passed');
  const receipt = quality.correctionReceipt(correctionId);
  await unreal.rollback({ projectId: editorId, operationId: id(), expectedRevision: unreal.state().revision, checkpointId: receipt.checkpointId });
  assert.equal(quality.readRun(projectId, fixed.runId).validity, 'stale');
  assert.equal(quality.readRun(projectId, sourceRuns[2]).validity, 'current');
  assert.equal(unreal.observe()[levelFile(data.levelIds[2])], baseline[levelFile(data.levelIds[2])]);
  assert.equal(unreal.assetRegistry.read(editorId, data.asset.assetId, data.asset.version).recordDigest, data.asset.recordDigest);
  console.log('PASS actual owner-approved repair, reopen, editor rollback and independent level/asset evidence preservation');

  const live = unreal.observe(), cancelled = newRun(), pending = quality.validate(cancelled);
  await launched(cancelled.runId); quality.cancel(projectId, cancelled.runId); const cancellation = await pending; await idle();
  if (cancellation.status === 'running') quality.recover(projectId, cancelled.runId);
  assert.equal(quality.readRun(projectId, cancelled.runId).result.report.outcome, 'blocked');
  const interrupted = newRun(), child = spawn(process.execPath, [resolve('tests/integration/world-layout-gates.mjs'), workspace, '--child', JSON.stringify(interrupted)], { windowsHide: true, stdio: 'ignore' });
  const closed = once(child, 'close'); await launched(interrupted.runId); child.kill(); await closed; await idle();
  assert.equal(quality.readRun(projectId, interrupted.runId).status, 'running');
  assert.equal(quality.recover(projectId, interrupted.runId).result.report.outcome, 'blocked');
  assert.equal((await quality.validate(interrupted)).replayed, true); assert(equalInventory(unreal.observe(), live));
  console.log('PASS genuine spatial inspection cancellation, actual controller interruption and durable recovery with immutable packages');

  const next = structuredClone(data.request); next.proposalId = id(); next.expectedVersion = 1; next.layout.locations[0].geometry[0].transform.position[0] = 10;
  const proposed = world.propose(next), revised = world.decide({ proposalId: proposed.proposalId, proposalDigest: proposed.proposalDigest, approve: true });
  assert.equal(revised.layout.version, 2); assert.equal(world.history(projectId).length, 2);
  assert.throws(() => world.compile({ projectId, layout: data.reference }), { code: 'STALE_WORLD_LAYOUT' });
  assert.throws(() => store.active(data.planId, 0), { code: 'STALE_WORLD_LAYOUT' });
  const independentJobs = data.jobs.filter(job => JSON.parse(memory.db.prepare('SELECT document FROM production_versions WHERE plan_id=? AND revision=0').get(data.planId).document).tasks.find(task => task.id === job.task_id).external.levelIds.includes(data.levelIds[2]));
  assert(independentJobs.every(job => store.requireJob(job.id).status === 'succeeded'));
  console.log('PASS layout revision review, stale realization fencing, immutable history and preservation of unrelated accepted jobs');
} finally { unreal.close(); memory.close(); }
