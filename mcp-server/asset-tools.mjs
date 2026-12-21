import { z } from 'zod';
import { registeredAssetId } from '../core/schemas/asset-registry.mjs';
import { toolResult } from './tool-result.mjs';

export function registerAssetTools(server, registry) {
  server.registerTool('unreal_assets', { description: 'List Bible asset identities and verified local registration status.',
    inputSchema: z.strictObject({ projectId: registeredAssetId }), annotations: { readOnlyHint: true } },
  ({ projectId }) => toolResult(() => registry.list(projectId)));
  server.registerTool('unreal_asset_read', { description: 'Read and revalidate an owner-registered static mesh version and dependency fingerprints.',
    inputSchema: z.strictObject({ projectId: registeredAssetId, assetId: registeredAssetId, version: z.number().int().positive() }),
    annotations: { readOnlyHint: true } },
  ({ projectId, assetId, version }) => toolResult(() => registry.read(projectId, assetId, version)));
}
