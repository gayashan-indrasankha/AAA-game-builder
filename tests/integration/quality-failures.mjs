import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { QualityStore } from '../../core/state/quality-store.mjs';
import { equalInventory } from '../../core/state/unreal-inventory.mjs';

const workspace = resolve(process.argv[2]), fixture = JSON.parse(readFileSync(join(workspace, 'obj-import-fixture.json')));
const memory = new GameMemory(fixture.memory.grantFile), unreal = new UnrealProject(fixture.editor.grantFile);
const production = new ProductionStore(memory, { unreal }), quality = new QualityStore(memory, unreal, production), projectId = memory.grant.projectId;
const scene = quality.profiles(projectId).find(profile => profile.profile.target.kind === 'level');
const actorId = scene.profile.criteria.find(criterion => criterion.metric === 'actor.position').actorId;
const baseline = unreal.observe(), revision = unreal.state().revision;
function approve(profileId, expectedVersion, profile) {
  const proposal = quality.proposeProfile({ projectId, proposalId: id(), profileId, expectedVersion, bibleRevision: 0, profile });
  return quality.decideProfile({ proposalId: proposal.proposalId, proposalDigest: proposal.proposalDigest, approve: true });
}
const request = (profile, extra = {}) => ({ projectId, runId: id(), profileId: profile.profileId, version: profile.version, bibleRevision: 0, editorRevision: revision, timeoutMs: 180_000, ...extra });
try {
  const stale = await quality.validate(request(scene, { editorRevision: revision - 1 }));
  assert.equal(stale.result.report.outcome, 'blocked'); assert.equal(stale.result.report.reason, 'STALE_REVISION');
  const readMemory = new GameMemory(fixture.memory.grantFile, { readOnly: true }), readEditor = new UnrealProject(fixture.editor.grantFile, { readOnly: true });
  const previewRequest = request(scene);
  try {
    const preview = await new QualityStore(readMemory, readEditor).validate(previewRequest, { persist: false });
    assert.equal(preview.result.report.outcome, 'failed'); assert.equal(preview.status, 'preview');
  } finally { readEditor.close(); readMemory.close(); }
  assert.throws(() => quality.readRun(projectId, previewRequest.runId), { code: 'QUALITY_RUN_NOT_FOUND' });
  const policy = { ...scene.profile, correction: { ...scene.profile.correction, maxAttempts: 1 } };
  const profile = approve(id(), null, policy);
  const failed = await quality.validate(request(profile)); assert.equal(failed.result.report.outcome, 'failed');
  const correctionId = id(), input = { projectId, correctionId, runId: failed.runId, runDigest: failed.runDigest, actorId };
  quality.proposeCorrection(input); new ProductionStore(memory).decide(correctionId, 0, true);
  const job = production.listJobs(projectId, correctionId, 0).jobs[0]; production.queue({ projectId, jobId: job.id, requestId: id() });
  const short = new UnrealProject(fixture.editor.grantFile, { timeoutMs: 50 });
  try {
    const failedStore = new ProductionStore(memory, { unreal: short });
    const failedCorrection = await failedStore.runNext({ projectId, planId: correctionId, planRevision: 0, requestId: id() });
    assert(['failed', 'reconciling'].includes(failedCorrection.status), JSON.stringify(failedCorrection));
  } finally { short.close(); }
  if (unreal.pending()) await unreal.recover();
  if (production.evidence(projectId, job.id).job.status === 'reconciling') production.recover({ projectId, jobId: job.id, requestId: id() });
  assert.equal(production.evidence(projectId, job.id).job.status, 'failed');
  assert.throws(() => production.retry({ projectId, jobId: job.id, requestId: id() }), { code: 'RETRY_LIMIT' });
  assert.equal(unreal.state().revision, revision); assert(equalInventory(baseline, unreal.observe()));
  approve(profile.profileId, 1, policy);
  assert.equal(quality.readRun(projectId, failed.runId).validity, 'stale');
  assert.throws(() => quality.proposeCorrection({ ...input, correctionId: id() }), { code: 'STALE_QUALITY_RUN' });
  console.log('PASS real read-only preview without journal write, stale revision refusal, actual correction timeout/termination, retry exhaustion and profile supersession');
} finally { unreal.close(); memory.close(); }
