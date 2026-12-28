import { externalNames, assetExternalNames, blenderExternalName, runtimeExternalNames } from '../schemas/production-plan.mjs';

export function withUnrealExecutors(base, unreal) {
  const registry = new Map(base);
  if (!unreal || unreal.project.schemaVersion < 2) return registry;
  const names = [...Object.values(externalNames), ...(unreal.project.schemaVersion >= 3 && unreal.assetRegistry ? Object.values(assetExternalNames) : [])];
  for (const name of names) {
    if (name === assetExternalNames.upgrade_static_mesh && unreal.project.schemaVersion < 4) continue;
    const readOnly = [externalNames.inspect, assetExternalNames.inspect, assetExternalNames.inspect_assets].includes(name);
    registry.set(name, { external: true, capabilities: [name],
      scopes: ['bible.read', 'evidence.write', 'unreal.read', 'unreal.execute',
        ...(readOnly ? [] : ['unreal.write'])],
      artifactKinds: ['unreal_receipt'], artifactCount: 1 });
  }
  if (unreal.project.schemaVersion >= 6 && unreal.project.blender && unreal.assetRegistry) registry.set(blenderExternalName, { external: true,
    capabilities: [blenderExternalName], scopes: ['bible.read', 'evidence.write', 'blender.execute', 'unreal.read', 'unreal.execute', 'unreal.write'],
    artifactKinds: ['blender_review'], artifactCount: 1 });
  if (unreal.project.schemaVersion >= 9 && unreal.assetRegistry) for (const executor of Object.values(runtimeExternalNames)) {
    registry.set(executor, { external: true, capabilities: [executor], scopes: ['bible.read','evidence.write','unreal.read','unreal.execute',
      ...(executor === runtimeExternalNames.create_runtime_route ? ['unreal.write'] : [])], artifactKinds: ['unreal_receipt'], artifactCount: 1 });
  }
  return registry;
}
