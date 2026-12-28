import { z } from 'zod';
import { stableId, entities } from './game-bible.mjs';
import { edits, unrealId, unrealRevision } from './unreal-operation.mjs';
import { assetBinding, assetVersion, registeredAssetId, meshPackage } from './asset-registry.mjs';
import { blenderGeneration } from './blender-asset.mjs';
import { layoutReference } from './world-layout.mjs';
import { runtimeLinkReference } from './runtime-link.mjs';

const label = z.string().trim().min(1).max(200);
const text = z.string().trim().min(1).max(4000);
const name = z.string().regex(/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/).max(100);
const ids = z.array(stableId).max(256);
const names = z.array(name).min(1).max(32);
const scalar = z.union([z.string().max(4000), z.number().finite(), z.boolean(), z.null()]);
const artifact = z.strictObject({ id: stableId, kind: name, description: text });
const criterion = z.discriminatedUnion('check', [
  z.strictObject({ id: stableId, description: text, check: z.literal('artifact_present'), artifactId: stableId }),
  z.strictObject({ id: stableId, description: text, check: z.literal('artifact_value'), artifactId: stableId,
    field: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*$/).max(100), equals: scalar }),
]);

const requirement = z.strictObject({ id: stableId, description: text, bibleEntityIds: ids });
const legacyContract = z.strictObject({
  schemaVersion: z.literal(1), unrealProjectId: unrealId, workspace: z.string().min(1).max(1024),
  expectedEditorRevision: unrealRevision, levelIds: z.array(unrealId).min(1).max(8),
  operation: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('apply'), changes: edits }),
    z.strictObject({ kind: z.literal('inspect') }),
  ]),
});
const assetContract = z.strictObject({ schemaVersion: z.literal(2), unrealProjectId: unrealId, workspace: z.string().min(1).max(1024),
  expectedEditorRevision: unrealRevision, levelIds: z.array(unrealId).max(8),
  assets: z.array(assetBinding).min(1).max(128),
  operation: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('apply'), changes: edits }),
    z.strictObject({ kind: z.literal('inspect') }),
    z.strictObject({ kind: z.literal('inspect_assets') }),
  ]),
});
const blenderContract = z.strictObject({ schemaVersion: z.literal(3), unrealProjectId: unrealId, workspace: z.string().min(1).max(1024),
  expectedEditorRevision: unrealRevision, levelIds: z.array(unrealId).length(0),
  operation: z.strictObject({ kind: z.literal('prepare_blender_import'), assetId: registeredAssetId, version: assetVersion,
    expectedActiveVersion: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), blender: blenderGeneration,
    materialPackage: meshPackage, materialDigest: z.string().regex(/^[a-f0-9]{64}$/), sourceDigest: z.string().regex(/^[a-f0-9]{64}$/) }) });
const runtimeContract = z.strictObject({ schemaVersion: z.literal(4), unrealProjectId: unrealId, workspace: z.string().min(1).max(1024),
  expectedEditorRevision: unrealRevision, levelIds: z.array(unrealId).min(1).max(3), assets: z.array(assetBinding).max(128), runtimeLink: runtimeLinkReference,
  operation: z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('apply'), changes: edits.length(1) }), z.strictObject({ kind: z.literal('inspect_runtime') })]) });

export const externalContract = z.discriminatedUnion('schemaVersion', [legacyContract, assetContract, blenderContract, runtimeContract]).superRefine((contract, context) => {
  const levels = new Set(contract.levelIds);
  if (levels.size !== contract.levelIds.length || (['inspect_assets', 'prepare_blender_import'].includes(contract.operation.kind) ? levels.size !== 0 : levels.size === 0) || (contract.operation.kind === 'apply' &&
    (contract.operation.changes.some(change => !levels.has(change.levelId)) ||
      levels.size !== new Set(contract.operation.changes.map(change => change.levelId)).size))) {
    context.addIssue({ code: 'custom', message: 'Level scope must exactly match the operation' });
  }
  if (contract.schemaVersion === 2) {
    const ids = contract.assets.map(asset => asset.assetId + ':' + asset.version);
    if (new Set(ids).size !== ids.length || (contract.operation.kind === 'inspect_assets' && ids.length > 8)) {
      context.addIssue({ code: 'custom', message: 'Asset scope must contain distinct registered versions' });
    }
    if (contract.operation.kind === 'apply' && contract.operation.changes.some(change => {
      if (!['place_static_mesh', 'upgrade_static_mesh'].includes(change.kind)) return false;
      const hasBinding = version => contract.assets.some(asset => asset.assetId === change.assetId && asset.version === version);
      return !hasBinding(change.assetVersion) || (change.kind === 'upgrade_static_mesh' &&
        (change.fromAssetVersion >= change.assetVersion || !hasBinding(change.fromAssetVersion)));
    })) {
      context.addIssue({ code: 'custom', message: 'Placement or upgrade requires exact registered version bindings' });
    }
  }
  if (contract.operation.kind === 'apply' && contract.operation.changes.some(change => (change.kind === 'create_runtime_route') !== (contract.schemaVersion === 4))) context.addIssue({ code: 'custom', message: 'Runtime route assembly requires its exact approved runtime contract' });
});
export const externalNames = Object.freeze({
  create_level: 'unreal.create_level', place_cube: 'unreal.place_cube', set_transform: 'unreal.set_transform',
  inspect: 'unreal.inspect',
});
export const assetExternalNames = Object.freeze({ place_static_mesh: 'unreal.place_static_mesh',
  set_transform: 'unreal.set_asset_transform', inspect: 'unreal.inspect_asset_level', inspect_assets: 'unreal.inspect_registered_assets',
  upgrade_static_mesh: 'unreal.upgrade_static_mesh' });
export const blenderExternalName = 'blender.prepare_import';
export const runtimeExternalNames = Object.freeze({ create_runtime_route: 'unreal.create_runtime_route', inspect_runtime: 'unreal.inspect_runtime_link' });
export const isExternalTask = task => Boolean(task.external);
export const taskSchema = z.strictObject({ id: stableId, title: label, description: text,
  requirementIds: ids.min(1), dependsOnTaskIds: ids, executor: name, requiredCapabilities: names,
  authorizationScopes: names, bibleInputs: z.strictObject({ game: z.boolean(), worldRules: z.boolean(), entityIds: ids }),
  expectedArtifacts: z.array(artifact).min(1).max(64), acceptanceCriteria: z.array(criterion).min(1).max(128),
  maxAttempts: z.number().int().min(1).max(5), timeoutMs: z.number().int().min(50).max(420_000),
  external: externalContract.optional(),
  qualityCorrection: z.strictObject({ correctionId: stableId, runDigest: z.string().regex(/^[a-f0-9]{64}$/) }).optional(),
  qualityProfile: z.strictObject({ profileId: stableId, version: z.number().int().positive(), profileDigest: z.string().regex(/^[a-f0-9]{64}$/) }).optional(),
}).superRefine((task, context) => {
  const external = task.external;
  const names = [...Object.values(externalNames), ...Object.values(assetExternalNames), ...Object.values(runtimeExternalNames), blenderExternalName];
  const mapping = external?.schemaVersion === 4 ? runtimeExternalNames : external?.schemaVersion === 2 ? assetExternalNames : externalNames;
  const expected = external?.operation.kind === 'apply' ? mapping[external.operation.changes[0]?.kind]
    : external?.schemaVersion === 3 ? blenderExternalName : external ? mapping[external.operation.kind] : null;
  if (external ? task.executor !== expected || (external.operation.kind === 'apply' &&
    external.operation.changes.some(change => mapping[change.kind] !== expected))
    : names.includes(task.executor) || task.timeoutMs > 60_000) {
    context.addIssue({ code: 'custom', message: 'Executor requires its matching typed external contract and timeout' });
  }
  if ([2,4].includes(external?.schemaVersion) && external.assets.some(asset => !task.bibleInputs.entityIds.includes(asset.assetId))) {
    context.addIssue({ code: 'custom', message: 'Every registered asset must be a declared Bible input' });
  }
  if (external?.schemaVersion === 3 && !task.bibleInputs.entityIds.includes(external.operation.assetId)) {
    context.addIssue({ code: 'custom', message: 'Blender generation requires its approved asset as a declared Bible input' });
  }
  if (task.qualityCorrection && (external?.operation.kind !== 'apply' || external.operation.changes.length !== 1 || external.operation.changes[0].kind !== 'set_transform')) {
    context.addIssue({ code: 'custom', message: 'Quality correction must be one typed transform mutation' });
  }
  if (task.qualityProfile && !['inspect', 'inspect_assets'].includes(external?.operation.kind)) context.addIssue({ code: 'custom', message: 'Quality profiles require a matching read-only external inspection task' });
});

export function topologicalTasks(tasks) {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const incoming = new Map(tasks.map(task => [task.id, new Set(task.dependsOnTaskIds)]));
  const dependents = new Map(tasks.map(task => [task.id, []]));
  for (const task of tasks) for (const dep of incoming.get(task.id)) {
    if (!byId.has(dep)) throw new Error('Task dependency does not exist');
    dependents.get(dep).push(task.id);
  }
  const ready = tasks.filter(task => !incoming.get(task.id).size).map(task => task.id);
  for (let index = 0; index < ready.length; index++) {
    for (const id of dependents.get(ready[index])) {
      const deps = incoming.get(id);
      deps.delete(ready[index]);
      if (!deps.size) ready.push(id);
    }
  }
  if (ready.length !== tasks.length) throw new Error('Task dependencies contain a cycle');
  return ready.map(id => byId.get(id));
}

export const productionPlanSchema = z.strictObject({ schemaVersion: z.literal(1), title: label,
  worldLayout: layoutReference.optional(),
  requirements: z.array(requirement).min(1).max(256), tasks: z.array(taskSchema).min(1).max(256),
}).superRefine((plan, context) => {
  function issue(path, message) { context.addIssue({ code: 'custom', path, message }); }
  const unique = values => new Set(values).size === values.length;
  const usedIds = [...plan.requirements.map(r => r.id), ...plan.tasks.flatMap(t => [t.id,
    ...t.expectedArtifacts.map(a => a.id), ...t.acceptanceCriteria.map(c => c.id)])];
  if (!unique(usedIds)) issue([], 'Requirement, task, artifact and criterion IDs must be unique');
  const requirementIds = new Set(plan.requirements.map(r => r.id));
  const covered = new Set();
  for (const [index, item] of plan.requirements.entries()) {
    if (!unique(item.bibleEntityIds)) issue(['requirements', index], 'Duplicate Bible reference');
  }
  for (const [index, task] of plan.tasks.entries()) {
    const path = ['tasks', index];
    for (const key of ['requirementIds', 'dependsOnTaskIds', 'requiredCapabilities', 'authorizationScopes']) {
      if (!unique(task[key])) issue([...path, key], 'Duplicate entry');
    }
    if (!unique(task.bibleInputs.entityIds)) issue([...path, 'bibleInputs'], 'Duplicate Bible input');
    if (!task.requiredCapabilities.includes(task.executor)) issue([...path, 'requiredCapabilities'], 'Executor capability is required');
    for (const id of task.requirementIds) {
      if (!requirementIds.has(id)) issue([...path, 'requirementIds'], 'Requirement not found');
      covered.add(id);
    }
    const artifacts = new Set(task.expectedArtifacts.map(a => a.id));
    for (const check of task.acceptanceCriteria) {
      if (!artifacts.has(check.artifactId)) issue([...path, 'acceptanceCriteria'], 'Criterion refers to an undeclared artifact');
    }
    if (!task.bibleInputs.game && !task.bibleInputs.worldRules && !task.bibleInputs.entityIds.length
      && !plan.requirements.some(r => task.requirementIds.includes(r.id) && r.bibleEntityIds.length)) {
      issue([...path, 'bibleInputs'], 'Declare at least one approved Bible input');
    }
  }
  if (covered.size !== requirementIds.size || [...requirementIds].some(id => !covered.has(id))) issue(['requirements'], 'Every requirement must have a task');
  try { topologicalTasks(plan.tasks); } catch (error) { issue(['tasks'], error.message); }
});

export function taskInputs(plan, task, bible) {
  const requirements = plan.requirements.filter(r => task.requirementIds.includes(r.id));
  const ids = new Set([...task.bibleInputs.entityIds, ...requirements.flatMap(r => r.bibleEntityIds)]);
  const byId = new Map(entities(bible).flatMap(([category, rows]) => rows.map(value => [value.id, { category, value }])));
  // Include the stable references of declared inputs (including scenes' actors,
  // assets, chapter/location and upstream scenes) without reading unrelated canon.
  const pending = [...ids];
  for (let index = 0; index < pending.length; index++) {
    const entity = byId.get(pending[index]);
    if (!entity) throw new Error('Referenced Bible entity does not exist');
    const { category, value } = entity;
    let refs = [];
    if (category === 'connections') refs = [value.fromLocationId, value.toLocationId];
    if (category === 'characters' && value.rigAssetId) refs = [value.rigAssetId];
    if (category === 'scenes') refs = [value.chapterId, value.locationId, ...value.characterIds, ...value.assetIds,
      ...value.dependsOnSceneIds, ...value.dialogue.map(line => line.id)];
    if (category === 'dialogue') refs = [value.speakerId];
    for (const ref of refs) if (!ids.has(ref)) { ids.add(ref); pending.push(ref); }
  }
  const selected = [...ids].sort().map(id => byId.get(id));
  return { requirements, game: task.bibleInputs.game ? bible.game : null,
    worldRules: task.bibleInputs.worldRules ? { coordinateSystem: bible.world.coordinateSystem, units: bible.world.units, rules: bible.world.rules } : null,
    entities: selected };
}
