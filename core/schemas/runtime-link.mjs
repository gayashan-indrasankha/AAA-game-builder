import { z } from 'zod';
import { stableId } from './game-bible.mjs';

const sha = z.string().regex(/^[a-f0-9]{64}$/);
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const coordinate = z.number().finite().min(-1_000_000).max(1_000_000);
export const runtimeVector = z.tuple([coordinate, coordinate, coordinate]);
export const runtimeCriteria = z.strictObject({ arrivalToleranceCm: z.literal(40), verticalToleranceCm: z.literal(15),
  headingToleranceDeg: z.literal(25), agentRadiusCm: z.literal(34), agentHalfHeightCm: z.literal(88),
  maxWalkSpeedCmS: z.literal(300), maxLegSeconds: z.literal(25), minimumUpNormal: z.literal(0.95) });
const endpoint = z.strictObject({ levelId: stableId, locationId: stableId, origin: runtimeVector, endpointId: stableId,
  endpointWorld: runtimeVector, endpointGuid: z.string().regex(/^[a-f0-9]{32}$/), spawn: runtimeVector, floorActorId: stableId });
const actor = z.strictObject({ actorId: stableId, levelId: stableId, engineGuid: z.string().regex(/^[a-f0-9]{32}$/),
  mesh: z.string().min(1).max(512), assetId: stableId.optional(), assetVersion: version.optional(), materials: z.array(z.string().max(512)).max(32).optional() });
export const runtimeSpecSchema = z.strictObject({ schemaVersion: z.literal(1), routeId: stableId, source: endpoint, destination: endpoint,
  direction: z.enum(['forward', 'bidirectional']), surfaceZ: coordinate, playerStart: runtimeVector,
  criteria: runtimeCriteria, navBounds: z.strictObject({ min: runtimeVector, max: runtimeVector }), expectedActors: z.array(actor).min(4).max(64) });
export const runtimeLinkReference = z.strictObject({ linkId: stableId, version, linkDigest: sha });
export const runtimeLinkRequest = z.strictObject({ projectId: stableId, unrealProjectId: stableId, linkId: stableId, proposalId: stableId, expectedVersion: version.nullable(),
  bibleRevision: revision, layout: z.strictObject({ layoutId: stableId, version, layoutDigest: sha }), connectionId: stableId, routeId: stableId,
  editorRevision: revision, sourceFloorActorId: stableId, destinationFloorActorId: stableId, sourceSpawnLocal: runtimeVector,
  destinationSpawnLocal: runtimeVector, playerStartLocal: runtimeVector, surfaceZ: coordinate, criteria: runtimeCriteria,
  reason: z.string().trim().min(1).max(2000) });
export const runtimeLinkDecision = z.strictObject({ proposalId: stableId, proposalDigest: sha, approve: z.boolean() });
export const runtimeCompileRequest = z.strictObject({ projectId: stableId, link: runtimeLinkReference, editorRevision: revision, requestId: stableId.optional() });
