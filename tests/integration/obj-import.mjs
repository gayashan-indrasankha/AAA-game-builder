import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, linkSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject, enableUnrealAssetImports } from '../../core/state/unreal-project.mjs';
import { AssetRegistry } from '../../core/state/asset-registry.mjs';
import { AssetImporter } from '../../core/state/asset-import.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { bindingForAsset } from '../../core/schemas/asset-registry.mjs';
import { equalInventory, publishResource } from '../../core/state/unreal-inventory.mjs';

const workspace = resolve(process.argv[2]);
const fixture = JSON.parse(readFileSync(join(workspace, 'obj-import-fixture.json')));
let memory = new GameMemory(fixture.memory.grantFile), unreal = new UnrealProject(fixture.editor.grantFile);
let registry = new AssetRegistry(unreal, memory), importer = new AssetImporter(registry), store;
const projectId = memory.grant.projectId, editorId = unreal.project.id;
if (process.argv[3] === '--lost-ack') {
  importer.approve(JSON.parse(process.argv[4]));
  process.exit(91); // Intentional disposable controller exit after durable commit.
}
const materialPackage = '/Game/AAAAssets/FixtureMaterial';
const requirement = { id: id(), description: 'Original local mesh production', bibleEntityIds: [] };
const input = (sourcePath, assetId = fixture.assetId, version = 1, active = 0) => {
  const source = importer.inspectSource(editorId, sourcePath, materialPackage);
  return { proposalId: id(), assetId, version, expectedActiveVersion: active, expectedEditorRevision: source.editorRevision,
    expectedBibleRevision: source.bibleRevision, source: source.source, materialPackage, materialDigest: source.materialDigest };
};
const approval = review => ({ proposalId: review.proposalId, proposalDigest: review.proposalDigest, operationId: id() });
function task(executor, revision, levelIds, operation, assets = [], dependencies = []) {
  const artifactId = id();
  return { id: id(), title: executor, description: 'Owner-approved imported asset fixture', requirementIds: [requirement.id],
    dependsOnTaskIds: dependencies.map(item => item.id), executor, requiredCapabilities: [executor],
    authorizationScopes: ['bible.read', 'evidence.write', 'unreal.read', 'unreal.execute', ...(operation.kind === 'apply' ? ['unreal.write'] : [])],
    bibleInputs: { game: true, worldRules: false, entityIds: [...new Set(assets.map(asset => asset.assetId))] },
    expectedArtifacts: [{ id: artifactId, kind: 'unreal_receipt', description: 'Verified receipt' }],
    acceptanceCriteria: [{ id: id(), description: 'Receipt exists', check: 'artifact_present', artifactId }], maxAttempts: 1, timeoutMs: 240_000,
    external: { schemaVersion: assets.length ? 2 : 1, unrealProjectId: editorId, workspace, expectedEditorRevision: revision,
      levelIds, ...(assets.length ? { assets } : {}), operation } };
}
function approve(tasks) {
  const planId = id(), proposalId = id();
  store.propose({ projectId, planId, proposalId, expectedPlanRevision: null, bibleRevision: 0, reason: 'Explicit synthetic owner approval',
    plan: { schemaVersion: 1, title: 'OBJ production fixture', requirements: [requirement], tasks } });
  new ProductionStore(memory).decide(proposalId, 0, true);
  return planId;
}
const job = (planId, item) => store.listJobs(projectId, planId, 0).jobs.find(row => row.task_id === item.id);
async function run(planId, item) {
  store.queue({ projectId, jobId: job(planId, item).id, requestId: id() });
  const result = await store.runNext({ projectId, planId, planRevision: 0, requestId: id() });
  assert.equal(result.jobId, job(planId, item).id); assert.equal(result.status, 'succeeded', JSON.stringify(result));
  return store.evidence(projectId, result.jobId).artifacts[0].payload;
}
const transform = { position: [100, 200, 300], rotation: [0, 0, 0], scale: [1, 1, 1] };
const apply = changes => unreal.apply({ projectId: editorId, operationId: id(), expectedRevision: unreal.state().revision, changes });
function createPlan(pin) {
  const level = id(), actor = id(), revision = unreal.state().revision;
  const create = task('unreal.create_level', revision, [level], { kind: 'apply', changes: [{ kind: 'create_level', levelId: level }] });
  const place = task('unreal.place_static_mesh', revision + 1, [level], { kind: 'apply', changes: [{ kind: 'place_static_mesh', levelId: level,
    actorId: actor, assetId: pin.assetId, assetVersion: pin.version, transform }] }, [pin], [create]);
  const inspect = task('unreal.inspect_asset_level', revision + 2, [level], { kind: 'inspect' }, [pin], [place]);
  return { planId: approve([create, place, inspect]), level, actor, create, place, inspect };
}
try {
  const legacy = await registry.register({ assetId: fixture.legacyId, package: '/Game/AAAAssets/FixtureCylinder', expectedEditorRevision: 0, expectedBibleRevision: 0 });
  const baseline = unreal.observe(), priorRow = registry.row(fixture.legacyId), oldGrant = memory.grant;
  unreal.close(); enableUnrealAssetImports(fixture.editor.grantFile, memory);
  assert.throws(() => memory.authorize(projectId), { code: 'UNAUTHORIZED' });
  memory.close(); memory = new GameMemory(fixture.memory.grantFile); unreal = new UnrealProject(fixture.editor.grantFile);
  store = new ProductionStore(memory, { unreal }); registry = unreal.assetRegistry; importer = new AssetImporter(registry);
  assert.equal(unreal.project.schemaVersion, 5); assert.equal(memory.db.prepare('SELECT schema_version FROM production_meta').get().schema_version, 5);
  assert.equal(memory.grant.grantRevision, oldGrant.grantRevision + 1); assert.deepEqual(registry.row(fixture.legacyId), priorRow);
  const previous = resolve('dist/0.1.4-final/codex-marketplace/plugins/aaa-game-builder/runtime');
  const { UnrealProject: OlderEditor } = await import(pathToFileURL(join(previous, 'core/state/unreal-project.mjs')));
  assert.throws(() => new OlderEditor(fixture.editor.grantFile));
  assert(equalInventory(baseline, unreal.observe()));
  const independentTask = task('unreal.inspect_registered_assets', 0, [], { kind: 'inspect_assets' }, [bindingForAsset(legacy)]);
  const independentPlan = approve([independentTask]); await run(independentPlan, independentTask);
  console.log('PASS actual legacy registration, schema-5 owner migration, prior runtime fencing and independent accepted asset');

  const req = input('SourceAssets/Original 1.obj');
  assert.throws(() => importer.inspectSource(editorId, '../outside.obj', materialPackage));
  const hardlink = join(workspace, 'SourceAssets/Hardlink.obj');
  linkSync(join(workspace, req.source.path), hardlink);
  try { assert.throws(() => importer.inspectSource(editorId, 'SourceAssets/Hardlink.obj', materialPackage)); }
  finally { unlinkSync(hardlink); }
  await assert.rejects(importer.propose({ ...req, expectedEditorRevision: 99 }), { code: 'STALE_ASSET' });
  await assert.rejects(importer.propose({ ...req, source: { ...req.source, digest: '0'.repeat(64) } }), { code: 'SOURCE_CHANGED' });
  const client = new Client({ name: 'obj-import-fixture', version: '1' });
  let review;
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve('mcp-server/server.mjs'), '--memory-grant', fixture.memory.grantFile, '--unreal-grant', fixture.editor.grantFile], cwd: workspace }));
    const tools = (await client.listTools()).tools.map(tool => tool.name);
    assert(tools.includes('unreal_asset_import_propose') && tools.includes('unreal_asset_source_inspect'));
    assert(!tools.some(name => name.includes('approve_import') || name.includes('activate_version')));
    const foreign = await client.callTool({ name: 'unreal_asset_source_inspect', arguments: { projectId: id(), sourcePath: req.source.path, materialPackage } });
    assert(foreign.isError);
    const result = await client.callTool({ name: 'unreal_asset_import_propose', arguments: { projectId: editorId, ...req } }, undefined, { timeout: 420_000 });
    assert(!result.isError, JSON.stringify(result)); review = JSON.parse(result.content[0].text);
  } finally { await client.close(); }
  assert.equal(review.status, 'pending'); assert.equal(review.candidate.importGeometry.triangles, 4);
  assert(equalInventory(baseline, unreal.observe())); assert.equal(registry.row(fixture.assetId), null);
  assert.equal((await importer.propose(req)).replayed, true);
  await assert.rejects(importer.propose({ ...req, assetId: fixture.independentId }), { code: 'ID_CONFLICT' });
  assert.throws(() => registry.decideVersion({ proposalId: review.proposalId, proposalDigest: review.proposalDigest, approve: true }), { code: 'IMPORT_APPROVAL_REQUIRED' });
  assert.throws(() => importer.approve({ ...approval(review), proposalDigest: '0'.repeat(64) }), { code: 'ID_CONFLICT' });
  for (const file of [join(workspace, req.source.path), join(unreal.directory(req.proposalId), 'source.obj'), join(workspace, 'Content/AAAAssets/FixtureMaterial.uasset')]) {
    const saved = readFileSync(file);
    try { writeFileSync(file, 'Controlled changed source, snapshot or material'); assert.throws(() => importer.approve(approval(review))); }
    finally { writeFileSync(file, saved); }
  }
  console.log('PASS real MCP original OBJ staged import/reopen, exact geometry, unauthorized path/link/schema, changed source/snapshot/material, and digest review fences');

  const target = join(workspace, 'Content', review.candidate.package.slice(6) + '.uasset');
  const partial = approval(review);
  const broken = new UnrealProject(fixture.editor.grantFile, { publisher: (...args) => { publishResource(...args); throw new Error('Controlled failure after real package publication'); } });
  try { assert.throws(() => new AssetImporter(new AssetRegistry(broken, memory)).approve(partial), { code: 'RECOVERY_REQUIRED' }); }
  finally { broken.close(); }
  assert(existsSync(target)); assert.equal(registry.row(fixture.assetId), null);
  assert.equal(unreal.pending().status, 'publishing');
  const candidateBytes = readFileSync(target);
  try { writeFileSync(target, 'Unknown external change'); await assert.rejects(unreal.recover(), { code: 'RECOVERY_CONFLICT' }); }
  finally { writeFileSync(target, candidateBytes); }
  await unreal.recover(); assert(!existsSync(target)); assert(equalInventory(baseline, unreal.observe()));
  assert.throws(() => importer.approve(partial), { code: 'TERMINAL_OPERATION' });
  const failing = approval(review);
  unreal.db.exec("CREATE TEMP TRIGGER controlled_registry_failure BEFORE INSERT ON registered_assets BEGIN SELECT RAISE(ABORT,'controlled registry failure'); END;");
  try { assert.throws(() => importer.approve(failing), { code: 'RECOVERY_REQUIRED' }); }
  finally { unreal.db.exec('DROP TRIGGER controlled_registry_failure'); }
  assert(existsSync(target)); assert.equal(registry.row(fixture.assetId), null); assert.equal(unreal.state().revision, 0);
  await unreal.recover(); assert(!existsSync(target)); assert(equalInventory(baseline, unreal.observe()));
  assert.equal(registry.versionProposal(editorId, review.proposalId).status, 'pending');
  const decision = approval(review);
  const child = spawnSync(process.execPath, [resolve('tests/integration/obj-import.mjs'), workspace, '--lost-ack', JSON.stringify(decision)], { encoding: 'utf8', timeout: 120_000, windowsHide: true });
  assert.equal(child.status, 91, child.stderr);
  const receipt = importer.approve(decision); assert(receipt.replayed); assert.equal(receipt.revision, 1);
  assert.equal(unreal.state().revision, 1); assert(existsSync(target));
  const first = registry.read(editorId, fixture.assetId, 1); assert.equal(first.recordDigest, receipt.assetImport.recordDigest);
  assert.equal(first.source.kind, 'local_obj'); assert.equal(first.source.digest, req.source.digest);
  assert.throws(() => importer.approve(approval(review)), { code: 'DECISION_EXISTS' });
  await assert.rejects(unreal.rollback({ projectId: editorId, operationId: id(), expectedRevision: 1, checkpointId: receipt.checkpointId }), { code: 'INVALID_CHECKPOINT' });
  assert.equal(registry.read(editorId, fixture.assetId, 1).recordDigest, first.recordDigest);
  console.log('PASS genuine package publication faults, ambiguous mutation refusal, registry commit rollback, owner recovery, lost acknowledgement replay and immutable committed package protection');

  const initial = createPlan(bindingForAsset(first)); await run(initial.planId, initial.create); await run(initial.planId, initial.place);
  const initialReceipt = await run(initial.planId, initial.inspect);
  assert.equal(initialReceipt.receipt.levels[0].actors[0].assetVersion, 1);
  const secondRequest = input('SourceAssets/Original 2.obj', fixture.assetId, 2, 1);
  const secondReview = await importer.propose(secondRequest);
  const secondReceipt = importer.approve(approval(secondReview));
  const second = registry.read(editorId, fixture.assetId, 2); assert.equal(second.recordDigest, secondReceipt.assetImport.recordDigest);
  assert.equal(registry.activeVersion(fixture.assetId), 1); assert.notEqual(second.mesh.object, first.mesh.object);
  await assert.rejects(apply([{ kind: 'place_static_mesh', levelId: initial.level, actorId: id(), assetId: fixture.assetId, assetVersion: 2, transform }]), { code: 'STALE_ASSET_VERSION' });
  registry.activateVersion({ assetId: fixture.assetId, version: 2, recordDigest: second.recordDigest, expectedActiveVersion: 1,
    expectedBibleRevision: 0, expectedEditorRevision: unreal.state().revision });
  const next = createPlan(bindingForAsset(second)); await run(next.planId, next.create); const placed = await run(next.planId, next.place); const reopened = await run(next.planId, next.inspect);
  assert.equal(reopened.receipt.levels[0].actors[0].assetVersion, 2);
  assert.equal(reopened.receipt.levels[0].actors[0].mesh, second.mesh.object);
  const packageState = unreal.observe();
  await unreal.rollback({ projectId: editorId, operationId: id(), expectedRevision: unreal.state().revision, checkpointId: placed.checkpointId });
  assert.equal(job(next.planId, next.place).status, 'invalidated');
  assert.equal(job(initial.planId, initial.inspect).status, 'succeeded');
  assert.equal(job(independentPlan, independentTask).status, 'succeeded');
  for (const [name, value] of Object.entries(packageState).filter(([name]) => name.endsWith('.uasset'))) assert.equal(unreal.observe()[name], value);
  assert.deepEqual(registry.history(editorId, fixture.assetId).map(row => row.recordDigest), [first.recordDigest, second.recordDigest]);
  assert.equal((await unreal.inspect(editorId, [initial.level])).levels[0].actors[0].assetVersion, 1);
  const snapshot = join(unreal.directory(second.operationId), 'source.obj'), original = readFileSync(snapshot);
  try { writeFileSync(snapshot, 'Controlled snapshot drift'); assert.throws(() => registry.read(editorId, fixture.assetId, 2)); assert.equal(registry.read(editorId, fixture.assetId, 1).recordDigest, first.recordDigest); }
  finally { writeFileSync(snapshot, original); }
  assert.equal(registry.read(editorId, fixture.assetId, 2).recordDigest, second.recordDigest);
  assert.deepEqual(registry.row(fixture.legacyId), priorRow);
  console.log('PASS genuine imported versions 1 and 2, explicit activation, exact-version production placement/reopen/rollback, historical package and snapshot integrity, independent evidence preserved');
} finally { unreal.close(); memory.close(); }
