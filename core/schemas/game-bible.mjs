import { z } from 'zod';
import { UUID } from './identity.mjs';
export const stableId = z.string().regex(UUID);
const text = z.string().trim().min(1).max(10_000);
const label = z.string().trim().min(1).max(200);
const labels = z.array(label).max(100);
const identifiers = z.array(stableId).max(1000);

const location = z.strictObject({ id: stableId, name: label, description: text, rules: labels });
const connection = z.strictObject({ id: stableId, fromLocationId: stableId, toLocationId: stableId, description: text });
const character = z.strictObject({ id: stableId, name: label, appearance: text, motivation: text,
  personality: text, voiceIdentity: label.nullable(), rigAssetId: stableId.nullable() });
const chapter = z.strictObject({ id: stableId, title: label, summary: text });
const dialogue = z.strictObject({ id: stableId, speakerId: stableId, line: text });
const scene = z.strictObject({ id: stableId, chapterId: stableId, locationId: stableId, title: label,
  objective: text, characterIds: identifiers, assetIds: identifiers, dependsOnSceneIds: identifiers,
  dialogue: z.array(dialogue).max(1000) });
export const provenanceSchema = z.strictObject({ status: z.enum(['planned', 'original', 'owned', 'licensed']),
  source: text.nullable(), license: text.nullable() }).superRefine((value, context) => {
  if (value.status !== 'planned' && !value.source) context.addIssue({ code: 'custom', path: ['source'], message: 'Record the asset source' });
  if (value.status === 'licensed' && !value.license) context.addIssue({ code: 'custom', path: ['license'], message: 'Record the license' });
});
const asset = z.strictObject({ id: stableId, name: label, role: text, provenance: provenanceSchema });

const schema = z.strictObject({
  schemaVersion: z.literal(1),
  game: z.strictObject({ title: label, premise: text, genre: label, creativePillars: labels,
    mechanics: labels, artDirection: text, audioDirection: text, targetPlatforms: labels,
    ratingTarget: label.nullable(), performanceTarget: text.nullable() }),
  world: z.strictObject({ coordinateSystem: label, units: label, rules: labels,
    locations: z.array(location).max(1000), connections: z.array(connection).max(2000) }),
  characters: z.array(character).max(1000), chapters: z.array(chapter).max(1000),
  scenes: z.array(scene).max(2000), assets: z.array(asset).max(4000),
});

export function entities(bible) {
  return [
    ['locations', bible.world.locations], ['connections', bible.world.connections],
    ['characters', bible.characters], ['chapters', bible.chapters], ['scenes', bible.scenes], ['assets', bible.assets],
    ['dialogue', bible.scenes.flatMap(item => item.dialogue)],
  ];
}

function issue(context, path, message) { context.addIssue({ code: 'custom', path, message }); }

export const gameBibleSchema = schema.superRefine((bible, context) => {
  const allIds = new Set();
  for (const [category, items] of entities(bible)) {
    for (const item of items) {
      if (allIds.has(item.id)) issue(context, [category], 'Entity IDs must be globally unique');
      allIds.add(item.id);
    }
  }
  const ids = items => new Set(items.map(item => item.id));
  const locations = ids(bible.world.locations), characters = ids(bible.characters), chapters = ids(bible.chapters);
  const assets = ids(bible.assets), scenes = ids(bible.scenes);
  function reference(set, id, path) { if (!set.has(id)) issue(context, path, 'Referenced entity does not exist'); }
  function uniqueReferences(set, refs, path) {
    if (new Set(refs).size !== refs.length) issue(context, path, 'Duplicate entity reference');
    for (const id of refs) reference(set, id, path);
  }
  for (const [index, edge] of bible.world.connections.entries()) {
    reference(locations, edge.fromLocationId, ['world', 'connections', index, 'fromLocationId']);
    reference(locations, edge.toLocationId, ['world', 'connections', index, 'toLocationId']);
    if (edge.fromLocationId === edge.toLocationId) issue(context, ['world', 'connections', index], 'Connection must link distinct locations');
  }
  for (const [index, item] of bible.characters.entries()) {
    if (item.rigAssetId !== null) reference(assets, item.rigAssetId, ['characters', index, 'rigAssetId']);
  }
  const graph = new Map(bible.scenes.map(item => [item.id, item.dependsOnSceneIds]));
  for (const [index, item] of bible.scenes.entries()) {
    reference(chapters, item.chapterId, ['scenes', index, 'chapterId']);
    reference(locations, item.locationId, ['scenes', index, 'locationId']);
    uniqueReferences(characters, item.characterIds, ['scenes', index, 'characterIds']);
    uniqueReferences(assets, item.assetIds, ['scenes', index, 'assetIds']);
    uniqueReferences(scenes, item.dependsOnSceneIds, ['scenes', index, 'dependsOnSceneIds']);
    for (const [lineIndex, line] of item.dialogue.entries()) {
      if (!item.characterIds.includes(line.speakerId)) issue(context, ['scenes', index, 'dialogue', lineIndex], 'Speaker must belong to the scene');
    }
  }
  // Kahn's algorithm avoids recursion even for large scene plans.
  const incoming = new Map([...graph].map(([key, deps]) => [key, new Set(deps.filter(id => graph.has(id)))]));
  const dependents = new Map([...graph.keys()].map(key => [key, []]));
  for (const [key, deps] of incoming) for (const dependency of deps) dependents.get(dependency).push(key);
  const ready = [...incoming].filter(([, deps]) => !deps.size).map(([key]) => key);
  for (let index = 0; index < ready.length; index++) {
    for (const dependent of dependents.get(ready[index])) {
      const deps = incoming.get(dependent);
      deps.delete(ready[index]);
      if (!deps.size) ready.push(dependent);
    }
  }
  if (ready.length !== graph.size) issue(context, ['scenes'], 'Scene dependencies contain a cycle');
});

export function assertStableIds(previous, candidate) {
  const future = new Map(entities(candidate).map(([category, items]) => [category, new Set(items.map(item => item.id))]));
  for (const [category, items] of entities(previous)) {
    for (const item of items) {
      if (!future.get(category).has(item.id)) throw new Error(`Established ${category} identity cannot be removed or reassigned`);
    }
  }
}
