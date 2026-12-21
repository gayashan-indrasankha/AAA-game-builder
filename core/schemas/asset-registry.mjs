import { z } from 'zod';
import { UUID } from './identity.mjs';
import { provenanceSchema } from './game-bible.mjs';

export const registeredAssetId = z.string().regex(UUID);
export const meshPackage = z.string().regex(/^\/Game\/AAAAssets\/[A-Za-z][A-Za-z0-9_]{0,79}$/);
export const packageReference = z.string().regex(/^\/(?:Game|Engine|Script)(?:\/[A-Za-z0-9_]+)+$/).max(512);
export const objectReference = z.string().regex(/^\/(?:Game|Engine)(?:\/[A-Za-z0-9_]+)+\.[A-Za-z0-9_]+$/).max(512);
const vector = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);
export const meshReport = z.strictObject({ package: meshPackage, object: objectReference,
  vertices: z.number().int().positive(), lods: z.number().int().positive(),
  bounds: z.strictObject({ min: vector, max: vector }),
  materials: z.array(objectReference).min(1).max(32),
  dependencies: z.array(z.strictObject({ package: packageReference, class: z.string().min(1).max(100) })).min(1).max(128),
});
export const registerAssetRequest = z.strictObject({ assetId: registeredAssetId, package: meshPackage,
  expectedEditorRevision: z.number().int().nonnegative(), expectedBibleRevision: z.number().int().nonnegative() });

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const fingerprint = z.strictObject({ name: packageReference, mount: z.literal('project'),
  file: z.string().regex(/^(?:[A-Za-z0-9_]+\/)*[A-Za-z0-9_]+\.uasset$/).max(512),
  size: z.number().int().positive(), digest: sha256 });
export const assetBinding = z.strictObject({ assetId: registeredAssetId, version: z.literal(1), recordDigest: sha256,
  provenance: provenanceSchema, dependencies: z.array(z.strictObject({ package: packageReference,
    class: z.enum(['StaticMesh', 'Material', 'EngineScriptModule']), resource: fingerprint.nullable() })).min(1).max(128) });

export function bindingForAsset(record) {
  return assetBinding.parse({ assetId: record.assetId, version: record.version, recordDigest: record.recordDigest,
    provenance: record.canon.provenance, dependencies: record.dependencies });
}
