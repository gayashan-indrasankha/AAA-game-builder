import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { initializeMemory, GameMemory } from '../../core/state/game-memory.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { productionPlanSchema } from '../../core/schemas/production-plan.mjs';
import { ROOT, FIXTURE_ROOT } from '../../core/state/phase0-project.mjs';
import { controlledExecutors } from './controlled-executors.mjs';
import { DatabaseSync } from 'node:sqlite';

const id = randomUUID;
const a = id(), b = id();
const bible = { schemaVersion: 1,
  game: { title: 'Lantern Coast', premise: 'Original synthetic production fixture', genre: 'Adventure', creativePillars: ['Discovery'],
    mechanics: [], artDirection: 'Coastal', audioDirection: 'Wind', targetPlatforms: ['Windows'], ratingTarget: null, performanceTarget: null },
  world: { coordinateSystem: 'Engine', units: 'centimeters', rules: [], locations: [
    { id: a, name: 'Light', description: 'Beacon', rules: [] }, { id: b, name: 'Quay', description: 'Dock', rules: [] }], connections: [] },
  characters: [], chapters: [], scenes: [], assets: [] };
mkdirSync(FIXTURE_ROOT, { recursive: true });
const workspace = join(FIXTURE_ROOT, `production-${id()}`);
mkdirSync(workspace);
const { grantFile, projectId } = initializeMemory(workspace, bible, { allowProposals: true });

function task(requirementId, entityId, executor = 'canon.snapshot', dependsOnTaskIds = [], maxAttempts = 2, timeoutMs = 1000) {
  const artifactId = id();
  const real = executor === 'canon.snapshot';
  return { id: id(), title: executor, description: 'Original controlled work package', requirementIds: [requirementId], dependsOnTaskIds,
    executor, requiredCapabilities: [executor], authorizationScopes: real ? ['bible.read', 'evidence.write'] : ['test.controlled', 'evidence.write'],
    bibleInputs: { game: false, worldRules: false, entityIds: [entityId] },
    expectedArtifacts: [{ id: artifactId, kind: real ? 'canon_snapshot' : 'test_record', description: 'Structured local record' }],
    acceptanceCriteria: [{ id: id(), description: 'Record exists', check: 'artifact_present', artifactId }], maxAttempts, timeoutMs };
}
const requirement = { id: id(), description: 'Record canonical coast inputs', bibleEntityIds: [] };
const first = task(requirement.id, a), unrelated = task(requirement.id, b);
const downstream = task(requirement.id, b, 'canon.snapshot', [first.id, unrelated.id]);
const revisionSensitive = task(requirement.id, b);
revisionSensitive.acceptanceCriteria.push({ id: id(), description: 'Expected provenance revision', check: 'artifact_value',
  artifactId: revisionSensitive.expectedArtifacts[0].id, field: 'bibleRevision', equals: 0 });
const plan = { schemaVersion: 1, title: 'Coastal production', requirements: [requirement], tasks: [first, unrelated, downstream, revisionSensitive] };
assert(productionPlanSchema.safeParse(plan).success);
const cycle = structuredClone(plan); cycle.tasks[0].dependsOnTaskIds = [downstream.id];
assert(!productionPlanSchema.safeParse(cycle).success);
console.log('PASS PLAN-SCHEMA: valid graph and cycle rejection');

const planId = id(), proposalId = id();
const proposal = { projectId, planId, proposalId, expectedPlanRevision: null, bibleRevision: 0, reason: 'Initial work packages', plan };
function local(...args) {
  const result = spawnSync(process.execPath, [resolve(ROOT, 'scripts/project-memory.mjs'), ...args, '--grant', grantFile], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr); return JSON.parse(result.stdout);
}
async function connect(readOnly = false) {
  const client = new Client({ name: 'production-verifier', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve(ROOT, 'mcp-server/server.mjs'),
    '--memory-grant', grantFile, ...(readOnly ? ['--read-only'] : [])], cwd: ROOT, stderr: 'inherit' }));
  return client;
}
async function call(client, name, args, error = null) {
  const response = await client.callTool({ name, arguments: args }, undefined, { timeout: 20_000 });
  const content = response.content[0].text;
  if (error === 'SCHEMA') { assert(response.isError, content); return; }
  const data = JSON.parse(content);
  if (error) { assert(response.isError, content); assert.equal(data.code, error); }
  else assert(!response.isError, content);
  return data;
}
const queue = (client, jobId, requestId = id()) => call(client, 'production_job_queue', { projectId, jobId, requestId });
const run = (client, planRevision = 0, requestId = id()) => call(client, 'production_job_run_next', { projectId, planId, planRevision, requestId });
let client = await connect();
let oldJobs;
try {
  const names = (await client.listTools()).tools.map(tool => tool.name);
  assert.equal(names.filter(name => name.startsWith('production_')).length, 13);
  assert.deepEqual((await call(client, 'production_capabilities', { projectId })).executors.map(item => item.executor), ['canon.snapshot']);
  assert(!names.some(name => /approve|shell|python/.test(name)));
  await call(client, 'production_plan_propose', { ...proposal, projectId: id() }, 'UNAUTHORIZED');
  await call(client, 'production_plan_propose', { ...proposal, plan: cycle }, 'SCHEMA');
  await call(client, 'production_plan_propose', { ...proposal, plan: { ...plan, requirements: [{ ...requirement, bibleEntityIds: [id()] }] } }, 'INVALID_BIBLE_REFERENCE');
  assert.equal((await call(client, 'production_plan_propose', proposal)).status, 'pending');
  assert((await call(client, 'production_plan_propose', proposal)).replayed);
  await call(client, 'production_plan_propose', { ...proposal, reason: 'Changed request' }, 'ID_CONFLICT');
  await call(client, 'production_job_run_next', { projectId, requestId: id(), planId, planRevision: 0 }, 'UNAUTHORIZED');
  const restricted = await connect(true);
  try { await call(restricted, 'production_plan_propose', { ...proposal, proposalId: id() }, 'UNAUTHORIZED'); }
  finally { await restricted.close(); }
  assert.equal(local('plan-show', '--proposal', proposalId).status, 'pending');
  await client.close(); client = await connect();
  assert.equal((await call(client, 'production_plan_proposal_read', { projectId, proposalId })).status, 'pending');
  assert.equal(local('plan-approve', '--proposal', proposalId, '--expected-revision', '0').status, 'approved');
  const approvedWithoutJobs = (await call(client, 'production_jobs', { projectId, planId, planRevision: 0 })).jobs;
  await call(client, 'production_job_queue', { projectId, requestId: id(), jobId: approvedWithoutJobs[0].id }, 'UNAUTHORIZED');
  assert.equal(local('grant-jobs').allowJobs, true);
  await call(client, 'production_jobs', { projectId, planId, planRevision: 0 }, 'UNAUTHORIZED');
  await client.close(); client = await connect();
  await call(client, 'production_job_run_next', { projectId, requestId: id(), planId: id(), planRevision: 0 }, 'PLAN_NOT_APPROVED');
  oldJobs = (await call(client, 'production_jobs', { projectId, planId, planRevision: 0 })).jobs;
  const job = task => oldJobs.find(row => row.task_id === task.id);
  assert.equal((await queue(client, job(downstream).id)).status, 'blocked');
  const noReadyRequest = { projectId, requestId: id(), planId, planRevision: 0 };
  await call(client, 'production_job_run_next', noReadyRequest, 'NO_READY_JOB');
  const requestId = id();
  await queue(client, job(first).id); await queue(client, job(unrelated).id);
  await call(client, 'production_job_run_next', noReadyRequest, 'NO_READY_JOB');
  const done = await run(client, 0, requestId);
  assert.equal(done.jobId, job(first).id); assert.equal(done.status, 'succeeded');
  assert((await run(client, 0, requestId)).replayed);
  await call(client, 'production_job_queue', { projectId, requestId, jobId: job(first).id }, 'ID_CONFLICT');
  const detail = await call(client, 'production_job_evidence', { projectId, jobId: job(first).id });
  assert.equal(detail.attempts.length, 1); assert(detail.attempts[0].evidence.passed); assert.equal(detail.artifacts.length, 1);
  assert.deepEqual(detail.events.map(row => row.to_status), ['approved', 'queued', 'running', 'validating', 'succeeded']);
  assert.equal((await run(client)).jobId, job(unrelated).id);
  assert.equal((await run(client)).jobId, job(downstream).id);
  await queue(client, job(revisionSensitive).id);
  assert.equal((await run(client)).jobId, job(revisionSensitive).id);
  console.log('PASS PLAN-APPROVAL/JOB-DAG: durable proposal, local approval, denied premature execution, ordered actual snapshots, duplicate request and evidence');

  const staleProposal = { ...proposal, planId: id(), proposalId: id() };
  await call(client, 'production_plan_propose', staleProposal);
  const revised = structuredClone(bible); revised.world.locations[0].description = 'Revised beacon';
  const memory = new GameMemory(grantFile);
  try {
    const bibleProposal = id(); memory.propose({ projectId, proposalId: bibleProposal, expectedRevision: 0, reason: 'Change one input', candidate: revised });
    memory.decide(bibleProposal, 0, true);
  } finally { memory.close(); }
  const staleDecision = spawnSync(process.execPath, [resolve(ROOT, 'scripts/project-memory.mjs'), 'plan-approve', '--grant', grantFile,
    '--proposal', staleProposal.proposalId, '--expected-revision', '1']);
  assert.notEqual(staleDecision.status, 0);
  await call(client, 'production_job_run_next', { projectId, planId, planRevision: 0, requestId: id() }, 'STALE_BIBLE');
  const state = (await call(client, 'production_jobs', { projectId, planId, planRevision: 0 })).jobs;
  assert.equal(state.find(row => row.task_id === first.id).status, 'invalidated');
  assert.equal(state.find(row => row.task_id === downstream.id).status, 'invalidated');
  assert.equal(state.find(row => row.task_id === unrelated.id).status, 'succeeded');
  assert.equal(state.find(row => row.task_id === revisionSensitive.id).status, 'invalidated');
  const rebased = { ...proposal, proposalId: id(), expectedPlanRevision: 0, bibleRevision: 1 };
  await call(client, 'production_plan_propose', rebased);
  const competing = { ...rebased, proposalId: id() };
  await call(client, 'production_plan_propose', competing);
  local('plan-approve', '--proposal', rebased.proposalId, '--expected-revision', '1');
  const competingDecision = spawnSync(process.execPath, [resolve(ROOT, 'scripts/project-memory.mjs'), 'plan-approve', '--grant', grantFile,
    '--proposal', competing.proposalId, '--expected-revision', '1']);
  assert.notEqual(competingDecision.status, 0);
  const rebasedJobs = (await call(client, 'production_jobs', { projectId, planId, planRevision: 1 })).jobs;
  const reused = rebasedJobs.find(row => row.task_id === unrelated.id);
  assert.equal(reused.reused_from, job(unrelated).id); assert.equal(reused.status, 'succeeded');
  assert.equal(rebasedJobs.find(row => row.task_id === revisionSensitive.id).status, 'approved');
  const provenanceJob = rebasedJobs.find(row => row.task_id === revisionSensitive.id);
  await queue(client, provenanceJob.id);
  assert.equal((await run(client, 1)).reason, 'VALIDATION_FAILED');
  assert.equal((await call(client, 'production_job_evidence', { projectId, jobId: provenanceJob.id })).artifacts.length, 0);
  const beforeArtifact = (await call(client, 'production_job_evidence', { projectId, jobId: job(unrelated).id })).artifacts[0];
  const afterArtifact = (await call(client, 'production_job_evidence', { projectId, jobId: reused.id })).artifacts[0];
  assert.equal(afterArtifact.digest, beforeArtifact.digest);
  assert.equal((await call(client, 'production_plan_history', { projectId, planId })).length, 2);
  await call(client, 'production_job_run_next', { projectId, planId, planRevision: 0, requestId: id() }, 'STALE_PLAN');
  console.log('PASS INVALIDATION: atomic Bible approval, stale plan and approval rejection, cascaded invalidation, unaffected artifact reused on approved rebase');
} finally { await client.close(); }

// Explicitly test-only local executor registry; it is never registered by the production MCP server.
const controlledPlanId = id();
const testTasks = ['controlled.fail_once', 'controlled.invalid', 'controlled.wait', 'controlled.fail', 'controlled.interrupt']
  .map(name => task(requirement.id, b, name, [], name === 'controlled.fail' ? 1 : 2, name === 'controlled.interrupt' ? 500 : 2000));
const controlledPlan = { ...plan, tasks: testTasks };
const memory = new GameMemory(grantFile), otherMemory = new GameMemory(grantFile);
const store = new ProductionStore(memory, { executors: controlledExecutors() });
const other = new ProductionStore(otherMemory, { executors: controlledExecutors() });
const controlledProposal = id();
const runInput = () => ({ projectId, requestId: id(), planId: controlledPlanId, planRevision: 0 });
const jobInput = jobId => ({ projectId, requestId: id(), jobId });
try {
  store.propose({ projectId, planId: controlledPlanId, proposalId: controlledProposal, expectedPlanRevision: null,
    bibleRevision: 1, reason: 'Controlled executor validation only', plan: controlledPlan });
  store.decide(controlledProposal, 1, true);
  const [failOnce, invalid, waiting, fail, interrupt] = store.listJobs(projectId, controlledPlanId, 0).jobs;
  // Even an approved controlled capability cannot be executed by the real server.
  client = await connect();
  try { assert.equal((await queue(client, failOnce.id)).reason, 'CAPABILITY_OR_SCOPE_UNAVAILABLE');
    await call(client, 'production_job_run_next', runInput(), 'NO_READY_JOB'); }
  finally { await client.close(); }
  store.queue(jobInput(failOnce.id));
  assert.equal((await store.runNext(runInput())).status, 'failed');
  assert.equal(store.retry(jobInput(failOnce.id)).status, 'queued');
  assert.equal((await store.runNext(runInput())).status, 'succeeded');
  assert.equal(store.evidence(projectId, failOnce.id).attempts.length, 2);
  store.queue(jobInput(invalid.id));
  assert.equal((await store.runNext(runInput())).reason, 'VALIDATION_FAILED');
  assert.equal(store.evidence(projectId, invalid.id).artifacts.length, 0);
  assert.equal(store.evidence(projectId, invalid.id).attempts[0].evidence.passed, false);
  store.queue(jobInput(fail.id)); await store.runNext(runInput());
  assert.throws(() => store.retry(jobInput(fail.id)), error => error.code === 'RETRY_LIMIT');
  console.log('PASS RETRY/VALIDATION: production capability allowlist, controlled failure, retry, invalid artifact and budget exhaustion');

  const scopeTask = task(requirement.id, b);
  scopeTask.authorizationScopes.push('editor.write');
  const scopePlanId = id(), scopeProposal = id();
  store.propose({ projectId, planId: scopePlanId, proposalId: scopeProposal, expectedPlanRevision: null,
    bibleRevision: 1, reason: 'Reject mismatching executor scope', plan: { ...plan, tasks: [scopeTask] } });
  store.decide(scopeProposal, 1, true);
  const scopeJob = store.listJobs(projectId, scopePlanId, 0).jobs[0];
  client = await connect();
  try {
    assert.equal((await queue(client, scopeJob.id)).reason, 'CAPABILITY_OR_SCOPE_UNAVAILABLE');
    await call(client, 'production_job_run_next', { projectId, requestId: id(), planId: scopePlanId, planRevision: 0 }, 'NO_READY_JOB');
  } finally { await client.close(); }
  console.log('PASS AUTH-SCOPE: an owner-approved plan cannot expand a registered executor scope');

  store.queue(jobInput(waiting.id));
  const request = runInput(), inFlight = store.runNext(request);
  const duplicate = await other.runNext(request);
  assert(duplicate.replayed); assert.equal(duplicate.status, 'running');
  assert.equal(other.cancel(jobInput(waiting.id)).status, 'cancelled');
  assert.equal((await inFlight).status, 'cancelled');
  assert.equal(store.evidence(projectId, waiting.id).artifacts.length, 0);
  assert.equal(store.evidence(projectId, waiting.id).attempts.length, 1);
  console.log('PASS CANCEL/CONCURRENCY: separate connection duplicate claim fenced and active attempt cancelled');

  store.queue(jobInput(interrupt.id));
  const interrupted = runInput();
  const child = spawn(process.execPath, [resolve(ROOT, 'tests/integration/production-crash-worker.mjs'), grantFile, JSON.stringify(interrupted)],
    { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  const exit = once(child, 'exit');
  let started = false;
  try {
    const marker = new Promise((yes, no) => {
      child.stdout.on('data', data => { if (String(data).includes('ATTEMPT_STARTED')) yes(); });
      child.once('error', no); child.once('exit', () => no(new Error('Child exited before claim')));
    });
    await Promise.race([marker, delay(5000).then(() => { throw new Error('Worker startup timeout'); })]);
    started = true;
    assert.throws(() => other.recover(jobInput(interrupt.id)), error => error.code === 'LEASE_ACTIVE');
  } finally { child.kill(); await exit; }
  assert(started);
  await delay(1600);
  const recoveredMemory = new GameMemory(grantFile);
  try {
    const recovered = new ProductionStore(recoveredMemory, { executors: controlledExecutors() });
    assert.equal(recovered.recover(jobInput(interrupt.id)).reason, 'INTERRUPTED_LEASE_EXPIRED');
    assert.equal((await recovered.runNext(interrupted)).status, 'failed');
    assert.equal(recovered.retry(jobInput(interrupt.id)).status, 'queued');
    assert.equal((await recovered.runNext(runInput())).status, 'succeeded');
    assert.equal(recovered.evidence(projectId, interrupt.id).attempts[0].status, 'interrupted');
  } finally { recoveredMemory.close(); }
  console.log('PASS RECOVERY: actual child-process interruption, live lease rejection, expiry, reopened journal, fenced replay and successful retry');

  const timed = task(requirement.id, b, 'controlled.wait', [], 1, 50);
  const activeTask = task(requirement.id, b, 'controlled.wait', [], 2, 2000);
  const timedPlan = id(), timedProposal = id();
  store.propose({ projectId, planId: timedPlan, proposalId: timedProposal, expectedPlanRevision: null,
    bibleRevision: 1, reason: 'Timeout and invalidation tests', plan: { ...plan, tasks: [timed, activeTask] } });
  store.decide(timedProposal, 1, true);
  const [timedJob, activeJob] = store.listJobs(projectId, timedPlan, 0).jobs;
  store.queue(jobInput(timedJob.id));
  assert.equal((await store.runNext({ projectId, requestId: id(), planId: timedPlan, planRevision: 0 })).reason, 'EXECUTOR_TIMEOUT');
  assert.equal(store.evidence(projectId, timedJob.id).artifacts.length, 0);
  store.queue(jobInput(activeJob.id));
  const active = store.runNext({ projectId, requestId: id(), planId: timedPlan, planRevision: 0 });
  const bibleRevision = memory.read(projectId).bible;
  bibleRevision.world.locations[1].description = 'Changed quay';
  const bibleProposal = id();
  otherMemory.propose({ projectId, proposalId: bibleProposal, expectedRevision: 1, reason: 'Invalidate running job', candidate: bibleRevision });
  otherMemory.decide(bibleProposal, 1, true);
  assert.equal((await active).status, 'blocked');
  const activeEvidence = store.evidence(projectId, activeJob.id);
  assert.equal(activeEvidence.attempts[0].status, 'interrupted');
  assert.equal(activeEvidence.artifacts.length, 0);
  console.log('PASS TIMEOUT/INFLIGHT-INVALIDATION: bounded timeout and Bible approval fence late execution results');

  // Test in WAL mode so the second connection can actually commit while the
  // first connection holds its deferred read snapshot.
  assert.equal(memory.db.prepare('PRAGMA journal_mode=WAL').get().journal_mode, 'wal');
  const snapshotPlan = id(), snapshotProposal = id();
  store.propose({ projectId, planId: snapshotPlan, proposalId: snapshotProposal, expectedPlanRevision: null,
    bibleRevision: 2, reason: 'Snapshot test', plan: { ...plan, tasks: [unrelated] } });
  store.decide(snapshotProposal, 2, true);
  const nextBible = memory.read(projectId).bible;
  nextBible.game.premise = 'Another approved unrelated change';
  const nextBibleId = id();
  otherMemory.propose({ projectId, proposalId: nextBibleId, expectedRevision: 2, reason: 'Interleaved approval', candidate: nextBible });
  const versionView = store.versionView.bind(store);
  store.versionView = (...args) => {
    const view = versionView(...args);
    otherMemory.decide(nextBibleId, 2, true);
    return view;
  };
  const snapshot = store.listJobs(projectId, snapshotPlan, 0);
  store.versionView = versionView;
  assert(snapshot.active); assert.equal(snapshot.jobs[0].status, 'approved');
  const later = store.listJobs(projectId, snapshotPlan, 0);
  assert(!later.active); assert.equal(later.jobs[0].status, 'blocked');
  console.log('PASS READ-SNAPSHOT: interleaved real WAL approval cannot mix old version and new job status');

  const revokePlan = id(), revokeProposal = id();
  store.propose({ projectId, planId: revokePlan, proposalId: revokeProposal, expectedPlanRevision: null,
    bibleRevision: 3, reason: 'Authorization recheck test', plan: { ...plan, tasks: [unrelated] } });
  store.decide(revokeProposal, 3, true);
  const revokeJob = store.listJobs(projectId, revokePlan, 0).jobs[0];
  const transaction = memory.transaction.bind(memory);
  memory.transaction = action => { otherMemory.setJobAuthorization(false); return transaction(action); };
  assert.throws(() => store.queue(jobInput(revokeJob.id)), error => error.code === 'UNAUTHORIZED');
  memory.transaction = transaction;
  assert.equal(memory.db.prepare('SELECT status FROM production_jobs WHERE id=?').get(revokeJob.id).status, 'approved');
  const renewed = new GameMemory(grantFile);
  try { renewed.setJobAuthorization(true); } finally { renewed.close(); }
  assert.throws(() => store.queue(jobInput(revokeJob.id)), error => error.code === 'UNAUTHORIZED');
  console.log('PASS GRANT-RECHECK: local revocation between initial authorization and transaction denies mutation');
} finally { otherMemory.close(); memory.close(); }

// Disposable legacy database simulation: remove only production tables from a
// newly created test workspace and restore the prior three-field grant shape.
const legacyWorkspace = join(FIXTURE_ROOT, `production-legacy-${id()}`); mkdirSync(legacyWorkspace);
const legacy = initializeMemory(legacyWorkspace, bible, { allowProposals: true });
const legacyGrant = JSON.parse(readFileSync(legacy.grantFile, 'utf8')); delete legacyGrant.allowJobs; delete legacyGrant.grantRevision;
writeFileSync(legacy.grantFile, JSON.stringify(legacyGrant));
const legacyDb = new DatabaseSync(join(legacyWorkspace, '.aaa-builder', 'memory.sqlite'));
for (const row of legacyDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'production_%'").all()) {
  assert.match(row.name, /^production_[a-z_]+$/); legacyDb.exec(`DROP TABLE ${row.name}`);
}
const legacySchema = legacyDb.prepare("SELECT name FROM sqlite_master ORDER BY name").all();
legacyDb.close();
const readOnlyLegacy = new GameMemory(legacy.grantFile, { readOnly: true });
try {
  const legacyStore = new ProductionStore(readOnlyLegacy);
  assert.deepEqual(legacyStore.proposals(legacy.projectId), []);
  assert.deepEqual(readOnlyLegacy.db.prepare('SELECT name FROM sqlite_master ORDER BY name').all(), legacySchema);
  assert.throws(() => readOnlyLegacy.decide(id(), 0, true), error => error.code === 'UNAUTHORIZED');
  assert.throws(() => legacyStore.decide(id(), 0, true), error => error.code === 'UNAUTHORIZED');
} finally { readOnlyLegacy.close(); }
const migrated = new GameMemory(legacy.grantFile);
try {
  const store = new ProductionStore(migrated);
  assert.equal(store.available, true);
  assert.equal(store.capabilities(legacy.projectId).canRequestJobs, false);
} finally { migrated.close(); }
console.log('PASS LEGACY/READ-ONLY: legacy grant remains proposal-only, read-only startup leaves schema unchanged and local decisions denied');
console.log('PASS production planning and orchestration integration suite');
