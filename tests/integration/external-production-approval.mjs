import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { equalInventory, publishResource } from '../../core/state/unreal-inventory.mjs';

const { values } = parseArgs({ options: { 'memory-grant': { type: 'string' }, 'unreal-grant': { type: 'string' } } });
const memoryGrant = resolve(values['memory-grant']), unrealGrant = resolve(values['unreal-grant']);
const id = randomUUID, memory = new GameMemory(memoryGrant), unreal = new UnrealProject(unrealGrant);
const store = new ProductionStore(memory, { unreal }), projectId = memory.grant.projectId;
const req = { id: id(), description: 'Approved scene operations', bibleEntityIds: [] };
function external(name, revision, levels, changes, deps = []) {
  const artifact = id();
  return { id: id(), title: name, description: 'Original synthetic approval test', requirementIds: [req.id],
    dependsOnTaskIds: deps.map(task => task.id), executor: name, requiredCapabilities: [name],
    authorizationScopes: ['bible.read', 'evidence.write', 'unreal.read', 'unreal.execute', ...(changes ? ['unreal.write'] : [])],
    bibleInputs: { game: true, worldRules: false, entityIds: [] },
    expectedArtifacts: [{ id: artifact, kind: 'unreal_receipt', description: 'Verified editor artifact' }],
    acceptanceCriteria: [{ id: id(), description: 'Receipt exists', check: 'artifact_present', artifactId: artifact }],
    maxAttempts: 2, timeoutMs: 180_000, external: { schemaVersion: 1, unrealProjectId: unreal.project.id,
      workspace: memory.grant.workspace, expectedEditorRevision: revision, levelIds: levels,
      operation: changes ? { kind: 'apply', changes } : { kind: 'inspect' } } };
}
function proposal(tasks, planId = id(), expectedPlanRevision = null) {
  return { projectId, planId, proposalId: id(), expectedPlanRevision, bibleRevision: memory.current().revision,
    reason: 'Original fixture approval', plan: { schemaVersion: 1, title: 'Approval and evidence', requirements: [req], tasks } };
}
function approve(tasks, planId, expected) {
  const draft = proposal(tasks, planId, expected);
  store.propose(draft);
  return store.decide(draft.proposalId, draft.bibleRevision, true);
}
const jobs = approved => store.listJobs(projectId, approved.planId, approved.planRevision).jobs;
const run = approved => store.runNext({ projectId, planId: approved.planId, planRevision: approved.planRevision, requestId: id() });
function queue(approved) { for (const job of jobs(approved)) store.queue({ projectId, jobId: job.id, requestId: id() }); }
try {
  const revision = unreal.state().revision, level = id(), actor = id();
  const created = external('unreal.create_level', revision, [level], [{ kind: 'create_level', levelId: level }]);
  const foreign = structuredClone(created); foreign.external.unrealProjectId = id();
  assert.throws(() => store.propose(proposal([foreign])), { code: 'UNAUTHORIZED' });
  const wrongRoot = structuredClone(created); wrongRoot.external.workspace += ' incorrect';
  assert.throws(() => store.propose(proposal([wrongRoot])), { code: 'UNAUTHORIZED' });
  const wrongScope = structuredClone(created); wrongScope.authorizationScopes.pop();
  assert.throws(() => store.propose(proposal([wrongScope])), { code: 'UNAUTHORIZED' });
  const arbitrary = structuredClone(created); arbitrary.external.operation.changes[0].python = 'invalid';
  assert.throws(() => store.propose(proposal([arbitrary])));
  const inspected = external('unreal.inspect', revision + 1, [level], null, [created]);
  const local = { id: id(), title: 'Independent observation consumer', description: 'Local snapshot from observed map',
    requirementIds: [req.id], dependsOnTaskIds: [inspected.id], executor: 'canon.snapshot', requiredCapabilities: ['canon.snapshot'],
    authorizationScopes: ['bible.read', 'evidence.write'], bibleInputs: { game: true, worldRules: false, entityIds: [] },
    expectedArtifacts: [{ id: id(), kind: 'canon_snapshot', description: 'Snapshot' }], acceptanceCriteria: [],
    maxAttempts: 1, timeoutMs: 1000 };
  local.acceptanceCriteria.push({ id: id(), description: 'Snapshot exists', check: 'artifact_present', artifactId: local.expectedArtifacts[0].id });
  const placed = external('unreal.place_cube', revision + 1, [level], [{ kind: 'place_cube', levelId: level, actorId: actor,
    transform: { position: [30, 40, 50], rotation: [0, 0, 0], scale: [1, 1, 1] } }], [created]);
  const writerInput = external('unreal.inspect', revision + 1, [level], null, [created]);
  placed.dependsOnTaskIds = [writerInput.id];
  const sideConsumer = { ...structuredClone(local), id: id(), dependsOnTaskIds: [writerInput.id],
    expectedArtifacts: [{ id: id(), kind: 'canon_snapshot', description: 'Side observation evidence' }], acceptanceCriteria: [] };
  sideConsumer.acceptanceCriteria.push({ id: id(), description: 'Snapshot exists', check: 'artifact_present', artifactId: sideConsumer.expectedArtifacts[0].id });
  const joined = { ...structuredClone(local), id: id(), dependsOnTaskIds: [local.id, placed.id],
    expectedArtifacts: [{ id: id(), kind: 'canon_snapshot', description: 'Joined evidence' }], acceptanceCriteria: [] };
  joined.acceptanceCriteria.push({ id: id(), description: 'Snapshot exists', check: 'artifact_present', artifactId: joined.expectedArtifacts[0].id });
  joined.dependsOnTaskIds.push(sideConsumer.id);
  const tasks = [created, inspected, local, writerInput, sideConsumer, placed, joined];
  const branch = approve(tasks);
  for (const task of [created, inspected, local, writerInput, sideConsumer]) {
    const job = jobs(branch).find(row => row.task_id === task.id);
    store.queue({ projectId, jobId: job.id, requestId: id() });
    assert.equal((await run(branch)).status, 'succeeded');
  }
  const writer = jobs(branch).find(row => row.task_id === placed.id);
  store.queue({ projectId, jobId: writer.id, requestId: id() });
  assert.equal((await run(branch)).status, 'succeeded');
  const states = new Map(jobs(branch).map(job => [job.task_id, job.status]));
  assert.equal(states.get(created.id), 'succeeded'); assert.equal(states.get(placed.id), 'succeeded');
  assert.equal(states.get(inspected.id), 'invalidated'); assert.equal(states.get(local.id), 'invalidated');
  assert.equal(states.get(writerInput.id), 'succeeded'); assert.equal(states.get(sideConsumer.id), 'invalidated');
  assert.equal(states.get(joined.id), 'invalidated');
  console.log('PASS strict registered contract and actual approved divergent observation/consumer invalidation');
  const replacement = approve(tasks, branch.planId, 0);
  assert(jobs(replacement).every(job => job.status === 'approved' && job.reused_from === null));
  console.log('PASS external evidence and dependent artifacts cannot be reused across plan revisions');
  const baseline = unreal.observe(), currentRevision = unreal.state().revision;
  const invalidLevel = id(), invalid = external('unreal.create_level', currentRevision, [invalidLevel], [{ kind: 'create_level', levelId: invalidLevel }]);
  invalid.acceptanceCriteria.push({ id: id(), description: 'Deliberately impossible expected revision', check: 'artifact_value',
    artifactId: invalid.expectedArtifacts[0].id, field: 'editorRevision', equals: -1 });
  const rejected = approve([invalid]); queue(rejected);
  assert.equal((await run(rejected)).status, 'failed');
  assert(equalInventory(unreal.observe(), baseline)); assert.equal(unreal.state().revision, currentRevision);
  console.log('PASS actual editor candidate rejected by approved artifact criterion before live publication');

  const supersededLevel = id(), superseded = external('unreal.create_level', currentRevision, [supersededLevel],
    [{ kind: 'create_level', levelId: supersededLevel }]);
  const prior = approve([superseded]); queue(prior);
  const running = run(prior);
  let active = false;
  const priorJob = jobs(prior)[0];
  for (let tick = 0; tick < 200; tick++) {
    const link = memory.db.prepare('SELECT operation_id FROM production_external_attempts WHERE job_id=?').get(priorJob.id);
    if (link && unreal.db.prepare('SELECT pid FROM operation_leases WHERE operation_id=?').get(link.operation_id)?.pid) { active = true; break; }
    await delay(100);
  }
  assert(active, 'Actual editor process not found');
  approve([superseded], prior.planId, 0);
  const supersededResult = await running;
  assert.equal(supersededResult.status, 'failed');
  assert(equalInventory(unreal.observe(), baseline));
  assert.throws(() => store.retry({ projectId, jobId: priorJob.id, requestId: id() }), { code: 'STALE_PLAN' });
  console.log('PASS actual stale-plan publication fence and terminal interrupted attempt');

  // Controlled clock fault at the actual first replacement. The second write
  // and editor COMMIT must be prevented once the approved deadline expires.
  const a = id(), b = id(), deadlineTask = external('unreal.create_level', currentRevision, [a, b],
    [{ kind: 'create_level', levelId: a }, { kind: 'create_level', levelId: b }]);
  const deadlinePlan = approve([deadlineTask]); queue(deadlinePlan);
  const now = Date.now; let replacements = 0;
  const editor = new UnrealProject(unrealGrant, { publisher: (...args) => {
    publishResource(...args); replacements++;
    Date.now = () => now() + 1_000_000;
  } });
  try {
    const fenced = new ProductionStore(memory, { unreal: editor });
    const result = await fenced.runNext({ projectId, planId: deadlinePlan.planId, planRevision: 0, requestId: id() });
    assert.equal(result.status, 'reconciling');
    assert.equal(replacements, 1);
  } finally { Date.now = now; editor.close(); }
  await unreal.recover();
  const deadlineJob = jobs(deadlinePlan)[0];
  assert.equal(store.recover({ projectId, jobId: deadlineJob.id, requestId: id() }).status, 'failed');
  assert(equalInventory(unreal.observe(), baseline));
  console.log('PASS controlled deadline expiry during real partial publication prevents further replacement and editor commit');
} finally { unreal.close(); memory.close(); }
