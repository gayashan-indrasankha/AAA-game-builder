import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { productionPlanSchema, taskInputs, topologicalTasks } from '../schemas/production-plan.mjs';
import { stableId } from '../schemas/game-bible.mjs';
import { MemoryError } from '../state/game-memory.mjs';
import { productionSchema, inputHash, timestamp, latestVersion, jobsFor, jobById, event, transition,
  finishAttempt, blockSuperseded, enableExternalSchema, schemaVersion, externalAttempt } from '../state/production-journal.mjs';
import { productionExecutors, authorizedExecutor, validateArtifacts } from './executors.mjs';
import { withUnrealExecutors } from './unreal-executors.mjs';
import { ExternalCoordinator } from './external-coordinator.mjs';
import { AssetRegistry } from '../state/asset-registry.mjs';
import { verifyInstallation } from '../../bridges/blender/geometry.mjs';
import { verifyQualityPlan, verifyQualityInspection } from '../state/quality-journal.mjs';
import { verifyWorldPlan } from '../state/world-layout-journal.mjs';

const reject = (code, message) => { throw new MemoryError(code, message); };
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const planRequest = z.strictObject({ projectId: stableId, proposalId: stableId, planId: stableId,
  expectedPlanRevision: revision.nullable(), bibleRevision: revision, reason: z.string().trim().min(1).max(2000), plan: productionPlanSchema });
const jobRequest = z.strictObject({ projectId: stableId, requestId: stableId, jobId: stableId });
const runRequest = z.strictObject({ projectId: stableId, requestId: stableId, planId: stableId, planRevision: revision });
export { planRequest, jobRequest, runRequest };

export class ProductionStore {
  constructor(memory, { executors = productionExecutors, unreal = null, afterEditorCommit } = {}) {
    this.memory = memory;
    this.db = memory.db;
    if (unreal && unreal.project.workspace !== memory.grant.workspace) reject('UNAUTHORIZED', 'Memory and Unreal roots must match');
    if (unreal?.project.schemaVersion >= 3 && unreal.assetRegistry?.memory !== memory) unreal.assetRegistry = new AssetRegistry(unreal, memory);
    this.executors = withUnrealExecutors(executors, unreal);
    this.external = new ExternalCoordinator(this, unreal, { afterEditorCommit });
    const writable = !memory.readOnly && (memory.grant.allowProposals || memory.grant.allowJobs);
    const hasSchema = () => Boolean(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='production_meta'").get());
    const checkSchema = () => {
      if (![1, 2, 3, 4, 5, 6, 7, 8, 9].includes(schemaVersion(this.db))) {
        reject('UNSUPPORTED_SCHEMA', 'Production journal version is not supported');
      }
    };
    if (!hasSchema() && writable) memory.transaction(() => {
      memory.authorize(memory.grant.projectId);
      if (hasSchema()) checkSchema(); else this.db.exec(productionSchema);
    });
    this.available = hasSchema();
    if (this.available) checkSchema();
  }

  write(projectId, callback, proposal = false) {
    const authorize = () => proposal ? this.memory.authorize(projectId, true) : this.memory.authorizeJobs(projectId);
    authorize();
    return this.memory.transaction(() => { authorize(); return callback(); });
  }

  snapshot(callback) {
    this.db.exec('BEGIN');
    try { const result = callback(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  propose(raw, { registerCorrection } = {}) {
    const request = planRequest.parse(raw);
    const { projectId, proposalId, planId, expectedPlanRevision, bibleRevision, reason, plan } = request;
    const document = JSON.stringify(plan);
    if (Buffer.byteLength(document) > 2 * 1024 * 1024) reject('SIZE_LIMIT', 'Production plan exceeds document size limit');
    // Reconcile previously accepted heads before recording a new proposal for
    // a changed editor revision. Busy sessions still cannot execute the plan.
    if (plan.tasks.some(task => task.external)) this.external.synchronize();
    return this.write(projectId, () => {
      const existing = this.db.prepare('SELECT * FROM production_proposals WHERE id=?').get(proposalId);
      if (existing) {
        if (existing.plan_id !== planId || existing.expected_plan_revision !== expectedPlanRevision || existing.bible_revision !== bibleRevision
          || existing.reason !== reason || existing.document !== document) reject('ID_CONFLICT', 'Proposal ID already used for different content');
        return { proposalId, status: existing.status, approvedRevision: existing.approved_revision, replayed: true };
      }
      const current = this.memory.current();
      if (current.revision !== bibleRevision) reject('STALE_BIBLE', 'Plan must target the current approved Game Bible revision');
      if ((latestVersion(this.db, planId)?.revision ?? null) !== expectedPlanRevision) reject('STALE_PLAN', 'Plan revision changed');
      const bible = JSON.parse(current.bible);
      try { for (const task of plan.tasks) taskInputs(plan, task, bible); }
      catch { reject('INVALID_BIBLE_REFERENCE', 'Plan references an unknown approved Bible entity'); }
      for (const task of plan.tasks) if (task.external && task.external.workspace !== this.memory.grant.workspace) {
        reject('UNAUTHORIZED', 'External plan root must match the authorized memory workspace');
      }
      this.external.validatePlan(plan);
      for (const task of plan.tasks) verifyQualityInspection(this.db, task, projectId, bibleRevision);
      registerCorrection?.(request);
      verifyQualityPlan(this.db, planId, proposalId, document, bibleRevision);
      verifyWorldPlan(this.db, planId, proposalId, document, bibleRevision, this.memory.grant.workspace);
      this.db.prepare('INSERT INTO production_proposals VALUES (?,?,?,?,?,?,?, ?,NULL,NULL)')
        .run(proposalId, planId, expectedPlanRevision, bibleRevision, reason, document, 'pending', timestamp());
      return { proposalId, status: 'pending', approvedRevision: null, replayed: false };
    }, true);
  }

  proposals(projectId) {
    this.memory.authorize(projectId);
    if (!this.available) return [];
    return this.db.prepare(`SELECT id AS proposalId,plan_id AS planId,expected_plan_revision AS expectedPlanRevision,
      bible_revision AS bibleRevision,reason,status,created_at AS createdAt,decided_at AS decidedAt,approved_revision AS approvedRevision
      FROM production_proposals ORDER BY created_at,id`).all();
  }

  capabilities(projectId) {
    this.memory.authorize(projectId);
    let externalProject = null;
    if (this.external.unreal) {
      try {
        const { projectId: unrealProjectId, revision, capabilities } = this.external.unreal.describe(this.external.unreal.project.id);
        externalProject = { unrealProjectId, workspace: this.memory.grant.workspace, revision, permissions: capabilities,
          coordinationVersion: this.external.unreal.project.schemaVersion };
        const blender = this.external.unreal.project.blender;
        if (blender) {
          let verified = false;
          try { verifyInstallation(blender, blender); verified = true; } catch { /* pinned local executable is unavailable */ }
          externalProject.blender = { version: blender.version, profile: 'blender53-original-tetra-v1', verified };
        }
      } catch { /* local editor grant is unavailable or changed */ }
    }
    return { projectId, canRequestJobs: this.memory.describe().capabilities.includes('jobs'),
      ...(this.external.unreal ? { externalProject } : {}),
      executors: [...this.executors].map(([executor, value]) => ({ executor, requiredCapabilities: value.capabilities,
        authorizationScopes: value.scopes, artifactKinds: value.artifactKinds ?? null, artifactCount: value.artifactCount ?? null,
        ...(value.external ? { available: Boolean(externalProject && ['read', 'execute',
          ...(value.scopes.includes('unreal.write') ? ['write'] : [])].every(permission => externalProject.permissions.includes(permission))
          && (!value.scopes.includes('blender.execute') || externalProject.blender?.verified)) } : {}) })) };
  }

  proposal(projectId, id) {
    this.memory.authorize(projectId);
    if (!this.available) reject('PROPOSAL_NOT_FOUND', 'Production proposal not found');
    const row = this.db.prepare('SELECT * FROM production_proposals WHERE id=?').get(id);
    if (!row) reject('PROPOSAL_NOT_FOUND', 'Production proposal not found');
    const { document, ...metadata } = row;
    return { ...metadata, plan: JSON.parse(document) };
  }

  decide(proposalId, expectedBibleRevision, accept) {
    const projectId = this.memory.grant.projectId;
    this.memory.authorize(projectId);
    if (this.memory.readOnly) reject('UNAUTHORIZED', 'Owner decision requires local writable memory');
    if (!this.available) reject('PROPOSAL_NOT_FOUND', 'Production proposal not found');
    stableId.parse(proposalId); revision.parse(expectedBibleRevision); z.boolean().parse(accept);
    return this.memory.transaction(() => {
      this.memory.authorize(projectId);
      const proposal = this.db.prepare('SELECT * FROM production_proposals WHERE id=?').get(proposalId);
      if (!proposal) reject('PROPOSAL_NOT_FOUND', 'Production proposal not found');
      if (proposal.status !== 'pending') reject('DECISION_EXISTS', 'Production proposal already decided');
      const current = this.memory.current();
      if (current.revision !== expectedBibleRevision || (accept && current.revision !== proposal.bible_revision)) {
        reject('STALE_BIBLE', 'Review against the current approved Game Bible');
      }
      let next = null;
      if (accept) {
        const prior = latestVersion(this.db, proposal.plan_id);
        if ((prior?.revision ?? null) !== proposal.expected_plan_revision) reject('STALE_PLAN', 'Plan revision changed');
        next = prior ? prior.revision + 1 : 0;
        const plan = productionPlanSchema.parse(JSON.parse(proposal.document));
        verifyQualityPlan(this.db, proposal.plan_id, proposal.id, proposal.document, proposal.bible_revision);
        verifyWorldPlan(this.db, proposal.plan_id, proposal.id, proposal.document, proposal.bible_revision, this.memory.grant.workspace);
        for (const task of plan.tasks) verifyQualityInspection(this.db, task, projectId, proposal.bible_revision);
        if (plan.tasks.some(task => task.external)) {
          this.external.validatePlan(plan);
          const versionedAssets = plan.tasks.some(task => task.external?.assets?.some(asset => asset.version > 1));
          enableExternalSchema(this.db, versionedAssets ? 4 : plan.tasks.some(task => task.external?.schemaVersion === 2) ? 3 : 2);
        }
        this.db.prepare('INSERT INTO production_versions VALUES (?,?,?,?,?,?,?)').run(proposal.plan_id, next,
          proposal.bible_revision, proposal.document, proposal.id, proposal.reason, timestamp());
        this.materialize(proposal.plan_id, next, prior, plan, JSON.parse(current.bible), current.revision);
      }
      this.db.prepare('UPDATE production_proposals SET status=?,decided_at=?,approved_revision=? WHERE id=?')
        .run(accept ? 'approved' : 'rejected', timestamp(), next, proposalId);
      return { projectId, proposalId, planId: proposal.plan_id, planRevision: next, status: accept ? 'approved' : 'rejected' };
    });
  }

  materialize(planId, version, prior, plan, bible, bibleRevision) {
    const previous = new Map(prior ? jobsFor(this.db, planId, prior.revision).map(job => [job.task_id, job]) : []);
    const reused = new Set();
    for (const task of topologicalTasks(plan.tasks)) {
      const old = previous.get(task.id);
      const hash = inputHash(plan, task, bible, bibleRevision);
      const canReuse = !task.external && old?.status === 'succeeded' && old.input_hash === hash
        && task.dependsOnTaskIds.every(id => reused.has(id));
      const id = randomUUID();
      this.db.prepare(`INSERT INTO production_jobs (id,plan_id,plan_revision,task_id,input_hash,status,reused_from)
        VALUES (?,?,?,?,?,?,?)`).run(id, planId, version, task.id, hash, canReuse ? 'succeeded' : 'approved', canReuse ? old.id : null);
      event(this.db, id, null, 'approved', 'OWNER_APPROVED');
      if (canReuse) {
        reused.add(task.id);
        this.db.prepare(`INSERT INTO production_artifacts SELECT ?,artifact_id,kind,payload,digest,attempt_id,source_job_id
          FROM production_artifacts WHERE job_id=?`).run(id, old.id);
        event(this.db, id, 'approved', 'succeeded', 'REUSED_UNCHANGED_ACCEPTED_WORK');
      }
    }
    for (const old of previous.values()) {
      if (old.status === 'succeeded' && !reused.has(old.task_id)) transition(this.db, old, 'invalidated', 'PLAN_CHANGED');
      else blockSuperseded(this.db, old, 'SUPERSEDED_PLAN');
    }
  }

  versions(projectId, planId) {
    this.memory.authorize(projectId);
    if (!this.available) return [];
    return this.db.prepare(`SELECT plan_id AS planId,revision,bible_revision AS bibleRevision,proposal_id AS proposalId,
      reason,approved_at AS approvedAt FROM production_versions WHERE plan_id=? ORDER BY revision`).all(planId);
  }

  version(projectId, planId, planRevision) {
    this.memory.authorize(projectId);
    return this.snapshot(() => this.versionView(planId, planRevision));
  }

  versionView(planId, planRevision) {
    if (!this.available) reject('PLAN_NOT_APPROVED', 'Approved production plan version not found');
    const row = planRevision === undefined ? latestVersion(this.db, planId)
      : this.db.prepare('SELECT * FROM production_versions WHERE plan_id=? AND revision=?').get(planId, planRevision);
    if (!row) reject('PLAN_NOT_APPROVED', 'Approved production plan version not found');
    return { planId, planRevision: row.revision, bibleRevision: row.bible_revision, plan: JSON.parse(row.document),
      active: latestVersion(this.db, planId).revision === row.revision && this.memory.current().revision === row.bible_revision };
  }

  listJobs(projectId, planId, planRevision) {
    this.memory.authorize(projectId);
    const externalVerified = this.external.synchronize();
    return this.snapshot(() => {
      const version = this.versionView(planId, planRevision);
      const jobs = jobsFor(this.db, planId, version.planRevision);
      return { active: version.active, jobs,
        ...(this.external.enabled() ? { externalVerified: externalVerified && jobs.every(job => this.external.matchesLineage(job)) } : {}) };
    });
  }

  evidence(projectId, jobId) {
    this.memory.authorize(projectId);
    const externalVerified = this.external.synchronize();
    return this.snapshot(() => {
      const job = this.requireJob(jobId);
      const attempts = this.db.prepare('SELECT * FROM production_attempts WHERE job_id=? ORDER BY number').all(jobId)
        .map(row => ({ ...row, checkpoint: JSON.parse(row.checkpoint), evidence: row.evidence && JSON.parse(row.evidence) }));
      const artifacts = this.db.prepare('SELECT * FROM production_artifacts WHERE job_id=? ORDER BY artifact_id').all(jobId)
        .map(row => ({ ...row, payload: JSON.parse(row.payload) }));
      return { job, attempts, artifacts, events: this.db.prepare('SELECT * FROM production_events WHERE job_id=? ORDER BY sequence').all(jobId),
        ...(this.external.enabled() ? { externalVerified: externalVerified && this.external.matchesLineage(job), externalAttempts: this.db.prepare('SELECT * FROM production_external_attempts WHERE job_id=?').all(jobId)
          .map(row => ({ ...row, binding: JSON.parse(row.binding), receipt: row.receipt && JSON.parse(row.receipt) })) } : {}) };
    });
  }

  requireJob(id) {
    if (!this.available) reject('JOB_NOT_FOUND', 'Production job not found');
    const job = jobById(this.db, id);
    if (!job) reject('JOB_NOT_FOUND', 'Production job not found');
    return job;
  }

  active(planId, planRevision) {
    const version = latestVersion(this.db, planId);
    if (!version) reject('PLAN_NOT_APPROVED', 'Production plan is not approved');
    if (version.revision !== planRevision) reject('STALE_PLAN', 'Job belongs to a superseded plan');
    if (this.memory.current().revision !== version.bible_revision) reject('STALE_BIBLE', 'Job belongs to a stale Game Bible revision');
    verifyWorldPlan(this.db, planId, version.proposal_id, version.document, version.bible_revision, this.memory.grant.workspace);
    return version;
  }

  task(job) {
    const version = this.db.prepare('SELECT * FROM production_versions WHERE plan_id=? AND revision=?').get(job.plan_id, job.plan_revision);
    return JSON.parse(version.document).tasks.find(task => task.id === job.task_id);
  }

  dependencies(job, task) {
    const jobs = new Map(jobsFor(this.db, job.plan_id, job.plan_revision).map(row => [row.task_id, row]));
    return task.dependsOnTaskIds.map(id => jobs.get(id));
  }

  refresh(planId, planRevision) {
    for (const job of jobsFor(this.db, planId, planRevision)) {
      if (!job.queue_requested || !['approved', 'queued', 'blocked'].includes(job.status)) continue;
      const task = this.task(job);
      const reason = !authorizedExecutor(this.executors, task) ? 'CAPABILITY_OR_SCOPE_UNAVAILABLE'
        : task.external && !this.external.matches(task) ? 'EXTERNAL_PROJECT_UNAVAILABLE'
        : this.external.enabled() && this.external.dependsOnExternal(job) &&
          (!this.external.matchesLineage(job) || this.external.pending()) ? 'EXTERNAL_VERIFICATION_REQUIRED'
        : this.dependencies(job, task).some(dep => dep.status !== 'succeeded') ? 'DEPENDENCY_NOT_SUCCEEDED' : null;
      transition(this.db, job, reason ? 'blocked' : 'queued', reason);
    }
  }

  request(command, input, action) {
    return this.write(input.projectId, () => {
      const serialized = JSON.stringify(input);
      const old = this.db.prepare('SELECT * FROM production_requests WHERE id=?').get(input.requestId);
      if (old) {
        if (old.command !== command || old.input !== serialized) reject('ID_CONFLICT', 'Request ID already used for different content');
        return { ...JSON.parse(old.receipt), replayed: true };
      }
      const receipt = action();
      this.db.prepare('INSERT INTO production_requests VALUES (?,?,?,?)').run(input.requestId, command, serialized, JSON.stringify(receipt));
      return { ...receipt, replayed: false };
    });
  }

  queue(raw) {
    const input = jobRequest.parse(raw);
    this.memory.authorizeJobs(input.projectId);
    const existing = this.db.prepare('SELECT * FROM production_requests WHERE id=?').get(input.requestId);
    if (existing) {
      if (existing.command !== 'queue' || existing.input !== JSON.stringify(input)) reject('ID_CONFLICT', 'Request ID already used for different content');
      return { ...JSON.parse(existing.receipt), replayed: true };
    }
    this.external.synchronize();
    return this.request('queue', input, () => {
      const job = this.requireJob(input.jobId); this.active(job.plan_id, job.plan_revision);
      if (!['approved', 'blocked', 'queued'].includes(job.status)) reject('INVALID_STATE', 'Job cannot be queued from its current state');
      this.db.prepare('UPDATE production_jobs SET queue_requested=1 WHERE id=?').run(job.id);
      this.refresh(job.plan_id, job.plan_revision);
      const current = this.requireJob(job.id);
      return { jobId: job.id, status: current.status, reason: current.reason };
    });
  }

  cancel(raw) {
    const input = jobRequest.parse(raw);
    return this.request('cancel', input, () => {
      const job = this.requireJob(input.jobId); this.active(job.plan_id, job.plan_revision);
      if (['succeeded', 'invalidated', 'cancelled'].includes(job.status)) reject('INVALID_STATE', 'Job cannot be cancelled');
      if (externalAttempt(this.db, job.active_attempt)) {
        transition(this.db, job, 'reconciling', 'CANCELLED_BY_REQUEST');
        return { jobId: job.id, status: 'reconciling', reason: 'CANCELLED_BY_REQUEST' };
      }
      transition(this.db, job, 'cancelled', 'CANCELLED_BY_REQUEST');
      if (job.active_attempt) finishAttempt(this.db, job, 'cancelled', 'CANCELLED_BY_REQUEST');
      this.refresh(job.plan_id, job.plan_revision);
      return { jobId: job.id, status: 'cancelled' };
    });
  }

  retry(raw) {
    const input = jobRequest.parse(raw);
    return this.request('retry', input, () => {
      const job = this.requireJob(input.jobId); this.active(job.plan_id, job.plan_revision);
      if (job.status !== 'failed') reject('INVALID_STATE', 'Only failed jobs may be retried');
      if (job.active_attempt) reject('RECOVERY_REQUIRED', 'Reconcile external operation before retry');
      if (job.attempts >= this.task(job).maxAttempts) reject('RETRY_LIMIT', 'Job exhausted its approved attempt budget');
      transition(this.db, job, 'queued', 'RETRY_REQUESTED');
      this.refresh(job.plan_id, job.plan_revision);
      const current = this.requireJob(job.id);
      return { jobId: job.id, status: current.status, reason: current.reason };
    });
  }

  recover(raw) {
    const input = jobRequest.parse(raw);
    this.memory.authorizeJobs(input.projectId);
    const existing = this.db.prepare('SELECT * FROM production_requests WHERE id=?').get(input.requestId);
    if (existing) {
      if (existing.command !== 'recover' || existing.input !== JSON.stringify(input)) reject('ID_CONFLICT', 'Request ID already used for different content');
      return { ...JSON.parse(existing.receipt), replayed: true };
    }
    const externalJob = this.requireJob(input.jobId);
    if (externalAttempt(this.db, externalJob.active_attempt)) {
      return this.external.settle(externalJob.id, externalJob.active_attempt, true, input);
    }
    return this.request('recover', input, () => {
      const job = this.requireJob(input.jobId); this.active(job.plan_id, job.plan_revision);
      if (this.task(job).external) reject('RECOVERY_REQUIRED', 'External jobs require adapter-specific recovery');
      if (!['running', 'validating'].includes(job.status)) reject('INVALID_STATE', 'Job has no interrupted active attempt');
      if (job.lease_until > Date.now()) reject('LEASE_ACTIVE', 'Attempt lease is still active');
      transition(this.db, job, 'failed', 'INTERRUPTED_LEASE_EXPIRED');
      finishAttempt(this.db, job, 'interrupted', 'INTERRUPTED_LEASE_EXPIRED');
      this.refresh(job.plan_id, job.plan_revision);
      return { jobId: job.id, status: 'failed', reason: 'INTERRUPTED_LEASE_EXPIRED' };
    });
  }

  claim(input) {
    this.memory.authorizeJobs(input.projectId);
    const prior = this.db.prepare('SELECT * FROM production_requests WHERE id=?').get(input.requestId);
    if (prior) {
      if (prior.command !== 'run' || prior.input !== JSON.stringify(input)) reject('ID_CONFLICT', 'Request ID already used for different content');
      return { ...JSON.parse(prior.receipt), replayed: true };
    }
    const externalVerified = this.external.synchronize();
    return this.request('run', input, () => {
      const version = this.active(input.planId, input.planRevision);
      verifyQualityPlan(this.db, input.planId, version.proposal_id, version.document, version.bible_revision);
      this.refresh(input.planId, input.planRevision);
      const job = jobsFor(this.db, input.planId, input.planRevision).find(row => row.status === 'queued');
      if (!job) return { status: 'blocked', reason: 'NO_READY_JOB' };
      const task = this.task(job);
      if (this.external.enabled() && this.external.dependsOnExternal(job) &&
          (!externalVerified || !this.external.matchesLineage(job))) {
        reject('RECOVERY_REQUIRED', 'External resource state must be verified before the job can run');
      }
      const bible = JSON.parse(this.memory.current().bible);
      if (inputHash(JSON.parse(version.document), task, bible, version.bible_revision) !== job.input_hash) reject('STALE_BIBLE', 'Approved task inputs changed');
      if (!authorizedExecutor(this.executors, task) || this.dependencies(job, task).some(dep => dep.status !== 'succeeded')) {
        reject('UNAUTHORIZED', 'Job capability, scope or dependencies are unavailable');
      }
      if (job.attempts >= task.maxAttempts) reject('RETRY_LIMIT', 'Job exhausted its approved attempt budget');
      const attemptId = randomUUID();
      const dependencyArtifacts = this.external.enabled() && this.external.dependsOnExternal(job)
        ? this.external.dependencyArtifacts(job, task)
        : this.dependencies(job, task).flatMap(dep => this.db.prepare(
          'SELECT job_id,artifact_id,digest FROM production_artifacts WHERE job_id=? ORDER BY artifact_id').all(dep.id));
      const checkpoint = { planId: job.plan_id, planRevision: job.plan_revision, bibleRevision: version.bible_revision,
        inputHash: job.input_hash, dependencyArtifacts, scopes: task.authorizationScopes };
      const deadline = Date.now() + task.timeoutMs;
      if (task.external) checkpoint.external = this.external.claim(job, task, attemptId, checkpoint, deadline);
      this.db.prepare('UPDATE production_jobs SET attempts=attempts+1,active_attempt=?,lease_until=? WHERE id=?')
        .run(attemptId, deadline + 1000, job.id);
      this.db.prepare(`INSERT INTO production_attempts (id,job_id,request_id,number,status,started_at,checkpoint)
        VALUES (?,?,?,?,?,?,?)`).run(attemptId, job.id, input.requestId, job.attempts + 1, 'running', timestamp(), JSON.stringify(checkpoint));
      transition(this.db, this.requireJob(job.id), 'running');
      return { jobId: job.id, attemptId, status: 'running', reason: null,
        ...(checkpoint.external ? { operationId: checkpoint.external.operationId } : {}) };
    });
  }

  async runNext(raw) {
    const input = runRequest.parse(raw);
    const claim = this.claim(input);
    if (!claim.jobId) reject('NO_READY_JOB', 'No authorized dependency-ready queued job');
    if (claim.replayed) return claim;
    const job = this.requireJob(claim.jobId);
    const task = this.task(job);
    if (task.external) {
      const binding = JSON.parse(externalAttempt(this.db, claim.attemptId).binding);
      await this.external.run(job, task, binding);
      return { ...JSON.parse(this.db.prepare('SELECT receipt FROM production_requests WHERE id=?').get(input.requestId).receipt), replayed: false };
    }
    const version = this.db.prepare('SELECT * FROM production_versions WHERE plan_id=? AND revision=?').get(job.plan_id, job.plan_revision);
    const bible = JSON.parse(this.db.prepare('SELECT bible FROM revisions WHERE revision=?').get(version.bible_revision).bible);
    const executor = authorizedExecutor(this.executors, task);
    const controller = new AbortController();
    let failure = null;
    let output;
    const timer = setTimeout(() => { failure = 'EXECUTOR_TIMEOUT'; controller.abort(); }, task.timeoutMs);
    const poll = setInterval(() => {
      if (this.requireJob(job.id).active_attempt !== claim.attemptId) { failure = 'ATTEMPT_FENCED'; controller.abort(); }
      try { this.memory.authorizeJobs(input.projectId); } catch { failure = 'AUTHORIZATION_OR_REVISION_CHANGED'; controller.abort(); }
    }, 100);
    try {
      const aborted = new Promise((_, rejectPromise) => controller.signal.addEventListener('abort', () => rejectPromise(new Error('Aborted')), { once: true }));
      const inputs = taskInputs(JSON.parse(version.document), task, bible);
      this.memory.authorizeJobs(input.projectId);
      output = await Promise.race([executor.execute({ task, inputs, bibleRevision: version.bible_revision,
        attempt: job.attempts, signal: controller.signal }), aborted]);
    } catch { failure ??= 'EXECUTOR_FAILED'; }
    finally { clearTimeout(timer); clearInterval(poll); }

    // Only the active fenced attempt may validate or publish results.
    const validating = this.memory.transaction(() => {
      const current = this.requireJob(job.id);
      if (current.active_attempt !== claim.attemptId) return false;
      try { this.memory.authorizeJobs(input.projectId); this.active(job.plan_id, job.plan_revision); }
      catch { failure = 'AUTHORIZATION_OR_REVISION_CHANGED'; }
      if (Date.now() >= current.lease_until) failure ??= 'INTERRUPTED_LEASE_EXPIRED';
      if (failure) {
        transition(this.db, current, 'failed', failure);
        finishAttempt(this.db, current, 'failed', failure);
        this.refresh(job.plan_id, job.plan_revision);
        return false;
      }
      transition(this.db, current, 'validating');
      this.db.prepare("UPDATE production_attempts SET status='validating' WHERE id=?").run(claim.attemptId);
      return true;
    });
    if (validating) {
      const validation = validateArtifacts(task, output);
      const accept = () => this.memory.transaction(() => {
        const current = this.requireJob(job.id);
        if (current.active_attempt !== claim.attemptId) return;
        let error = validation.passed ? null : 'VALIDATION_FAILED';
        try { this.memory.authorizeJobs(input.projectId); this.active(job.plan_id, job.plan_revision); }
        catch { error = 'AUTHORIZATION_OR_REVISION_CHANGED'; }
        if (Date.now() >= current.lease_until) error = 'INTERRUPTED_LEASE_EXPIRED';
        if (this.dependencies(current, task).some(dep => dep.status !== 'succeeded')) error = 'DEPENDENCY_CHANGED';
        if (this.external.enabled() && this.external.dependsOnExternal(current) &&
          (this.external.pending() || !this.external.matchesLineage(current))) error = 'EXTERNAL_VERIFICATION_REQUIRED';
        if (!error && this.external.enabled() && this.external.dependsOnExternal(current)) {
          try {
            const checkpoint = JSON.parse(this.db.prepare('SELECT checkpoint FROM production_attempts WHERE id=?').get(claim.attemptId).checkpoint);
            this.external.unreal.verifiedState();
            this.external.verifyAssetLineage(current);
            if (JSON.stringify(this.external.dependencyArtifacts(current, task)) !== JSON.stringify(checkpoint.dependencyArtifacts)) error = 'DEPENDENCY_CHANGED';
          } catch { error = 'DEPENDENCY_CHANGED'; }
        }
        if (!error) for (const artifact of validation.artifacts) {
          this.db.prepare('INSERT INTO production_artifacts VALUES (?,?,?,?,?,?,?)').run(job.id, artifact.id,
            artifact.kind, JSON.stringify(artifact.payload), artifact.digest, claim.attemptId, job.id);
        }
        transition(this.db, current, error ? 'failed' : 'succeeded', error);
        finishAttempt(this.db, current, error ? 'failed' : 'succeeded', error,
          { passed: !error, checks: validation.checks, acceptedArtifactDigests: error ? [] : validation.artifacts.map(a => a.digest) });
        this.refresh(job.plan_id, job.plan_revision);
      });
      if (this.external.enabled() && this.external.dependsOnExternal(job)) {
        try {
          this.external.unreal.lockedSync(() => this.external.unreal.grantFence(() => {
            const state = this.external.unreal.verifiedState();
            this.memory.transaction(() => {
              this.memory.authorizeJobs(input.projectId);
              if (this.external.pending()) reject('RECOVERY_REQUIRED', 'External operation needs reconciliation');
              this.external.reconcileHeads(state.inventory);
              this.external.reconcileAssets();
            });
            accept();
          }));
        } catch {
          this.memory.transaction(() => {
            const current = this.requireJob(job.id);
            if (current.active_attempt === claim.attemptId) {
              transition(this.db, current, 'failed', 'EXTERNAL_VERIFICATION_REQUIRED');
              finishAttempt(this.db, current, 'failed', 'EXTERNAL_VERIFICATION_REQUIRED');
            }
          });
        }
      } else accept();
    }
    return { ...JSON.parse(this.db.prepare('SELECT receipt FROM production_requests WHERE id=?').get(input.requestId).receipt), replayed: false };
  }
}
