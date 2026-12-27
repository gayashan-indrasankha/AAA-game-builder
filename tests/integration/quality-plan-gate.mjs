import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { QualityStore } from '../../core/state/quality-store.mjs';

const workspace = resolve(process.argv[2]), fixture = JSON.parse(readFileSync(join(workspace, 'obj-import-fixture.json')));
const memory = new GameMemory(fixture.memory.grantFile), unreal = new UnrealProject(fixture.editor.grantFile);
const store = new ProductionStore(memory, { unreal }), quality = new QualityStore(memory, unreal, store), projectId = memory.grant.projectId;
try {
  const profile = quality.profiles(projectId).find(item => item.profile.target.kind === 'asset');
  const requirement = { id: id(), description: 'Actual mesh quality gate', bibleEntityIds: [fixture.assetId] }, artifactId = id();
  const inspect = { id: id(), title: 'Measure approved mesh', description: 'Actual independent reopen', requirementIds: [requirement.id], dependsOnTaskIds: [],
    executor: 'unreal.inspect_registered_assets', requiredCapabilities: ['unreal.inspect_registered_assets'], authorizationScopes: ['bible.read', 'evidence.write', 'unreal.read', 'unreal.execute'],
    bibleInputs: { game: false, worldRules: false, entityIds: [fixture.assetId] }, expectedArtifacts: [{ id: artifactId, kind: 'unreal_receipt', description: 'Verified quality receipt' }],
    acceptanceCriteria: [{ id: id(), description: 'Quality outcome passes', check: 'artifact_value', artifactId, field: 'qualityOutcome', equals: 'passed' }], maxAttempts: 1, timeoutMs: 180_000,
    external: { schemaVersion: 2, unrealProjectId: unreal.project.id, workspace, expectedEditorRevision: unreal.state().revision, levelIds: [], assets: [profile.profile.target.asset], operation: { kind: 'inspect_assets' } },
    qualityProfile: { profileId: profile.profileId, version: profile.version, profileDigest: profile.profileDigest } };
  const downstreamArtifact = id();
  const downstream = { id: id(), title: 'Dependent accepted artifact', description: 'Local canon snapshot after quality gate', requirementIds: [requirement.id], dependsOnTaskIds: [inspect.id],
    executor: 'canon.snapshot', requiredCapabilities: ['canon.snapshot'], authorizationScopes: ['bible.read', 'evidence.write'], bibleInputs: { game: false, worldRules: false, entityIds: [fixture.assetId] },
    expectedArtifacts: [{ id: downstreamArtifact, kind: 'canon_snapshot', description: 'Dependent accepted evidence' }], acceptanceCriteria: [{ id: id(), description: 'Artifact present', check: 'artifact_present', artifactId: downstreamArtifact }], maxAttempts: 1, timeoutMs: 5000 };
  const planId = id(), proposalId = id();
  store.propose({ projectId, planId, proposalId, expectedPlanRevision: null, bibleRevision: 0, reason: 'Fixture owner quality plan', plan: { schemaVersion: 1, title: 'Verified measured quality gate', requirements: [requirement], tasks: [inspect, downstream] } });
  new ProductionStore(memory).decide(proposalId, 0, true);
  const [first, second] = store.listJobs(projectId, planId, 0).jobs;
  assert.equal(store.queue({ projectId, jobId: second.id, requestId: id() }).status, 'blocked'); store.queue({ projectId, jobId: first.id, requestId: id() });
  const run = () => store.runNext({ projectId, planId, planRevision: 0, requestId: id() });
  const passed = await run(); assert.equal(passed.status, 'succeeded', JSON.stringify(passed));
  const artifact = store.evidence(projectId, first.id).artifacts[0], qualityRun = quality.readRun(projectId, artifact.payload.qualityRunId);
  assert.equal(qualityRun.runDigest, artifact.payload.qualityRunDigest); assert.equal(qualityRun.result.report.outcome, 'passed');
  assert.equal((await run()).status, 'succeeded');
  const saved = memory.db.prepare('SELECT result FROM quality_runs WHERE id=?').get(qualityRun.runId).result;
  try {
    memory.db.prepare('UPDATE quality_runs SET result=? WHERE id=?').run(JSON.stringify({ runId: qualityRun.runId, invalid: true }), qualityRun.runId);
    assert.equal(store.evidence(projectId, first.id).job.status, 'invalidated');
    assert.equal(store.evidence(projectId, second.id).job.status, 'invalidated');
  } finally { memory.db.prepare('UPDATE quality_runs SET result=? WHERE id=?').run(saved, qualityRun.runId); }
  assert.equal(store.evidence(projectId, second.id).job.status, 'invalidated');
  console.log('PASS actual quality plan gate, measured asset receipt, ordered downstream execution and scoped tamper-driven dependent invalidation');
} finally { unreal.close(); memory.close(); }
