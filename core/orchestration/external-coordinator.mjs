import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { levelFile } from '../schemas/unreal-operation.mjs';
import { topologicalTasks } from '../schemas/production-plan.mjs';
import { MemoryError } from '../state/game-memory.mjs';
import { schemaVersion, externalAttempt, jobsFor, jobById, transition, finishAttempt, digest } from '../state/production-journal.mjs';
import { validateArtifacts, authorizedExecutor } from './executors.mjs';
import { changedResources, equalInventory } from '../state/unreal-inventory.mjs';
import { assertEditorIdle } from '../../bridges/unreal/production-editor.mjs';
import { UnrealProject } from '../state/unreal-project.mjs';
import { AssetRegistry } from '../state/asset-registry.mjs';
import { compareAssetVersions } from '../schemas/asset-registry.mjs';
import { withUnrealExecutors } from './unreal-executors.mjs';
import { AssetImporter } from '../state/asset-import.mjs';
import { assertBlenderIdle, expectedBlenderSource, verifyInstallation } from '../../bridges/blender/geometry.mjs';
import { dependencyFile } from '../state/asset-registry.mjs';
import { assertAcceptedBlenderReview, blenderPlanRequest, blenderReviewReceipt } from './blender-review.mjs';
import { verifyQualityPlan, verifyQualityInspection, productionQualityRequest, finishQualityRun, readQualityProfile, readQualityRun } from '../state/quality-journal.mjs';
import { qualityResult, blockedQualityResult, qualityScope } from '../validators/quality-evidence.mjs';
import { verifyRuntimeTask, beginRuntimeRun, finishRuntimeRun, readRuntimeRun, runtimeRunRequest, runtimeResourceScope } from '../state/runtime-link-journal.mjs';
import { measureRuntimeLink } from '../validators/runtime-measurements.mjs';

const reject = (code, message) => { throw new MemoryError(code, message); };
const json = JSON.stringify;
const parse = JSON.parse;
const isBlender = task => task.external?.schemaVersion === 3;
const isRuntime = task => task.external?.schemaVersion === 4;
const isRuntimeInspection = task => isRuntime(task) && task.external.operation.kind === 'inspect_runtime';
const required = task => ['read', 'execute', ...(task.external.operation.kind === 'apply' || isBlender(task) ? ['write'] : [])];
const resources = task => task.external.levelIds.map(levelFile).sort();
const assetPins = task => task.external?.assets ?? [];
const sortedPins = pins => [...pins].sort(compareAssetVersions);

export class ExternalCoordinator {
  constructor(store, unreal, { afterEditorCommit } = {}) {
    this.store = store;
    this.memory = store.memory;
    this.db = store.db;
    this.unreal = unreal;
    this.afterEditorCommit = afterEditorCommit;
  }

  enabled() { return this.store.available && schemaVersion(this.db) >= 2; }
  validatePlan(plan) {
    const tasks = plan.tasks.filter(task => task.external);
    if (!tasks.length) return;
    // Owner CLI can review/approve against the same-root registration without
    // acquiring an execution grant or exposing a new server.
    const editor = this.unreal ?? new UnrealProject(join(this.memory.grant.workspace, '.aaa-unreal', 'grant.json'), { readOnly: true });
    try {
      if (editor.project.schemaVersion < 2) reject('COORDINATION_UPGRADE_REQUIRED', 'Local owner must enable the versioned Unreal production grant');
      if (editor.project.schemaVersion >= 3 && !editor.assetRegistry) editor.assetRegistry = new AssetRegistry(editor, this.memory);
      const registry = withUnrealExecutors(this.store.executors, editor);
      editor.authorize(editor.project.id, 'read');
      for (const task of tasks) {
        if (task.external.workspace !== this.memory.grant.workspace || task.external.unrealProjectId !== editor.project.id
          || !authorizedExecutor(registry, task) || (task.external.schemaVersion === 2 && !editor.assetRegistry)) {
          reject('UNAUTHORIZED', 'External task must bind the registered project and exact executor contract');
        }
        if (assetPins(task).length) {
          editor.assetRegistry.verifyBindings(editor.project.id, assetPins(task));
          editor.assetRegistry.verifyPlacementVersions(task.external.operation.changes);
        }
        if (isRuntime(task)) verifyRuntimeTask(this.db, task, this.memory.current().revision, this.memory.grant.workspace, editor);
        if (isBlender(task)) {
          const { operation } = task.external;
          const initial = editor.assetRegistry?.row(operation.assetId), state = editor.state();
          if (editor.project.schemaVersion < 6 || !editor.project.blender || schemaVersion(this.db) !== editor.project.schemaVersion
            || editor.assetRegistry.canon(operation.assetId).asset.provenance.status !== 'original'
            || operation.expectedActiveVersion !== (initial ? editor.assetRegistry.activeVersion(operation.assetId) : 0)
            || operation.version !== (initial ? editor.assetRegistry.nextVersion(operation.assetId) : 1)
            || state.revision !== task.external.expectedEditorRevision
            || expectedBlenderSource(randomUUID(), operation.blender.spec).digest !== operation.sourceDigest
            || dependencyFile(editor.project, operation.materialPackage).digest !== operation.materialDigest
            || parse(state.inventory)['Content/' + operation.materialPackage.slice(6) + '.uasset'] !== operation.materialDigest) reject('BLENDER_CONTRACT', 'Blender plan requires the approved original asset, exact source, material and grant');
          verifyInstallation(editor.project.blender, operation.blender);
          // The owner publication gate currently revalidates local ancestors.
          // A review cannot consume a mutable external upstream receipt.
          const byId = new Map(plan.tasks.map(item => [item.id, item])), upstream = [...task.dependsOnTaskIds], seen = new Set();
          while (upstream.length) {
            const item = byId.get(upstream.pop());
            if (seen.has(item.id)) continue;
            seen.add(item.id);
            if (item.external) reject('BLENDER_CONTRACT', 'Blender review currently requires local-only upstream dependencies');
            upstream.push(...item.dependsOnTaskIds);
          }
        }
      }
    } finally { if (!this.unreal) editor.close(); }
  }
  matches(task) {
    return Boolean(this.unreal?.project.schemaVersion >= 2 && task.external && task.external.workspace === this.memory.grant.workspace
      && task.external.workspace === this.unreal.project.workspace && task.external.unrealProjectId === this.unreal.project.id
      && (task.external.schemaVersion === 1 || (this.unreal.project.schemaVersion >= 3 && this.unreal.assetRegistry))
      && (!isBlender(task) || (this.unreal.project.schemaVersion >= 6 && this.unreal.project.blender))
      && (!isRuntime(task) || this.unreal.project.schemaVersion === 9));
  }
  ancestors(job) {
    const byTask = new Map(jobsFor(this.db, job.plan_id, job.plan_revision).map(row => [row.task_id, row]));
    const pending = [...this.store.task(job).dependsOnTaskIds], seen = new Set();
    while (pending.length) {
      const dependency = byTask.get(pending.pop());
      if (!dependency || seen.has(dependency.id)) continue;
      seen.add(dependency.id);
      pending.push(...this.store.task(dependency).dependsOnTaskIds);
    }
    return seen;
  }
  dependsOnExternal(job) {
    return Boolean(this.store.task(job).external || [...this.ancestors(job)].some(id => this.store.task(jobById(this.db, id)).external));
  }
  matchesLineage(job) {
    const tasks = [this.store.task(job), ...[...this.ancestors(job)].map(id => this.store.task(jobById(this.db, id)))];
    return tasks.filter(task => task.external).every(task => this.matches(task));
  }
  verifyAssetLineage(job) {
    const lineage = [job, ...[...this.ancestors(job)].map(id => jobById(this.db, id))];
    const tasks = lineage.map(item => this.store.task(item));
    const pins = tasks.flatMap(assetPins);
    if (pins.length) {
      if (!this.unreal?.assetRegistry) reject('UNAUTHORIZED', 'Asset lineage requires its same-root registry');
      this.unreal.assetRegistry.verifyBindings(this.unreal.project.id, [...new Map(pins.map(pin => [json(pin), pin])).values()]);
      for (const [index, item] of lineage.entries()) this.verifyAcceptedAssetEvidence(item, tasks[index]);
    }
    for (const [index, item] of lineage.entries()) if (isBlender(tasks[index]) && item.status === 'succeeded') this.verifyAcceptedBlender(item);
    let qualityInventory;
    for (const [index, item] of lineage.entries()) if (tasks[index].qualityProfile && item.status === 'succeeded') {
      qualityInventory ??= this.unreal.observe();
      this.verifyAcceptedQuality(item, tasks[index], qualityInventory);
    }
    for (const [index, item] of lineage.entries()) if (isRuntime(tasks[index]) && item.status === 'succeeded') {
      verifyRuntimeTask(this.db, tasks[index], this.memory.current().revision, this.memory.grant.workspace, this.unreal);
      if (isRuntimeInspection(tasks[index])) { qualityInventory ??= this.unreal.observe(); this.verifyAcceptedRuntime(item, tasks[index], qualityInventory); }
    }
  }
  verifyAcceptedBlender(job) {
    const artifact = this.db.prepare('SELECT * FROM production_artifacts WHERE job_id=?').get(job.id);
    const attempt = artifact && externalAttempt(this.db, artifact.attempt_id);
    if (!attempt) reject('BLENDER_REVIEW_CHANGED', 'Accepted Blender review attempt is missing');
    const binding = parse(attempt.binding);
    assertAcceptedBlenderReview(this.unreal.assetRegistry, binding, this.unreal.assetRegistry.versionProposal(this.unreal.project.id, binding.operationId));
  }
  verifyAcceptedQuality(job, task, observed) {
    const artifact = this.db.prepare('SELECT * FROM production_artifacts WHERE job_id=?').get(job.id);
    const link = artifact && externalAttempt(this.db, artifact.attempt_id), payload = artifact && parse(artifact.payload);
    if (!link || link.status !== 'accepted' || link.job_id !== job.id || digest(payload) !== artifact.digest || payload.qualityOutcome !== 'passed') reject('QUALITY_EVIDENCE_CHANGED', 'Accepted quality artifact is unavailable');
    const binding = parse(link.binding), run = readQualityRun(this.db, link.operation_id);
    const record = verifyQualityInspection(this.db, task, binding.memoryProjectId, binding.bibleRevision);
    if (run.runDigest !== payload.qualityRunDigest || run.runId !== payload.qualityRunId || run.result?.report.outcome !== 'passed'
      || json(run.request) !== json(productionQualityRequest(task, binding)) || run.result.profileDigest !== record.profileDigest
      || json(run.result.inspection) !== link.receipt || json(qualityScope(record.profile.target, observed)) !== json(run.result.resources)) reject('QUALITY_EVIDENCE_CHANGED', 'Accepted quality evidence or scoped resources changed');
  }
  verifyAcceptedRuntime(job, task, observed) {
    const artifact = this.db.prepare('SELECT * FROM production_artifacts WHERE job_id=?').get(job.id), link = artifact && externalAttempt(this.db, artifact.attempt_id), payload = artifact && parse(artifact.payload);
    if (!link || link.status !== 'accepted' || link.job_id !== job.id || digest(payload) !== artifact.digest || payload.runtimeOutcome !== 'passed') reject('RUNTIME_EVIDENCE_CHANGED', 'Accepted runtime artifact unavailable');
    const binding = parse(link.binding), run = readRuntimeRun(this.db, link.operation_id), record = verifyRuntimeTask(this.db, task, binding.bibleRevision, this.memory.grant.workspace);
    if (run.runDigest !== payload.runtimeRunDigest || run.runId !== payload.runtimeRunId || run.result?.report.outcome !== 'passed' ||
      json(run.request) !== json(runtimeRunRequest(binding)) || json(run.result.receipt) !== link.receipt ||
      digest(task) !== binding.taskDigest || json(runtimeResourceScope(record.spec, observed, record.assets)) !== json(run.result.resources)) reject('RUNTIME_EVIDENCE_CHANGED', 'Runtime evidence or scoped resources changed');
  }
  verifyAcceptedAssetEvidence(job, task) {
    if (!assetPins(task).length || job.status !== 'succeeded') return;
    const artifacts = this.db.prepare('SELECT * FROM production_artifacts WHERE job_id=?').all(job.id);
    const artifact = artifacts[0];
    const link = artifact && externalAttempt(this.db, artifact.attempt_id);
    if (artifacts.length !== 1 || !link || link.status !== 'accepted' || link.job_id !== job.id) reject('ASSET_EVIDENCE_CHANGED', 'Accepted asset attempt is unavailable');
    const payload = parse(artifact.payload), binding = parse(link.binding);
    const attempt = this.db.prepare('SELECT * FROM production_attempts WHERE id=?').get(link.attempt_id);
    const validation = attempt?.evidence && parse(attempt.evidence);
    const checkpoint = attempt?.checkpoint && parse(attempt.checkpoint);
    if (artifact.artifact_id !== task.expectedArtifacts[0].id || artifact.kind !== 'unreal_receipt' || artifact.source_job_id !== job.id || digest(payload) !== artifact.digest
      || attempt?.status !== 'succeeded' || attempt.job_id !== job.id || validation?.passed !== true
      || json(validation.acceptedArtifactDigests) !== json([artifact.digest]) || validation.externalOperationId !== link.operation_id
      || json(checkpoint?.external) !== link.binding || binding.jobId !== job.id || binding.attemptId !== link.attempt_id || binding.operationId !== link.operation_id
      || binding.memoryProjectId !== this.memory.grant.projectId || binding.planId !== job.plan_id || binding.planRevision !== job.plan_revision
      || binding.taskId !== job.task_id || binding.inputHash !== job.input_hash
      || binding.taskDigest !== digest(task) || json(binding.external) !== json(task.external)
      || payload.operationId !== link.operation_id || payload.planRevision !== binding.planRevision || payload.bibleRevision !== binding.bibleRevision
      || payload.editorRevision !== payload.receipt.revision || payload.checkpointId !== (payload.receipt.checkpointId ?? null)
      || payload.unrealProjectId !== task.external.unrealProjectId
      || json(payload.receipt) !== link.receipt || json(payload.assetDependencies) !== json(assetPins(task))
      || json(sortedPins(payload.receipt.registeredAssets ?? [])) !== json(sortedPins(assetPins(task)))) {
      reject('ASSET_EVIDENCE_CHANGED', 'Accepted asset evidence differs from its approved contract or attempt receipt');
    }
    if (task.external.operation.kind === 'apply') {
      const editor = this.unreal.db.prepare('SELECT status,result FROM operations WHERE id=?').get(link.operation_id);
      if (editor?.status !== 'committed' || editor.result !== link.receipt) reject('ASSET_EVIDENCE_CHANGED', 'Accepted asset mutation lacks its committed editor receipt');
    }
  }
  pending(except = null) {
    if (!this.enabled()) return false;
    return Boolean(this.db.prepare("SELECT 1 FROM production_external_attempts WHERE status='pending' AND attempt_id<>?").get(except ?? ''));
  }
  heads() {
    return this.db.prepare('SELECT * FROM production_resource_heads WHERE unreal_id=?').all(this.unreal.project.id);
  }
  // A later job modifying a map must descend from its accepted head. Earlier
  // receipts stay historical, while the latest verified digest is the live head.
  reconcileHeads(observed) {
    const changed = new Set(this.heads().filter(head => observed[head.resource] !== head.digest).map(head => head.resource));
    if (!changed.size) return;
    this.invalidateResources(changed);
    for (const name of changed) this.db.prepare('DELETE FROM production_resource_heads WHERE unreal_id=? AND resource=?')
      .run(this.unreal.project.id, name);
  }
  // Preserve explicitly ordered writer ancestry and descendants. A divergent
  // observation/consumer of a superseded map digest needs a new approval.
  invalidateResources(changed, writer = null) {
    this.invalidateTasks(task => task.external?.unrealProjectId === this.unreal.project.id && resources(task).some(name => changed.has(name)),
      'EDITOR_RESOURCE_CHANGED', writer, changed);
  }
  // Shared asset packages are read-only dependencies with no writer ancestry
  // exemption. Each immutable approved task retains its own complete pins.
  reconcileAssets() {
    if (!this.unreal.assetRegistry) return;
    this.unreal.assetRegistry.authorize(this.unreal.project.id, 'read');
    const verified = new Map();
    let qualityInventory;
    this.invalidateTasks((task, job) => {
      if (!this.matches(task)) return false;
      try {
        this.verifyAcceptedAssetEvidence(job, task);
        if (isBlender(task) && job.status === 'succeeded') this.verifyAcceptedBlender(job);
        if (task.qualityProfile && job.status === 'succeeded') {
          qualityInventory ??= this.unreal.observe();
          this.verifyAcceptedQuality(job, task, qualityInventory);
        }
        if (isRuntime(task)) {
          verifyRuntimeTask(this.db, task, this.memory.current().revision, this.memory.grant.workspace, this.unreal);
          if (isRuntimeInspection(task) && job.status === 'succeeded') { qualityInventory ??= this.unreal.observe(); this.verifyAcceptedRuntime(job, task, qualityInventory); }
        }
        // Activated versions govern new placements. Accepted historical actors
        // remain pinned to the exact versions already used in their maps.
        if (job.status !== 'succeeded' && assetPins(task).length) this.unreal.assetRegistry.verifyPlacementVersions(task.external.operation.changes);
      } catch { return true; }
      return assetPins(task).some(pin => {
        const key = json(pin);
        if (!verified.has(key)) {
          try { this.unreal.assetRegistry.verifyBindings(this.unreal.project.id, [pin]); verified.set(key, true); }
          catch { verified.set(key, false); }
        }
        return !verified.get(key);
      });
    }, 'ASSET_DEPENDENCY_CHANGED');
  }
  invalidateTasks(matches, reason, writer = null, changed = new Set()) {
    const protectedJobs = writer ? this.ancestors(writer) : new Set();
    if (writer) protectedJobs.add(writer.id);
    for (const version of this.db.prepare('SELECT * FROM production_versions').all()) {
      const plan = parse(version.document);
      const byTask = new Map(jobsFor(this.db, version.plan_id, version.revision).map(job => [job.task_id, job]));
      const contracts = new Map(plan.tasks.map(task => [task.id, task]));
      const affected = new Set();
      const descendants = new Set();
      const superseded = new Set();
      for (const task of topologicalTasks(plan.tasks)) {
        const job = byTask.get(task.id);
        if (job.id === writer?.id || task.dependsOnTaskIds.some(id => descendants.has(id))) descendants.add(task.id);
        const hit = matches(task, job);
        const consumesSuperseded = task.dependsOnTaskIds.some(id => {
          if (!superseded.has(id)) return false;
          const producer = contracts.get(id);
          // An external branch on another map from the same multi-map
          // producer retains that unaffected resource. Unscoped consumers
          // or explicit consumers of a superseded-only map do not.
          return !task.external || !producer.external || !resources(task).some(name =>
            !changed.has(name) && resources(producer).includes(name));
        });
        if (job.id !== writer?.id && protectedJobs.has(job.id) && (hit || consumesSuperseded)) superseded.add(task.id);
        if (((hit || consumesSuperseded) && !protectedJobs.has(job.id) && !descendants.has(task.id)) || task.dependsOnTaskIds.some(id => affected.has(id))) {
          affected.add(task.id);
          if (['cancelled', 'invalidated'].includes(job.status)) continue;
          if (job.active_attempt && externalAttempt(this.db, job.active_attempt)) {
            transition(this.db, job, 'reconciling', reason);
          } else {
            transition(this.db, job, 'invalidated', reason);
            if (job.active_attempt) finishAttempt(this.db, job, 'interrupted', reason);
          }
        }
      }
      if (version.bible_revision === this.memory.current().revision &&
        this.db.prepare('SELECT MAX(revision) AS revision FROM production_versions WHERE plan_id=?').get(version.plan_id).revision === version.revision) {
        this.store.refresh(version.plan_id, version.revision);
      }
    }
  }
  // Acquire the editor lock before memory transactions. Busy and uncertain
  // projects cannot supply verified dependencies.
  synchronize() {
    if (!this.enabled() || !this.unreal) return false;
    if (this.memory.readOnly || !this.memory.grant.allowJobs) return false;
    if (this.pending()) return false;
    try {
      return this.unreal.lockedSync(() => this.unreal.grantFence(() => {
        this.unreal.authorize(this.unreal.project.id, 'read');
        if (this.unreal.pending()) return false;
        assertEditorIdle();
        const observed = this.unreal.observe();
        const reconciled = this.memory.transaction(() => {
          this.memory.authorizeJobs(this.memory.grant.projectId);
          if (this.pending()) return false;
          this.reconcileHeads(observed);
          this.reconcileAssets();
          return true;
        });
        return reconciled && equalInventory(observed, parse(this.unreal.state().inventory));
      }));
    } catch { return false; }
  }
  dependencyArtifacts(job, task) {
    return this.store.dependencies(job, task).flatMap(dep => {
      const expected = this.store.task(dep).expectedArtifacts;
      const rows = this.db.prepare('SELECT job_id,artifact_id,kind,payload,digest FROM production_artifacts WHERE job_id=? ORDER BY artifact_id').all(dep.id);
      if (rows.length !== expected.length || rows.some(row => !expected.some(artifact => artifact.id === row.artifact_id && artifact.kind === row.kind)
        || digest(parse(row.payload)) !== row.digest)) reject('DEPENDENCY_CHANGED', 'Accepted dependency artifact integrity failed');
      return rows.map(({ job_id, artifact_id, digest }) => ({ job_id, artifact_id, digest }));
    });
  }
  claim(job, task, attemptId, checkpoint, deadline) {
    if (!this.matches(task)) reject('UNAUTHORIZED', 'External task requires its registered same-root Unreal grant');
    this.unreal.authorize(task.external.unrealProjectId, ...required(task));
    if (this.pending()) reject('RECOVERY_REQUIRED', 'A prior external job must be reconciled');
    const binding = { schemaVersion: 1, operationId: randomUUID(), attemptId, jobId: job.id,
      memoryProjectId: this.memory.grant.projectId, memoryGrantRevision: this.memory.grant.grantRevision,
      unrealGrantGeneration: this.unreal.project.generation, ...checkpoint, deadline, taskId: task.id,
      taskDigest: digest(task), external: task.external };
    if (task.qualityProfile) {
      verifyQualityInspection(this.db, task, binding.memoryProjectId, binding.bibleRevision);
      const request = productionQualityRequest(task, binding);
      this.db.prepare('INSERT INTO quality_runs VALUES (?,?,\'running\',?,NULL,NULL,NULL,NULL)').run(request.runId, json(request), new Date().toISOString());
    }
    if (isRuntime(task)) verifyRuntimeTask(this.db, task, binding.bibleRevision, this.memory.grant.workspace, this.unreal);
    if (isRuntimeInspection(task)) beginRuntimeRun(this.db, runtimeRunRequest(binding));
    this.db.prepare('INSERT INTO production_external_attempts VALUES (?,?,?,?,?,NULL)')
      .run(attemptId, job.id, binding.operationId, json(binding), 'pending');
    return binding;
  }
  assertFence(job, task, binding, { recovery = false, verifyAssets = true } = {}) {
    const current = this.store.requireJob(job.id);
    const link = externalAttempt(this.db, binding.attemptId);
    if (!link || link.status !== 'pending' || link.binding !== json(binding) || current.active_attempt !== binding.attemptId
        || (!['running', 'validating'].includes(current.status) &&
          !(recovery && current.status === 'reconciling' && current.reason === 'COMMITTED_RECEIPT_PENDING'))) {
      reject('ATTEMPT_FENCED', 'Production attempt is no longer authorized');
    }
    if (!recovery && Date.now() >= binding.deadline) reject('ATTEMPT_EXPIRED', 'External deadline expired');
    this.memory.authorizeJobs(binding.memoryProjectId);
    this.unreal.authorize(task.external.unrealProjectId, ...required(task));
    if (!this.matches(task) || !this.matchesLineage(job) || this.memory.grant.grantRevision !== binding.memoryGrantRevision
      || this.unreal.project.generation !== binding.unrealGrantGeneration || digest(task) !== binding.taskDigest
      || current.input_hash !== binding.inputHash || !authorizedExecutor(this.store.executors, task)) {
      reject('UNAUTHORIZED', 'Approved external binding or grant changed');
    }
    const version = this.store.active(job.plan_id, job.plan_revision);
    verifyQualityPlan(this.db, job.plan_id, version.proposal_id, version.document, version.bible_revision);
    verifyQualityInspection(this.db, task, binding.memoryProjectId, binding.bibleRevision);
    if (isRuntime(task)) verifyRuntimeTask(this.db, task, binding.bibleRevision, this.memory.grant.workspace, verifyAssets ? this.unreal : null);
    if (version.bible_revision !== binding.bibleRevision || this.store.dependencies(job, task).some(dep => dep.status !== 'succeeded')
      || json(this.dependencyArtifacts(job, task)) !== json(binding.dependencyArtifacts)) {
      reject('DEPENDENCY_CHANGED', 'Approved dependency artifacts changed');
    }
    if (this.pending(binding.attemptId)) reject('RECOVERY_REQUIRED', 'Another external attempt remains unresolved');
    if (verifyAssets) {
      this.verifyAssetLineage(job);
      if (assetPins(task).length) this.unreal.assetRegistry.verifyPlacementVersions(task.external.operation.changes);
    }
    return current;
  }
  validateHeads(job, task, observed) {
    const ancestors = this.ancestors(job);
    const version = this.store.active(job.plan_id, job.plan_revision);
    const correction = task.qualityCorrection ? verifyQualityPlan(this.db, job.plan_id, version.proposal_id, version.document, version.bible_revision) : null;
    for (const head of this.heads()) {
      if (observed[head.resource] !== head.digest) reject('EDITOR_RESOURCE_CHANGED', 'Accepted editor resource changed');
      if (task.external.operation.kind === 'apply' && resources(task).includes(head.resource)
        && jobById(this.db, head.producer_job)?.status === 'succeeded'
        && !ancestors.has(head.producer_job) && !(correction?.sourceHead && json(correction.sourceHead) === json(head))) reject('DEPENDENCY_REQUIRED', 'Changing an accepted map requires its producer dependency or exact approved quality correction');
    }
  }
  output(task, binding, receipt, inventory, quality = null, runtime = null) {
    const fingerprints = resources(task).map(name => ({ name, digest: inventory[name] }));
    if (fingerprints.some(item => typeof item.digest !== 'string')) reject('VALIDATION_FAILED', 'Expected managed map is missing');
    const payload = { bibleRevision: binding.bibleRevision, planRevision: binding.planRevision,
      editorRevision: receipt.revision, unrealProjectId: task.external.unrealProjectId, operationId: binding.operationId,
      checkpointId: receipt.checkpointId ?? null, resourceDigests: fingerprints, receipt };
    if (assetPins(task).length) {
      if (json(sortedPins(receipt.registeredAssets ?? [])) !== json(sortedPins(assetPins(task))) ||
        assetPins(task).some(pin => pin.dependencies.some(dep => dep.resource && inventory['Content/' + dep.resource.file] !== dep.resource.digest))) {
        reject('ASSET_INTEGRITY', 'Receipt or inventory differs from approved asset dependency graph');
      }
      payload.assetDependencies = assetPins(task);
    }
    if (quality) Object.assign(payload, { qualityRunId: quality.runId, qualityRunDigest: quality.runDigest, qualityOutcome: quality.result.report.outcome });
    if (runtime) Object.assign(payload, { runtimeRunId: runtime.runId, runtimeRunDigest: runtime.runDigest, runtimeOutcome: runtime.result.report.outcome });
    const checked = validateArtifacts(task, [{ id: task.expectedArtifacts[0].id, kind: isBlender(task) ? 'blender_review' : 'unreal_receipt', payload }]);
    if (!checked.passed) reject('VALIDATION_FAILED', 'Approved artifact criteria rejected the prospective editor result');
    return checked;
  }
  accept(job, task, binding, checked, receipt) {
    const current = this.store.requireJob(job.id);
    transition(this.db, current, 'validating');
    this.db.prepare("UPDATE production_attempts SET status='validating' WHERE id=?").run(binding.attemptId);
    if (task.external.operation.kind === 'apply') {
      const changed = new Set(receipt.resources.map(resource => resource.name));
      this.invalidateResources(changed, job);
    }
    for (const artifact of checked.artifacts) {
      this.db.prepare('INSERT INTO production_artifacts VALUES (?,?,?,?,?,?,?)').run(job.id, artifact.id, artifact.kind,
        json(artifact.payload), artifact.digest, binding.attemptId, job.id);
      for (const resource of artifact.payload.resourceDigests) {
        const conflict = task.external.operation.kind !== 'apply' ? 'DO NOTHING'
          : 'DO UPDATE SET digest=excluded.digest,producer_job=excluded.producer_job';
        this.db.prepare(`INSERT INTO production_resource_heads VALUES (?,?,?,?) ON CONFLICT(unreal_id,resource) ${conflict}`)
          .run(task.external.unrealProjectId, resource.name, resource.digest, job.id);
      }
    }
    this.db.prepare("UPDATE production_external_attempts SET status='accepted',receipt=? WHERE attempt_id=?")
      .run(json(receipt), binding.attemptId);
    const validating = this.store.requireJob(job.id);
    transition(this.db, validating, 'succeeded');
    finishAttempt(this.db, validating, 'succeeded', null, { passed: true, checks: checked.checks,
      acceptedArtifactDigests: checked.artifacts.map(item => item.digest), externalOperationId: binding.operationId });
    this.store.refresh(job.plan_id, job.plan_revision);
  }
  request(task, binding) {
    return { projectId: task.external.unrealProjectId, operationId: binding.operationId,
      expectedRevision: task.external.expectedEditorRevision, changes: task.external.operation.changes };
  }
  acceptInspection(job, task, binding, receipt, inventory) {
    this.assertFence(job, task, binding); this.validateHeads(job, task, inventory);
    if (isRuntimeInspection(task)) {
      const record = verifyRuntimeTask(this.db, task, binding.bibleRevision, this.memory.grant.workspace, this.unreal), request = runtimeRunRequest(binding);
      const measured = finishRuntimeRun(this.db, request, { link: request.link, bibleRevision: request.bibleRevision, editorRevision: request.editorRevision,
        receipt, resources: runtimeResourceScope(record.spec, inventory, record.assets), report: measureRuntimeLink(record, receipt.runtime) });
      let checked, error;
      if (measured.result.report.outcome !== 'passed') error = 'RUNTIME_QUALITY_GATE_UNRESOLVED';
      else try { checked = this.output(task, binding, receipt, inventory, null, measured); } catch (failure) { error = failure.code ?? 'VALIDATION_FAILED'; }
      if (!error) return this.accept(job, task, binding, checked, receipt);
      transition(this.db, this.store.requireJob(job.id), 'failed', error);
      this.db.prepare("UPDATE production_external_attempts SET status='failed',receipt=? WHERE attempt_id=?").run(json(receipt), binding.attemptId);
      finishAttempt(this.db, this.store.requireJob(job.id), 'failed', error, { runtimeRunId: measured.runId, runtimeRunDigest: measured.runDigest, runtimeOutcome: measured.result.report.outcome });
      this.store.refresh(job.plan_id, job.plan_revision);
      return;
    }
    if (!task.qualityProfile) return this.accept(job, task, binding, this.output(task, binding, receipt, inventory), receipt);
    const record = verifyQualityInspection(this.db, task, binding.memoryProjectId, binding.bibleRevision), request = productionQualityRequest(task, binding);
    const quality = finishQualityRun(this.db, request, qualityResult(this.unreal.assetRegistry, request, record, receipt, inventory, { production: request.production }));
    let checked, error;
    if (quality.result.report.outcome !== 'passed') error = 'QUALITY_GATE_UNRESOLVED';
    else try { checked = this.output(task, binding, receipt, inventory, quality); } catch (failure) { error = failure.code ?? 'VALIDATION_FAILED'; }
    if (!error) return this.accept(job, task, binding, checked, receipt);
    // A measurement can be genuine and fail its semantic quality gate. Retain
    // it separately from structural accepted job artifacts and block consumers.
    transition(this.db, this.store.requireJob(job.id), 'failed', error);
    this.db.prepare("UPDATE production_external_attempts SET status='failed',receipt=? WHERE attempt_id=?").run(json(receipt), binding.attemptId);
    finishAttempt(this.db, this.store.requireJob(job.id), 'failed', error, { qualityRunId: quality.runId, qualityRunDigest: quality.runDigest, qualityOutcome: quality.result.report.outcome });
    this.store.refresh(job.plan_id, job.plan_revision);
  }
  async run(job, task, binding) {
    const controller = new AbortController();
    const check = () => {
      try { this.assertFence(job, task, binding, { verifyAssets: false }); } catch { controller.abort(); }
    };
    const poll = setInterval(check, 100);
    const timer = setTimeout(() => controller.abort(), Math.max(0, binding.deadline - Date.now()));
    try {
      this.assertFence(job, task, binding);
      if (isBlender(task)) {
        const importer = new AssetImporter(this.unreal.assetRegistry);
        await importer.propose(blenderPlanRequest(binding), { signal: controller.signal, coordination: { binding,
          fence: () => { this.assertFence(job, task, binding); this.validateHeads(job, task, this.unreal.observe()); },
          accept: review => {
            this.assertFence(job, task, binding);
            const observed = this.unreal.observe();
            if (!equalInventory(observed, parse(this.unreal.state().inventory))) reject('RECOVERY_REQUIRED', 'Live inventory changed before Blender review acceptance');
            this.validateHeads(job, task, observed);
            const receipt = blenderReviewReceipt(this.unreal.assetRegistry, binding, review);
            this.afterEditorCommit?.(receipt);
            this.accept(job, task, binding, this.output(task, binding, receipt, observed), receipt);
          } } });
      } else if (task.external.operation.kind !== 'apply') {
        const options = { signal: controller.signal, binding,
          expectedRevision: task.external.expectedEditorRevision, operationId: binding.operationId,
          spatial: Boolean(task.qualityProfile && verifyQualityInspection(this.db, task, binding.memoryProjectId, binding.bibleRevision).profile.criteria.some(item => item.metric === 'actor.geometry_extent')),
          beforeStart: () => { this.assertFence(job, task, binding); this.validateHeads(job, task, this.unreal.observe()); },
          accept: (receipt, inventory) => this.memory.transaction(() => this.acceptInspection(job, task, binding, receipt, inventory)) };
        if (isRuntimeInspection(task)) {
          const record = verifyRuntimeTask(this.db, task, binding.bibleRevision, this.memory.grant.workspace, this.unreal);
          await this.unreal.inspectRuntime(task.external.unrealProjectId, record.spec, options);
        } else if (task.external.operation.kind === 'inspect_assets') {
          await this.unreal.assetRegistry.inspectProduction(task.external.unrealProjectId, assetPins(task), { ...options, quality: Boolean(task.qualityProfile) });
        } else await this.unreal.inspect(task.external.unrealProjectId, task.external.levelIds, options);
      } else {
        await this.unreal.apply(this.request(task, binding), { signal: controller.signal, binding,
          beforeStart: () => { this.assertFence(job, task, binding); this.validateHeads(job, task, this.unreal.observe()); },
          coordinate: (prospective, candidate, publish) => this.memory.transaction(() => {
            this.assertFence(job, task, binding);
            this.validateHeads(job, task, this.unreal.observe());
            const checked = this.output(task, binding, prospective, candidate);
            const receipt = publish(() => this.assertFence(job, task, binding));
            this.afterEditorCommit?.(receipt);
            if (json(receipt) !== json(prospective)) reject('RECOVERY_REQUIRED', 'Committed receipt differs from verified candidate');
            this.assertFence(job, task, binding);
            if (!equalInventory(this.unreal.observe(), candidate)) reject('RECOVERY_REQUIRED', 'Committed inventory changed before acceptance');
            this.accept(job, task, binding, checked, receipt);
            return receipt;
          }) });
      }
    } catch {
      // The child has settled or an uncertain editor fence remains. Never
      // finish an attempt merely because the generic job timer expired.
      try { this.settle(job.id, binding.attemptId, false); }
      catch {
        // A failed lock/idle check is uncertain, not proof of termination.
        try { this.memory.transaction(() => {
          const current = this.store.requireJob(job.id);
          if (current.active_attempt === binding.attemptId && current.status !== 'reconciling') {
            transition(this.db, current, 'reconciling', 'EDITOR_RECONCILIATION_REQUIRED');
          }
        }); } catch { /* durable pending row still fences retry */ }
      }
    } finally { clearInterval(poll); clearTimeout(timer); }
  }
  settle(jobId, attemptId, recovery, input = null) {
    if (!this.unreal) reject('RECOVERY_REQUIRED', 'Bind the authorized Unreal project to reconcile');
    return this.unreal.lockedSync(() => this.unreal.grantFence(() => {
      if (input) {
        this.memory.authorizeJobs(input.projectId);
        const prior = this.db.prepare('SELECT * FROM production_requests WHERE id=?').get(input.requestId);
        if (prior) {
          if (prior.command !== 'recover' || prior.input !== json(input)) reject('ID_CONFLICT', 'Request ID already used');
          return { ...parse(prior.receipt), replayed: true };
        }
      }
      assertEditorIdle();
      const current = this.store.requireJob(jobId);
      const link = externalAttempt(this.db, attemptId);
      if (!link || link.status !== 'pending' || current.active_attempt !== attemptId) reject('INVALID_STATE', 'External attempt is not pending');
      const binding = parse(link.binding), task = this.store.task(current);
      if (!this.matches(task)) reject('UNAUTHORIZED', 'External attempt belongs to another project');
      if (isBlender(task)) assertBlenderIdle();
      if (recovery) { this.memory.authorizeJobs(binding.memoryProjectId); this.unreal.authorize(task.external.unrealProjectId, 'read'); }
      const row = this.unreal.db.prepare('SELECT * FROM operations WHERE id=?').get(binding.operationId);
      const observed = this.unreal.observe(), state = this.unreal.state();
      return this.memory.transaction(() => {
        if (input) {
          this.memory.authorizeJobs(input.projectId);
          const prior = this.db.prepare('SELECT * FROM production_requests WHERE id=?').get(input.requestId);
          if (prior) {
            if (prior.command !== 'recover' || prior.input !== json(input)) reject('ID_CONFLICT', 'Request ID already used');
            return { ...parse(prior.receipt), replayed: true };
          }
        }
        const result = receipt => {
          if (!input) return receipt;
          this.memory.authorizeJobs(input.projectId);
          this.db.prepare('INSERT INTO production_requests VALUES (?,?,?,?)')
            .run(input.requestId, 'recover', json(input), json(receipt));
          return { ...receipt, replayed: false };
        };
        const job = this.store.requireJob(jobId);
        if (job.active_attempt !== attemptId) reject('ATTEMPT_FENCED', 'External attempt ownership changed');
        if (isBlender(task) && row?.status === 'reviewed') {
          if (!recovery) {
            if (job.status !== 'reconciling') transition(this.db, job, 'reconciling', 'COMMITTED_RECEIPT_PENDING');
            return { jobId, status: 'reconciling' };
          }
          let receipt, checked;
          try {
            this.assertFence(job, task, binding, { recovery: true });
            if (this.unreal.pending() || !equalInventory(observed, parse(state.inventory))) reject('RECOVERY_CONFLICT', 'Live inventory changed after reviewed Blender proposal');
            receipt = blenderReviewReceipt(this.unreal.assetRegistry, binding);
            this.validateHeads(job, task, observed);
            checked = this.output(task, binding, receipt, observed);
          } catch {
            if (job.status !== 'reconciling') transition(this.db, job, 'reconciling', 'COMMITTED_NOT_ACCEPTABLE');
            transition(this.db, this.store.requireJob(jobId), 'invalidated', 'COMMITTED_NOT_ACCEPTABLE');
            this.db.prepare("UPDATE production_external_attempts SET status='invalidated' WHERE attempt_id=?").run(attemptId);
            finishAttempt(this.db, this.store.requireJob(jobId), 'invalidated', 'COMMITTED_NOT_ACCEPTABLE');
            return result({ jobId, status: 'invalidated' });
          }
          this.accept(job, task, binding, checked, receipt);
          return result({ jobId, status: 'succeeded', recovered: true });
        }
        if (row?.status === 'committed') {
          if (!recovery) {
            if (job.status !== 'reconciling') transition(this.db, job, 'reconciling', 'COMMITTED_RECEIPT_PENDING');
            return { jobId, status: 'reconciling' };
          }
          const receipt = parse(row.result);
          let checked;
          try {
            this.assertFence(job, task, binding, { recovery: true });
            const before = parse(row.before_inventory), after = parse(row.after_inventory);
            const evidence = parse(row.evidence);
            const afterLevels = parse(row.after_levels);
            const delta = changedResources(before, after).map(name => ({ name, before: before[name] ?? null, after: after[name] ?? null }));
            if (row.request !== json({ ...this.request(task, binding), productionBinding: binding })
                || receipt.operationId !== binding.operationId || receipt.projectId !== task.external.unrealProjectId
                || receipt.revision !== task.external.expectedEditorRevision + 1
                || row.expected !== task.external.expectedEditorRevision
                || json(receipt) !== json({ projectId: receipt.projectId, operationId: binding.operationId,
                  revision: receipt.revision, checkpointId: row.checkpoint, replayed: false, ...evidence })
                || json(evidence.resources) !== json(delta) || delta.some(item => !resources(task).includes(item.name))
                || evidence.levels.length !== task.external.levelIds.length || task.external.levelIds.some(id =>
                  json(evidence.levels.find(level => level.levelId === id)) !== json(afterLevels[id]))
                || row.after_levels !== state.levels
                || state.revision !== receipt.revision || this.unreal.pending()
                || !equalInventory(observed, after) || !equalInventory(observed, parse(state.inventory))) {
              reject('RECOVERY_CONFLICT', 'Committed receipt or live inventory cannot be verified');
            }
            const prior = parse(row.before_levels);
            this.unreal.assetScope(task.external.unrealProjectId, task.external.levelIds.map(id => prior[id]).filter(Boolean),
              task.external.operation.changes, task.external);
            this.validateHeads(job, task, before);
            checked = this.output(task, binding, receipt, observed);
          } catch {
            // Never accept or replay a committed effect whose authorization or
            // resource provenance can no longer be verified.
            if (job.status !== 'reconciling') transition(this.db, job, 'reconciling', 'COMMITTED_NOT_ACCEPTABLE');
            transition(this.db, this.store.requireJob(jobId), 'invalidated', 'COMMITTED_NOT_ACCEPTABLE');
            this.db.prepare("UPDATE production_external_attempts SET status='invalidated',receipt=? WHERE attempt_id=?").run(json(receipt), attemptId);
            finishAttempt(this.db, this.store.requireJob(jobId), 'invalidated', 'COMMITTED_NOT_ACCEPTABLE');
            this.reconcileHeads(observed);
            this.reconcileAssets();
            return result({ jobId, status: 'invalidated' });
          }
          this.accept(job, task, binding, checked, receipt);
          return result({ jobId, status: 'succeeded', recovered: true });
        }
        if (this.unreal.pending() || (row && row.status !== 'failed') || !equalInventory(observed, parse(state.inventory))) {
          if (job.status !== 'reconciling') transition(this.db, job, 'reconciling', 'EDITOR_RECONCILIATION_REQUIRED');
          return result({ jobId, status: 'reconciling' });
        }
        // Absence or a locally reconciled terminal editor row, verified idle
        // and exact inventory. A changed revision cannot retry this approval.
        const stale = state.revision !== task.external.expectedEditorRevision;
        const cancelled = job.reason === 'CANCELLED_BY_REQUEST';
        if (stale && job.status !== 'reconciling') transition(this.db, job, 'reconciling', 'EDITOR_REVISION_CHANGED');
        const next = stale ? 'invalidated' : cancelled ? 'cancelled' : 'failed';
        transition(this.db, this.store.requireJob(jobId), next, stale ? 'EDITOR_REVISION_CHANGED' : cancelled ? 'CANCELLED_BY_REQUEST' : 'EXTERNAL_ATTEMPT_NOT_COMMITTED');
        this.db.prepare('UPDATE production_external_attempts SET status=? WHERE attempt_id=?').run(next, attemptId);
        if (task.qualityProfile) {
          const request = productionQualityRequest(task, binding), record = readQualityProfile(this.db, request.profileId, request.version);
          if (this.db.prepare('SELECT status FROM quality_runs WHERE id=?').get(request.runId)?.status === 'running') finishQualityRun(this.db, request, { ...blockedQualityResult(request, record, 'INTERRUPTED_RECONCILED'), production: request.production });
        }
        if (isRuntimeInspection(task)) {
          const request = runtimeRunRequest(binding);
          if (this.db.prepare('SELECT status FROM runtime_link_runs WHERE id=?').get(request.runId)?.status === 'running') finishRuntimeRun(this.db, request, {
            link: request.link, bibleRevision: request.bibleRevision, editorRevision: request.editorRevision,
            report: { validator: 'unreal.native-pie-runtime-link', validatorVersion: 1, outcome: 'blocked', reason: next === 'cancelled' ? 'CANCELLED_RECONCILED' : 'INTERRUPTED_OR_UNAVAILABLE', results: [] } });
        }
        finishAttempt(this.db, this.store.requireJob(jobId), next, 'EXTERNAL_ATTEMPT_NOT_COMMITTED');
        this.reconcileHeads(observed);
        this.reconcileAssets();
        this.store.refresh(job.plan_id, job.plan_revision);
        return result({ jobId, status: next });
      });
    }));
  }
}
