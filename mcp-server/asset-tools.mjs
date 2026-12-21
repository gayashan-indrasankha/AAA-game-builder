import { z } from 'zod';
import { registeredAssetId, assetVersion, assetVersionProposal } from '../core/schemas/asset-registry.mjs';
import { toolResult } from './tool-result.mjs';

export function registerAssetTools(server, registry) {
  server.registerTool('unreal_assets', { description: 'List Bible asset identities and verified local registration status.',
    inputSchema: z.strictObject({ projectId: registeredAssetId }), annotations: { readOnlyHint: true } },
  ({ projectId }) => toolResult(() => registry.list(projectId)));
  server.registerTool('unreal_asset_read', { description: 'Read and revalidate an owner-registered static mesh version and dependency fingerprints.',
    inputSchema: z.strictObject({ projectId: registeredAssetId, assetId: registeredAssetId, version: assetVersion }),
    annotations: { readOnlyHint: true } },
  ({ projectId, assetId, version }) => toolResult(() => registry.read(projectId, assetId, version)));
  if (registry.unreal.project.schemaVersion >= 4) {
    server.registerTool('unreal_asset_history', { description: 'Read immutable asset version and activation history, including unverified historical records.',
      inputSchema: z.strictObject({ projectId: registeredAssetId, assetId: registeredAssetId }), annotations: { readOnlyHint: true } },
    ({ projectId, assetId }) => toolResult(() => registry.history(projectId, assetId)));
    server.registerTool('unreal_asset_version_proposals', { description: 'Read exact staged asset version proposals for local owner review.',
      inputSchema: z.strictObject({ projectId: registeredAssetId }), annotations: { readOnlyHint: true } },
    ({ projectId }) => toolResult(() => registry.proposals(projectId)));
    server.registerTool('unreal_asset_version_propose', { description: 'Prepare a version proposal from a distinct existing trusted static mesh package. Local owner approval and activation are separate.',
      inputSchema: assetVersionProposal.extend({ projectId: registeredAssetId }), annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true } },
    ({ projectId, ...request }) => toolResult(() => {
      registry.authorize(projectId, 'read');
      return registry.proposeVersion(request);
    }));
  }
}
