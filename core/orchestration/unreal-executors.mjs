import { externalNames } from '../schemas/production-plan.mjs';

export function withUnrealExecutors(base, unreal) {
  const registry = new Map(base);
  if (!unreal || unreal.project.schemaVersion !== 2) return registry;
  for (const name of Object.values(externalNames)) {
    registry.set(name, { external: true, capabilities: [name],
      scopes: ['bible.read', 'evidence.write', 'unreal.read', 'unreal.execute',
        ...(name === externalNames.inspect ? [] : ['unreal.write'])],
      artifactKinds: ['unreal_receipt'], artifactCount: 1 });
  }
  return registry;
}
