import { randomUUID } from 'node:crypto';
import { MemoryError } from './game-memory.mjs';
import { digest, schemaVersion, timestamp } from './production-journal.mjs';
import { hasQuality, latestQualityVersion, readQualityProfile, readQualityRun, readQualityCorrection, finishQualityRun } from './quality-journal.mjs';
import { profileRequest, profileDecision, qualityRunRequest, qualityCorrectionRequest } from '../schemas/quality.mjs';
import { levelFile, transform } from '../schemas/unreal-operation.mjs';
import { equalInventory } from './unreal-inventory.mjs';
import { assertEditorIdle } from '../../bridges/unreal/production-editor.mjs';
import { qualityPins as pins, qualityScope as scope, qualityResult, blockedQualityResult } from '../validators/quality-evidence.mjs';
import { ProductionStore } from '../orchestration/production-store.mjs';
import { verifySpatialProfile } from './world-layout-journal.mjs';

const json = JSON.stringify, parse = JSON.parse;
const reject = (code, message) => { throw new MemoryError(code, message); };
const codeFor = error => typeof error?.code === 'string' && /^[A-Z_]{1,64}$/.test(error.code) ? error.code : 'INSPECTION_FAILED';

export class QualityStore {
  constructor(memory, unreal, production = new ProductionStore(memory, { unreal })) {
    if (!unreal || unreal.project.workspace !== memory.grant.workspace || unreal.project.schemaVersion < 7
      || schemaVersion(memory.db) !== unreal.project.schemaVersion || !hasQuality(memory.db) || !unreal.assetRegistry) reject('QUALITY_UPGRADE_REQUIRED', 'Local owner must enable both matching quality journals');
    this.memory = memory; this.db = memory.db; this.unreal = unreal; this.registry = unreal.assetRegistry; this.production = production;
    this.active = new Map();
  }

  authorize(projectId, mode = 'read') {
    if (mode === 'jobs') this.memory.authorizeJobs(projectId);
    else this.memory.authorize(projectId, mode === 'propose');
    this.unreal.authorize(this.unreal.project.id, 'read');
    if (mode === 'owner' && (this.memory.readOnly || this.unreal.readOnly)) reject('UNAUTHORIZED', 'Local writable owner session required');
  }
  capabilities(projectId) {
    this.authorize(projectId);
    return { schemaVersion: 1, validators: [{ id: 'unreal.verified-inspection', version: 1,
      asset: ['mesh.bounds', 'mesh.vertices', 'mesh.triangles', 'mesh.lods', 'mesh.object', 'mesh.materials', 'asset.integrity'],
      level: ['level.actor_count', 'level.integrity', 'actor.position', 'actor.rotation', 'actor.scale', 'actor.identity', 'actor.asset',
        ...(this.unreal.project.schemaVersion >= 8 ? ['level.identity', 'actor.world_position', 'actor.in_extent', 'actor.geometry_extent', 'actor.cube'] : [])] },
      ...(this.unreal.project.schemaVersion >= 9 ? [{ id: 'unreal.native-pie-runtime-link', version: 1, runtime: ['runtime.world','runtime.controller','runtime.streams','runtime.actors','runtime.endpoints','runtime.agent','runtime.walkable_surfaces','runtime.capsule_clearance','runtime.forward.navigation','runtime.forward.traversal','runtime.forward.arrival','runtime.reverse.navigation','runtime.reverse.traversal','runtime.reverse.arrival'], evaluation: 'approved-runtime-link-production-job' }] : [])],
      humanReview: true, unsupported: true, correction: ['actor.position', 'actor.rotation', 'actor.scale'],
      canPersist: !this.memory.readOnly && this.memory.grant.allowJobs, canPropose: !this.memory.readOnly && this.memory.grant.allowProposals };
  }
  proposeProfile(raw) {
    const request = profileRequest.parse(raw);
    this.authorize(request.projectId, 'propose');
    return this.memory.transaction(() => {
      this.authorize(request.projectId, 'propose');
      const existing = this.db.prepare('SELECT * FROM quality_profile_proposals WHERE id=?').get(request.proposalId);
      if (existing) {
        if (existing.request !== json(request) || existing.digest !== digest(request)) reject('ID_CONFLICT', 'Profile proposal ID already used');
        return { proposalId: request.proposalId, proposalDigest: existing.digest, status: existing.status, replayed: true };
      }
      this.checkProfileRequest(request);
      const proposalDigest = digest(request);
      this.db.prepare('INSERT INTO quality_profile_proposals VALUES (?,?,?,?,?,?,NULL)').run(request.proposalId, request.profileId, json(request), proposalDigest, 'pending', timestamp());
      return { proposalId: request.proposalId, proposalDigest, status: 'pending', replayed: false };
    });
  }
  checkProfileRequest(request) {
    if (this.memory.current().revision !== request.bibleRevision || latestQualityVersion(this.db, request.profileId) !== request.expectedVersion) reject('STALE_QUALITY_PROFILE', 'Profile proposal targets a stale canon or version');
    this.registry.verifyBindings(this.unreal.project.id, pins(request.profile.target));
    if (request.profile.worldLayout) {
      verifySpatialProfile(this.db, request.profile, request.bibleRevision);
      const level = parse(this.unreal.ready().levels)[request.profile.target.levelId];
      for (const criterion of request.profile.criteria) {
        if (criterion.metric === 'actor.identity' && level?.actors.find(actor => actor.actorId === criterion.actorId)?.engineGuid !== criterion.expected) reject('WORLD_LAYOUT_INTEGRITY', 'Spatial profile GUID must match the realized level');
        if (criterion.metric === 'actor.asset' && this.registry.read(this.unreal.project.id, criterion.expected.assetId, criterion.expected.version).mesh.object !== criterion.expected.object) reject('WORLD_LAYOUT_INTEGRITY', 'Spatial profile object must match the exact registered version');
      }
    }
    if (request.expectedVersion !== null) {
      const prior = readQualityProfile(this.db, request.profileId, request.expectedVersion);
      const priorTarget = prior.profile.target, nextTarget = request.profile.target;
      if (priorTarget.kind !== nextTarget.kind || (priorTarget.kind === 'asset' ? priorTarget.asset.assetId !== nextTarget.asset.assetId : priorTarget.levelId !== nextTarget.levelId)) reject('QUALITY_IDENTITY_CHANGED', 'Existing profile ID cannot be reassigned to another target');
      const history = this.db.prepare('SELECT version FROM quality_profiles WHERE profile_id=? ORDER BY version').all(request.profileId)
        .flatMap(row => readQualityProfile(this.db, request.profileId, row.version).profile.criteria);
      for (const criterion of request.profile.criteria) {
        const old = history.find(item => item.id === criterion.id);
        if (old && (old.metric !== criterion.metric || old.actorId !== criterion.actorId || old.units !== criterion.units)) reject('QUALITY_IDENTITY_CHANGED', 'Existing criterion ID cannot be reassigned to another measurement');
      }
    }
  }
  decideProfile(raw) {
    const decision = profileDecision.parse(raw), projectId = this.memory.grant.projectId;
    this.authorize(projectId, 'owner');
    return this.memory.transaction(() => {
      this.authorize(projectId, 'owner');
      const row = this.db.prepare('SELECT * FROM quality_profile_proposals WHERE id=?').get(decision.proposalId);
      if (!row || row.digest !== decision.proposalDigest || digest(parse(row.request)) !== row.digest) reject('QUALITY_INTEGRITY', 'Reviewed profile proposal digest differs');
      if (row.status !== 'pending') reject('DECISION_EXISTS', 'Quality profile proposal already decided');
      const request = profileRequest.parse(parse(row.request)), approvedAt = timestamp();
      let profileDigest = null, version = null;
      if (decision.approve) {
        this.checkProfileRequest(request);
        version = (request.expectedVersion ?? 0) + 1;
        const record = { projectId, profileId: request.profileId, version, bibleRevision: request.bibleRevision, profile: request.profile, proposalId: request.proposalId, proposalDigest: row.digest, approvedAt };
        profileDigest = digest(record);
        this.db.prepare('INSERT INTO quality_profiles VALUES (?,?,?,?,?)').run(request.profileId, version, json(record), profileDigest, request.proposalId);
      }
      this.db.prepare('UPDATE quality_profile_proposals SET status=?,decided_at=? WHERE id=?').run(decision.approve ? 'approved' : 'rejected', approvedAt, decision.proposalId);
      return { proposalId: decision.proposalId, profileId: request.profileId, version, profileDigest, status: decision.approve ? 'approved' : 'rejected' };
    });
  }
  proposals(projectId) {
    this.authorize(projectId);
    return this.db.prepare('SELECT id,request,digest,status,created_at,decided_at FROM quality_profile_proposals ORDER BY rowid').all().map(row => ({ ...row, request: parse(row.request) }));
  }
  profiles(projectId) {
    this.authorize(projectId);
    return this.db.prepare('SELECT profile_id,version FROM quality_profiles ORDER BY profile_id,version').all().map(row => readQualityProfile(this.db, row.profile_id, row.version));
  }
  profile(projectId, profileId, version) {
    this.authorize(projectId); return readQualityProfile(this.db, profileId, version);
  }
  currentProfile(request) {
    const record = readQualityProfile(this.db, request.profileId, request.version);
    if (record.projectId !== request.projectId || record.bibleRevision !== request.bibleRevision || this.memory.current().revision !== request.bibleRevision
      || latestQualityVersion(this.db, request.profileId) !== request.version) reject('STALE_QUALITY_PROFILE', 'Use a current owner-approved quality profile and canon revision');
    verifySpatialProfile(this.db, record.profile, request.bibleRevision);
    return record;
  }

  correctionReceipt(correctionId, historical = false) {
    const correction = readQualityCorrection(this.db, correctionId), job = this.db.prepare('SELECT * FROM production_jobs WHERE plan_id=? AND plan_revision=0').get(correctionId);
    if (!job || (job.status !== 'succeeded' && !(historical && job.status === 'invalidated'))) reject('CORRECTION_NOT_ACCEPTED', 'Correction job must have a successful verified production receipt');
    const version = this.db.prepare('SELECT * FROM production_versions WHERE plan_id=? AND revision=0').get(correctionId);
    const artifacts = this.db.prepare('SELECT * FROM production_artifacts WHERE job_id=?').all(job.id), artifact = artifacts[0];
    const link = artifact && this.db.prepare('SELECT * FROM production_external_attempts WHERE attempt_id=?').get(artifact.attempt_id);
    const attempt = link && this.db.prepare('SELECT * FROM production_attempts WHERE id=?').get(link.attempt_id);
    const payload = artifact && parse(artifact.payload);
    const row = link && this.unreal.db.prepare('SELECT * FROM operations WHERE id=?').get(link.operation_id);
    const binding = link && parse(link.binding), task = correction.planRequest.plan.tasks[0];
    if (!payload || artifacts.length !== 1 || artifact.kind !== 'unreal_receipt' || artifact.artifact_id !== task.expectedArtifacts[0].id || artifact.source_job_id !== job.id
      || digest(payload) !== artifact.digest || link?.status !== 'accepted' || link.job_id !== job.id || job.task_id !== task.id
      || version?.document !== json(correction.planRequest.plan) || version.proposal_id !== correction.planRequest.proposalId
      || binding.taskDigest !== digest(task) || binding.operationId !== link.operation_id || binding.planId !== correctionId || binding.jobId !== job.id
      || json(binding.external) !== json(task.external) || attempt?.status !== 'succeeded' || attempt.job_id !== job.id
      || json(parse(attempt.checkpoint).external) !== link.binding || json(parse(attempt.evidence).acceptedArtifactDigests) !== json([artifact.digest])
      || link.receipt !== json(payload.receipt) || payload.editorRevision !== task.external.expectedEditorRevision + 1 || row?.status !== 'committed' || row.result !== link.receipt
      || parse(row.request).productionBinding && json(parse(row.request).productionBinding) !== link.binding) reject('QUALITY_INTEGRITY', 'Accepted correction receipt cannot be verified');
    const expected = { projectId: task.external.unrealProjectId, operationId: binding.operationId, expectedRevision: task.external.expectedEditorRevision, changes: task.external.operation.changes, productionBinding: binding };
    if (row.request !== json(expected)) reject('QUALITY_INTEGRITY', 'Correction operation request differs from the approved binding');
    return { correction, jobId: job.id, artifactDigest: artifact.digest, operationId: link.operation_id, checkpointId: payload.checkpointId, editorRevision: payload.editorRevision, resourceDigests: payload.resourceDigests, historical: job.status !== 'succeeded' };
  }

  async validate(raw, { persist = true, signal } = {}) {
    const request = qualityRunRequest.parse(raw), mode = persist ? 'jobs' : 'read';
    this.authorize(request.projectId, mode);
    if (persist) {
      const existing = this.db.prepare('SELECT request,status FROM quality_runs WHERE id=?').get(request.runId);
      if (existing) {
        if (existing.request !== json(request)) reject('ID_CONFLICT', 'Quality run ID already used for different input');
        if (existing.status === 'running') reject('RECOVERY_REQUIRED', 'Quality run is active or requires reconciliation');
        return { ...readQualityRun(this.db, request.runId), replayed: true };
      }
    }
    const record = this.currentProfile(request), profile = record.profile;
    if (!persist && request.correctionId) reject('UNAUTHORIZED', 'Correction revalidation must persist its evidence');
    const revalidation = request.correctionId ? this.correctionReceipt(request.correctionId) : null;
    if (revalidation && (revalidation.correction.profileId !== request.profileId || revalidation.correction.profileVersion !== request.version || revalidation.editorRevision !== request.editorRevision)) reject('STALE_QUALITY_CORRECTION', 'Revalidation must bind the exact accepted correction revision and profile');
    if (persist) {
      const prior = this.memory.transaction(() => {
        this.authorize(request.projectId, mode);
        const row = this.db.prepare('SELECT * FROM quality_runs WHERE id=?').get(request.runId);
        if (row) {
          if (row.request !== json(request)) reject('ID_CONFLICT', 'Quality run ID already used for different input');
          if (row.status === 'running') reject('RECOVERY_REQUIRED', 'Quality run is active or requires reconciliation');
          return readQualityRun(this.db, request.runId);
        }
        this.db.prepare('INSERT INTO quality_runs VALUES (?,?,\'running\',?,NULL,NULL,NULL,NULL)').run(request.runId, json(request), timestamp());
        return null;
      });
      if (prior) return { ...prior, replayed: true };
    }
    const controller = new AbortController(), abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    if (persist) this.active.set(request.runId, controller);
    const deadline = Date.now() + request.timeoutMs;
    const fence = () => {
      controller.signal.throwIfAborted(); this.authorize(request.projectId, mode);
      if (Date.now() >= deadline) reject('QUALITY_TIMEOUT', 'Quality validation deadline expired');
      if (this.currentProfile(request).profileDigest !== record.profileDigest) reject('STALE_QUALITY_PROFILE', 'Profile changed during measurement');
      if (persist) {
        const running = this.db.prepare('SELECT status,cancellation_requested,request FROM quality_runs WHERE id=?').get(request.runId);
        if (running?.status !== 'running' || running.cancellation_requested || running.request !== json(request)) reject('QUALITY_CANCELLED', 'Quality validation was cancelled or fenced');
      }
    };
    const poll = setInterval(() => { try { fence(); } catch { abort(); } }, 100);
    const timer = setTimeout(abort, request.timeoutMs);
    try {
      const accept = (inspection, inventory) => {
        const finish = () => {
          fence();
          const resources = scope(profile.target, inventory);
          if (revalidation) {
            const checked = this.correctionReceipt(request.correctionId);
            if (checked.artifactDigest !== revalidation.artifactDigest || checked.resourceDigests.some(item => !resources.some(resource => resource.name === item.name && resource.digest === item.digest))) reject('STALE_QUALITY_CORRECTION', 'Revalidated resource differs from accepted correction receipt');
          }
          const result = qualityResult(this.registry, request, record, inspection, inventory,
            revalidation ? { correction: { correctionId: request.correctionId, jobId: revalidation.jobId, artifactDigest: revalidation.artifactDigest, checkpointId: revalidation.checkpointId } } : {});
          if (persist) return this.finish(request, result);
          return { runId: request.runId, status: 'preview', result, runDigest: digest({ request, result }) };
        };
        return persist ? this.memory.transaction(finish) : finish();
      };
      const options = { signal: controller.signal, expectedRevision: request.editorRevision, operationId: request.runId,
        beforeStart: fence, accept, binding: { external: { assets: pins(profile.target) } }, spatial: profile.criteria.some(item => item.metric === 'actor.geometry_extent') };
      if (profile.target.kind === 'asset') return await this.registry.inspectProduction(this.unreal.project.id, pins(profile.target), { ...options, quality: true });
      return await this.unreal.inspect(this.unreal.project.id, [profile.target.levelId], options);
    } catch (error) {
      const cancelled = persist && this.db.prepare('SELECT cancellation_requested FROM quality_runs WHERE id=?').get(request.runId)?.cancellation_requested;
      const reason = cancelled ? 'QUALITY_CANCELLED' : Date.now() >= deadline ? 'QUALITY_TIMEOUT' : controller.signal.aborted ? 'QUALITY_INTERRUPTED' : codeFor(error);
      if (!persist) return { runId: request.runId, status: 'preview', result: blockedQualityResult(request, record, reason) };
      // Never declare an interrupted read-only commandlet settled based solely
      // on a timer. A surviving or uncertain process leaves the durable run open.
      try { return this.unreal.lockedSync(() => this.unreal.grantFence(() => {
        assertEditorIdle();
        return this.memory.transaction(() => {
          this.authorize(request.projectId, mode);
          return this.finish(request, blockedQualityResult(request, record, reason));
        });
      })); } catch { return { runId: request.runId, status: 'running', reason: 'RECOVERY_REQUIRED' }; }
    } finally { clearInterval(poll); clearTimeout(timer); signal?.removeEventListener('abort', abort); this.active.delete(request.runId); }
  }
  finish(request, result) {
    return finishQualityRun(this.db, request, result);
  }
  cancel(projectId, runId) {
    this.authorize(projectId, 'jobs');
    return this.memory.transaction(() => {
      this.authorize(projectId, 'jobs');
      if (readQualityRun(this.db, runId).request.production) reject('PRODUCTION_RECOVERY_REQUIRED', 'Cancel plan-bound validation through its production job');
      const changed = this.db.prepare("UPDATE quality_runs SET cancellation_requested=? WHERE id=? AND status='running'").run(Date.now(), runId);
      if (changed.changes !== 1) reject('QUALITY_RUN_NOT_ACTIVE', 'Quality run is not active');
      this.active.get(runId)?.abort(); return { runId, cancellationRequested: true };
    });
  }
  recover(projectId, runId) {
    this.authorize(projectId, 'jobs');
    return this.unreal.lockedSync(() => this.unreal.grantFence(() => {
      assertEditorIdle();
      return this.memory.transaction(() => {
        this.authorize(projectId, 'jobs');
        const run = readQualityRun(this.db, runId);
        if (run.status !== 'running') return { ...run, replayed: true };
        if (run.request.production) reject('PRODUCTION_RECOVERY_REQUIRED', 'Recover plan-bound validation through its production job');
        const record = readQualityProfile(this.db, run.request.profileId, run.request.version);
        return this.finish(run.request, blockedQualityResult(run.request, record, 'INTERRUPTED_RECONCILED'));
      });
    }));
  }
  currentValidity(run) {
    if (!run.result?.resources || !run.result?.profile) return 'unverified';
    try { return this.unreal.lockedSync(() => this.unreal.grantFence(() => {
      const { request, result } = run;
      const profile = this.currentProfile(request);
      if (profile.profileDigest !== result.profileDigest || json(profile.profile) !== json(result.profile)) return 'stale';
      assertEditorIdle();
      if (this.unreal.pending()) return 'unverified';
      const observed = this.unreal.observe();
      if (json(scope(profile.profile.target, observed)) !== json(result.resources)) return 'stale';
      try { this.registry.verifyBindings(this.unreal.project.id, pins(profile.profile.target)); } catch (error) { return error.code === 'UNAUTHORIZED' ? 'unverified' : 'stale'; }
      return equalInventory(observed, parse(this.unreal.state().inventory)) ? 'current' : 'unverified';
    })); } catch (error) { return ['STALE_QUALITY_PROFILE', 'STALE_WORLD_LAYOUT', 'QUALITY_SCOPE_CHANGED'].includes(error.code) ? 'stale' : 'unverified'; }
  }
  readRun(projectId, runId) {
    this.authorize(projectId);
    const run = readQualityRun(this.db, runId);
    return { ...run, validity: this.currentValidity(run) };
  }
  runs(projectId, profileId) {
    this.authorize(projectId);
    return this.db.prepare('SELECT id,request,status,digest FROM quality_runs ORDER BY rowid').all().filter(row => parse(row.request).profileId === profileId)
      .map(row => ({ runId: row.id, status: row.status, runDigest: row.digest, version: parse(row.request).version }));
  }

  proposeCorrection(raw) {
    const request = qualityCorrectionRequest.parse(raw);
    this.authorize(request.projectId, 'propose');
    if (this.db.prepare('SELECT 1 FROM quality_corrections WHERE id=?').get(request.correctionId)) {
      const existing = readQualityCorrection(this.db, request.correctionId);
      if (json(existing.request) !== json(request)) reject('ID_CONFLICT', 'Correction ID already used');
      return { ...this.correction(request.projectId, request.correctionId), replayed: true };
    }
    const run = readQualityRun(this.db, request.runId);
    if (run.runDigest !== request.runDigest || run.result?.report.outcome !== 'failed' || this.currentValidity(run) !== 'current'
      || this.unreal.state().revision !== run.request.editorRevision) reject('STALE_QUALITY_RUN', 'Correction requires a current exact failed validation run and revision');
    const profile = this.currentProfile(run.request), target = profile.profile.target;
    if (target.kind !== 'level') reject('CORRECTION_UNSUPPORTED', 'Only verified managed level actor transforms can be corrected');
    const actor = run.result.inspection.levels[0].actors.find(item => item.actorId === request.actorId);
    if (!actor) reject('CORRECTION_UNSUPPORTED', 'Actor must exist in the verified level');
    const failures = run.result.report.results.filter(item => item.actorId === request.actorId && item.outcome === 'failed');
    if (failures.some(item => ['actor.identity', 'actor.asset', 'actor.cube'].includes(item.metric))) reject('CORRECTION_UNSUPPORTED', 'Actor identity/version defect requires owner review');
    const fields = failures.filter(item => ['actor.position', 'actor.rotation', 'actor.scale'].includes(item.metric));
    if (!fields.length) reject('CORRECTION_UNSUPPORTED', 'No supported measured transform defect');
    const desired = structuredClone(actor.transform);
    for (const item of fields) desired[item.metric.slice('actor.'.length)] = item.expected;
    transform.parse(desired);
    const change = { kind: 'set_transform', levelId: target.levelId, actorId: request.actorId, transform: desired };
    const policy = profile.profile.correction, taskId = randomUUID(), requirementId = randomUUID(), artifactId = randomUUID();
    const executor = target.assets.length ? 'unreal.set_asset_transform' : 'unreal.set_transform';
    const task = { id: taskId, title: 'Correct measured actor transform', description: 'Exact scoped quality correction', requirementIds: [requirementId], dependsOnTaskIds: [],
      executor, requiredCapabilities: [executor], authorizationScopes: ['bible.read', 'evidence.write', 'unreal.read', 'unreal.execute', 'unreal.write'],
      bibleInputs: { game: true, worldRules: false, entityIds: [...new Set(target.assets.map(pin => pin.assetId))] },
      expectedArtifacts: [{ id: artifactId, kind: 'unreal_receipt', description: 'Committed checkpoint and verified editor receipt' }],
      acceptanceCriteria: [{ id: randomUUID(), description: 'Verified mutation receipt', check: 'artifact_present', artifactId }],
      maxAttempts: policy.maxAttempts, timeoutMs: policy.timeoutMs, external: { schemaVersion: target.assets.length ? 2 : 1,
        unrealProjectId: this.unreal.project.id, workspace: this.unreal.project.workspace, expectedEditorRevision: run.request.editorRevision,
        levelIds: [target.levelId], ...(target.assets.length ? { assets: target.assets } : {}), operation: { kind: 'apply', changes: [change] } },
      qualityCorrection: { correctionId: request.correctionId, runDigest: request.runDigest } };
    const planRequest = { projectId: request.projectId, proposalId: request.correctionId, planId: request.correctionId, expectedPlanRevision: null,
      bibleRevision: run.request.bibleRevision, reason: 'Exact failed quality review ' + request.runId,
      plan: { schemaVersion: 1, title: 'Owner authorized quality correction', requirements: [{ id: requirementId, description: 'Resolve measured transform defect', bibleEntityIds: [] }], tasks: [task] } };
    this.production.propose(planRequest, { registerCorrection: approvedRequest => {
      const current = readQualityRun(this.db, request.runId);
      this.currentProfile(run.request);
      if (current.runDigest !== request.runDigest || this.unreal.state().revision !== run.request.editorRevision) reject('STALE_QUALITY_RUN', 'Quality correction input changed');
      if (this.db.prepare('SELECT 1 FROM production_proposals WHERE plan_id=?').get(request.correctionId)) reject('ID_CONFLICT', 'Correction plan identity already used');
      if (this.db.prepare('SELECT 1 FROM quality_corrections WHERE run_id=? AND actor_id=?').get(request.runId, request.actorId)) reject('DUPLICATE_CORRECTION', 'This failed run already has a correction for the actor');
      const previous = this.db.prepare('SELECT id FROM quality_corrections WHERE profile_id=? AND profile_version=? AND actor_id=?').all(profile.profileId, profile.version, request.actorId).map(row => readQualityCorrection(this.db, row.id));
      if (previous.length >= policy.maxCorrections) reject('CORRECTION_LIMIT', 'Approved correction budget exhausted');
      if (previous.some(item => item.scopeDigest === run.result.scopeDigest && json(item.change) === json(change))) reject('NON_CONVERGENT', 'Identical correction already proposed for the same scoped input');
      const head = this.db.prepare('SELECT * FROM production_resource_heads WHERE unreal_id=? AND resource=?').get(this.unreal.project.id, levelFile(target.levelId)) ?? null;
      const record = { request, profileId: profile.profileId, profileVersion: profile.version, profileDigest: profile.profileDigest,
        scopeDigest: run.result.scopeDigest, engineGuid: actor.engineGuid, beforeTransform: actor.transform, change, criteria: fields.map(item => item.criterionId), sourceHead: head, planRequest: approvedRequest, proposedAt: timestamp() };
      this.db.prepare('INSERT INTO quality_corrections VALUES (?,?,?,?,?,?,?)').run(request.correctionId, request.runId, profile.profileId, profile.version, request.actorId, json(record), digest(record));
    } });
    return { ...this.correction(request.projectId, request.correctionId), replayed: false };
  }
  correction(projectId, correctionId) {
    this.authorize(projectId);
    const record = readQualityCorrection(this.db, correctionId);
    const proposal = this.db.prepare('SELECT status FROM production_proposals WHERE id=?').get(correctionId);
    const job = this.db.prepare('SELECT id,status,attempts,reason FROM production_jobs WHERE plan_id=? AND plan_revision=0').get(correctionId) ?? null;
    const validations = this.db.prepare("SELECT id,request,result,digest FROM quality_runs WHERE status='completed' ORDER BY rowid").all().filter(row => parse(row.request).correctionId === correctionId)
      .map(row => { const run = readQualityRun(this.db, row.id); return { runId: run.runId, runDigest: run.runDigest, outcome: run.result.report.outcome, validity: this.currentValidity(run) }; });
    const receipt = job && ['succeeded', 'invalidated'].includes(job.status) && this.db.prepare('SELECT 1 FROM production_artifacts WHERE job_id=?').get(job.id) ? this.correctionReceipt(correctionId, true) : null;
    const latest = validations.at(-1);
    return { ...record, proposalStatus: proposal?.status ?? 'unavailable', job, receipt, validations,
      status: latest ? (latest.outcome === 'passed' && latest.validity === 'current' ? 'accepted' : 'unresolved') : job?.status === 'succeeded' ? 'revalidation-required' : job?.status ?? proposal?.status ?? 'unavailable' };
  }
}
