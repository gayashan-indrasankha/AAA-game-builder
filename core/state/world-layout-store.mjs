import { MemoryError } from './game-memory.mjs';
import { digest, schemaVersion, timestamp, jobsFor, transition, blockSuperseded } from './production-journal.mjs';
import { hasWorldLayout, latestWorldLayout, readWorldLayout, currentWorldLayout, realizationPlan, realizationIdentity, layoutDerivedId, spatialProfile, verifySpatialProfile } from './world-layout-journal.mjs';
import { layoutRequest, layoutDecision, realizationRequest, connectionEvidenceRequest, verifyLayout, worldPosition } from '../schemas/world-layout.mjs';
import { ProductionStore } from '../orchestration/production-store.mjs';
import { QualityStore } from './quality-store.mjs';
import { readQualityRun, readQualityProfile, latestQualityVersion } from './quality-journal.mjs';
import { qualityScope } from '../validators/quality-evidence.mjs';
import { equalInventory } from './unreal-inventory.mjs';
import { assertEditorIdle } from '../../bridges/unreal/production-editor.mjs';

const reject = (code, message) => { throw new MemoryError(code, message); };
const json = JSON.stringify, parse = JSON.parse;

function identities(layout) {
  return new Map([
    ...layout.locations.flatMap(location => [[location.locationId, ['location', location.levelId]],
      ...location.geometry.map(actor => [actor.actorId, ['actor', location.locationId, actor.kind]])]),
    ...layout.connections.flatMap(connection => [[connection.connectionId, ['connection', connection.fromLocationId, connection.toLocationId]],
      [connection.from.id, ['endpoint', connection.connectionId, 'from']], [connection.to.id, ['endpoint', connection.connectionId, 'to']]]),
  ]);
}

export class WorldLayoutStore {
  constructor(memory, unreal, production = new ProductionStore(memory, { unreal })) {
    if (!unreal || unreal.project.workspace !== memory.grant.workspace || unreal.project.schemaVersion < 8 || schemaVersion(memory.db) !== unreal.project.schemaVersion ||
      !hasWorldLayout(memory.db) || !unreal.assetRegistry) reject('WORLD_LAYOUT_UPGRADE_REQUIRED', 'Enable matching local world layout journals');
    this.memory = memory; this.unreal = unreal; this.production = production; this.db = memory.db;
  }

  authorize(projectId, mode = 'read') {
    this.memory.authorize(projectId, mode === 'propose');
    this.unreal.authorize(this.unreal.project.id, 'read');
    if (mode === 'owner' && (this.memory.readOnly || this.unreal.readOnly)) reject('UNAUTHORIZED', 'Local writable owner session required');
  }

  check(request) {
    if (request.projectId !== this.memory.grant.projectId || request.unrealProjectId !== this.unreal.project.id) reject('UNAUTHORIZED', 'Layout must bind the registered project');
    const current = this.memory.current(), latest = latestWorldLayout(this.db);
    if (current.revision !== request.bibleRevision || (latest?.version ?? null) !== request.expectedVersion) reject('STALE_WORLD_LAYOUT', 'Review against current canon and layout version');
    try { verifyLayout(request.layout, parse(current.bible)); } catch (error) { reject('INVALID_WORLD_LAYOUT', error.message); }
    const next = identities(request.layout);
    const expectedCount = request.layout.locations.length + request.layout.locations.reduce((count, location) => count + location.geometry.length, 0) + request.layout.connections.length * 3;
    if (next.size !== expectedCount) reject('INVALID_WORLD_LAYOUT', 'Layout identities cannot overlap');
    if (request.worldId === request.layoutId || next.has(request.worldId) || next.has(request.layoutId)) reject('INVALID_WORLD_LAYOUT', 'World and layout identities must be distinct from spatial entity identities');
    if (latest) {
      for (const row of this.db.prepare('SELECT layout_id,version FROM world_layout_versions').all()) {
        const prior = readWorldLayout(this.db, row.layout_id, row.version);
        if (prior.worldId !== request.worldId || prior.layoutId !== request.layoutId) reject('WORLD_IDENTITY_CHANGED', 'Existing world and layout identities are immutable');
        for (const [id, mapping] of identities(prior.layout)) if (next.has(id) && json(next.get(id)) !== json(mapping)) reject('WORLD_IDENTITY_CHANGED', 'Established location, actor or endpoint identity cannot be reassigned');
        for (const loc of prior.layout.locations) {
          const match = request.layout.locations.find(item => item.locationId === loc.locationId);
          if (match && match.levelId !== loc.levelId) reject('WORLD_IDENTITY_CHANGED', 'Established managed level identity cannot be reassigned');
        }
        for (const connection of prior.layout.connections) {
          const match = request.layout.connections.find(item => item.connectionId === connection.connectionId);
          if (match && (match.from.id !== connection.from.id || match.to.id !== connection.to.id)) reject('WORLD_IDENTITY_CHANGED', 'Established connection endpoint identities cannot be replaced');
        }
      }
    }
    const bindings = request.layout.locations.flatMap(location => location.geometry.filter(actor => actor.kind === 'registered_mesh').map(actor => actor.asset));
    this.unreal.assetRegistry.verifyBindings(this.unreal.project.id, bindings);
  }

  propose(raw) {
    const request = layoutRequest.parse(raw);
    this.authorize(request.projectId, 'propose');
    return this.memory.transaction(() => {
      this.authorize(request.projectId, 'propose');
      const existing = this.db.prepare('SELECT * FROM world_layout_proposals WHERE id=?').get(request.proposalId), proposalDigest = digest(request);
      if (Buffer.byteLength(json(request)) > 2 * 1024 * 1024) reject('SIZE_LIMIT', 'World layout exceeds the current document size limit');
      if (existing) {
        if (existing.request !== json(request) || existing.digest !== proposalDigest) reject('ID_CONFLICT', 'Layout proposal ID already used');
        return { proposalId: request.proposalId, proposalDigest, status: existing.status, replayed: true };
      }
      this.check(request);
      this.db.prepare('INSERT INTO world_layout_proposals VALUES (?,?,?,?,?,NULL)').run(request.proposalId, json(request), proposalDigest, 'pending', timestamp());
      return { proposalId: request.proposalId, proposalDigest, status: 'pending', replayed: false };
    });
  }

  decide(raw) {
    const decision = layoutDecision.parse(raw), projectId = this.memory.grant.projectId;
    this.authorize(projectId, 'owner');
    return this.unreal.lockedSync(() => this.unreal.grantFence(() => this.memory.transaction(() => {
      this.authorize(projectId, 'owner');
      const row = this.db.prepare('SELECT * FROM world_layout_proposals WHERE id=?').get(decision.proposalId);
      if (!row || row.digest !== decision.proposalDigest || digest(parse(row.request)) !== row.digest) reject('WORLD_LAYOUT_INTEGRITY', 'Reviewed proposal digest differs');
      if (row.status !== 'pending') reject('DECISION_EXISTS', 'Layout proposal already decided');
      const request = layoutRequest.parse(parse(row.request)), approvedAt = timestamp();
      if (decision.approve) {
        assertEditorIdle();
        this.unreal.ready();
        if (this.db.prepare("SELECT 1 FROM production_external_attempts WHERE status='pending'").get()) reject('RECOVERY_REQUIRED', 'Reconcile pending production before layout approval');
        this.check(request);
        const version = (request.expectedVersion ?? 0) + 1, prior = request.expectedVersion && readWorldLayout(this.db, request.layoutId, request.expectedVersion);
        const record = { ...request, version, proposalDigest: row.digest, approvedAt };
        this.db.prepare('INSERT INTO world_layout_versions VALUES (?,?,?,?,?)').run(request.layoutId, version, json(record), digest(record), request.proposalId);
        if (prior) this.invalidate(prior, record);
      }
      this.db.prepare('UPDATE world_layout_proposals SET status=?,decided_at=? WHERE id=?').run(decision.approve ? 'approved' : 'rejected', approvedAt, decision.proposalId);
      return { proposalId: request.proposalId, status: decision.approve ? 'approved' : 'rejected', ...(decision.approve ? { layout: readWorldLayout(this.db, request.layoutId, (request.expectedVersion ?? 0) + 1) } : {}) };
    })));
  }

  invalidate(prior, record) {
    const affected = new Set();
    for (const loc of prior.layout.locations) {
      if (json(loc) !== json(record.layout.locations.find(item => item.locationId === loc.locationId))) affected.add(loc.levelId);
    }
    for (const edge of prior.layout.connections) if (json(edge) !== json(record.layout.connections.find(item => item.connectionId === edge.connectionId))) {
      for (const location of prior.layout.locations.filter(item => [edge.fromLocationId, edge.toLocationId].includes(item.locationId))) affected.add(location.levelId);
    }
    for (const edge of record.layout.connections) if (!prior.layout.connections.some(item => item.connectionId === edge.connectionId)) {
      for (const location of prior.layout.locations.filter(item => [edge.fromLocationId, edge.toLocationId].includes(item.locationId))) affected.add(location.levelId);
    }
    for (const version of this.db.prepare('SELECT * FROM production_versions').all()) {
      const plan = parse(version.document);
      if (plan.worldLayout?.layoutId !== record.layoutId || plan.worldLayout.version >= record.version) continue;
      for (const job of jobsFor(this.db, version.plan_id, version.revision)) {
        const task = plan.tasks.find(item => item.id === job.task_id);
        if (job.status === 'succeeded' && task.external.levelIds.some(id => affected.has(id))) transition(this.db, job, 'invalidated', 'WORLD_LAYOUT_CHANGED');
        else if (job.status !== 'succeeded') blockSuperseded(this.db, job, 'STALE_WORLD_LAYOUT');
      }
    }
  }

  read(projectId, layoutId, version) { this.authorize(projectId); return readWorldLayout(this.db, layoutId, version); }
  history(projectId) {
    this.authorize(projectId);
    return this.db.prepare('SELECT layout_id,version FROM world_layout_versions ORDER BY version').all().map(row => readWorldLayout(this.db, row.layout_id, row.version));
  }
  proposals(projectId) {
    this.authorize(projectId);
    return this.db.prepare('SELECT * FROM world_layout_proposals ORDER BY rowid').all().map(row => ({ ...row, request: parse(row.request) }));
  }

  compile(raw) {
    const request = realizationRequest.parse(raw);
    this.authorize(request.projectId, 'propose');
    const record = currentWorldLayout(this.db, request.layout, this.memory.current().revision);
    const identity = realizationIdentity(record, request.layout), plan = realizationPlan(record, request.layout, this.memory.grant.workspace);
    const existing = this.db.prepare('SELECT 1 FROM production_proposals WHERE id=?').get(identity.proposalId);
    if (!existing) {
      const state = this.unreal.ready();
      if (state.revision !== request.layout.expectedEditorRevision) reject('STALE_REVISION', 'Recompile against the current editor revision');
      const levels = parse(state.levels);
      if (record.layout.locations.some(location => levels[location.levelId])) reject('WORLD_LAYOUT_RECONCILIATION_REQUIRED', 'Initial realization requires unused managed level IDs');
      const actorIds = new Set(Object.values(levels).flatMap(level => level.actors.map(actor => actor.actorId)));
      if (record.layout.locations.some(location => location.geometry.some(actor => actorIds.has(actor.actorId))) || record.layout.connections.some(edge => actorIds.has(edge.from.id) || actorIds.has(edge.to.id))) reject('WORLD_LAYOUT_RECONCILIATION_REQUIRED', 'Initial realization requires unused actor identities');
    }
    return { ...identity, plan, ...this.production.propose({ projectId: request.projectId, ...identity, expectedPlanRevision: null,
      bibleRevision: record.bibleRevision, reason: 'Realization of exact approved canonical layout', plan }) };
  }

  proposeQuality(raw) {
    const request = realizationRequest.parse(raw);
    this.authorize(request.projectId, 'propose');
    const record = currentWorldLayout(this.db, request.layout, this.memory.current().revision), state = this.unreal.ready();
    if (state.revision !== request.layout.expectedEditorRevision) reject('STALE_REVISION', 'Use current realized editor revision');
    const quality = new QualityStore(this.memory, this.unreal, this.production), levels = parse(state.levels);
    return record.layout.locations.map(location => {
      const level = levels[location.levelId];
      if (!level) reject('WORLD_LAYOUT_RECONCILIATION_REQUIRED', 'Realize managed levels before proposing spatial quality');
      const observations = level.actors.map(actor => ({ ...actor, object: actor.assetId ? this.unreal.assetRegistry.read(this.unreal.project.id, actor.assetId, actor.assetVersion).mesh.object : undefined }));
      const profile = spatialProfile(record, location, observations, true);
      const profileId = layoutDerivedId(record, `spatial-bounds-profile:${location.locationId}`), proposalId = layoutDerivedId(record, `spatial-bounds-proposal:${location.locationId}`);
      return { profileId, ...quality.proposeProfile({ projectId: request.projectId, profileId, proposalId, expectedVersion: null, bibleRevision: record.bibleRevision, profile }) };
    });
  }

  connections(raw) {
    const request = connectionEvidenceRequest.parse(raw);
    this.authorize(request.projectId);
    return this.unreal.lockedSync(() => this.unreal.grantFence(() => this.production.snapshot(() => {
      this.authorize(request.projectId); assertEditorIdle();
      const record = currentWorldLayout(this.db, request.layout, this.memory.current().revision), state = this.unreal.ready(), inventory = this.unreal.observe();
      if (!equalInventory(inventory, parse(state.inventory))) reject('EXTERNAL_CHANGE', 'Live inventory changed');
      const runs = new Map();
      for (const runId of request.runIds) {
        const run = readQualityRun(this.db, runId), result = run.result, profile = result && readQualityProfile(this.db, run.request.profileId, run.request.version);
        if (!result?.inspection || run.request.projectId !== request.projectId || result.editorProjectId !== record.unrealProjectId || run.request.bibleRevision !== record.bibleRevision ||
          json(profile.profile.worldLayout) !== json(request.layout) || latestQualityVersion(this.db, profile.profileId) !== profile.version ||
          profile.profile.target.kind !== 'level' || json(qualityScope(profile.profile.target, inventory)) !== json(result.resources)) reject('STALE_QUALITY_RUN', 'Connection evidence requires current scoped spatial inspections');
        verifySpatialProfile(this.db, profile.profile, record.bibleRevision);
        const levelId = profile.profile.target.levelId;
        this.unreal.assetRegistry.verifyBindings(this.unreal.project.id, profile.profile.target.assets);
        if (runs.has(levelId)) reject('INVALID_ARGUMENT', 'Provide one current spatial run per level');
        const level = result.inspection.levels.find(item => item.levelId === levelId);
        if (!level) reject('WORLD_LAYOUT_INTEGRITY', 'Measured level evidence missing');
        runs.set(levelId, { runId, runDigest: run.runDigest, level, resources: result.resources, outcome: result.report.outcome });
      }
      const constraints = record.layout.connections.map(edge => {
        function endpoint(id, expected) {
          const location = record.layout.locations.find(item => item.locationId === id), run = runs.get(location.levelId);
          const actor = run?.level.actors.find(item => item.actorId === expected.id);
          if (!actor) reject('MISSING_SPATIAL_EVIDENCE', 'Both connection markers must have current measurements');
          const actual = worldPosition(location.origin, actor.transform.position);
          return { endpointId: expected.id, levelId: location.levelId, runId: run.runId, runDigest: run.runDigest, engineGuid: actor.engineGuid,
            local: actor.transform.position, world: actual, expected: expected.world, deviation: actual.map((value, axis) => Math.abs(value - expected.world[axis])), resources: run.resources, profileOutcome: run.outcome };
        }
        const from = endpoint(edge.fromLocationId, edge.from), to = endpoint(edge.toLocationId, edge.to);
        const separation = from.world.map((value, axis) => Math.abs(value - to.world[axis]));
        const passed = from.profileOutcome === 'passed' && to.profileOutcome === 'passed' && [...from.deviation, ...to.deviation, ...separation].every(value => value <= record.layout.toleranceCm);
        return { connectionId: edge.connectionId, from, to, separation, outcome: passed ? 'passed' : 'failed' };
      });
      const result = { projectId: request.projectId, layout: request.layout, bibleRevision: record.bibleRevision, editorRevision: state.revision,
        toleranceCm: record.layout.toleranceCm, constraints, outcome: constraints.every(item => item.outcome === 'passed') ? 'passed' : 'failed' };
      this.authorize(request.projectId);
      if (!equalInventory(inventory, this.unreal.observe())) reject('EXTERNAL_CHANGE', 'Live inventory changed during connection evaluation');
      return { ...result, evidenceDigest: digest(result) };
    })));
  }
}
