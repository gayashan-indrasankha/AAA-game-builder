import { z } from 'zod';
import { stableId } from './game-bible.mjs';
import { assetBinding, objectReference } from './asset-registry.mjs';
import { unrealRevision, transform } from './unreal-operation.mjs';
import { approvedLayoutReference } from './world-layout.mjs';

export const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const revision = unrealRevision;
const positive = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const vector = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);
const tolerance = z.number().finite().min(0).max(1_000_000);
const description = z.string().trim().min(1).max(2000);
const base = { id: stableId, description, severity: z.enum(['critical', 'error', 'warning', 'info']), required: z.boolean(), validatorVersion: z.literal(1) };

export const qualityCriterion = z.discriminatedUnion('metric', [
  z.strictObject({ ...base, metric: z.literal('mesh.bounds'), units: z.literal('centimeters'), expected: z.strictObject({ min: vector, max: vector }), tolerance }),
  ...['mesh.vertices', 'mesh.triangles', 'mesh.lods', 'level.actor_count'].map(metric => z.strictObject({ ...base, metric: z.literal(metric), units: z.literal('count'), expected: z.number().int().nonnegative(), tolerance: z.number().int().nonnegative() })),
  z.strictObject({ ...base, metric: z.literal('mesh.object'), units: z.literal('identity'), expected: objectReference }),
  z.strictObject({ ...base, metric: z.literal('mesh.materials'), units: z.literal('identity'), expected: z.array(objectReference).min(1).max(32) }),
  z.strictObject({ ...base, metric: z.literal('asset.integrity'), units: z.literal('boolean'), expected: z.literal(true) }),
  z.strictObject({ ...base, metric: z.literal('level.integrity'), units: z.literal('boolean'), expected: z.literal(true) }),
  z.strictObject({ ...base, metric: z.literal('actor.position'), actorId: stableId, units: z.literal('centimeters'), expected: transform.shape.position, tolerance }),
  z.strictObject({ ...base, metric: z.literal('actor.world_position'), actorId: stableId, units: z.literal('centimeters'), origin: transform.shape.position, expected: transform.shape.position, tolerance }),
  z.strictObject({ ...base, metric: z.literal('actor.in_extent'), actorId: stableId, units: z.literal('boolean'), expected: z.literal(true), bounds: z.strictObject({ min: transform.shape.position, max: transform.shape.position }) }),
  z.strictObject({ ...base, metric: z.literal('actor.geometry_extent'), actorId: stableId, units: z.literal('centimeters'), expected: z.strictObject({ min: transform.shape.position, max: transform.shape.position }), tolerance }),
  z.strictObject({ ...base, metric: z.literal('level.identity'), units: z.literal('identity'), expected: stableId }),
  z.strictObject({ ...base, metric: z.literal('actor.cube'), actorId: stableId, units: z.literal('boolean'), expected: z.literal(true) }),
  z.strictObject({ ...base, metric: z.literal('actor.rotation'), actorId: stableId, units: z.literal('degrees'), expected: transform.shape.rotation, tolerance }),
  z.strictObject({ ...base, metric: z.literal('actor.scale'), actorId: stableId, units: z.literal('ratio'), expected: transform.shape.scale, tolerance }),
  z.strictObject({ ...base, metric: z.literal('actor.identity'), actorId: stableId, units: z.literal('identity'), expected: z.string().regex(/^[0-9a-f]{32}$/) }),
  z.strictObject({ ...base, metric: z.literal('actor.asset'), actorId: stableId, units: z.literal('identity'), expected: z.strictObject({ assetId: stableId, version: positive, object: objectReference }) }),
  z.strictObject({ ...base, metric: z.literal('unsupported'), domain: z.enum(['environment', 'geometry', 'materials', 'textures', 'collision', 'skeleton', 'animation', 'facial', 'voice', 'audio', 'cinematic', 'story', 'gameplay', 'performance']), requirement: description }),
  z.strictObject({ ...base, metric: z.literal('human_review'), rubric: description }),
]);

export const qualityProfile = z.strictObject({ schemaVersion: z.literal(1), title: z.string().trim().min(1).max(200),
  worldLayout: approvedLayoutReference.optional(),
  target: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('asset'), asset: assetBinding }),
    z.strictObject({ kind: z.literal('level'), levelId: stableId, assets: z.array(assetBinding).max(128) }),
  ]), criteria: z.array(qualityCriterion).min(1).max(128),
  correction: z.strictObject({ maxCorrections: z.number().int().min(0).max(5), maxAttempts: z.number().int().min(1).max(5), timeoutMs: z.number().int().min(100).max(420_000) }),
}).superRefine((profile, context) => {
  const { target, criteria } = profile;
  const unique = values => new Set(values).size === values.length;
  if (!criteria.some(item => item.required)) context.addIssue({ code: 'custom', message: 'Define at least one required quality acceptance criterion' });
  if (!unique(criteria.map(item => item.id))) context.addIssue({ code: 'custom', message: 'Quality criterion IDs must be distinct' });
  if (target.kind === 'level' && !unique(target.assets.map(asset => asset.assetId + ':' + asset.version))) context.addIssue({ code: 'custom', message: 'Asset version scope must be distinct' });
  const measurementKeys = criteria.filter(item => !['unsupported', 'human_review'].includes(item.metric)).map(item => item.metric + ':' + (item.actorId ?? ''));
  if (!unique(measurementKeys)) context.addIssue({ code: 'custom', message: 'Conflicting duplicate measurement criteria are unsupported' });
  for (const criterion of criteria) {
    const metric = criterion.metric;
    if (['actor.world_position', 'actor.in_extent', 'actor.geometry_extent', 'level.identity', 'actor.cube'].includes(metric) && (!profile.worldLayout || target.kind !== 'level')) context.addIssue({ code: 'custom', message: 'Spatial criteria require an approved layout target' });
    if ((target.kind === 'asset' && /^(actor|level)\./.test(metric)) || (target.kind === 'level' && /^(mesh|asset)\./.test(metric))) context.addIssue({ code: 'custom', message: 'Measurement must match its target type' });
    if (metric === 'mesh.bounds' && criterion.expected.min.some((value, axis) => value > criterion.expected.max[axis])) context.addIssue({ code: 'custom', message: 'Bounds minimum exceeds maximum' });
  }
});
export const profileRequest = z.strictObject({ projectId: stableId, proposalId: stableId, profileId: stableId, expectedVersion: positive.nullable(), bibleRevision: revision, profile: qualityProfile });
export const profileDecision = z.strictObject({ proposalId: stableId, proposalDigest: sha256, approve: z.boolean() });
export const qualityRunRequest = z.strictObject({ projectId: stableId, runId: stableId, profileId: stableId, version: positive,
  bibleRevision: revision, editorRevision: revision, timeoutMs: z.number().int().min(100).max(180_000), correctionId: stableId.optional() });
export const qualityCorrectionRequest = z.strictObject({ projectId: stableId, correctionId: stableId, runId: stableId, runDigest: sha256, actorId: stableId });
export const qualityOutcome = z.enum(['passed', 'failed', 'blocked', 'not-run', 'human-review-required']);
