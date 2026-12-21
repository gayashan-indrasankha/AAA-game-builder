import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { bindingForAsset } from '../../core/schemas/asset-registry.mjs';
import { productionPlanSchema } from '../../core/schemas/production-plan.mjs';
import { fileDigest } from '../../core/state/unreal-inventory.mjs';
import { levelFile } from '../../core/schemas/unreal-operation.mjs';

const workspace = resolve(process.argv[2]);
const fixture = JSON.parse(readFileSync(join(workspace, 'asset-fixture.json')));
const memory = new GameMemory(fixture.memory.grantFile), unreal = new UnrealProject(fixture.editor.grantFile);
const projectId = memory.grant.projectId, unrealProjectId = unreal.project.id;
const store = new ProductionStore(memory, { unreal, afterEditorCommit: process.argv[3] ? () => process.exit(91) : undefined });
if (process.argv[3]) {
  await store.runNext(JSON.parse(process.argv[3]));
  process.exit(0);
}
const registry = unreal.assetRegistry;
const requirement = { id: id(), description: 'Build original fixture with approved local meshes', bibleEntityIds: [] };
const transform = { position: [10, 20, 30], rotation: [0, 0, 0], scale: [1, 1, 1] };
const moved = { position: [300, 90, 10], rotation: [10, 20, 30], scale: [1, 2, 1] };
function task(executor, revision, levelIds, operation, assets = [], dependencies = []) {
  const artifactId = id();
  return { id: id(), title: executor, description: 'Approved fixture operation', requirementIds: [requirement.id],
    dependsOnTaskIds: dependencies.map(item => item.id), executor, requiredCapabilities: [executor],
    authorizationScopes: ['bible.read', 'evidence.write', 'unreal.read', 'unreal.execute', ...(operation.kind === 'apply' ? ['unreal.write'] : [])],
    bibleInputs: { game: true, worldRules: false, entityIds: assets.map(asset => asset.assetId) },
    expectedArtifacts: [{ id: artifactId, kind: 'unreal_receipt', description: 'Verified editor receipt' }],
    acceptanceCriteria: [{ id: id(), description: 'Receipt exists', check: 'artifact_present', artifactId }], maxAttempts: 2, timeoutMs: 240_000,
    external: { schemaVersion: assets.length ? 2 : 1, unrealProjectId, workspace, expectedEditorRevision: revision, levelIds,
      ...(assets.length ? { assets } : {}), operation } };
}
const document = tasks => ({ schemaVersion: 1, title: 'Asset production fixture', requirements: [requirement], tasks });
function propose(tasks) {
  const planId = id(), proposalId = id();
  store.propose({ projectId, planId, proposalId, expectedPlanRevision: null, bibleRevision: 0, reason: 'Disposable owner test', plan: document(tasks) });
  return { planId, proposalId };
}
function approve(tasks) {
  const { planId, proposalId } = propose(tasks);
  // Exercise the unbound local owner entry point used by the production CLI.
  new ProductionStore(memory).decide(proposalId, 0, true);
  return planId;
}
const jobs = planId => store.listJobs(projectId, planId, 0).jobs;
const job = (planId, item) => jobs(planId).find(row => row.task_id === item.id);
const queue = (planId, item) => store.queue({ projectId, jobId: job(planId, item).id, requestId: id() });
const runInput = planId => ({ projectId, planId, planRevision: 0, requestId: id() });
const evidence = (planId, item) => store.evidence(projectId, job(planId, item).id);
const receipt = (planId, item) => evidence(planId, item).artifacts[0].payload.receipt;
async function run(planId, item) {
  const result = await store.runNext(runInput(planId));
  assert.equal(result.jobId, job(planId, item).id);
  assert.equal(result.status, 'succeeded', JSON.stringify(result));
  return result;
}
try {
  const records = [];
  for (const asset of fixture.assets) records.push(await registry.register({ assetId: asset.id, package: asset.package,
    expectedEditorRevision: 0, expectedBibleRevision: 0 }));
  assert.equal(records.length, 3);
  const [sphere, cone, cylinder] = records.map(bindingForAsset);
  assert.equal(records[0].mesh.materials[0], records[1].mesh.materials[0]);
  assert.notEqual(records[0].mesh.materials[0], records[2].mesh.materials[0]);
  const [a, b, c] = [id(), id(), id()], actor = id(), second = id(), coneActor = id(), independentActor = id();
  const create = task('unreal.create_level', 0, [a, b, c], { kind: 'apply', changes: [a, b, c].map(levelId => ({ kind: 'create_level', levelId })) });
  const placement = (levelId, actorId, asset) => ({ kind: 'place_static_mesh', levelId, actorId, assetId: asset.assetId, assetVersion: 1, transform });
  const place = task('unreal.place_static_mesh', 1, [a], { kind: 'apply', changes: [placement(a, actor, sphere), placement(a, second, sphere)] }, [sphere], [create]);
  const placeCone = task('unreal.place_static_mesh', 2, [b], { kind: 'apply', changes: [placement(b, coneActor, cone)] }, [cone], [create]);
  const placeIndependent = task('unreal.place_static_mesh', 3, [c], { kind: 'apply', changes: [placement(c, independentActor, cylinder)] }, [cylinder], [create]);
  const move = task('unreal.set_asset_transform', 4, [a], { kind: 'apply', changes: [{ kind: 'set_transform', levelId: a, actorId: actor, transform: moved }] }, [sphere], [place]);
  const verify = task('unreal.inspect_asset_level', 5, [a], { kind: 'inspect' }, [sphere], [move]);
  const inspect = task('unreal.inspect_registered_assets', 5, [], { kind: 'inspect_assets' }, [sphere, cone], [verify, placeCone]);
  const consumer = { ...structuredClone(verify), id: id(), title: 'Canon consumer', executor: 'canon.snapshot', requiredCapabilities: ['canon.snapshot'],
    authorizationScopes: ['bible.read', 'evidence.write'], dependsOnTaskIds: [inspect.id], expectedArtifacts: [{ id: id(), kind: 'canon_snapshot', description: 'Canon evidence' }], acceptanceCriteria: [], timeoutMs: 1000 };
  delete consumer.external;
  consumer.acceptanceCriteria = [{ id: id(), description: 'Snapshot exists', check: 'artifact_present', artifactId: consumer.expectedArtifacts[0].id }];
  const missing = structuredClone(place); missing.external.assets = [cone];
  assert.equal(productionPlanSchema.safeParse(document([create, missing])).success, false);
  const corrupt = structuredClone(place); corrupt.external.assets[0].recordDigest = '0'.repeat(64);
  assert.throws(() => propose([create, corrupt]), { code: 'STALE_ASSET' });
  const plan = approve([create, place, placeCone, placeIndependent, move, verify, inspect, consumer]);
  assert.equal(memory.db.prepare('SELECT schema_version FROM production_meta').get().schema_version, 3);
  assert.equal(queue(plan, place).status, 'blocked');
  queue(plan, create);
  await run(plan, create);
  // Real controller exit after durable UE commit, before production acceptance.
  const request = runInput(plan);
  const child = spawnSync(process.execPath, [resolve('tests/integration/asset-production.mjs'), workspace, JSON.stringify(request)], { encoding: 'utf8', timeout: 300_000 });
  assert.equal(child.status, 91, child.stderr);
  const first = job(plan, place), link = evidence(plan, place).externalAttempts[0];
  assert.equal(link.status, 'pending');
  assert.equal(unreal.evidence(unrealProjectId, link.operation_id).status, 'committed');
  assert.equal(store.recover({ projectId, jobId: first.id, requestId: id() }).status, 'succeeded');
  assert.equal((await store.runNext(request)).operationId, link.operation_id);
  assert.equal(unreal.state().revision, 2);
  console.log('PASS asset placement, exact durable attempt identity, actual controller exit and committed receipt recovery');
  for (const item of [placeCone, placeIndependent, move, verify, inspect, consumer]) { queue(plan, item); await run(plan, item); }
  const actors = receipt(plan, verify).levels[0].actors;
  assert.equal(actors.length, 2);
  assert(actors.every(item => item.assetId === sphere.assetId && item.mesh === records[0].mesh.object && item.materials[0] === records[0].mesh.materials[0]));
  assert.deepEqual(actors.find(item => item.actorId === actor).transform.position, moved.position);
  assert.equal(actors.find(item => item.actorId === actor).engineGuid, receipt(plan, place).levels[0].actors.find(item => item.actorId === actor).engineGuid);
  assert.equal(receipt(plan, inspect).meshReports.length, 2);
  assert.equal(evidence(plan, place).artifacts[0].payload.assetDependencies[0].recordDigest, sphere.recordDigest);
  console.log('PASS real sphere/cone/cylinder placement, repeated mesh, transform, reopened identity, registered mesh inspection and dependent local executor');
  const legacy = task('unreal.inspect', 5, [a], { kind: 'inspect' });
  const legacyPlan = approve([legacy]); queue(legacyPlan, legacy);
  assert.equal((await store.runNext(runInput(legacyPlan))).status, 'failed');
  const incomplete = task('unreal.inspect_asset_level', 5, [a, b], { kind: 'inspect' }, [sphere]);
  const incompletePlan = approve([incomplete]); queue(incompletePlan, incomplete);
  assert.equal((await store.runNext(runInput(incompletePlan))).status, 'failed');
  console.log('PASS stale registry digest, missing placement binding and incomplete/legacy level scope rejected');
  const unbound = new ProductionStore(memory);
  assert.equal(unbound.evidence(projectId, first.id).externalVerified, false);
  const material = records[0].dependencies.find(dep => dep.class === 'Material').resource;
  const materialFile = join(workspace, 'Content', material.file), baseline = readFileSync(materialFile);
  const independentMap = fileDigest(join(workspace, levelFile(c)));
  try {
    writeFileSync(materialFile, 'Controlled external shared material drift');
    const states = jobs(plan);
    for (const item of [place, placeCone, move, verify, inspect, consumer]) assert.equal(states.find(row => row.task_id === item.id).status, 'invalidated', item.title);
    assert.equal(states.find(row => row.task_id === placeIndependent.id).status, 'succeeded');
    assert.equal(fileDigest(join(workspace, levelFile(c))), independentMap);
    assert.equal(store.listJobs(projectId, plan, 0).externalVerified, false);
  } finally { writeFileSync(materialFile, baseline); }
  assert.equal(job(plan, place).status, 'invalidated');
  assert.equal(job(plan, placeIndependent).status, 'succeeded');
  console.log('PASS controlled shared material drift invalidates both dependent meshes and transitive consumers, preserves independent accepted map/artifact');
  const checkpoint = receipt(plan, move).checkpointId;
  await unreal.rollback({ projectId: unrealProjectId, operationId: id(), expectedRevision: 5, checkpointId: checkpoint });
  assert.equal(registry.read(unrealProjectId, sphere.assetId).recordDigest, sphere.recordDigest);
  assert.equal(registry.read(unrealProjectId, cone.assetId).recordDigest, cone.recordDigest);
  assert.equal(registry.read(unrealProjectId, cylinder.assetId).recordDigest, cylinder.recordDigest);
  assert.equal(fileDigest(join(workspace, levelFile(c))), independentMap);
  console.log('PASS map rollback preserves all registered mesh/material files and independent accepted map');
} finally { unreal.close(); memory.close(); }
