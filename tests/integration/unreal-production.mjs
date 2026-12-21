import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { registerUnrealProject, UnrealProject } from '../../core/state/unreal-project.mjs';
import { levelFile } from '../../core/schemas/unreal-operation.mjs';
import { fileDigest } from '../../core/state/unreal-inventory.mjs';

const { values } = parseArgs({ options: { 'unreal-root': { type: 'string' } } });
if (!values['unreal-root']) throw new Error('Supply verified Unreal root');
const workspace = resolve('.phase0-local', 'AAA Production ' + randomUUID());
mkdirSync(workspace);
mkdirSync(join(workspace, 'Content'));
const projectFile = join(workspace, 'AAAProduction.uproject');
const plugins = { PythonScriptPlugin: true, EditorScriptingUtilities: true, ModelContextProtocol: false,
  AllToolsets: false, EditorToolset: false, FileSystemToolset: false, ShellToolset: false, AndroidFileServer: false };
writeFileSync(projectFile, JSON.stringify({ FileVersion: 3, Description: 'Original disposable production test',
  Plugins: Object.entries(plugins).map(([Name, Enabled]) => ({ Name, Enabled })) }));
const unrelated = join(workspace, 'Content', 'OwnerNote.txt');
writeFileSync(unrelated, 'Unrelated retained fixture resource');
const initialHash = fileDigest(unrelated);
const { projectId, grantFile } = registerUnrealProject(projectFile, resolve(values['unreal-root']),
  { read: true, write: true, execute: true, rollback: true });
console.log('Fixture grant:', grantFile);
const bridge = new UnrealProject(grantFile);
const first = randomUUID(), second = randomUUID(), actor = randomUUID();
const transform = { position: [100, 200, 300], rotation: [10, 20, 30], scale: [1, 2, 3] };
const request = { projectId, operationId: randomUUID(), expectedRevision: 0, changes: [
  { kind: 'create_level', levelId: first }, { kind: 'create_level', levelId: second },
  { kind: 'place_cube', levelId: first, actorId: actor, transform },
] };
try {
  assert.throws(() => bridge.describe(randomUUID()), { code: 'UNAUTHORIZED' });
  const readOnly = new UnrealProject(grantFile, { readOnly: true });
  try { await assert.rejects(readOnly.apply(request), { code: 'UNAUTHORIZED' }); }
  finally { readOnly.close(); }
  const created = await bridge.apply(request);
  assert.equal(created.revision, 1);
  assert.equal(created.resources.length, 2);
  const firstFile = join(workspace, levelFile(first)), secondFile = join(workspace, levelFile(second));
  assert(existsSync(firstFile) && existsSync(secondFile));
  const firstHash = fileDigest(firstFile), secondHash = fileDigest(secondFile);
  assert.equal(fileDigest(unrelated), initialHash);
  assert((await bridge.apply(request)).replayed);
  await assert.rejects(bridge.apply({ ...request, operationId: randomUUID() }), { code: 'STALE_REVISION' });
  const inspected = await bridge.inspect(projectId, [first, second]);
  const originalActor = inspected.levels.find(level => level.levelId === first).actors[0];
  assert.equal(originalActor.actorId, actor);
  assert.equal(inspected.assets.filter(asset => asset.class === 'World').length, 2);
  console.log('PASS real two-level creation, actor placement, reopen, registered assets, checkpoint and duplicate protection');
  const changed = await bridge.apply({ projectId, operationId: randomUUID(), expectedRevision: 1, changes: [
    { kind: 'set_transform', levelId: first, actorId: actor,
      transform: { position: [-10, 40, 80], rotation: [-10, -15, 35], scale: [2, 1, 1] } },
  ] });
  assert.equal(changed.revision, 2);
  assert.notEqual(fileDigest(firstFile), firstHash);
  assert.equal(fileDigest(secondFile), secondHash);
  assert.equal(changed.levels[0].actors[0].engineGuid, originalActor.engineGuid);
  const rolled = await bridge.rollback({ projectId, operationId: randomUUID(), expectedRevision: 2, checkpointId: changed.checkpointId });
  assert.equal(rolled.revision, 3);
  assert.equal(fileDigest(firstFile), firstHash);
  assert.equal(fileDigest(secondFile), secondHash);
  const verified = await bridge.inspect(projectId, [first, second]);
  assert.deepEqual(verified.levels, inspected.levels);
  console.log('PASS real transform edit and byte-exact restored packages, stable actor GUID and independent reopened verification');
  writeFileSync(unrelated, 'External modification');
  await assert.rejects(bridge.inspect(projectId, [first]), { code: 'EXTERNAL_CHANGE' });
  assert.equal(readFileSync(unrelated, 'utf8'), 'External modification');
  writeFileSync(unrelated, 'Unrelated retained fixture resource');
  assert.equal(fileDigest(unrelated), initialHash);
  console.log('PASS external drift rejected, unrelated resource preserved');
} finally { bridge.close(); }
