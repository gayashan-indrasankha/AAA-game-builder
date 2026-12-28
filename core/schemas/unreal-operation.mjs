import { z } from 'zod';
import { UUID } from './identity.mjs';
import { meshReport, importGeometryReport, objectReference, assetVersion } from './asset-registry.mjs';
import { runtimeSpecSchema, runtimeVector } from './runtime-link.mjs';

export const unrealId = z.string().regex(UUID);
export const unrealRevision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const coordinate = z.number().finite().min(-1_000_000).max(1_000_000);
const angle = z.number().finite().min(-179).max(179);
const scale = z.number().finite().min(0.01).max(100);
export const transform = z.strictObject({
  position: z.tuple([coordinate, coordinate, coordinate]),
  rotation: z.tuple([angle, z.number().finite().min(-89).max(89), angle]),
  scale: z.tuple([scale, scale, scale]),
});
export const edit = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('create_level'), levelId: unrealId }),
  z.strictObject({ kind: z.literal('place_cube'), levelId: unrealId, actorId: unrealId, transform }),
  z.strictObject({ kind: z.literal('place_static_mesh'), levelId: unrealId, actorId: unrealId,
    assetId: unrealId, assetVersion, transform }),
  z.strictObject({ kind: z.literal('upgrade_static_mesh'), levelId: unrealId, actorId: unrealId,
    assetId: unrealId, fromAssetVersion: assetVersion, assetVersion: assetVersion.min(2) }),
  z.strictObject({ kind: z.literal('set_transform'), levelId: unrealId, actorId: unrealId, transform }),
  z.strictObject({ kind: z.literal('create_runtime_route'), levelId: unrealId, spec: runtimeSpecSchema }),
]);
export const edits = z.array(edit).min(1).max(8);
export const applyRequest = z.strictObject({
  projectId: unrealId, operationId: unrealId, expectedRevision: unrealRevision, changes: edits,
});
export const rollbackRequest = z.strictObject({
  projectId: unrealId, operationId: unrealId, expectedRevision: unrealRevision, checkpointId: unrealId,
});
export const levelPath = id => '/Game/AAABuilder/L_' + unrealId.parse(id).replaceAll('-', '');
export const levelFile = id => 'Content' + levelPath(id).slice(5) + '.umap';
const actorFields = { actorId: unrealId, engineGuid: z.string().regex(/^[0-9a-f]{32}$/), transform };
const routeGuid = z.string().regex(/^[0-9a-f]{32}$/);
export const runtimeRouteReport = z.strictObject({ spec: runtimeSpecSchema, streams: z.array(z.strictObject({ levelId: unrealId, origin: runtimeVector, kind: z.literal('always_loaded') })).length(2),
  characterGuid: routeGuid, navGuid: routeGuid, playerStartGuid: routeGuid });
const actor = z.union([
  z.strictObject({ ...actorFields, mesh: z.literal('/Engine/BasicShapes/Cube.Cube') }),
  z.strictObject({ ...actorFields, mesh: objectReference, assetId: unrealId, assetVersion: z.number().int().positive(),
    materials: z.array(objectReference).min(1).max(32) }),
]);
export const levelReport = z.strictObject({ levelId: unrealId, package: z.string(),
  actors: z.array(actor).max(1024), totalActors: z.number().int().nonnegative(),
  runtimeRoute: runtimeRouteReport.optional(),
  actorBounds: z.array(z.strictObject({ actorId: unrealId, min: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]),
    max: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]) })).max(1024).optional() });
export const assetReport = z.strictObject({ package: z.string().startsWith('/Game/'), class: z.string() });
export const workerResult = z.strictObject({
  project_id: unrealId, operation_id: unrealId, engine_version: z.string().startsWith('5.9.0-61469031'),
  ok: z.boolean(), error: z.string().nullable(), assets: z.array(assetReport).max(5000),
  levels: z.array(levelReport).max(8),
  meshReports: z.array(meshReport).max(8).optional(),
  importReports: z.array(importGeometryReport).max(1).optional(),
});
