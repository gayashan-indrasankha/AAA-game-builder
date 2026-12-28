import { MemoryError } from './game-memory.mjs';
import { digest, timestamp, schemaVersion } from './production-journal.mjs';
import { currentWorldLayout, layoutDerivedId } from './world-layout-journal.mjs';
import { hasRuntimeLinks, latestRuntimeVersion, readRuntimeLink, currentRuntimeLink, resolveRuntimeSpec, verifyRuntimeTask, readRuntimeRun, runtimeResourceScope } from './runtime-link-journal.mjs';
import { runtimeLinkRequest, runtimeLinkDecision, runtimeCompileRequest } from '../schemas/runtime-link.mjs';
import { ProductionStore } from '../orchestration/production-store.mjs';
import { assertEditorIdle } from '../../bridges/unreal/production-editor.mjs';
import { equalInventory } from './unreal-inventory.mjs';
import { levelFile } from '../schemas/unreal-operation.mjs';

const json = JSON.stringify, parse = JSON.parse;
const reject = (code, message) => { throw new MemoryError(code, message); };

export class RuntimeLinkStore {
  constructor(memory, unreal, production = new ProductionStore(memory, { unreal })) {
    if (!unreal || unreal.project.workspace !== memory.grant.workspace || unreal.project.schemaVersion !== 9 || schemaVersion(memory.db) !== 9 || !unreal.assetRegistry || !hasRuntimeLinks(memory.db)) reject('RUNTIME_LINK_UPGRADE_REQUIRED', 'Enable matching local runtime-link journals');
    this.memory = memory; this.unreal = unreal; this.production = production; this.db = memory.db;
  }
  authorize(projectId, mode = 'read') {
    this.memory.authorize(projectId, mode === 'propose');
    this.unreal.authorize(this.unreal.project.id, 'read');
    if (mode === 'owner' && (this.memory.readOnly || this.unreal.readOnly)) reject('UNAUTHORIZED', 'Local writable owner session required');
  }
  check(request) {
    if (request.projectId !== this.memory.grant.projectId || request.unrealProjectId !== this.unreal.project.id) reject('UNAUTHORIZED', 'Runtime link must bind the registered project');
    if (latestRuntimeVersion(this.db, request.linkId) !== request.expectedVersion) reject('STALE_RUNTIME_LINK', 'Runtime link expected version changed');
    const layout = currentWorldLayout(this.db, request.layout, request.bibleRevision), state = this.unreal.ready();
    if (request.editorRevision !== state.revision) reject('STALE_REVISION', 'Use current editor revision for link review');
    if (parse(state.inventory)[levelFile(request.routeId)]) reject('RESOURCE_EXISTS', 'Runtime link version requires an unused persistent map identity');
    for (const row of this.db.prepare('SELECT link_id,version FROM runtime_link_versions').all()) {
      const prior = readRuntimeLink(this.db, row.link_id, row.version);
      if (prior.spec.routeId === request.routeId || (prior.request.connectionId === request.connectionId && prior.request.linkId !== request.linkId) ||
        (prior.request.linkId === request.linkId && prior.request.connectionId !== request.connectionId)) reject('RUNTIME_LINK_IDENTITY_CHANGED', 'Preserve canonical link identity and distinct version map identities');
    }
    return resolveRuntimeSpec(request, layout, parse(state.levels), this.unreal.assetRegistry);
  }
  propose(raw) {
    const request = runtimeLinkRequest.parse(raw); this.authorize(request.projectId, 'propose');
    return this.memory.transaction(() => {
      this.authorize(request.projectId, 'propose');
      const prior = this.db.prepare('SELECT * FROM runtime_link_proposals WHERE id=?').get(request.proposalId);
      if (prior) {
        if (prior.request !== json(request) || prior.digest !== digest({ request, candidate: parse(prior.candidate) })) reject('ID_CONFLICT', 'Runtime proposal ID reused');
        return { proposalId: request.proposalId, proposalDigest: prior.digest, candidate: parse(prior.candidate), status: prior.status, replayed: true };
      }
      const candidate = this.check(request), proposalDigest = digest({ request, candidate });
      this.db.prepare('INSERT INTO runtime_link_proposals VALUES (?,?,?,?,?,?,NULL)').run(request.proposalId, json(request), json(candidate), proposalDigest, 'pending', timestamp());
      return { proposalId: request.proposalId, proposalDigest, candidate, status: 'pending', replayed: false };
    });
  }
  decide(raw) {
    const decision = runtimeLinkDecision.parse(raw), projectId = this.memory.grant.projectId;
    this.authorize(projectId, 'owner');
    return this.unreal.lockedSync(() => this.unreal.grantFence(() => this.memory.transaction(() => {
      this.authorize(projectId, 'owner');
      const row = this.db.prepare('SELECT * FROM runtime_link_proposals WHERE id=?').get(decision.proposalId);
      if (!row || row.digest !== decision.proposalDigest || digest({ request: parse(row.request), candidate: parse(row.candidate) }) !== row.digest) reject('RUNTIME_LINK_INTEGRITY', 'Reviewed proposal digest differs');
      if (row.status !== 'pending') reject('DECISION_EXISTS', 'Runtime link proposal already decided');
      const request = runtimeLinkRequest.parse(parse(row.request)), approvedAt = timestamp(), version = (request.expectedVersion ?? 0) + 1;
      if (decision.approve) {
        assertEditorIdle();
        if (this.db.prepare("SELECT 1 FROM production_external_attempts WHERE status='pending'").get()) reject('RECOVERY_REQUIRED', 'Reconcile pending production before runtime link approval');
        const candidate = this.check(request);
        if (json(candidate) !== row.candidate) reject('STALE_RUNTIME_LINK', 'Reviewed actor, marker or asset bindings changed');
        const record = { request, ...candidate, version, proposalDigest: row.digest, approvedAt };
        this.db.prepare('INSERT INTO runtime_link_versions VALUES (?,?,?,?,?)').run(request.linkId, version, json(record), digest(record), request.proposalId);
      }
      this.db.prepare('UPDATE runtime_link_proposals SET status=?,decided_at=? WHERE id=?').run(decision.approve ? 'approved' : 'rejected', approvedAt, decision.proposalId);
      return { proposalId: request.proposalId, status: decision.approve ? 'approved' : 'rejected', ...(decision.approve ? { link: readRuntimeLink(this.db, request.linkId, version) } : {}) };
    })));
  }
  history(projectId) { this.authorize(projectId); return this.db.prepare('SELECT link_id,version FROM runtime_link_versions ORDER BY link_id,version').all().map(row => readRuntimeLink(this.db, row.link_id, row.version)); }
  read(projectId, id, version) { this.authorize(projectId); return readRuntimeLink(this.db, id, version); }
  proposals(projectId) { this.authorize(projectId); return this.db.prepare('SELECT * FROM runtime_link_proposals ORDER BY rowid').all().map(row => ({ ...row, request: parse(row.request), candidate: parse(row.candidate) })); }

  compile(raw) {
    const input = runtimeCompileRequest.parse(raw); this.authorize(input.projectId, 'propose');
    const record = currentRuntimeLink(this.db, input.link, this.memory.current().revision), { spec, assets, request } = record;
    const state = this.unreal.ready(), registered = parse(state.levels)[spec.routeId], create = !registered;
    const stable = role => layoutDerivedId({ layoutDigest: record.linkDigest }, `runtime:${input.editorRevision}:${input.requestId ?? 'initial'}:${role}`);
    // Stable proposal identity includes the initial editor revision. An exact
    // replay returns the prior approved proposal even after map publication.
    const planId = input.requestId ? layoutDerivedId({ layoutDigest: input.requestId }, 'runtime-plan') : stable('plan');
    const proposalId = input.requestId ?? stable('proposal');
    const prior = this.db.prepare('SELECT plan_id,document,expected_plan_revision,bible_revision,reason FROM production_proposals WHERE id=?').get(proposalId);
    if (prior) {
      const plan = parse(prior.document), external = plan.tasks[0]?.external;
      if (prior.plan_id !== planId || external?.schemaVersion !== 4 || json(external.runtimeLink) !== json(input.link) || external.expectedEditorRevision !== input.editorRevision) reject('ID_CONFLICT', 'Runtime compile request ID reused with different inputs');
      return { planId, proposalId, plan, ...this.production.propose({ projectId: input.projectId, planId, proposalId,
        expectedPlanRevision: prior.expected_plan_revision, bibleRevision: prior.bible_revision, reason: prior.reason, plan }) };
    }
    if (state.revision !== input.editorRevision || (!create && json(registered.runtimeRoute?.spec) !== json(spec))) reject('STALE_REVISION', 'Use the current exact runtime route map and editor revision');
    const layout = currentWorldLayout(this.db, request.layout, request.bibleRevision), resolved = resolveRuntimeSpec(request, layout, parse(state.levels), this.unreal.assetRegistry);
    if (json(resolved.spec) !== json(spec) || json(resolved.assets) !== json(assets)) reject('STALE_RUNTIME_LINK', 'Runtime link identities or assets changed');
    const entityIds = [...new Set([request.connectionId, spec.source.locationId, spec.destination.locationId, ...assets.map(asset => asset.assetId)])], requirementId = stable('requirement');
    function task(role, executor, external, deps, artifactKind, qualityGate = false) {
      const artifactId = stable(role + ':artifact');
      return { id: stable(role), title: role, description: 'Exact owner-reviewed canonical link', requirementIds: [requirementId], dependsOnTaskIds: deps,
        executor, requiredCapabilities: [executor], authorizationScopes: ['bible.read','evidence.write', ...(external ? ['unreal.read','unreal.execute', ...(role === 'Create persistent runtime route' ? ['unreal.write'] : [])] : [])],
        bibleInputs: { game: false, worldRules: true, entityIds }, expectedArtifacts: [{ id: artifactId, kind: artifactKind, description: 'Verified durable receipt' }],
        acceptanceCriteria: [{ id: stable(role + ':criterion'), description: qualityGate ? 'Runtime quality passes' : 'Receipt present', check: qualityGate ? 'artifact_value' : 'artifact_present', artifactId, ...(qualityGate ? { field: 'runtimeOutcome', equals: 'passed' } : {}) }],
        maxAttempts: 2, timeoutMs: external ? 300_000 : 5000, ...(external ? { external } : {}) };
    }
    const external = (revision, levelIds, operation) => ({ schemaVersion: 4, unrealProjectId: request.unrealProjectId, workspace: this.memory.grant.workspace,
      expectedEditorRevision: revision, levelIds, assets, runtimeLink: input.link, operation });
    const tasks = [];
    if (create) tasks.push(task('Create persistent runtime route', 'unreal.create_runtime_route', external(state.revision, [spec.routeId],
      { kind: 'apply', changes: [{ kind: 'create_runtime_route', levelId: spec.routeId, spec }] }), [], 'unreal_receipt'));
    const inspection = task('Validate actual runtime traversal', 'unreal.inspect_runtime_link', external(state.revision + (create ? 1 : 0),
      [spec.routeId, spec.source.levelId, spec.destination.levelId], { kind: 'inspect_runtime' }), tasks.map(item => item.id), 'unreal_receipt', true);
    tasks.push(inspection, task('Accept measured runtime connection', 'canon.snapshot', null, [inspection.id], 'canon_snapshot'));
    const plan = { schemaVersion: 1, title: 'Canonical runtime link realization and quality gate', requirements: [{ id: requirementId, description: 'Verified canonical runtime connection', bibleEntityIds: entityIds }], tasks };
    return { planId, proposalId, plan, ...this.production.propose({ projectId: input.projectId, planId, proposalId, expectedPlanRevision: null, bibleRevision: request.bibleRevision, reason: 'Exact approved runtime link realization', plan }) };
  }
  run(projectId, id) {
    this.authorize(projectId); const run = readRuntimeRun(this.db, id);
    let validity = 'unverified';
    if (run.result?.resources) try {
      validity = this.unreal.lockedSync(() => this.unreal.grantFence(() => this.production.snapshot(() => {
        assertEditorIdle(); const record = currentRuntimeLink(this.db, run.request.link, run.request.bibleRevision), state = this.unreal.ready(), observed = this.unreal.observe();
        this.unreal.assetRegistry.verifyBindings(this.unreal.project.id, record.assets);
        return equalInventory(observed, parse(state.inventory)) && json(runtimeResourceScope(record.spec, observed, record.assets)) === json(run.result.resources) ? 'current' : 'stale';
      })));
    } catch (error) { validity = ['STALE_RUNTIME_LINK','STALE_WORLD_LAYOUT','STALE_ASSET','ASSET_INTEGRITY','RUNTIME_LINK_INTEGRITY'].includes(error.code) ? 'stale' : 'unverified'; }
    return { ...run, validity };
  }
  runs(projectId) { this.authorize(projectId); return this.db.prepare('SELECT id,request,status,digest FROM runtime_link_runs ORDER BY rowid').all().map(row => ({ runId: row.id, request: parse(row.request), status: row.status, runDigest: row.digest })); }
}
