import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject, enableUnrealAssetVersions } from '../../core/state/unreal-project.mjs';
import { AssetRegistry } from '../../core/state/asset-registry.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { bindingForAsset } from '../../core/schemas/asset-registry.mjs';
import { equalInventory } from '../../core/state/unreal-inventory.mjs';

const workspace = resolve(process.argv[2]);
const fixture = JSON.parse(readFileSync(join(workspace, 'asset-fixture.json')));
let memory = new GameMemory(fixture.memory.grantFile);
let unreal = new UnrealProject(fixture.editor.grantFile);
let registry = new AssetRegistry(unreal, memory), store;
const projectId = memory.grant.projectId, unrealProjectId = unreal.project.id;
const [logical, alternate, independent] = fixture.assets;
const transform = { position: [30, 60, 90], rotation: [0, 0, 15], scale: [1, 1, 1] };
const persisted = value => JSON.parse(JSON.stringify(value));
const requirement = { id: id(), description: 'Disposable asset version evolution', bibleEntityIds: [] };
const register = asset => registry.register({ assetId: asset.id, package: asset.package, expectedEditorRevision: 0, expectedBibleRevision: 0 });
const apply = changes => unreal.apply({ projectId: unrealProjectId, operationId: id(), expectedRevision: unreal.state().revision, changes });
const proposal = (packageName = alternate.package) => ({ proposalId: id(), assetId: logical.id, package: packageName,
  expectedEditorRevision: unreal.state().revision, expectedBibleRevision: 0, expectedActiveVersion: 1 });
const owner = (command, ...arguments_) => {
  const result = spawnSync(process.execPath, [resolve('scripts/asset-registry.mjs'), command, '--memory-grant', fixture.memory.grantFile,
    '--unreal-grant', fixture.editor.grantFile, ...arguments_], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
};
function task(executor, revision, levelIds, operation, assets, dependencies = []) {
  const artifactId = id();
  return { id: id(), title: executor, description: 'Original disposable version-aware work', requirementIds: [requirement.id],
    dependsOnTaskIds: dependencies.map(item => item.id), executor, requiredCapabilities: [executor],
    authorizationScopes: ['bible.read', 'evidence.write', 'unreal.read', 'unreal.execute', ...(operation.kind === 'apply' ? ['unreal.write'] : [])],
    bibleInputs: { game: true, worldRules: false, entityIds: [...new Set(assets.map(asset => asset.assetId))] },
    expectedArtifacts: [{ id: artifactId, kind: 'unreal_receipt', description: 'Verified editor receipt' }],
    acceptanceCriteria: [{ id: id(), description: 'Receipt exists', check: 'artifact_present', artifactId }], maxAttempts: 1, timeoutMs: 240_000,
    external: { schemaVersion: assets.length ? 2 : 1, unrealProjectId, workspace, expectedEditorRevision: revision, levelIds,
      ...(assets.length ? { assets } : {}), operation } };
}
function approve(tasks) {
  const planId = id(), proposalId = id();
  store.propose({ projectId, planId, proposalId, expectedPlanRevision: null, bibleRevision: 0, reason: 'Disposable approved version test',
    plan: { schemaVersion: 1, title: 'Version-aware fixture', requirements: [requirement], tasks } });
  new ProductionStore(memory).decide(proposalId, 0, true);
  return planId;
}
const job = (planId, item) => store.listJobs(projectId, planId, 0).jobs.find(row => row.task_id === item.id);
const queue = (planId, item) => store.queue({ projectId, jobId: job(planId, item).id, requestId: id() });
async function run(planId, item) {
  queue(planId, item);
  const result = await store.runNext({ projectId, planId, planRevision: 0, requestId: id() });
  assert.equal(result.jobId, job(planId, item).id);
  assert.equal(result.status, 'succeeded', JSON.stringify(result));
  return store.evidence(projectId, result.jobId).artifacts[0].payload;
}
const placement = (levelId, actorId, assetVersion) => ({ kind: 'place_static_mesh', levelId, actorId, assetId: logical.id, assetVersion, transform });
try {
  unreal.assetRegistry = registry;
  const first = await register(logical), other = await register(independent);
  const initialRow = registry.row(logical.id);
  const version1 = bindingForAsset(first), independentPin = bindingForAsset(other);
  const initial = unreal.observe();
  const levelA = id(), oldActor = id(), upgradeLevel = id(), upgradeActor = id();
  const starting = await apply([{ kind: 'create_level', levelId: levelA }, placement(levelA, oldActor, 1),
    { kind: 'create_level', levelId: upgradeLevel }, placement(upgradeLevel, upgradeActor, 1)]);
  const oldGuid = starting.levels.find(level => level.levelId === levelA).actors[0].engineGuid;
  const originalUpgradeActor = starting.levels.find(level => level.levelId === upgradeLevel).actors[0];
  unreal.close();
  assert.equal(enableUnrealAssetVersions(fixture.editor.grantFile, memory).schemaVersion, 4);
  memory.close(); memory = new GameMemory(fixture.memory.grantFile);
  assert.equal(memory.db.prepare('SELECT schema_version FROM production_meta').get().schema_version, 4);
  unreal = new UnrealProject(fixture.editor.grantFile);
  store = new ProductionStore(memory, { unreal }); registry = unreal.assetRegistry;
  const previousRuntime = resolve('dist/0.1.4-final/codex-marketplace/plugins/aaa-game-builder/runtime');
  const { UnrealProject: OlderEditor } = await import(pathToFileURL(join(previousRuntime, 'core/state/unreal-project.mjs')));
  assert.throws(() => new OlderEditor(fixture.editor.grantFile));
  assert.deepEqual(registry.row(logical.id), initialRow);
  // An independent accepted asset-only observation has no relation to the new version.
  const independentTask = task('unreal.inspect_registered_assets', 1, [], { kind: 'inspect_assets' }, [independentPin]);
  const independentPlan = approve([independentTask]);
  await run(independentPlan, independentTask);
  const staleTask = task('unreal.place_static_mesh', 1, [levelA], { kind: 'apply', changes: [placement(levelA, id(), 1)] }, [version1]);
  const stalePlan = approve([staleTask]); queue(stalePlan, staleTask);
  console.log('PASS real v1 actor, explicit grant upgrade, historical row preserved and previous package fenced');

  // Review an actual staged candidate, reject it locally, then exercise the
  // agent-facing proposal route with no approval or activation MCP tools.
  const rejected = await registry.proposeVersion(proposal());
  assert.equal(owner('reject-version', '--proposal', rejected.proposalId, '--proposal-digest', rejected.proposalDigest).status, 'rejected');
  const client = new Client({ name: 'asset-version-fixture', version: '1' });
  const req = proposal();
  let review;
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve('mcp-server/server.mjs'),
      '--memory-grant', fixture.memory.grantFile, '--unreal-grant', fixture.editor.grantFile], cwd: workspace }));
    const tools = (await client.listTools()).tools.map(tool => tool.name);
    assert(tools.includes('unreal_asset_version_propose') && tools.includes('unreal_asset_history'));
    assert(!tools.some(name => name.includes('approve_version') || name.includes('activate_version')));
    const result = await client.callTool({ name: 'unreal_asset_version_propose', arguments: { projectId: unrealProjectId, ...req } });
    assert(!result.isError, JSON.stringify(result));
    review = JSON.parse(result.content[0].text);
    assert.equal(review.status, 'pending');
  } finally { await client.close(); }
  assert.equal(review.candidate.version, 2);
  assert.equal(review.candidate.lineage.parentRecordDigest, first.recordDigest);
  assert.notEqual(review.candidate.mesh.object, first.mesh.object);
  assert.equal((await registry.proposeVersion(req)).replayed, true);
  await assert.rejects(registry.proposeVersion({ ...req, package: independent.package }), { code: 'ID_CONFLICT' });
  await assert.rejects(registry.proposeVersion(proposal(logical.package)), { code: 'ASSET_CONFLICT' });
  assert.throws(() => registry.decideVersion({ proposalId: review.proposalId, proposalDigest: '0'.repeat(64), approve: true }), { code: 'ID_CONFLICT' });
  const source = join(workspace, 'Content', review.candidate.source.file), saved = readFileSync(source);
  try {
    writeFileSync(source, 'Controlled candidate package modification');
    assert.throws(() => registry.decideVersion({ proposalId: review.proposalId, proposalDigest: review.proposalDigest, approve: true }));
    assert.equal(registry.versionProposal(unrealProjectId, review.proposalId).status, 'pending');
  } finally { writeFileSync(source, saved); }
  const approved = owner('approve-version', '--proposal', review.proposalId, '--proposal-digest', review.proposalDigest, '--approve');
  assert.throws(() => registry.decideVersion({ proposalId: review.proposalId, proposalDigest: review.proposalDigest, approve: true }), { code: 'DECISION_EXISTS' });
  assert.equal(registry.activeVersion(logical.id), 1);
  const second = registry.read(unrealProjectId, logical.id, 2), version2 = bindingForAsset(second);
  assert.equal(second.recordDigest, approved.recordDigest);
  assert.equal(second.proposalDigest, review.proposalDigest);
  await assert.rejects(apply([placement(levelA, id(), 2)]), { code: 'STALE_ASSET_VERSION' });
  const activation = { assetId: logical.id, version: 2, expectedActiveVersion: 1, expectedEditorRevision: 1,
    expectedBibleRevision: 0, recordDigest: second.recordDigest };
  assert.throws(() => registry.activateVersion({ ...activation, recordDigest: '0'.repeat(64) }), { code: 'STALE_ASSET' });
  const activated = owner('activate-version', '--asset', logical.id, '--version', '2', '--expected-active-version', '1',
    '--expected-editor-revision', '1', '--expected-bible-revision', '0', '--record-digest', second.recordDigest, '--approve');
  assert.equal(activated.version, 2);
  assert(registry.activateVersion(activation).replayed);
  assert.equal(registry.list(unrealProjectId).find(asset => asset.assetId === logical.id).version, 2);
  assert.deepEqual(registry.history(unrealProjectId, logical.id).map(row => row.selection), ['historical', 'active']);
  assert.deepEqual(registry.row(logical.id), initialRow);
  assert.equal(job(stalePlan, staleTask).status, 'invalidated');
  assert.equal(job(independentPlan, independentTask).status, 'succeeded');
  await assert.rejects(apply([placement(levelA, id(), 1)]), { code: 'STALE_ASSET_VERSION' });
  await assert.rejects(registry.proposeVersion(proposal()), { code: 'STALE_ASSET' });
  console.log('PASS actual staged owner review, MCP proposal, rejection, exact digest approval and activation, changed candidate rejection, stale placement invalidation');

  const newActor = id();
  await apply([placement(levelA, newActor, 2)]);
  const mixed = await unreal.inspect(unrealProjectId, [levelA]);
  const actors = mixed.levels[0].actors;
  assert.equal(actors.find(actor => actor.actorId === oldActor).engineGuid, oldGuid);
  assert.equal(actors.find(actor => actor.actorId === oldActor).assetVersion, 1);
  assert.equal(actors.find(actor => actor.actorId === newActor).assetVersion, 2);
  const mixedTask = task('unreal.inspect_asset_level', 2, [levelA], { kind: 'inspect' }, [version2, version1]);
  const mixedPlan = approve([mixedTask]);
  assert.equal(memory.db.prepare('SELECT schema_version FROM production_meta').get().schema_version, 4);
  const mixedEvidence = await run(mixedPlan, mixedTask);
  assert.deepEqual(mixedEvidence.receipt.levels, persisted(mixed.levels));
  const { GameMemory: OldMemory } = await import(pathToFileURL(join(previousRuntime, 'core/state/game-memory.mjs')));
  const { ProductionStore: OldProduction } = await import(pathToFileURL(join(previousRuntime, 'core/orchestration/production-store.mjs')));
  const oldMemory = new OldMemory(fixture.memory.grantFile);
  try { assert.throws(() => new OldProduction(oldMemory), { code: 'UNSUPPORTED_SCHEMA' }); } finally { oldMemory.close(); }
  const upgradeChange = { kind: 'upgrade_static_mesh', levelId: upgradeLevel, actorId: upgradeActor, assetId: logical.id, fromAssetVersion: 1, assetVersion: 2 };
  await assert.rejects(apply([upgradeChange]), { code: 'ASSET_UPGRADE_APPROVAL_REQUIRED' });
  const upgrade = task('unreal.upgrade_static_mesh', 2, [upgradeLevel], { kind: 'apply', changes: [upgradeChange] }, [version1, version2]);
  assert.throws(() => approve([{ ...upgrade, external: { ...upgrade.external, assets: [version2] } }]));
  const upgradePlan = approve([upgrade]);
  const upgraded = await run(upgradePlan, upgrade);
  const upgradedActor = upgraded.receipt.levels[0].actors[0];
  assert.equal(upgradedActor.assetVersion, 2);
  assert.equal(upgradedActor.mesh, second.mesh.object);
  assert.equal(upgradedActor.engineGuid, originalUpgradeActor.engineGuid);
  assert.deepEqual(upgradedActor.transform, persisted(originalUpgradeActor.transform));
  await unreal.rollback({ projectId: unrealProjectId, operationId: id(), expectedRevision: 3, checkpointId: upgraded.checkpointId });
  assert.equal(job(upgradePlan, upgrade).status, 'invalidated');
  assert.deepEqual(persisted((await unreal.inspect(unrealProjectId, [upgradeLevel])).levels[0].actors[0]), persisted(originalUpgradeActor));
  assert.equal(job(mixedPlan, mixedTask).status, 'succeeded');
  console.log('PASS owner-approved actual actor upgrade, exact source/destination, stable GUID/transform, rollback to historical version and unrelated accepted evidence');
  const levelB = id(), actorB = id();
  const create = task('unreal.create_level', 4, [levelB], { kind: 'apply', changes: [{ kind: 'create_level', levelId: levelB }] }, []);
  const place = task('unreal.place_static_mesh', 5, [levelB], { kind: 'apply', changes: [placement(levelB, actorB, 2)] }, [version2], [create]);
  const verify = task('unreal.inspect_asset_level', 6, [levelB], { kind: 'inspect' }, [version2], [place]);
  const plan = approve([create, place, verify]);
  await run(plan, create); const receipt = await run(plan, place); const reopened = await run(plan, verify);
  assert.equal(reopened.receipt.levels[0].actors[0].assetVersion, 2);
  assert.equal(reopened.receipt.levels[0].actors[0].mesh, second.mesh.object);
  await unreal.rollback({ projectId: unrealProjectId, operationId: id(), expectedRevision: 6, checkpointId: receipt.checkpointId });
  assert.equal(job(plan, place).status, 'invalidated');
  assert.equal(job(mixedPlan, mixedTask).status, 'succeeded');
  assert.equal(job(independentPlan, independentTask).status, 'succeeded');
  for (const [name, digest] of Object.entries(initial)) assert.equal(unreal.observe()[name], digest);
  assert.deepEqual(registry.row(logical.id), initialRow);
  assert.equal(registry.read(unrealProjectId, logical.id, 2).recordDigest, second.recordDigest);
  assert.deepEqual(persisted((await unreal.inspect(unrealProjectId, [levelA])).levels), persisted(mixed.levels));
  console.log('PASS genuine mixed-version actor preservation, exact version-2 production receipts, old journal fencing and rollback preserving historical packages and unrelated accepted work');
} finally { unreal.close(); memory.close(); }
