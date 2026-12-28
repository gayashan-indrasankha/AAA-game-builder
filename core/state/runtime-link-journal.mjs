import { MemoryError } from './game-memory.mjs';
import { digest, timestamp, schemaVersion } from './production-journal.mjs';
import { currentWorldLayout } from './world-layout-journal.mjs';
import { runtimeLinkRequest, runtimeSpecSchema } from '../schemas/runtime-link.mjs';
import { worldPosition, within } from '../schemas/world-layout.mjs';
import { levelFile } from '../schemas/unreal-operation.mjs';
import { compareAssetVersions } from '../schemas/asset-registry.mjs';

export const runtimeLinkSchema = `
  CREATE TABLE IF NOT EXISTS runtime_link_proposals (
    id TEXT PRIMARY KEY, request TEXT NOT NULL, candidate TEXT NOT NULL, digest TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, decided_at TEXT);
  CREATE TABLE IF NOT EXISTS runtime_link_versions (
    link_id TEXT NOT NULL, version INTEGER NOT NULL, record TEXT NOT NULL, digest TEXT NOT NULL, proposal_id TEXT UNIQUE NOT NULL,
    PRIMARY KEY(link_id,version));
  CREATE TABLE IF NOT EXISTS runtime_link_runs (
    id TEXT PRIMARY KEY, request TEXT NOT NULL, status TEXT NOT NULL, result TEXT, digest TEXT, started_at TEXT NOT NULL, finished_at TEXT);`;
const json = JSON.stringify, parse = JSON.parse;
const reject = (code, message) => { throw new MemoryError(code, message); };
export const hasRuntimeLinks = db => schemaVersion(db) >= 9 && Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE name='runtime_link_versions'").get());
export const latestRuntimeVersion = (db, linkId) => db.prepare('SELECT MAX(version) AS version FROM runtime_link_versions WHERE link_id=?').get(linkId).version ?? null;

export function readRuntimeLink(db, linkId, version) {
  if (!hasRuntimeLinks(db)) reject('RUNTIME_LINK_UPGRADE_REQUIRED', 'Explicit runtime link migration required');
  const row = db.prepare('SELECT * FROM runtime_link_versions WHERE link_id=? AND version=?').get(linkId, version);
  if (!row) reject('RUNTIME_LINK_NOT_FOUND', 'Approved runtime link version unavailable');
  const record = parse(row.record), proposal = db.prepare('SELECT * FROM runtime_link_proposals WHERE id=?').get(row.proposal_id);
  if (!proposal || proposal.status !== 'approved' || proposal.digest !== digest({ request: parse(proposal.request), candidate: parse(proposal.candidate) }) || digest(record) !== row.digest ||
    record.request.linkId !== linkId || record.version !== version || record.request.proposalId !== proposal.id || record.proposalDigest !== proposal.digest ||
    record.approvedAt !== proposal.decided_at || json(record.request) !== proposal.request || json({ spec: record.spec, assets: record.assets }) !== proposal.candidate || (record.request.expectedVersion ?? 0) + 1 !== version) reject('RUNTIME_LINK_INTEGRITY', 'Runtime link approval evidence changed');
  runtimeLinkRequest.parse(record.request); runtimeSpecSchema.parse(record.spec);
  return { ...record, linkDigest: row.digest };
}

export function currentRuntimeLink(db, reference, bibleRevision) {
  const record = readRuntimeLink(db, reference.linkId, reference.version);
  if (record.linkDigest !== reference.linkDigest || latestRuntimeVersion(db, reference.linkId) !== reference.version || record.request.bibleRevision !== bibleRevision) reject('STALE_RUNTIME_LINK', 'Use the current approved runtime link and canon');
  currentWorldLayout(db, record.request.layout, bibleRevision);
  return record;
}

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function withinTolerance(a, b, tolerance) { return a.every((value, index) => Math.abs(value - b[index]) <= tolerance); }

export function resolveRuntimeSpec(request, layoutRecord, managed, registry) {
  const layout = layoutRecord.layout, connection = layout.connections.find(item => item.connectionId === request.connectionId);
  if (!connection) reject('INVALID_RUNTIME_LINK', 'Canonical connection missing');
  const [source, destination] = [connection.fromLocationId, connection.toLocationId].map(id => layout.locations.find(item => item.locationId === id));
  if (request.routeId === source.levelId || request.routeId === destination.levelId || layout.locations.some(location => location.levelId === request.routeId)) reject('INVALID_RUNTIME_LINK', 'Runtime map must have a distinct identity');
  const expectedActors = [], pins = new Map();
  function endpoint(location, marker, spawnLocal, floorActorId) {
    const level = managed[location.levelId];
    if (!level || level.runtimeRoute) reject('RUNTIME_LINK_NOT_REALIZED', 'Canonical location requires an actual managed map');
    const intended = location.geometry.map(item => item.actorId).concat(layout.connections.flatMap(edge => [edge.fromLocationId === location.locationId ? edge.from.id : null, edge.toLocationId === location.locationId ? edge.to.id : null]).filter(Boolean));
    if (level.actors.length !== intended.length || level.actors.some(actor => !intended.includes(actor.actorId))) reject('RUNTIME_LINK_INTEGRITY', 'Map managed actor set differs from approved layout');
    const markerActor = level.actors.find(actor => actor.actorId === marker.id);
    if (!markerActor?.engineGuid || markerActor.mesh !== '/Engine/BasicShapes/Cube.Cube' || !withinTolerance(markerActor.transform.position, marker.local, 1)) reject('RUNTIME_LINK_INTEGRITY', 'Canonical marker differs from realized identity or position');
    if (!location.geometry.some(actor => actor.actorId === floorActorId) || !within(spawnLocal, location.localBounds)) reject('INVALID_RUNTIME_LINK', 'Spawn and floor must bind approved location geometry');
    for (const actor of level.actors) {
      const intent = location.geometry.find(item => item.actorId === actor.actorId);
      if (!actor.engineGuid || (intent?.kind === 'registered_mesh' ? actor.assetId !== intent.asset.assetId || actor.assetVersion !== intent.asset.version : actor.assetId || actor.mesh !== '/Engine/BasicShapes/Cube.Cube')) reject('RUNTIME_LINK_INTEGRITY', 'Managed actor version or class differs');
      if (intent?.kind === 'registered_mesh') {
        pins.set(`${intent.asset.assetId}:${intent.asset.version}`, intent.asset);
        const record = registry.read(registry.unreal.project.id, actor.assetId, actor.assetVersion);
        if (actor.mesh !== record.mesh.object || json(actor.materials) !== json(record.mesh.materials)) reject('ASSET_INTEGRITY', 'Runtime mesh reference differs from registered version');
      }
      expectedActors.push({ actorId: actor.actorId, levelId: location.levelId, engineGuid: actor.engineGuid, mesh: actor.mesh,
        ...(actor.assetId ? { assetId: actor.assetId, assetVersion: actor.assetVersion, materials: actor.materials } : {}) });
    }
    return { levelId: location.levelId, locationId: location.locationId, origin: location.origin, endpointId: marker.id,
      endpointWorld: marker.world, endpointGuid: markerActor.engineGuid, spawn: worldPosition(location.origin, spawnLocal), floorActorId };
  }
  const a = endpoint(source, connection.from, request.sourceSpawnLocal, request.sourceFloorActorId), b = endpoint(destination, connection.to, request.destinationSpawnLocal, request.destinationFloorActorId);
  if (!within(request.playerStartLocal, source.localBounds)) reject('INVALID_RUNTIME_LINK', 'PlayerStart outside source bounds');
  const playerStart = worldPosition(source.origin, request.playerStartLocal), length = distance(a.spawn, b.spawn);
  if (length < 300 || length > 10_000 || [a.spawn, b.spawn, playerStart].some(point => Math.abs(point[2] - request.surfaceZ - 100) > 1)) reject('INVALID_RUNTIME_LINK', 'Initial profile requires a bounded horizontal corridor and 100 cm spawn height');
  const dx = b.spawn[0] - a.spawn[0], dy = b.spawn[1] - a.spawn[1];
  const projection = point => ((point[0] - a.spawn[0]) * dx + (point[1] - a.spawn[1]) * dy) / length ** 2;
  const offset = point => Math.abs((point[0] - a.spawn[0]) * dy - (point[1] - a.spawn[1]) * dx) / length;
  if ([a.endpointWorld, b.endpointWorld].some(point => projection(point) <= 0.1 || projection(point) >= 0.9 || offset(point) > 1) || offset(playerStart) < 120 || distance(playerStart, a.spawn) < 150) reject('INVALID_RUNTIME_LINK', 'Straight route must cross the canonical endpoint and separate the preview player start');
  const extents = [source, destination].map(location => ({ min: worldPosition(location.origin, location.localBounds.min), max: worldPosition(location.origin, location.localBounds.max) }));
  const navBounds = { min: [0,1,2].map(axis => Math.min(...extents.map(item => item.min[axis]))), max: [0,1,2].map(axis => Math.max(...extents.map(item => item.max[axis]))) };
  if (navBounds.max.some((value, axis) => value - navBounds.min[axis] < 200 || value - navBounds.min[axis] > 20_000)) reject('INVALID_RUNTIME_LINK', 'Navigation bounds exceed the initial supported dimensions');
  const assets = [...pins.values()].sort(compareAssetVersions);
  registry.verifyBindings(registry.unreal.project.id, assets);
  const spec = runtimeSpecSchema.parse({ schemaVersion: 1, routeId: request.routeId, source: a, destination: b, direction: connection.traversal,
    surfaceZ: request.surfaceZ, playerStart, criteria: request.criteria, navBounds, expectedActors: expectedActors.sort((x, y) => x.actorId.localeCompare(y.actorId)) });
  return { spec, assets };
}

export function verifyRuntimeTask(db, task, bibleRevision, workspace, unreal = null) {
  if (task.external?.schemaVersion !== 4) return null;
  const contract = task.external, record = currentRuntimeLink(db, contract.runtimeLink, bibleRevision);
  const { spec, request, assets } = record;
  if (contract.unrealProjectId !== request.unrealProjectId || contract.workspace !== workspace || json(contract.assets) !== json(assets)) reject('RUNTIME_LINK_INTEGRITY', 'Runtime task differs from approved project or pins');
  const create = contract.operation.kind === 'apply';
  const expected = create ? [spec.routeId] : [spec.routeId, spec.source.levelId, spec.destination.levelId];
  if (json([...contract.levelIds].sort()) !== json(expected.sort())) reject('RUNTIME_LINK_INTEGRITY', 'Runtime task scope differs');
  if (create && (contract.operation.changes.length !== 1 || json(contract.operation.changes[0]) !== json({ kind: 'create_runtime_route', levelId: spec.routeId, spec }))) reject('RUNTIME_LINK_INTEGRITY', 'Runtime route assembly differs from approval');
  if (unreal) {
    const layout = currentWorldLayout(db, request.layout, bibleRevision), state = unreal.state();
    const resolved = resolveRuntimeSpec(request, layout, parse(state.levels), unreal.assetRegistry);
    if (json(resolved.spec) !== json(spec) || json(resolved.assets) !== json(assets)) reject('RUNTIME_LINK_INTEGRITY', 'Runtime target identities or asset versions changed');
  }
  return record;
}

export function beginRuntimeRun(db, request) {
  db.prepare("INSERT INTO runtime_link_runs (id,request,status,started_at) VALUES (?,?,'running',?)").run(request.runId, json(request), timestamp());
}
export function finishRuntimeRun(db, request, result) {
  const runDigest = digest({ request, result });
  if (db.prepare("UPDATE runtime_link_runs SET status='completed',result=?,digest=?,finished_at=? WHERE id=? AND status='running' AND request=?")
    .run(json(result), runDigest, timestamp(), request.runId, json(request)).changes !== 1) reject('RUNTIME_RUN_FENCED', 'Runtime attempt lost journal ownership');
  return { runId: request.runId, runDigest, result };
}
export function readRuntimeRun(db, id) {
  const row = db.prepare('SELECT * FROM runtime_link_runs WHERE id=?').get(id);
  if (!row) reject('RUNTIME_RUN_NOT_FOUND', 'Runtime run not found');
  const request = parse(row.request), result = row.result && parse(row.result);
  if (request.runId !== id || (row.status === 'completed') !== Boolean(result) || (result && digest({ request, result }) !== row.digest)) reject('RUNTIME_RUN_INTEGRITY', 'Runtime evidence fingerprint changed');
  return { runId: id, request, status: row.status, result, runDigest: row.digest, startedAt: row.started_at, finishedAt: row.finished_at };
}
export const runtimeRunRequest = binding => ({ runId: binding.operationId, projectId: binding.memoryProjectId, bibleRevision: binding.bibleRevision,
  editorRevision: binding.external.expectedEditorRevision, link: binding.external.runtimeLink, production: { planId: binding.planId, planRevision: binding.planRevision, jobId: binding.jobId, attemptId: binding.attemptId, taskDigest: binding.taskDigest } });
export function runtimeResourceScope(spec, inventory, pins) {
  const files = [levelFile(spec.routeId), levelFile(spec.source.levelId), levelFile(spec.destination.levelId), ...pins.flatMap(pin => pin.dependencies.filter(dep => dep.resource).map(dep => 'Content/' + dep.resource.file))];
  const resources = [...new Set(files)].sort().map(name => ({ name, digest: inventory[name] }));
  if (resources.some(item => typeof item.digest !== 'string')) reject('RUNTIME_LINK_INTEGRITY', 'Runtime resource inventory incomplete');
  return resources;
}
