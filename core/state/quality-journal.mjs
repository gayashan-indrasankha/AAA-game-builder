import { digest, timestamp } from './production-journal.mjs';
import { MemoryError } from './game-memory.mjs';
import { verifySpatialProfile } from './world-layout-journal.mjs';

export const qualitySchema = `
  CREATE TABLE IF NOT EXISTS quality_profile_proposals (
    id TEXT PRIMARY KEY, profile_id TEXT NOT NULL, request TEXT NOT NULL, digest TEXT NOT NULL,
    status TEXT NOT NULL, created_at TEXT NOT NULL, decided_at TEXT);
  CREATE TABLE IF NOT EXISTS quality_profiles (
    profile_id TEXT NOT NULL, version INTEGER NOT NULL, record TEXT NOT NULL, digest TEXT NOT NULL,
    proposal_id TEXT NOT NULL UNIQUE, PRIMARY KEY(profile_id,version));
  CREATE TABLE IF NOT EXISTS quality_runs (
    id TEXT PRIMARY KEY, request TEXT NOT NULL, status TEXT NOT NULL, started_at TEXT NOT NULL,
    finished_at TEXT, cancellation_requested INTEGER, result TEXT, digest TEXT);
  CREATE TABLE IF NOT EXISTS quality_corrections (
    id TEXT PRIMARY KEY, run_id TEXT NOT NULL, profile_id TEXT NOT NULL, profile_version INTEGER NOT NULL,
    actor_id TEXT NOT NULL, record TEXT NOT NULL, digest TEXT NOT NULL, UNIQUE(run_id,actor_id));`;

const reject = (message, code = 'QUALITY_INTEGRITY') => { throw new MemoryError(code, message); };
const json = JSON.stringify, parse = JSON.parse;
export const hasQuality = db => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE name='quality_profiles'").get());

export function readQualityProfile(db, profileId, version) {
  const row = db.prepare('SELECT * FROM quality_profiles WHERE profile_id=? AND version=?').get(profileId, version);
  if (!row) reject('Approved quality profile version unavailable', 'QUALITY_PROFILE_NOT_FOUND');
  const record = parse(row.record), proposal = db.prepare('SELECT * FROM quality_profile_proposals WHERE id=?').get(row.proposal_id), request = proposal && parse(proposal.request);
  if (digest(record) !== row.digest || record.profileId !== profileId || record.version !== version || record.proposalId !== row.proposal_id
      || proposal?.status !== 'approved' || proposal.digest !== digest(request) || record.proposalDigest !== proposal.digest
      || request.profileId !== profileId || request.proposalId !== row.proposal_id || (request.expectedVersion ?? 0) + 1 !== version
      || request.projectId !== record.projectId || request.bibleRevision !== record.bibleRevision
      || proposal.decided_at !== record.approvedAt || json(request.profile) !== json(record.profile)) reject('Approved quality profile identity or evidence changed');
  return { ...record, profileDigest: row.digest };
}

export function latestQualityVersion(db, profileId) {
  return db.prepare('SELECT MAX(version) AS version FROM quality_profiles WHERE profile_id=?').get(profileId).version ?? null;
}

export function readQualityRun(db, runId) {
  const row = db.prepare('SELECT * FROM quality_runs WHERE id=?').get(runId);
  if (!row) reject('Quality run unavailable', 'QUALITY_RUN_NOT_FOUND');
  const request = parse(row.request), result = row.result && parse(row.result);
  if (request.runId !== runId || (row.status === 'completed') !== Boolean(result) || (result && (row.digest !== digest({ request, result }) || result.runId !== runId
    || result.profileId !== request.profileId || result.profileVersion !== request.version || result.projectId !== request.projectId
    || result.bibleRevision !== request.bibleRevision || result.editorRevision !== request.editorRevision))) reject('Quality run evidence fingerprint changed');
  if (result) {
    const record = readQualityProfile(db, request.profileId, request.version);
    if (record.profileDigest !== result.profileDigest || json(record.profile) !== json(result.profile)) reject('Quality run profile evidence changed');
  }
  return { runId, request, status: row.status, result, runDigest: row.digest, startedAt: row.started_at, finishedAt: row.finished_at };
}

export function finishQualityRun(db, request, result) {
  const runDigest = digest({ request, result });
  const changed = db.prepare("UPDATE quality_runs SET status='completed',finished_at=?,result=?,digest=? WHERE id=? AND status='running' AND request=?")
    .run(timestamp(), json(result), runDigest, request.runId, json(request));
  if (changed.changes !== 1) reject('Quality run no longer owns its journal entry', 'QUALITY_RUN_FENCED');
  return { ...readQualityRun(db, request.runId), replayed: false };
}

export function readQualityCorrection(db, correctionId) {
  const row = db.prepare('SELECT * FROM quality_corrections WHERE id=?').get(correctionId);
  if (!row) reject('Quality correction unavailable', 'QUALITY_CORRECTION_NOT_FOUND');
  const record = parse(row.record);
  if (digest(record) !== row.digest || record.request.correctionId !== correctionId || record.request.runId !== row.run_id
      || record.request.actorId !== row.actor_id || record.profileId !== row.profile_id || record.profileVersion !== row.profile_version
      || record.planRequest.planId !== correctionId || record.planRequest.proposalId !== correctionId) reject('Quality correction binding changed');
  return { ...record, correctionDigest: row.digest };
}

// An ordinary production plan remains ordinary. A reserved quality correction
// plan can only be approved/executed with the original exact generated content.
// Called under the existing memory write/publication fence.
export function verifyQualityPlan(db, planId, proposalId, document, bibleRevision) {
  const tasks = parse(document).tasks, designated = tasks.filter(task => task.qualityCorrection);
  const reserved = hasQuality(db) && db.prepare('SELECT 1 FROM quality_corrections WHERE id=?').get(planId);
  if (!reserved && !designated.length) return null;
  if (!reserved || tasks.length !== 1 || designated.length !== 1 || designated[0].qualityCorrection.correctionId !== planId) reject('Missing exact quality correction binding', 'STALE_QUALITY_CORRECTION');
  const correction = readQualityCorrection(db, planId), run = readQualityRun(db, correction.request.runId);
  const profile = readQualityProfile(db, correction.profileId, correction.profileVersion);
  verifySpatialProfile(db, profile.profile, bibleRevision);
  if (proposalId !== correction.planRequest.proposalId || document !== json(correction.planRequest.plan) || bibleRevision !== correction.planRequest.bibleRevision
      || run.status !== 'completed' || run.runDigest !== correction.request.runDigest || designated[0].qualityCorrection.runDigest !== run.runDigest || run.result?.report.outcome !== 'failed'
      || run.result.profileDigest !== profile.profileDigest || correction.profileDigest !== profile.profileDigest
      || latestQualityVersion(db, profile.profileId) !== profile.version) reject('Quality correction source, approved profile or exact plan changed', 'STALE_QUALITY_CORRECTION');
  return correction;
}

export function verifyQualityInspection(db, task, projectId, bibleRevision) {
  if (!task.qualityProfile) return null;
  if (!hasQuality(db)) reject('Local owner must enable quality coordination', 'QUALITY_UPGRADE_REQUIRED');
  const ref = task.qualityProfile, record = readQualityProfile(db, ref.profileId, ref.version);
  verifySpatialProfile(db, record.profile, bibleRevision);
  const target = record.profile.target, external = task.external;
  const expectedPins = target.kind === 'asset' ? [target.asset] : target.assets;
  const ordered = pins => [...pins].sort((a, b) => (a.assetId + ':' + a.version).localeCompare(b.assetId + ':' + b.version));
  if (record.profileDigest !== ref.profileDigest || record.projectId !== projectId || record.bibleRevision !== bibleRevision
    || latestQualityVersion(db, ref.profileId) !== ref.version || json(ordered(expectedPins)) !== json(ordered(external.assets ?? []))
    || (target.kind === 'asset' ? external.operation.kind !== 'inspect_assets' : external.operation.kind !== 'inspect' || json(external.levelIds) !== json([target.levelId]))) {
    reject('Inspection must bind the exact current profile, registered asset versions and level scope', 'STALE_QUALITY_PROFILE');
  }
  return record;
}

export function productionQualityRequest(task, binding) {
  const ref = task.qualityProfile;
  return { projectId: binding.memoryProjectId, runId: binding.operationId, profileId: ref.profileId, version: ref.version,
    bibleRevision: binding.bibleRevision, editorRevision: binding.external.expectedEditorRevision, timeoutMs: task.timeoutMs,
    production: { planId: binding.planId, planRevision: binding.planRevision, jobId: binding.jobId, attemptId: binding.attemptId, taskDigest: binding.taskDigest } };
}
