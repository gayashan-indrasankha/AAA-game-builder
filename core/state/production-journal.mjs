import { createHash } from 'node:crypto';
import { taskInputs, topologicalTasks, isExternalTask } from '../schemas/production-plan.mjs';

export const externalSchema = `
  CREATE TABLE IF NOT EXISTS production_external_attempts (
    attempt_id TEXT PRIMARY KEY, job_id TEXT NOT NULL, operation_id TEXT UNIQUE NOT NULL,
    binding TEXT NOT NULL, status TEXT NOT NULL, receipt TEXT);
  CREATE TABLE IF NOT EXISTS production_resource_heads (
    unreal_id TEXT NOT NULL, resource TEXT NOT NULL, digest TEXT NOT NULL, producer_job TEXT NOT NULL,
    PRIMARY KEY(unreal_id,resource));`;
export function enableExternalSchema(db, version = 2) {
  db.exec(externalSchema);
  db.prepare('UPDATE production_meta SET schema_version=MAX(schema_version,?) WHERE singleton=1').run(version);
}
export const schemaVersion = db => db.prepare('SELECT schema_version FROM production_meta WHERE singleton=1').get()?.schema_version;
export const externalAttempt = (db, attemptId) => attemptId && schemaVersion(db) >= 2
  ? db.prepare('SELECT * FROM production_external_attempts WHERE attempt_id=?').get(attemptId) : null;

export const productionSchema = `
  CREATE TABLE IF NOT EXISTS production_meta (singleton INTEGER PRIMARY KEY CHECK(singleton=1), schema_version INTEGER NOT NULL);
  INSERT OR IGNORE INTO production_meta VALUES (1,1);
  CREATE TABLE IF NOT EXISTS production_proposals (
    id TEXT PRIMARY KEY, plan_id TEXT NOT NULL, expected_plan_revision INTEGER, bible_revision INTEGER NOT NULL,
    reason TEXT NOT NULL, document TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL,
    decided_at TEXT, approved_revision INTEGER);
  CREATE TABLE IF NOT EXISTS production_versions (
    plan_id TEXT NOT NULL, revision INTEGER NOT NULL, bible_revision INTEGER NOT NULL, document TEXT NOT NULL,
    proposal_id TEXT UNIQUE NOT NULL, reason TEXT NOT NULL, approved_at TEXT NOT NULL, PRIMARY KEY (plan_id,revision));
  CREATE TABLE IF NOT EXISTS production_jobs (
    id TEXT PRIMARY KEY, plan_id TEXT NOT NULL, plan_revision INTEGER NOT NULL, task_id TEXT NOT NULL,
    input_hash TEXT NOT NULL, status TEXT NOT NULL, reason TEXT, queue_requested INTEGER NOT NULL DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0, active_attempt TEXT, lease_until INTEGER, reused_from TEXT,
    UNIQUE(plan_id,plan_revision,task_id));
  CREATE TABLE IF NOT EXISTS production_attempts (
    id TEXT PRIMARY KEY, job_id TEXT NOT NULL, request_id TEXT NOT NULL, number INTEGER NOT NULL, status TEXT NOT NULL,
    started_at TEXT NOT NULL, finished_at TEXT, checkpoint TEXT NOT NULL, evidence TEXT, error TEXT,
    UNIQUE(job_id,number));
  CREATE TABLE IF NOT EXISTS production_artifacts (
    job_id TEXT NOT NULL, artifact_id TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL,
    digest TEXT NOT NULL, attempt_id TEXT NOT NULL, source_job_id TEXT NOT NULL, PRIMARY KEY (job_id,artifact_id));
  CREATE TABLE IF NOT EXISTS production_events (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL, from_status TEXT, to_status TEXT NOT NULL,
    reason TEXT, attempt_id TEXT, timestamp TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS production_requests (
    id TEXT PRIMARY KEY, command TEXT NOT NULL, input TEXT NOT NULL, receipt TEXT NOT NULL);`;

export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const inputHash = (plan, task, bible, bibleRevision) => digest({ task, inputs: taskInputs(plan, task, bible),
  // A criterion checking snapshot revision provenance is sensitive to a rebase,
  // even when the canonical content inputs are otherwise unchanged.
  provenanceRevision: task.acceptanceCriteria.some(check => check.check === 'artifact_value' && check.field === 'bibleRevision') ? bibleRevision : null });
export const timestamp = () => new Date().toISOString();
export const latestVersion = (db, planId) => db.prepare('SELECT * FROM production_versions WHERE plan_id=? ORDER BY revision DESC LIMIT 1').get(planId);
export const jobsFor = (db, planId, revision) => db.prepare('SELECT * FROM production_jobs WHERE plan_id=? AND plan_revision=? ORDER BY rowid').all(planId, revision);
export const jobById = (db, id) => db.prepare('SELECT * FROM production_jobs WHERE id=?').get(id);

const transitions = {
  approved: ['queued', 'blocked', 'cancelled', 'invalidated'], queued: ['running', 'blocked', 'cancelled', 'invalidated'],
  blocked: ['queued', 'cancelled', 'invalidated'], running: ['validating', 'failed', 'cancelled', 'blocked', 'reconciling', 'invalidated'],
  validating: ['succeeded', 'failed', 'cancelled', 'blocked', 'reconciling', 'invalidated'], failed: ['queued', 'blocked', 'cancelled', 'invalidated'],
  reconciling: ['failed', 'cancelled', 'invalidated', 'validating'],
  cancelled: [], succeeded: ['invalidated'], invalidated: [],
};

export function event(db, id, from, to, reason = null, attemptId = null) {
  db.prepare('INSERT INTO production_events(job_id,from_status,to_status,reason,attempt_id,timestamp) VALUES (?,?,?,?,?,?)')
    .run(id, from, to, reason, attemptId, timestamp());
}

export function transition(db, job, to, reason = null) {
  if (job.status === to && job.reason === reason) return;
  if (job.status !== to && !transitions[job.status].includes(to)) throw new Error(`Invalid job transition ${job.status} -> ${to}`);
  db.prepare('UPDATE production_jobs SET status=?, reason=? WHERE id=?').run(to, reason, job.id);
  event(db, job.id, job.status, to, reason, job.active_attempt);
  if (to === 'reconciling' && job.active_attempt) {
    const attempt = db.prepare('SELECT request_id FROM production_attempts WHERE id=?').get(job.active_attempt);
    const request = db.prepare('SELECT receipt FROM production_requests WHERE id=?').get(attempt.request_id);
    if (request) db.prepare('UPDATE production_requests SET receipt=? WHERE id=?')
      .run(JSON.stringify({ ...JSON.parse(request.receipt), status: to, reason }), attempt.request_id);
  }
}

export function finishAttempt(db, job, status, error, evidence = null) {
  if (!job.active_attempt) throw new Error('Job has no active attempt');
  db.prepare('UPDATE production_attempts SET status=?,finished_at=?,error=?,evidence=? WHERE id=?')
    .run(status, timestamp(), error, evidence === null ? null : JSON.stringify(evidence), job.active_attempt);
  db.prepare('UPDATE production_jobs SET active_attempt=NULL,lease_until=NULL WHERE id=?').run(job.id);
  const attempt = db.prepare('SELECT request_id FROM production_attempts WHERE id=?').get(job.active_attempt);
  const request = db.prepare('SELECT receipt FROM production_requests WHERE id=?').get(attempt.request_id);
  if (request) {
    const current = jobById(db, job.id);
    const receipt = { ...JSON.parse(request.receipt), status: current.status, reason: current.reason };
    db.prepare('UPDATE production_requests SET receipt=? WHERE id=?').run(JSON.stringify(receipt), attempt.request_id);
  }
}

export function blockSuperseded(db, job, reason) {
  if (['succeeded', 'invalidated', 'cancelled'].includes(job.status)) return;
  if (externalAttempt(db, job.active_attempt)) {
    transition(db, job, 'reconciling', reason);
    return;
  }
  transition(db, job, 'blocked', reason);
  if (job.active_attempt) finishAttempt(db, job, 'interrupted', reason);
}

// Called inside the existing Game Bible approval transaction. An older database
// may not yet have the additive production schema.
export function invalidateForBibleApproval(db, bible, revision) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='production_versions'").get()) return;
  if (![1, 2, 3, 4, 5, 6, 7, 8, 9].includes(schemaVersion(db))) {
    throw new Error('Production journal version is not supported');
  }
  const versions = db.prepare(`SELECT v.* FROM production_versions v WHERE v.revision=(
    SELECT MAX(other.revision) FROM production_versions other WHERE other.plan_id=v.plan_id)`).all();
  for (const version of versions) {
    if (version.bible_revision >= revision) continue;
    const plan = JSON.parse(version.document);
    const jobs = new Map(jobsFor(db, version.plan_id, version.revision).map(job => [job.task_id, job]));
    const affected = new Set();
    for (const task of topologicalTasks(plan.tasks)) {
      const job = jobs.get(task.id);
      if (isExternalTask(task) || inputHash(plan, task, bible, revision) !== job.input_hash || task.dependsOnTaskIds.some(id => affected.has(id))) affected.add(task.id);
      if (job.status === 'succeeded' && affected.has(task.id)) transition(db, job, 'invalidated', 'BIBLE_INPUT_CHANGED');
      else blockSuperseded(db, job, 'STALE_BIBLE');
    }
  }
}
