import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject, enableBlenderAssets, enableUnrealAssetImports, updateUnrealPermissions } from '../../core/state/unreal-project.mjs';
import { AssetRegistry } from '../../core/state/asset-registry.mjs';
import { AssetImporter } from '../../core/state/asset-import.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { bindingForAsset } from '../../core/schemas/asset-registry.mjs';
import { equalInventory, publishResource } from '../../core/state/unreal-inventory.mjs';
import { assertBlenderIdle } from '../../bridges/blender/geometry.mjs';

const workspace = resolve(process.argv[2]);
const fixture = JSON.parse(readFileSync(join(workspace, 'obj-import-fixture.json')));
let memory = new GameMemory(fixture.memory.grantFile), unreal = new UnrealProject(fixture.editor.grantFile);
let registry = new AssetRegistry(unreal, memory), importer = new AssetImporter(registry), store;
const editorId = unreal.project.id, projectId = memory.grant.projectId;
const material = '/Game/AAAAssets/FixtureMaterial';
if (process.argv[3] === '--child') {
  try { await importer.propose(JSON.parse(process.argv[4])); } finally { unreal.close(); memory.close(); }
  process.exit(0);
}
if (process.argv[3] === '--lost-ack') {
  importer.approve(JSON.parse(process.argv[4]));
  process.exit(91);
}

function reopen() {
  unreal.close(); memory.close();
  memory = new GameMemory(fixture.memory.grantFile); unreal = new UnrealProject(fixture.editor.grantFile);
  store = new ProductionStore(memory, { unreal }); registry = unreal.assetRegistry; importer = new AssetImporter(registry);
}
const spec = dimensions => ({ schemaVersion: 1, kind: 'right_tetrahedron', origin: [10, 20, 30], dimensions });
function request(dimensions, assetId = fixture.assetId, version = 1, active = 0) {
  const proposalId = id(), inspected = importer.inspectBlenderSpec(editorId, proposalId, spec(dimensions), material);
  return { proposalId, assetId, version, expectedActiveVersion: active, expectedEditorRevision: inspected.editorRevision,
    expectedBibleRevision: inspected.bibleRevision, source: inspected.source, materialPackage: material,
    materialDigest: inspected.materialDigest, blender: inspected.blender };
}
const decision = review => ({ proposalId: review.proposalId, proposalDigest: review.proposalDigest, operationId: id() });
const transform = { position: [100, 200, 300], rotation: [0, 0, 0], scale: [1, 1, 1] };
const apply = changes => unreal.apply({ projectId: editorId, operationId: id(), expectedRevision: unreal.state().revision, changes });

function planFor(record) {
  const requirement = { id: id(), description: 'Inspect the exact registered asset', bibleEntityIds: [record.assetId] };
  const artifactId = id(), task = { id: id(), title: 'Verify exact registered version', description: 'Real saved mesh reopen', requirementIds: [requirement.id],
    dependsOnTaskIds: [], executor: 'unreal.inspect_registered_assets', requiredCapabilities: ['unreal.inspect_registered_assets'],
    authorizationScopes: ['bible.read', 'evidence.write', 'unreal.read', 'unreal.execute'], bibleInputs: { game: false, worldRules: false, entityIds: [record.assetId] },
    expectedArtifacts: [{ id: artifactId, kind: 'unreal_receipt', description: 'Verified mesh receipt' }],
    acceptanceCriteria: [{ id: id(), description: 'Receipt exists', check: 'artifact_present', artifactId }], maxAttempts: 1, timeoutMs: 240_000,
    external: { schemaVersion: 2, unrealProjectId: editorId, workspace, expectedEditorRevision: unreal.state().revision,
      levelIds: [], assets: [bindingForAsset(record)], operation: { kind: 'inspect_assets' } } };
  const planId = id(), proposalId = id();
  store.propose({ projectId, planId, proposalId, expectedPlanRevision: null, bibleRevision: 0, reason: 'Explicit disposable owner approval',
    plan: { schemaVersion: 1, title: 'Verify Blender-derived production evidence', requirements: [requirement], tasks: [task] } });
  new ProductionStore(memory).decide(proposalId, 0, true);
  return planId;
}
async function run(planId) {
  const job = store.listJobs(projectId, planId, 0).jobs[0];
  store.queue({ projectId, jobId: job.id, requestId: id() });
  const result = await store.runNext({ projectId, planId, planRevision: 0, requestId: id() });
  assert.equal(result.status, 'succeeded', JSON.stringify(result));
  return job.id;
}
async function waitForBlender(operationId) {
  for (let i = 0; i < 300; i++) {
    if (unreal.db.prepare('SELECT pid FROM operation_leases WHERE operation_id=?').get(operationId)?.pid) return;
    await delay(20);
  }
  throw new Error('Blender launch not observed');
}
async function settle(operationId) {
  for (let i = 0; i < 90; i++) { try { assertBlenderIdle(); break; } catch { await delay(500); } }
  assertBlenderIdle();
  if (unreal.pending()) await unreal.recover();
  assert.equal(unreal.evidence(editorId, operationId).status, 'failed');
}

try {
  const legacy = await registry.register({ assetId: fixture.legacyId, package: '/Game/AAAAssets/FixtureCylinder', expectedEditorRevision: 0, expectedBibleRevision: 0 });
  const legacyRow = registry.row(fixture.legacyId);
  enableUnrealAssetImports(fixture.editor.grantFile, memory); reopen();
  enableBlenderAssets(fixture.editor.grantFile, memory, resolve(process.argv[3]));
  assert.throws(() => memory.authorize(projectId)); reopen();
  assert.equal(unreal.project.schemaVersion, 6);
  assert.equal(memory.db.prepare('SELECT schema_version FROM production_meta').get().schema_version, 6);
  assert.deepEqual(registry.row(fixture.legacyId), legacyRow);
  const previous = resolve('dist/0.1.5-final/codex-marketplace/plugins/aaa-game-builder/runtime');
  if (existsSync(previous)) {
    const { UnrealProject: OlderEditor } = await import(pathToFileURL(join(previous, 'core/state/unreal-project.mjs')));
    const { GameMemory: OlderMemory } = await import(pathToFileURL(join(previous, 'core/state/game-memory.mjs')));
    const { ProductionStore: OlderStore } = await import(pathToFileURL(join(previous, 'core/orchestration/production-store.mjs')));
    assert.throws(() => new OlderEditor(fixture.editor.grantFile));
    const oldMemory = new OlderMemory(fixture.memory.grantFile);
    try { assert.throws(() => new OlderStore(oldMemory)); } finally { oldMemory.close(); }
  }
  const baseline = unreal.observe(), unchanged = () => assert(equalInventory(baseline, unreal.observe()));
  const req = request([100, 50, 30]);
  assert.deepEqual(req.source.geometry.bounds, { min: [10, -70, 30], max: [110, -20, 60] });
  assert.throws(() => importer.inspectBlenderSpec(editorId, id(), { ...spec([100, 50, 30]), kind: 'script' }, material));
  await assert.rejects(importer.propose({ ...req, expectedBibleRevision: 99 }), { code: 'STALE_ASSET' });
  await assert.rejects(importer.propose({ ...req, blender: { ...req.blender, executableDigest: '0'.repeat(64) } }));
  const readOnly = new UnrealProject(fixture.editor.grantFile, { readOnly: true });
  try { await assert.rejects(new AssetImporter(new AssetRegistry(readOnly, memory)).propose(req), { code: 'UNAUTHORIZED' }); }
  finally { readOnly.close(); }
  console.log('PASS explicit schema-6 migration, legacy preservation, stale/unsupported/unauthorized Blender rejection');

  const cancelled = request([100, 50, 30]), pending = importer.propose(cancelled).then(() => null, error => error);
  await waitForBlender(cancelled.proposalId); unreal.cancel(editorId, cancelled.proposalId);
  assert(await pending); await settle(cancelled.proposalId); unchanged();
  const timed = request([100, 50, 30]), short = new UnrealProject(fixture.editor.grantFile, { timeoutMs: 50 });
  try { await assert.rejects(new AssetImporter(new AssetRegistry(short, memory)).propose(timed)); }
  finally { short.close(); }
  await settle(timed.proposalId); unchanged();
  const stopped = request([100, 50, 30]), child = spawn(process.execPath, [resolve('tests/integration/blender-production.mjs'), workspace, '--child', JSON.stringify(stopped)], { stdio: 'ignore', windowsHide: true });
  const closed = once(child, 'close'); await waitForBlender(stopped.proposalId); child.kill(); await closed;
  assert.equal(unreal.pending().id, stopped.proposalId); await settle(stopped.proposalId); unchanged();
  await assert.rejects(importer.propose(stopped), { code: 'TERMINAL_OPERATION' });
  const revoked = request([100, 50, 30]), revoking = importer.propose(revoked).then(() => null, error => error);
  await waitForBlender(revoked.proposalId);
  const permissions = unreal.project.permissions;
  updateUnrealPermissions(fixture.editor.grantFile, { ...permissions, write: false });
  assert(await revoking); updateUnrealPermissions(fixture.editor.grantFile, permissions); reopen();
  await settle(revoked.proposalId); unchanged();
  console.log('PASS actual Blender cancellation, timeout, controller termination/recovery and grant revocation; no live package changes');

  const client = new Client({ name: 'blender-production-fixture', version: '1' });
  let review;
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve('mcp-server/server.mjs'), '--memory-grant', fixture.memory.grantFile, '--unreal-grant', fixture.editor.grantFile], cwd: workspace }));
    const tools = (await client.listTools()).tools.map(tool => tool.name);
    assert(tools.includes('blender_asset_spec_inspect') && tools.includes('blender_asset_import_propose'));
    const preview = await client.callTool({ name: 'blender_asset_spec_inspect', arguments: { projectId: editorId, proposalId: req.proposalId, spec: req.blender.spec, materialPackage: material } });
    assert(!preview.isError, JSON.stringify(preview));
    const foreign = await client.callTool({ name: 'blender_asset_spec_inspect', arguments: { projectId: id(), proposalId: req.proposalId, spec: req.blender.spec, materialPackage: material } });
    assert(foreign.isError);
    const result = await client.callTool({ name: 'blender_asset_import_propose', arguments: { projectId: editorId, ...req } }, undefined, { timeout: 420_000 });
    assert(!result.isError, JSON.stringify(result)); review = JSON.parse(result.content[0].text);
  } finally { await client.close(); }
  assert.equal(review.status, 'pending'); assert.equal(review.candidate.blender.sourceDigest, req.source.digest);
  assert.deepEqual(review.candidate.importGeometry.bounds, req.source.geometry.bounds);
  assert.equal(registry.row(fixture.assetId), null); unchanged();
  assert((await importer.propose(req)).replayed);
  const repeatedRequest = request([100, 50, 30]), repeated = await importer.propose(repeatedRequest);
  assert.equal(repeated.candidate.blender.sourceDigest, review.candidate.blender.sourceDigest);
  assert.equal(repeated.candidate.blender.rawDigest, review.candidate.blender.rawDigest);
  importer.reject({ proposalId: repeated.proposalId, proposalDigest: repeated.proposalDigest });
  for (const name of ['blender/raw.obj', 'blender/mesh.blend', 'source.obj']) {
    const file = join(unreal.directory(req.proposalId), name), bytes = readFileSync(file);
    try { writeFileSync(file, 'Controlled artifact drift'); assert.throws(() => importer.approve(decision(review))); }
    finally { writeFileSync(file, bytes); }
  }
  const partial = decision(review);
  const broken = new UnrealProject(fixture.editor.grantFile, { publisher: (...args) => { publishResource(...args); throw new Error('Controlled interruption after real package replacement'); } });
  try { assert.throws(() => new AssetImporter(new AssetRegistry(broken, memory)).approve(partial), { code: 'RECOVERY_REQUIRED' }); }
  finally { broken.close(); }
  assert.equal(registry.row(fixture.assetId), null); await unreal.recover(); unchanged();
  const approved = decision(review);
  const acknowledgement = spawnSync(process.execPath, [resolve('tests/integration/blender-production.mjs'), workspace, '--lost-ack', JSON.stringify(approved)], { encoding: 'utf8', windowsHide: true, timeout: 120_000 });
  assert.equal(acknowledgement.status, 91, acknowledgement.stderr);
  assert(importer.approve(approved).replayed);
  const first = registry.read(editorId, fixture.assetId, 1);
  assert.equal(first.blender.sourceDigest, req.source.digest);
  console.log('PASS genuine Blender mesh creation/reopen, deterministic native OBJ, actual Unreal import/reopen, exact review, tamper rejection, partial publication and lost acknowledgement recovery');

  const levelId = id(), actor1 = id();
  await apply([{ kind: 'create_level', levelId }, { kind: 'place_static_mesh', levelId, actorId: actor1, assetId: fixture.assetId, assetVersion: 1, transform }]);
  const secondReview = await importer.propose(request([75, 85, 95], fixture.assetId, 2, 1));
  importer.approve(decision(secondReview));
  const second = registry.read(editorId, fixture.assetId, 2);
  assert.notEqual(second.mesh.object, first.mesh.object); assert.equal(registry.activeVersion(fixture.assetId), 1);
  registry.activateVersion({ assetId: fixture.assetId, version: 2, recordDigest: second.recordDigest, expectedActiveVersion: 1, expectedBibleRevision: 0, expectedEditorRevision: unreal.state().revision });
  const placement = await apply([{ kind: 'place_static_mesh', levelId, actorId: id(), assetId: fixture.assetId, assetVersion: 2, transform }]);
  const observation = await unreal.inspect(editorId, [levelId]);
  assert.deepEqual(observation.levels[0].actors.map(actor => actor.assetVersion).sort(), [1, 2]);
  await unreal.rollback({ projectId: editorId, operationId: id(), expectedRevision: unreal.state().revision, checkpointId: placement.checkpointId });
  assert.equal((await unreal.inspect(editorId, [levelId])).levels[0].actors[0].assetVersion, 1);
  assert.equal(registry.read(editorId, fixture.assetId, 1).recordDigest, first.recordDigest);
  assert.equal(registry.read(editorId, fixture.assetId, 2).recordDigest, second.recordDigest);
  const independentPlan = planFor(legacy), independentJob = await run(independentPlan);
  const generatedPlan = planFor(second), generatedJob = await run(generatedPlan);
  const driftFile = join(unreal.directory(second.operationId), 'blender/mesh.blend'), bytes = readFileSync(driftFile);
  try {
    writeFileSync(driftFile, 'Controlled editable source drift');
    assert.throws(() => registry.read(editorId, fixture.assetId, 2));
    store.listJobs(projectId, generatedPlan, 0);
    assert.equal(store.evidence(projectId, generatedJob).job.status, 'invalidated');
    assert.equal(store.evidence(projectId, independentJob).job.status, 'succeeded');
  } finally { writeFileSync(driftFile, bytes); }
  console.log('PASS two immutable Blender-derived versions, explicit activation, actual mixed-version level reopen/rollback and scoped production invalidation');
} finally { unreal.close(); memory.close(); }
