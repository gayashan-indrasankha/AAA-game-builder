import { digest } from './production-journal.mjs';
import { layoutRequest, layoutReference, approvedLayoutReference, verifyLayout } from '../schemas/world-layout.mjs';
import { productionPlanSchema, topologicalTasks, externalNames, assetExternalNames } from '../schemas/production-plan.mjs';
import { MemoryError } from './game-memory.mjs';

export const worldLayoutSchema = `
  CREATE TABLE IF NOT EXISTS world_layout_proposals (
    id TEXT PRIMARY KEY, request TEXT NOT NULL, digest TEXT NOT NULL, status TEXT NOT NULL,
    created_at TEXT NOT NULL, decided_at TEXT);
  CREATE TABLE IF NOT EXISTS world_layout_versions (
    layout_id TEXT NOT NULL, version INTEGER NOT NULL, record TEXT NOT NULL, digest TEXT NOT NULL,
    proposal_id TEXT NOT NULL UNIQUE, PRIMARY KEY(layout_id,version));`;

const reject = (message, code = 'WORLD_LAYOUT_INTEGRITY') => { throw new MemoryError(code, message); };
const json = JSON.stringify, parse = JSON.parse;
export const hasWorldLayout = db => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE name='world_layout_versions'").get());
export const latestWorldLayout = db => db.prepare('SELECT layout_id,version FROM world_layout_versions ORDER BY version DESC LIMIT 1').get();

export function readWorldLayout(db, layoutId, version) {
  if (!hasWorldLayout(db)) reject('Explicit world layout migration required', 'WORLD_LAYOUT_UPGRADE_REQUIRED');
  const row = db.prepare('SELECT * FROM world_layout_versions WHERE layout_id=? AND version=?').get(layoutId, version);
  if (!row) reject('Approved world layout version unavailable', 'WORLD_LAYOUT_NOT_FOUND');
  const record = parse(row.record), proposal = db.prepare('SELECT * FROM world_layout_proposals WHERE id=?').get(row.proposal_id);
  if (!proposal || proposal.status !== 'approved' || proposal.digest !== digest(parse(proposal.request)) || digest(record) !== row.digest) reject('World layout record or proposal changed');
  const request = layoutRequest.parse(parse(proposal.request));
  const expected = { ...request, version: (request.expectedVersion ?? 0) + 1, proposalDigest: proposal.digest, approvedAt: proposal.decided_at };
  if (json(expected) !== row.record || record.layoutId !== layoutId || record.version !== version) reject('World layout approval identity changed');
  const bible = db.prepare('SELECT bible FROM revisions WHERE revision=?').get(record.bibleRevision);
  if (!bible || db.prepare('SELECT project_id FROM project').get()?.project_id !== record.projectId) reject('World layout canon is unavailable');
  verifyLayout(record.layout, parse(bible.bible));
  return { ...record, layoutDigest: row.digest };
}

export function currentWorldLayout(db, reference, bibleRevision) {
  if (!hasWorldLayout(db)) reject('Explicit world layout migration required', 'WORLD_LAYOUT_UPGRADE_REQUIRED');
  const ref = approvedLayoutReference.parse({ layoutId: reference.layoutId, version: reference.version, layoutDigest: reference.layoutDigest }), latest = latestWorldLayout(db);
  if (latest?.layout_id !== ref.layoutId || latest.version !== ref.version) reject('Use the current approved world layout version', 'STALE_WORLD_LAYOUT');
  const record = readWorldLayout(db, ref.layoutId, ref.version);
  if (record.layoutDigest !== ref.layoutDigest || record.bibleRevision !== bibleRevision || db.prepare('SELECT MAX(revision) AS revision FROM revisions').get().revision !== bibleRevision) reject('Approved world layout or canon changed', 'STALE_WORLD_LAYOUT');
  return record;
}

// IDs derive from the approved content and operation role, never from host state.
export function layoutDerivedId(record, role) {
  const value = digest([record.layoutDigest, role]);
  return `${value.slice(0,8)}-${value.slice(8,12)}-5${value.slice(13,16)}-a${value.slice(17,20)}-${value.slice(20,32)}`;
}
const stable = layoutDerivedId;

export function realizationPlan(record, reference, workspace) {
  const ref = layoutReference.parse(reference), requirements = [], tasks = [];
  const { layout } = record;
  for (const location of layout.locations) {
    const { locationId, levelId } = location, edges = layout.connections.filter(edge => [edge.fromLocationId, edge.toLocationId].includes(locationId));
    const entityIds = [...new Set([locationId, ...location.sceneIds, ...edges.map(edge => edge.connectionId), ...location.geometry.filter(actor => actor.kind === 'registered_mesh').map(actor => actor.asset.assetId)])];
    const requirement = { id: stable(record, `requirement:${locationId}`), description: `Realize canonical location ${locationId}`, bibleEntityIds: entityIds };
    requirements.push(requirement);
    let previous = null;
    const pins = new Map();
    function task(role, kind, changes) {
      const id = stable(record, `${locationId}:${role}`), artifactId = stable(record, `${locationId}:${role}:receipt`);
      const assets = [...pins.values()];
      const executor = (assets.length ? assetExternalNames : externalNames)[kind];
      if (!executor) reject('Unsupported realization operation sequence');
      tasks.push({ id, title: role, description: `Approved layout ${record.layoutId} version ${record.version}`, requirementIds: [requirement.id], dependsOnTaskIds: previous ? [previous] : [],
        executor, requiredCapabilities: [executor], authorizationScopes: ['bible.read', 'evidence.write', 'unreal.read', 'unreal.execute', ...(changes ? ['unreal.write'] : [])],
        bibleInputs: { game: false, worldRules: true, entityIds }, expectedArtifacts: [{ id: artifactId, kind: 'unreal_receipt', description: 'Verified managed-level operation receipt' }],
        acceptanceCriteria: [{ id: stable(record, `${locationId}:${role}:criterion`), description: 'Verified receipt present', check: 'artifact_present', artifactId }],
        maxAttempts: 2, timeoutMs: 180_000, external: { schemaVersion: assets.length ? 2 : 1, unrealProjectId: record.unrealProjectId, workspace,
          expectedEditorRevision: ref.expectedEditorRevision, levelIds: [levelId], ...(assets.length ? { assets } : {}),
          operation: changes ? { kind: 'apply', changes } : { kind: 'inspect' } } });
      previous = id;
    }
    task('Create managed level', 'create_level', [{ kind: 'create_level', levelId }]);
    // Primitive edits precede asset placements because the existing asset-aware
    // executor requires the complete registered dependency closure of the map.
    const primitives = location.geometry.filter(actor => actor.kind === 'cube').map(actor => ({ kind: 'place_cube', levelId, actorId: actor.actorId, transform: actor.transform }));
    for (const edge of edges) {
      const end = edge.fromLocationId === locationId ? edge.from : edge.to;
      primitives.push({ kind: 'place_cube', levelId, actorId: end.id, transform: { position: end.local, rotation: [0, 0, end.heading], scale: [0.2, 0.2, 0.5] } });
    }
    for (let offset = 0; offset < primitives.length; offset += 8) task(`Place markers and geometry ${offset}`, 'place_cube', primitives.slice(offset, offset + 8));
    for (const actor of location.geometry.filter(item => item.kind === 'registered_mesh')) {
      pins.set(`${actor.asset.assetId}:${actor.asset.version}`, actor.asset);
      task(`Place registered asset ${actor.actorId}`, 'place_static_mesh', [{ kind: 'place_static_mesh', levelId, actorId: actor.actorId,
        assetId: actor.asset.assetId, assetVersion: actor.asset.version, transform: actor.transform }]);
    }
    task('Independently reopen managed level', 'inspect', null);
  }
  const ordered = topologicalTasks(tasks);
  let revision = ref.expectedEditorRevision;
  for (const task of ordered) {
    task.external.expectedEditorRevision = revision;
    if (task.external.operation.kind === 'apply') revision++;
  }
  return productionPlanSchema.parse({ schemaVersion: 1, title: 'Canonical world layout realization', worldLayout: ref, requirements, tasks: ordered });
}

export function realizationIdentity(record, reference) {
  const role = `realization:${reference.expectedEditorRevision}`;
  return { planId: stable(record, role), proposalId: stable(record, role + ':proposal') };
}

export function verifyWorldPlan(db, planId, proposalId, document, bibleRevision, workspace) {
  const plan = parse(document);
  if (!plan.worldLayout) return;
  if (!hasWorldLayout(db)) reject('Explicit world layout migration required', 'WORLD_LAYOUT_UPGRADE_REQUIRED');
  const record = currentWorldLayout(db, plan.worldLayout, bibleRevision);
  const identity = realizationIdentity(record, plan.worldLayout);
  if (identity.planId !== planId || identity.proposalId !== proposalId || json(realizationPlan(record, plan.worldLayout, workspace)) !== document) reject('Realization plan differs from the approved deterministic layout');
}

export function spatialActors(record, location) {
  const actors = [...location.geometry];
  for (const edge of record.layout.connections) {
    const endpoint = edge.fromLocationId === location.locationId ? edge.from : edge.toLocationId === location.locationId ? edge.to : null;
    if (endpoint) actors.push({ kind: 'cube', actorId: endpoint.id, transform: { position: endpoint.local, rotation: [0, 0, endpoint.heading], scale: [0.2, 0.2, 0.5] } });
  }
  return actors;
}

export function spatialProfile(record, location, observations, geometryBounds = false) {
  const actors = spatialActors(record, location), criteria = [], pins = new Map();
  function criterion(metric, fields) {
    criteria.push({ id: stable(record, `quality:${location.locationId}:${metric}:${fields.actorId ?? ''}`), description: metric,
      severity: 'error', required: true, validatorVersion: 1, metric, ...fields });
  }
  criterion('level.identity', { units: 'identity', expected: location.levelId });
  criterion('level.actor_count', { units: 'count', expected: actors.length, tolerance: 0 });
  criterion('level.integrity', { units: 'boolean', expected: true });
  for (const actor of actors) {
    const observed = observations.find(item => item.actorId === actor.actorId);
    if (!observed?.engineGuid) reject('A realized actor must have a verified managed GUID', 'WORLD_LAYOUT_RECONCILIATION_REQUIRED');
    const identity = { actorId: actor.actorId };
    criterion('actor.identity', { ...identity, units: 'identity', expected: observed.engineGuid });
    criterion('actor.position', { ...identity, units: 'centimeters', expected: actor.transform.position, tolerance: record.layout.toleranceCm });
    criterion('actor.world_position', { ...identity, units: 'centimeters', origin: location.origin, expected: actor.transform.position.map((value, axis) => value + location.origin[axis]), tolerance: record.layout.toleranceCm });
    criterion('actor.in_extent', { ...identity, units: 'boolean', expected: true, bounds: location.localBounds });
    criterion('actor.rotation', { ...identity, units: 'degrees', expected: actor.transform.rotation, tolerance: 0.1 });
    criterion('actor.scale', { ...identity, units: 'ratio', expected: actor.transform.scale, tolerance: 0.001 });
    if (geometryBounds && location.geometry.some(item => item.actorId === actor.actorId)) criterion('actor.geometry_extent', { ...identity, units: 'centimeters', expected: location.localBounds, tolerance: record.layout.toleranceCm });
    if (actor.kind === 'registered_mesh') {
      pins.set(`${actor.asset.assetId}:${actor.asset.version}`, actor.asset);
      if (!observed.object) reject('Exact registered object identity unavailable');
      criterion('actor.asset', { ...identity, units: 'identity', expected: { assetId: actor.asset.assetId, version: actor.asset.version, object: observed.object } });
    } else criterion('actor.cube', { ...identity, units: 'boolean', expected: true });
  }
  return { schemaVersion: 1, title: 'Canonical spatial quality', worldLayout: { layoutId: record.layoutId, version: record.version, layoutDigest: record.layoutDigest },
    target: { kind: 'level', levelId: location.levelId, assets: [...pins.values()] }, criteria, correction: { maxCorrections: 2, maxAttempts: 2, timeoutMs: 180_000 } };
}

export function verifySpatialProfile(db, profile, bibleRevision) {
  if (!profile.worldLayout) return;
  const record = currentWorldLayout(db, profile.worldLayout, bibleRevision), location = record.layout.locations.find(item => item.levelId === profile.target.levelId);
  if (!location || profile.target.kind !== 'level') reject('Spatial profile must bind an approved location');
  const observations = spatialActors(record, location).map(actor => ({ actorId: actor.actorId,
    engineGuid: profile.criteria.find(item => item.metric === 'actor.identity' && item.actorId === actor.actorId)?.expected,
    object: profile.criteria.find(item => item.metric === 'actor.asset' && item.actorId === actor.actorId)?.expected.object }));
  // Profile parsing normalizes object field order. Compare normalized values.
  if (digest(profile) !== digest(spatialProfile(record, location, observations, profile.criteria.some(item => item.metric === 'actor.geometry_extent')))) reject('Spatial profile differs from canonical layout');
}
