import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { levelFile } from '../schemas/unreal-operation.mjs';
import { topologicalTasks } from '../schemas/production-plan.mjs';
import { MemoryError } from '../state/game-memory.mjs';
import { schemaVersion, externalAttempt, jobsFor, jobById, transition, finishAttempt, digest } from '../state/production-journal.mjs';
import { validateArtifacts, authorizedExecutor } from './executors.mjs';
import { equalInventory } from '../state/unreal-inventory.mjs';
import { assertEditorIdle } from '../../bridges/unreal/production-editor.mjs';
import { UnrealProject } from '../state/unreal-project.mjs';
import { withUnrealExecutors } from './unreal-executors.mjs';

const reject = (code, message) => { throw new MemoryError(code, message); };
const json = JSON.stringify;
const parse = JSON.parse;
const required = task => ['read', 'execute', ...(task.external.operation.kind === 'apply' ? ['write'] : [])];
const resources = task => task.external.levelIds.map(levelFile).sort();

export class ExternalCoordinator {
  constructor(store, unreal, { afterEditorCommit } = {}) {
    this.store = store;
    this.memory = store.memory;
    this.db = store.db;
    this.unreal = unreal;
    this.afterEditorCommit = afterEditorCommit;
  }

  enabled() { return this.store.available && schemaVersion(this.db) === 2; }
  validatePlan(plan) {
    const tasks = plan.tasks.filter(task => task.external);
    if (!tasks.length) return;
    // Owner CLI can review/approve against the same-root registration without
    // acquiring an execution grant or exposing a new server.
    const editor = this.unreal ?? new UnrealProject(join(this.memory.grant.workspace, '.aaa-unreal', 'grant.json'), { readOnly: true });
    try {
      if (editor.project.schemaVersion !== 2) reject('COORDINATION_UPGRADE_REQUIRED', 'Local owner must enable the versioned Unreal production grant');
      const registry = withUnrealExecutors(this.store.executors, editor);
      editor.authorize(editor.project.id, 'read');
      for (const task of tasks) if (task.external.workspace !== this.memory.grant.workspace
          || task.external.unrealProjectId !== editor.project.id || !authorizedExecutor(registry, task)) {
        reject('UNAUTHORIZED', 'External task must bind the registered project and exact executor contract');
      }
    } finally { if (!this.unreal) editor.close(); }
  }
  matches(task) {
    return Boolean(this.unreal?.project.schemaVersion === 2 && task.external && task.external.workspace === this.memory.grant.workspace
      && task.external.workspace === this.unreal.project.workspace && task.external.unrealProjectId === this.unreal.project.id);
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
    const protectedJobs = writer ? this.ancestors(writer) : new Set();
    if (writer) protectedJobs.add(writer.id);
    for (const version of this.db.prepare('SELECT * FROM production_versions').all()) {
      const plan = parse(version.document);
      const byTask = new Map(jobsFor(this.db, version.plan_id, version.revision).map(job => [job.task_id, job]));
      const affected = new Set();
      const descendants = new Set();
      for (const task of topologicalTasks(plan.tasks)) {
        const job = byTask.get(task.id);
        if (job.id === writer?.id || task.dependsOnTaskIds.some(id => descendants.has(id))) descendants.add(task.id);
        if ((task.external?.unrealProjectId === this.unreal.project.id && resources(task).some(name => changed.has(name)))
            || task.dependsOnTaskIds.some(id => affected.has(id))) {
          affected.add(task.id);
          if (protectedJobs.has(job.id) || descendants.has(task.id) || ['cancelled', 'invalidated'].includes(job.status)) continue;
          if (job.active_attempt && externalAttempt(this.db, job.active_attempt)) {
            transition(this.db, job, 'reconciling', 'EDITOR_RESOURCE_CHANGED');
          } else {
            transition(this.db, job, 'invalidated', 'EDITOR_RESOURCE_CHANGED');
            if (job.active_attempt) finishAttempt(this.db, job, 'interrupted', 'EDITOR_RESOURCE_CHANGED');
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
        const observed = this.unreal.observe();
        const reconciled = this.memory.transaction(() => {
          this.memory.authorizeJobs(this.memory.grant.projectId);
          if (this.pending()) return false;
          this.reconcileHeads(observed);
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
    this.db.prepare('INSERT INTO production_external_attempts VALUES (?,?,?,?,?,NULL)')
      .run(attemptId, job.id, binding.operationId, json(binding), 'pending');
    return binding;
  }
  assertFence(job, task, binding, { recovery = false } = {}) {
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
    if (version.bible_revision !== binding.bibleRevision || this.store.dependencies(job, task).some(dep => dep.status !== 'succeeded')
      || json(this.dependencyArtifacts(job, task)) !== json(binding.dependencyArtifacts)) {
      reject('DEPENDENCY_CHANGED', 'Approved dependency artifacts changed');
    }
    if (this.pending(binding.attemptId)) reject('RECOVERY_REQUIRED', 'Another external attempt remains unresolved');
    return current;
  }
  validateHeads(job, task, observed) {
    const ancestors = this.ancestors(job);
    for (const head of this.heads()) {
      if (observed[head.resource] !== head.digest) reject('EDITOR_RESOURCE_CHANGED', 'Accepted editor resource changed');
      if (task.external.operation.kind === 'apply' && resources(task).includes(head.resource)
        && jobById(this.db, head.producer_job)?.status === 'succeeded'
        && !ancestors.has(head.producer_job)) reject('DEPENDENCY_REQUIRED', 'Changing an accepted map requires its producer dependency');
    }
  }
  output(task, binding, receipt, inventory) {
    const fingerprints = resources(task).map(name => ({ name, digest: inventory[name] }));
    if (fingerprints.some(item => typeof item.digest !== 'string')) reject('VALIDATION_FAILED', 'Expected managed map is missing');
    const payload = { bibleRevision: binding.bibleRevision, planRevision: binding.planRevision,
      editorRevision: receipt.revision, unrealProjectId: task.external.unrealProjectId, operationId: binding.operationId,
      checkpointId: receipt.checkpointId ?? null, resourceDigests: fingerprints, receipt };
    const checked = validateArtifacts(task, [{ id: task.expectedArtifacts[0].id, kind: 'unreal_receipt', payload }]);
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
        const conflict = task.external.operation.kind === 'inspect' ? 'DO NOTHING'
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
  async run(job, task, binding) {
    const controller = new AbortController();
    const check = () => {
      try { this.assertFence(job, task, binding); } catch { controller.abort(); }
    };
    const poll = setInterval(check, 100);
    const timer = setTimeout(() => controller.abort(), Math.max(0, binding.deadline - Date.now()));
    try {
      this.assertFence(job, task, binding);
      if (task.external.operation.kind === 'inspect') {
        await this.unreal.inspect(task.external.unrealProjectId, task.external.levelIds, { signal: controller.signal,
          expectedRevision: task.external.expectedEditorRevision, operationId: binding.operationId,
          beforeStart: () => { this.assertFence(job, task, binding); this.validateHeads(job, task, this.unreal.observe()); },
          accept: (receipt, inventory) => this.memory.transaction(() => {
            this.assertFence(job, task, binding); this.validateHeads(job, task, inventory);
            this.accept(job, task, binding, this.output(task, binding, receipt, inventory), receipt);
          }) });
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
        if (row?.status === 'committed') {
          if (!recovery) {
            if (job.status !== 'reconciling') transition(this.db, job, 'reconciling', 'COMMITTED_RECEIPT_PENDING');
            return { jobId, status: 'reconciling' };
          }
          const receipt = parse(row.result);
          let checked;
          try {
            this.assertFence(job, task, binding, { recovery: true });
            if (row.request !== json({ ...this.request(task, binding), productionBinding: binding })
                || receipt.operationId !== binding.operationId || receipt.projectId !== task.external.unrealProjectId
                || receipt.revision !== task.external.expectedEditorRevision + 1
                || state.revision !== receipt.revision || this.unreal.pending()
                || !equalInventory(observed, parse(row.after_inventory)) || !equalInventory(observed, parse(state.inventory))) {
              reject('RECOVERY_CONFLICT', 'Committed receipt or live inventory cannot be verified');
            }
            this.validateHeads(job, task, parse(row.before_inventory));
            checked = this.output(task, binding, receipt, observed);
          } catch {
            // Never accept or replay a committed effect whose authorization or
            // resource provenance can no longer be verified.
            if (job.status !== 'reconciling') transition(this.db, job, 'reconciling', 'COMMITTED_NOT_ACCEPTABLE');
            transition(this.db, this.store.requireJob(jobId), 'invalidated', 'COMMITTED_NOT_ACCEPTABLE');
            this.db.prepare("UPDATE production_external_attempts SET status='invalidated',receipt=? WHERE attempt_id=?").run(json(receipt), attemptId);
            finishAttempt(this.db, this.store.requireJob(jobId), 'invalidated', 'COMMITTED_NOT_ACCEPTABLE');
            this.reconcileHeads(observed);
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
        finishAttempt(this.db, this.store.requireJob(jobId), next, 'EXTERNAL_ATTEMPT_NOT_COMMITTED');
        this.reconcileHeads(observed);
        this.store.refresh(job.plan_id, job.plan_revision);
        return result({ jobId, status: next });
      });
    }));
  }
}
