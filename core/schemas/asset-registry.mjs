import { z } from 'zod';
import { UUID } from './identity.mjs';
import { provenanceSchema } from './game-bible.mjs';
import { blenderGeneration } from './blender-asset.mjs';

export const registeredAssetId = z.string().regex(UUID);
export const meshPackage = z.string().regex(/^\/Game\/AAAAssets\/[A-Za-z][A-Za-z0-9_]{0,79}$/);
export const packageReference = z.string().regex(/^\/(?:Game|Engine|Script)(?:\/[A-Za-z0-9_]+)+$/).max(512);
export const objectReference = z.string().regex(/^\/(?:Game|Engine)(?:\/[A-Za-z0-9_]+)+\.[A-Za-z0-9_]+$/).max(512);
const vector = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);
export const meshReport = z.strictObject({ package: meshPackage, object: objectReference,
  vertices: z.number().int().positive(), lods: z.number().int().positive(),
  triangles: z.number().int().positive().optional(),
  bounds: z.strictObject({ min: vector, max: vector }),
  materials: z.array(objectReference).min(1).max(32),
  dependencies: z.array(z.strictObject({ package: packageReference, class: z.string().min(1).max(100) })).min(1).max(128),
});
export const importGeometryReport = meshReport.omit({ dependencies: true }).extend({ triangles: z.number().int().positive() });
export const registerAssetRequest = z.strictObject({ assetId: registeredAssetId, package: meshPackage,
  expectedEditorRevision: z.number().int().nonnegative(), expectedBibleRevision: z.number().int().nonnegative() });

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
export const assetVersion = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
export const assetVersionProposal = registerAssetRequest.extend({ proposalId: registeredAssetId, expectedActiveVersion: assetVersion });
export const assetVersionDecision = z.strictObject({ proposalId: registeredAssetId, proposalDigest: sha256, approve: z.boolean() });
export const assetVersionActivation = z.strictObject({ assetId: registeredAssetId, version: assetVersion.min(2), recordDigest: sha256,
  expectedActiveVersion: assetVersion, expectedBibleRevision: z.number().int().nonnegative(), expectedEditorRevision: z.number().int().nonnegative() });
export const objSourcePath = z.string().regex(/^SourceAssets\/[A-Za-z0-9][A-Za-z0-9 _-]{0,79}\.obj$/);
export const objGeometry = z.strictObject({ vertices: z.number().int().min(4).max(10_000), triangles: z.number().int().min(4).max(20_000),
  bounds: z.strictObject({ min: vector, max: vector }) });
export const objSource = z.strictObject({ path: objSourcePath, size: z.number().int().positive().max(2 * 1024 * 1024), digest: sha256,
  units: z.literal('centimeters'), axes: z.literal('obj-x-minus-y-z'), geometry: objGeometry });
export const importProposal = z.strictObject({ proposalId: registeredAssetId, assetId: registeredAssetId, version: assetVersion,
  expectedActiveVersion: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), expectedEditorRevision: z.number().int().nonnegative(),
  expectedBibleRevision: z.number().int().nonnegative(), source: objSource,
  materialPackage: meshPackage, materialDigest: sha256, blender: blenderGeneration.optional() });
export const importApproval = z.strictObject({ proposalId: registeredAssetId, proposalDigest: sha256, operationId: registeredAssetId });
export const importRejection = z.strictObject({ proposalId: registeredAssetId, proposalDigest: sha256 });
export const importPackage = (id, version) => meshPackage.parse('/Game/AAAAssets/A_' + registeredAssetId.parse(id).replaceAll('-', '') + '_V' + assetVersion.parse(version));
const fingerprint = z.strictObject({ name: packageReference, mount: z.literal('project'),
  file: z.string().regex(/^(?:[A-Za-z0-9_]+\/)*[A-Za-z0-9_]+\.uasset$/).max(512),
  size: z.number().int().positive(), digest: sha256 });
const bindingFields = { assetId: registeredAssetId, recordDigest: sha256,
  provenance: provenanceSchema, dependencies: z.array(z.strictObject({ package: packageReference,
    class: z.enum(['StaticMesh', 'Material', 'EngineScriptModule']), resource: fingerprint.nullable() })).min(1).max(128) };
export const assetBinding = z.union([
  z.strictObject({ assetId: registeredAssetId, version: z.literal(1), recordDigest: sha256, provenance: provenanceSchema, dependencies: bindingFields.dependencies }),
  z.strictObject({ ...bindingFields, version: assetVersion.min(2), object: objectReference }),
]);
export const compareAssetVersions = (a, b) => a.assetId.localeCompare(b.assetId) || a.version - b.version;

export function bindingForAsset(record) {
  return assetBinding.parse({ assetId: record.assetId, version: record.version, recordDigest: record.recordDigest,
    provenance: record.canon.provenance, dependencies: record.dependencies, ...(record.version > 1 ? { object: record.mesh.object } : {}) });
}
