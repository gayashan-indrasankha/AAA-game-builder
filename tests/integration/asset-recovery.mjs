import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { AssetRegistry } from '../../core/state/asset-registry.mjs';
import { equalInventory, publishResource } from '../../core/state/unreal-inventory.mjs';

const workspace = resolve(process.argv[2]), fixture = JSON.parse(readFileSync(join(workspace, 'asset-fixture.json')));
const memory = new GameMemory(fixture.memory.grantFile), unreal = new UnrealProject(fixture.editor.grantFile);
const registry = new AssetRegistry(unreal, memory);
unreal.assetRegistry = registry;
const projectId = unreal.project.id, revision = unreal.state().revision;
const baseline = unreal.observe(), [sphere, cone] = fixture.assets;
const make = () => {
  const a = id(), b = id(), transform = { position: [20, 30, 40], rotation: [0, 0, 0], scale: [1, 1, 1] };
  return { projectId, operationId: id(), expectedRevision: revision, changes: [
    { kind: 'create_level', levelId: a }, { kind: 'create_level', levelId: b },
    { kind: 'place_static_mesh', levelId: a, actorId: id(), assetId: sphere.id, assetVersion: 1, transform },
    { kind: 'place_static_mesh', levelId: b, actorId: id(), assetId: cone.id, assetVersion: 1, transform },
  ] };
};
try {
  const interrupted = make();
  const faulty = new UnrealProject(fixture.editor.grantFile, { publisher: (...args) => {
    publishResource(...args);
    throw new Error('Controlled interruption after actual package replacement');
  } });
  faulty.assetRegistry = new AssetRegistry(faulty, memory);
  try { await assert.rejects(faulty.apply(interrupted), { code: 'OPERATION_FAILED' }); }
  finally { faulty.close(); }
  assert.equal(unreal.evidence(projectId, interrupted.operationId).status, 'publishing');
  assert(!equalInventory(unreal.observe(), baseline));
  await unreal.recover();
  assert(equalInventory(unreal.observe(), baseline));
  await assert.rejects(unreal.apply(interrupted), { code: 'TERMINAL_OPERATION' });
  const fresh = await unreal.apply(make());
  assert.equal(fresh.resources.length, 2);
  await unreal.rollback({ projectId, operationId: id(), expectedRevision: revision + 1, checkpointId: fresh.checkpointId });
  assert(equalInventory(unreal.observe(), baseline));
  assert.equal(registry.list(projectId).filter(row => row.validation === 'verified').length, 2);
  console.log('PASS actual registered-mesh partial two-map publication, owner recovery, terminal replay refusal and multi-map rollback preserve shared mesh/material packages and earlier maps');
} finally { unreal.close(); memory.close(); }
