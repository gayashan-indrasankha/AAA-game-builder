import { basename, join } from 'node:path';
import { BridgeError } from '../state/phase0-project.mjs';
import { digest, latestVersion, jobById, jobsFor, externalAttempt } from '../state/production-journal.mjs';
import { importProposal } from '../schemas/asset-registry.mjs';
import { expectedBlenderSource, verifyBlenderEvidence } from '../../bridges/blender/geometry.mjs';
import { readObj, verifyObjSnapshot } from '../state/obj-source.mjs';
import { changedResources, equalInventory, inventory } from '../state/unreal-inventory.mjs';
import { confined } from '../state/confined-path.mjs';

const json = JSON.stringify, parse = JSON.parse;
const reject = (message) => { throw new BridgeError('BLENDER_REVIEW_CHANGED', message); };

export function blenderPlanRequest(binding) {
  const { assetId, version, expectedActiveVersion, blender, materialPackage, materialDigest, sourceDigest } = binding.external.operation;
  const source = expectedBlenderSource(binding.operationId, blender.spec);
  if (source.digest !== sourceDigest) reject('Approved generation source fingerprint differs from typed specification');
  return importProposal.parse({ proposalId: binding.operationId, assetId, version, expectedActiveVersion,
    expectedEditorRevision: binding.external.expectedEditorRevision, expectedBibleRevision: binding.bibleRevision,
    source, materialPackage, materialDigest, blender });
}

// A reviewed proposal can survive lost production acknowledgement. Its exact
// private generated source, saved Blender file, staged Unreal package and
// editor journal must still match before accepting the production result.
export function blenderReviewReceipt(registry, binding, provided = null) {
  const request = blenderPlanRequest(binding), { unreal } = registry;
  const review = registry.versionProposal(unreal.project.id, binding.operationId);
  if (provided && (provided.proposalDigest !== review.proposalDigest || json(provided.candidate) !== json(review.candidate))) reject('Reviewed candidate differs from durable proposal');
  const candidate = review.candidate;
  const row = unreal.db.prepare('SELECT * FROM operations WHERE id=?').get(binding.operationId);
  const expected = { kind: 'obj_import_review', projectId: unreal.project.id, operationId: binding.operationId,
    expectedRevision: request.expectedEditorRevision, proposal: request, productionBinding: binding };
  const result = { projectId: unreal.project.id, operationId: binding.operationId, revision: request.expectedEditorRevision,
    status: 'reviewed', proposalDigest: review.proposalDigest };
  if (!row || row.status !== 'reviewed' || row.request !== json(expected) || json(review.request) !== json(request)
      || json(candidate.productionBinding) !== json(binding) || parse(row.evidence).proposalDigest !== review.proposalDigest
      || row.result !== json(result) || row.expected !== request.expectedEditorRevision || row.before_levels !== row.after_levels
      || candidate.editorRevision !== row.expected || candidate.bibleRevision !== binding.bibleRevision || candidate.projectId !== unreal.project.id
      || candidate.memoryProjectId !== registry.memory.grant.projectId || candidate.assetId !== request.assetId || candidate.version !== request.version
      || json(candidate.source) !== json({ kind: 'local_obj', ...request.source }) || review.status === 'rejected') reject('Reviewed operation linkage changed');
  const bytes = verifyObjSnapshot(unreal.project.workspace, binding.operationId, request.source);
  if (!bytes.equals(verifyBlenderEvidence(unreal.project.workspace, binding.operationId, request.blender, candidate.blender))) reject('Reviewed source and Blender evidence differ');
  const target = 'Content/' + candidate.package.slice(6) + '.uasset', before = parse(row.before_inventory), after = parse(row.after_inventory);
  if (json(changedResources(before, after)) !== json([target]) || !after[target]
      || candidate.dependencies.find(dep => dep.package === candidate.package)?.resource?.digest !== after[target]) reject('Reviewed package fingerprint changed');
  if (review.status === 'pending') {
    const state = unreal.state(), stage = confined(unreal.project.workspace, join(unreal.directory(binding.operationId), 'stage'));
    if (state.revision !== row.expected || state.inventory !== row.before_inventory || state.levels !== row.before_levels
      || readObj(stage, 'SourceAssets/' + basename(candidate.package) + '.obj').source.digest !== request.source.digest
      || !equalInventory(after, inventory(stage, unreal.project.descriptor))) reject('Reviewed candidate baseline or staged bytes changed');
  } else {
    const record = registry.read(unreal.project.id, request.assetId, request.version);
    if (record.proposalDigest !== review.proposalDigest) reject('Published version no longer matches reviewed candidate');
  }
  return { projectId: unreal.project.id, operationId: binding.operationId, revision: row.expected, status: 'reviewed',
    proposalDigest: review.proposalDigest, assetId: request.assetId, version: request.version,
    sourceDigest: request.source.digest, blendDigest: candidate.blender.blendDigest, rawDigest: candidate.blender.rawDigest };
}

// Used inside the existing project/grant/memory fence. The owner can publish
// only a currently approved and accepted plan-bound review. Historical
// committed registry versions remain independent of later plan supersession.
export function assertAcceptedBlenderReview(registry, binding, review, requireCurrent = false) {
  const { memory, unreal } = registry, db = memory.db;
  const job = jobById(db, binding.jobId), attempt = externalAttempt(db, binding.attemptId);
  const version = db.prepare('SELECT * FROM production_versions WHERE plan_id=? AND revision=?').get(binding.planId, binding.planRevision);
  const task = version && parse(version.document).tasks.find(item => item.id === binding.taskId);
  if (!job || job.status !== 'succeeded' || binding.memoryProjectId !== memory.grant.projectId || binding.external.unrealProjectId !== unreal.project.id
      || binding.external.workspace !== unreal.project.workspace || version?.bible_revision !== binding.bibleRevision
      || job.plan_id !== binding.planId || job.plan_revision !== binding.planRevision || job.task_id !== binding.taskId
      || job.input_hash !== binding.inputHash || !task || digest(task) !== binding.taskDigest || json(task.external) !== json(binding.external)
      || !attempt || attempt.status !== 'accepted' || attempt.job_id !== job.id || attempt.operation_id !== binding.operationId || attempt.binding !== json(binding)) reject('Accepted production review linkage changed');
  if (requireCurrent && (latestVersion(db, binding.planId)?.revision !== binding.planRevision || memory.current().revision !== binding.bibleRevision
      || memory.grant.grantRevision !== binding.memoryGrantRevision || unreal.project.generation !== binding.unrealGrantGeneration)) reject('Approved plan, canon or authorization changed before owner publication');
  const receipt = blenderReviewReceipt(registry, binding, review), artifacts = db.prepare('SELECT * FROM production_artifacts WHERE job_id=?').all(job.id);
  const artifact = artifacts[0];
  const acceptance = db.prepare('SELECT * FROM production_attempts WHERE id=?').get(binding.attemptId);
  const payload = artifact && parse(artifact.payload), validation = acceptance?.evidence && parse(acceptance.evidence);
  if (attempt.receipt !== json(receipt) || artifacts.length !== 1 || artifact.kind !== 'blender_review' || artifact.artifact_id !== task.expectedArtifacts[0].id
      || artifact.attempt_id !== binding.attemptId || artifact.source_job_id !== job.id || digest(parse(artifact.payload)) !== artifact.digest
      || json(payload.receipt) !== attempt.receipt || payload.bibleRevision !== binding.bibleRevision || payload.planRevision !== binding.planRevision
      || payload.operationId !== binding.operationId || payload.unrealProjectId !== unreal.project.id || payload.editorRevision !== receipt.revision
      || payload.checkpointId !== null || json(payload.resourceDigests) !== '[]' || acceptance?.status !== 'succeeded' || acceptance.job_id !== job.id
      || json(parse(acceptance.checkpoint).external) !== attempt.binding || validation?.externalOperationId !== binding.operationId || validation?.passed !== true
      || json(validation.acceptedArtifactDigests) !== json([artifact.digest])) reject('Accepted review artifact integrity changed');
  const jobs = new Map(jobsFor(db, binding.planId, binding.planRevision).map(item => [item.task_id, item]));
  const tasks = new Map(parse(version.document).tasks.map(item => [item.id, item]));
  const dependencies = task.dependsOnTaskIds.flatMap(id => {
    const dependency = jobs.get(id);
    if (dependency?.status !== 'succeeded') reject('Accepted review dependency changed');
    const expected = tasks.get(id).expectedArtifacts;
    const rows = db.prepare('SELECT job_id,artifact_id,kind,payload,digest FROM production_artifacts WHERE job_id=? ORDER BY artifact_id').all(dependency.id);
    if (rows.length !== expected.length) reject('Accepted review dependency artifact count changed');
    return rows.map(row => {
      if (!expected.some(item => item.id === row.artifact_id && item.kind === row.kind) || digest(parse(row.payload)) !== row.digest) reject('Accepted review dependency digest changed');
      return { job_id: row.job_id, artifact_id: row.artifact_id, digest: row.digest };
    });
  });
  if (json(dependencies) !== json(binding.dependencyArtifacts)) reject('Accepted review dependency evidence changed');
  return receipt;
}
