import { z } from 'zod';
import { stableId } from './game-bible.mjs';
import { transform, unrealRevision } from './unreal-operation.mjs';
import { assetBinding } from './asset-registry.mjs';

const coordinate = z.number().finite().min(-1_000_000).max(1_000_000);
const vector = z.tuple([coordinate, coordinate, coordinate]);
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const endpoint = z.strictObject({ id: stableId, local: vector, world: vector,
  heading: z.number().finite().min(-179).max(179) });
const geometry = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('cube'), actorId: stableId, transform }),
  z.strictObject({ kind: z.literal('registered_mesh'), actorId: stableId, transform, asset: assetBinding }),
]);
export const layoutSchema = z.strictObject({ schemaVersion: z.literal(1),
  frame: z.literal('unreal-x-forward-y-right-z-up-centimeters'),
  translationOnly: z.literal(true), toleranceCm: z.literal(1),
  locations: z.array(z.strictObject({ locationId: stableId, levelId: stableId, origin: vector,
    localBounds: z.strictObject({ min: vector, max: vector }), sceneIds: z.array(stableId).max(64),
    geometry: z.array(geometry).max(16) })).min(1).max(8),
  connections: z.array(z.strictObject({ connectionId: stableId, fromLocationId: stableId, toLocationId: stableId,
    from: endpoint, to: endpoint, traversal: z.enum(['forward', 'bidirectional']) })).max(32),
  requiredRoutes: z.array(z.strictObject({ fromLocationId: stableId, toLocationId: stableId })).max(32),
});
export const layoutRequest = z.strictObject({ projectId: stableId, unrealProjectId: stableId, worldId: stableId,
  layoutId: stableId, proposalId: stableId, expectedVersion: version.nullable(), bibleRevision: unrealRevision,
  layout: layoutSchema, reason: z.string().trim().min(1).max(2000) });
export const layoutDecision = z.strictObject({ proposalId: stableId, proposalDigest: sha, approve: z.boolean() });
export const approvedLayoutReference = z.strictObject({ layoutId: stableId, version, layoutDigest: sha });
export const layoutReference = approvedLayoutReference.extend({ expectedEditorRevision: unrealRevision });
export const realizationRequest = z.strictObject({ projectId: stableId, layout: layoutReference });
export const connectionEvidenceRequest = z.strictObject({ projectId: stableId, layout: approvedLayoutReference,
  runIds: z.array(stableId).min(1).max(8) });

export const worldPosition = (origin, local) => local.map((value, axis) => value + origin[axis]);
export const within = (value, bounds) => value.every((item, axis) => item >= bounds.min[axis] && item <= bounds.max[axis]);
const inRange = value => value.every(item => Math.abs(item) <= 1_000_000);
const near = (a, b, tolerance) => a.every((value, axis) => Math.abs(value - b[axis]) <= tolerance);

export function verifyLayout(layout, bible) {
  const fail = message => { throw new Error(message); };
  const unique = (values, message) => { if (new Set(values).size !== values.length) fail(message); };
  const exact = (values, expected, message) => {
    unique(values, message);
    if (values.length !== expected.length || values.some(value => !expected.includes(value))) fail(message);
  };
  if (bible.world.units.toLowerCase() !== 'centimeters') fail('Canonical world must declare centimeters');
  if (!['engine', 'unreal', 'unreal-x-forward-y-right-z-up-centimeters'].includes(bible.world.coordinateSystem.toLowerCase())) fail('Canonical world coordinate declaration is incompatible with the Unreal translation-only frame');
  exact(layout.locations.map(item => item.locationId), bible.world.locations.map(item => item.id), 'Layout must bind each canonical location exactly once');
  exact(layout.connections.map(item => item.connectionId), bible.world.connections.map(item => item.id), 'Layout must bind each canonical connection exactly once');
  unique(layout.locations.map(item => item.levelId), 'Managed level bindings must be unique');
  unique([...layout.locations.flatMap(item => item.geometry.map(actor => actor.actorId)),
    ...layout.connections.flatMap(item => [item.from.id, item.to.id])], 'Geometry and endpoint actor identities must be unique');
  const locations = new Map(layout.locations.map(item => [item.locationId, item]));
  const canonAssets = new Set(bible.assets.map(item => item.id));
  const adjacency = new Map(layout.locations.map(item => [item.locationId, []]));
  for (const item of layout.locations) {
    exact(item.sceneIds, bible.scenes.filter(scene => scene.locationId === item.locationId).map(scene => scene.id), 'Scene references must match canonical location');
    if (item.localBounds.min.some((value, axis) => value >= item.localBounds.max[axis]) ||
      !inRange(worldPosition(item.origin, item.localBounds.min)) || !inRange(worldPosition(item.origin, item.localBounds.max))) fail('Invalid spatial extent');
    for (const actor of item.geometry) {
      if (!within(actor.transform.position, item.localBounds)) fail('Geometry origin is outside approved extent');
      if (actor.kind === 'registered_mesh' && !canonAssets.has(actor.asset.assetId)) fail('Unknown canonical asset');
    }
    const endpoints = layout.connections.filter(edge => [edge.fromLocationId, edge.toLocationId].includes(item.locationId)).length;
    if (8 * item.geometry.length + 7 * endpoints + 3 > 128) fail('Location exceeds the supported spatial quality measurement budget');
  }
  for (const edge of layout.connections) {
    const canon = bible.world.connections.find(item => item.id === edge.connectionId);
    if (canon.fromLocationId !== edge.fromLocationId || canon.toLocationId !== edge.toLocationId) fail('Connection endpoints must match canonical topology');
    for (const [end, id] of [[edge.from, edge.fromLocationId], [edge.to, edge.toLocationId]]) {
      const location = locations.get(id);
      if (!location || !within(end.local, location.localBounds) || !near(worldPosition(location.origin, end.local), end.world, 0)) fail('Endpoint local/world coordinates disagree');
    }
    if (!near(edge.from.world, edge.to.world, layout.toleranceCm)) fail('Connection endpoints do not align');
    adjacency.get(edge.fromLocationId).push(edge.toLocationId);
    if (edge.traversal === 'bidirectional') adjacency.get(edge.toLocationId).push(edge.fromLocationId);
  }
  for (const route of layout.requiredRoutes) {
    if (!locations.has(route.fromLocationId) || !locations.has(route.toLocationId) || route.fromLocationId === route.toLocationId) fail('Unknown or degenerate required route');
    const visited = new Set([route.fromLocationId]), pending = [...visited];
    for (let index = 0; index < pending.length; index++) for (const next of adjacency.get(pending[index])) {
      if (!visited.has(next)) { visited.add(next); pending.push(next); }
    }
    if (!visited.has(route.toLocationId)) fail('Required route is disconnected');
  }
}
