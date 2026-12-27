import { z } from 'zod';
import { registeredAssetId, assetVersion, assetVersionProposal, importProposal, objSourcePath, meshPackage } from '../core/schemas/asset-registry.mjs';
import { AssetImporter } from '../core/state/asset-import.mjs';
import { toolResult } from './tool-result.mjs';
import { blenderGeneration, blenderSpec } from '../core/schemas/blender-asset.mjs';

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
  if (registry.unreal.project.schemaVersion >= 5) {
    const importer = new AssetImporter(registry);
    server.registerTool('unreal_asset_source_inspect', { description: 'Inspect a confined geometry-only OBJ and the selected existing local material fingerprint.',
      inputSchema: z.strictObject({ projectId: registeredAssetId, sourcePath: objSourcePath, materialPackage: meshPackage }), annotations: { readOnlyHint: true } },
    ({ projectId, sourcePath, materialPackage }) => toolResult(() => importer.inspectSource(projectId, sourcePath, materialPackage)));
    server.registerTool('unreal_asset_import_propose', { description: 'Stage and independently reopen one constrained local OBJ candidate for digest-bound owner review. Live packages are unchanged during proposal.',
      inputSchema: importProposal.omit({ blender: true }).extend({ projectId: registeredAssetId }), annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true } },
    ({ projectId, ...request }, extra) => toolResult(() => {
      registry.authorize(projectId, 'read');
      return importer.propose(request, { signal: extra?.signal });
    }));
    if (registry.unreal.project.schemaVersion >= 6 && registry.unreal.project.blender) {
      server.registerTool('blender_asset_spec_inspect', { description: 'Prepare the exact original integer-centimeter tetrahedron contract and approved material pin without invoking Blender.',
        inputSchema: z.strictObject({ projectId: registeredAssetId, proposalId: registeredAssetId, spec: blenderSpec, materialPackage: meshPackage }), annotations: { readOnlyHint: true } },
      ({ projectId, proposalId, spec, materialPackage }) => toolResult(() => importer.inspectBlenderSpec(projectId, proposalId, spec, materialPackage)));
      server.registerTool('blender_asset_import_propose', { description: 'Run the granted fixed Blender worker, verify editable source and exported geometry, then stage and independently reopen an Unreal candidate for exact local owner review.',
        inputSchema: importProposal.extend({ projectId: registeredAssetId, blender: blenderGeneration }), annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true } },
      ({ projectId, ...request }, extra) => toolResult(() => {
        registry.authorize(projectId, 'read');
        return importer.propose(request, { signal: extra?.signal });
      }));
    }
  }
}
