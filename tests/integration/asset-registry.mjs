import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { AssetRegistry } from '../../core/state/asset-registry.mjs';
import { equalInventory, fileDigest } from '../../core/state/unreal-inventory.mjs';
import { levelFile } from '../../core/schemas/unreal-operation.mjs';

const workspace = resolve(process.argv[2]);
const fixture = JSON.parse(readFileSync(join(workspace, 'asset-fixture.json')));
const memory = new GameMemory(fixture.memory.grantFile), unreal = new UnrealProject(fixture.editor.grantFile);
const registry = new AssetRegistry(unreal, memory);
unreal.assetRegistry = registry;
const projectId = unreal.project.id, baseline = unreal.observe();
const request = asset => ({ assetId: asset.id, package: asset.package, expectedEditorRevision: 0, expectedBibleRevision: 0 });
try {
  const [sphere, cone] = fixture.assets;
  const a = await registry.register(request(sphere)), b = await registry.register(request(cone));
  assert.equal(a.version, 1); assert.equal(b.version, 1);
  assert.notEqual(a.mesh.vertices, b.mesh.vertices);
  assert.equal(a.mesh.materials[0], b.mesh.materials[0]);
  assert(a.dependencies.some(dep => dep.class === 'Material' && dep.resource?.digest));
  assert(equalInventory(unreal.observe(), baseline));
  assert((await registry.register(request(sphere))).replayed);
  await assert.rejects(registry.register({ ...request(sphere), package: cone.package }), { code: 'ASSET_CONFLICT' });
  await assert.rejects(registry.register({ ...request(sphere), package: '/Game/../Unsafe' }));
  await assert.rejects(registry.register({ ...request(sphere), assetId: id() }), { code: 'ASSET_NOT_APPROVED' });
  assert.throws(() => registry.read(id(), sphere.id), { code: 'UNAUTHORIZED' });
  assert.throws(() => registry.read(projectId, sphere.id, 2), { code: 'STALE_ASSET' });
  const restart = new UnrealProject(fixture.editor.grantFile);
  try {
    const reopened = new AssetRegistry(restart, memory);
    assert.equal(reopened.read(projectId, sphere.id).recordDigest, a.recordDigest);
    assert.equal(reopened.list(projectId).filter(row => row.validation === 'verified').length, 2);
  } finally { restart.close(); }
  console.log('PASS actual two distinct project-local static meshes, registered material graph, owner provenance, persistent identities and duplicate/conflicting/foreign rejection');

  const sphereFile = join(workspace, 'Content', a.source.file), saved = readFileSync(sphereFile);
  writeFileSync(sphereFile, 'Controlled external drift');
  assert.throws(() => registry.read(projectId, sphere.id), { code: 'ASSET_INTEGRITY' });
  assert.equal(registry.read(projectId, cone.id).recordDigest, b.recordDigest);
  writeFileSync(sphereFile, saved);
  assert(equalInventory(unreal.observe(), baseline));
  console.log('PASS asset-specific fingerprint drift rejected, unrelated registered mesh remained verified');

  const levelA = id(), levelB = id(), actor = id(), second = id(), third = id();
  const transform = { position: [100, 150, 200], rotation: [0, 10, 30], scale: [1, 1, 1] };
  const placement = (levelId, actorId, assetId, assetVersion = 1) => ({ kind: 'place_static_mesh', levelId, actorId, assetId, assetVersion, transform });
  await assert.rejects(unreal.apply({ projectId, operationId: id(), expectedRevision: 0, changes: [
    { kind: 'create_level', levelId: levelA }, placement(levelA, actor, sphere.id, 2),
  ] }), { code: 'STALE_ASSET' });
  const batch = { projectId, operationId: id(), expectedRevision: 0, changes: [
    { kind: 'create_level', levelId: levelA }, { kind: 'create_level', levelId: levelB },
    placement(levelA, actor, sphere.id), placement(levelA, second, sphere.id), placement(levelB, third, cone.id),
  ] };
  const built = await unreal.apply(batch);
  assert.equal(built.resources.length, 2);
  assert.equal(built.registeredAssets.length, 2);
  assert.equal(built.revision, 1);
  assert((await unreal.apply(batch)).replayed);
  const verified = await unreal.inspect(projectId, [levelA, levelB]);
  const aActors = verified.levels.find(level => level.levelId === levelA).actors;
  assert(aActors.every(item => item.assetId === sphere.id && item.mesh === a.mesh.object && item.materials[0] === a.mesh.materials[0]));
  assert.equal(aActors.length, 2);
  assert.equal(new Set(aActors.map(item => item.engineGuid)).size, 2);
  assert.equal(verified.levels.find(level => level.levelId === levelB).actors[0].assetId, cone.id);
  const unrelated = fileDigest(join(workspace, levelFile(levelB)));
  const turned = await unreal.apply({ projectId, operationId: id(), expectedRevision: 1, changes: [
    { kind: 'set_transform', levelId: levelA, actorId: actor,
      transform: { position: [500, 20, 100], rotation: [10, 20, 30], scale: [2, 1, 1] } },
  ] });
  assert.equal(turned.levels[0].actors.find(item => item.actorId === actor).engineGuid, aActors.find(item => item.actorId === actor).engineGuid);
  assert.equal(fileDigest(join(workspace, levelFile(levelB))), unrelated);
  await unreal.rollback({ projectId, operationId: id(), expectedRevision: 2, checkpointId: turned.checkpointId });
  assert.equal(unreal.state().revision, 3);
  assert.equal(fileDigest(join(workspace, levelFile(levelB))), unrelated);
  assert.equal(registry.read(projectId, sphere.id).recordDigest, a.recordDigest);
  assert.equal(registry.read(projectId, cone.id).recordDigest, b.recordDigest);
  const restored = await unreal.inspect(projectId, [levelA, levelB]);
  assert.deepEqual(restored.levels, verified.levels);
  console.log('PASS actual repeated non-cube placement across two managed maps, stable actor GUID/material references, transform, byte-exact rollback and reopened state');
} finally { unreal.close(); memory.close(); }
