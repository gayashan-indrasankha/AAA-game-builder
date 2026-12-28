import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject, enableUnrealAssetImports, enableQualityValidation, enableWorldLayout } from '../../core/state/unreal-project.mjs';
import { AssetImporter } from '../../core/state/asset-import.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { WorldLayoutStore } from '../../core/state/world-layout-store.mjs';
import { QualityStore } from '../../core/state/quality-store.mjs';
import { bindingForAsset } from '../../core/schemas/asset-registry.mjs';
import { levelFile } from '../../core/schemas/unreal-operation.mjs';

const workspace = resolve(process.argv[2]), fixture = JSON.parse(readFileSync(join(workspace, 'obj-import-fixture.json')));
let memory = new GameMemory(fixture.memory.grantFile), unreal = new UnrealProject(fixture.editor.grantFile);
const projectId = memory.grant.projectId, editorId = unreal.project.id;
let store, world, quality;
function reopen() {
  memory.close(); unreal.close(); memory = new GameMemory(fixture.memory.grantFile); unreal = new UnrealProject(fixture.editor.grantFile);
  store = new ProductionStore(memory, { unreal });
}
function bind() { world = new WorldLayoutStore(memory, unreal, store); quality = new QualityStore(memory, unreal, store); }
const pose = position => ({ position, rotation: [0, 0, 0], scale: [1, 1, 1] });
const bounds = { min: [-500, -500, -500], max: [500, 500, 500] };
const locationIds = [id(), id(), id()], levelIds = [id(), id(), id()], actorIds = [id(), id(), id()], connectionId = id(), endpointIds = [id(), id()];
try {
  const bible = memory.read(projectId).bible;
  bible.world.locations = locationIds.map((locationId, index) => ({ id: locationId, name: ['West plateau', 'East plateau', 'Remote overlook'][index], description: 'Original disposable spatial fixture', rules: [] }));
  bible.world.connections = [{ id: connectionId, fromLocationId: locationIds[0], toLocationId: locationIds[1], description: 'Reviewed shared gateway' }];
  const canonId = id(); memory.propose({ projectId, proposalId: canonId, expectedRevision: 0, reason: 'Original spatial fixture canon', candidate: bible });
  memory.decide(canonId, 0, true);
  enableUnrealAssetImports(fixture.editor.grantFile, memory); reopen();
  const importer = new AssetImporter(unreal.assetRegistry), source = importer.inspectSource(editorId, 'SourceAssets/Original 1.obj', '/Game/AAAAssets/FixtureMaterial');
  const review = await importer.propose({ proposalId: id(), assetId: fixture.assetId, version: 1, expectedActiveVersion: 0, expectedEditorRevision: source.editorRevision,
    expectedBibleRevision: source.bibleRevision, source: source.source, materialPackage: source.materialPackage, materialDigest: source.materialDigest });
  importer.approve({ operationId: id(), proposalId: review.proposalId, proposalDigest: review.proposalDigest });
  const asset = bindingForAsset(unreal.assetRegistry.read(editorId, fixture.assetId, 1));
  enableQualityValidation(fixture.editor.grantFile, memory); reopen();
  enableWorldLayout(fixture.editor.grantFile, memory); assert.throws(() => memory.authorize(projectId), { code: 'UNAUTHORIZED' }); reopen(); bind();
  assert.equal(unreal.project.schemaVersion, 8);
  const previousRuntime = resolve('dist/0.1.7-final/codex-marketplace/plugins/aaa-game-builder/runtime');
  const { UnrealProject: OldEditor } = await import(pathToFileURL(join(previousRuntime, 'core/state/unreal-project.mjs')));
  const { ProductionStore: OldProduction } = await import(pathToFileURL(join(previousRuntime, 'core/orchestration/production-store.mjs')));
  assert.throws(() => new OldEditor(fixture.editor.grantFile));
  assert.throws(() => new OldProduction(memory), { code: 'UNSUPPORTED_SCHEMA' });
  assert.deepEqual(bindingForAsset(unreal.assetRegistry.read(editorId, fixture.assetId, 1)), asset);
  console.log('PASS real original OBJ import and explicit schema-8 migration with v0.1.7 fencing');
  const layout = { schemaVersion: 1, frame: 'unreal-x-forward-y-right-z-up-centimeters', translationOnly: true, toleranceCm: 1,
    locations: locationIds.map((locationId, i) => ({ locationId, levelId: levelIds[i], origin: [[0,0,0],[1000,0,0],[0,3000,0]][i], localBounds: bounds, sceneIds: [],
      geometry: [{ ...(i === 0 ? { kind: 'registered_mesh', asset } : { kind: 'cube' }), actorId: actorIds[i], transform: pose([0,0,0]) }] })),
    connections: [{ connectionId, fromLocationId: locationIds[0], toLocationId: locationIds[1], traversal: 'bidirectional',
      from: { id: endpointIds[0], local: [500,0,0], world: [500,0,0], heading: 0 }, to: { id: endpointIds[1], local: [-500,0,0], world: [500,0,0], heading: 0 } }],
    requiredRoutes: [{ fromLocationId: locationIds[0], toLocationId: locationIds[1] }] };
  const request = { projectId, unrealProjectId: editorId, worldId: id(), layoutId: id(), proposalId: id(), expectedVersion: null, bibleRevision: 1, reason: 'Owner-reviewed original layout fixture', layout };
  for (const mutate of [candidate => candidate.locations[1].levelId = levelIds[0], candidate => candidate.connections[0].to.world[0] = 505,
    candidate => candidate.requiredRoutes[0].toLocationId = locationIds[2], candidate => candidate.locations[0].localBounds.max[0] = -600,
    candidate => candidate.connections[0].connectionId = id()]) {
    const candidate = structuredClone(request); candidate.proposalId = id(); mutate(candidate.layout);
    assert.throws(() => world.propose(candidate), { code: 'INVALID_WORLD_LAYOUT' });
  }
  assert.throws(() => world.propose({ ...request, projectId: id() }), { code: 'UNAUTHORIZED' });
  const proposal = world.propose(request); assert.equal(world.propose(request).replayed, true);
  assert.throws(() => world.decide({ proposalId: proposal.proposalId, proposalDigest: 'a'.repeat(64), approve: true }), { code: 'WORLD_LAYOUT_INTEGRITY' });
  const approval = world.decide({ proposalId: proposal.proposalId, proposalDigest: proposal.proposalDigest, approve: true }).layout;
  reopen(); bind(); assert.deepEqual(world.read(projectId, request.layoutId, 1), approval);
  const reference = { layoutId: approval.layoutId, version: approval.version, layoutDigest: approval.layoutDigest, expectedEditorRevision: unreal.state().revision };
  const realization = world.compile({ projectId, layout: reference }); assert.equal(world.compile({ projectId, layout: reference }).replayed, true);
  await assert.rejects(store.runNext({ projectId, planId: realization.planId, planRevision: 0, requestId: id() }), { code: 'PLAN_NOT_APPROVED' });
  new ProductionStore(memory).decide(realization.proposalId, 1, true);
  const jobs = store.listJobs(projectId, realization.planId, 0).jobs;
  for (const job of jobs) store.queue({ projectId, jobId: job.id, requestId: id() });
  writeFileSync(join(workspace, 'world-layout-fixture.json'), JSON.stringify({ request, reference, planId: realization.planId, jobs, levelIds, locationIds, endpointIds, asset }));
  console.log('PASS immutable layout, stale/foreign/invalid graph rejection and deterministic approved realization plan');
  for (const job of jobs) {
    const input = { projectId, planId: realization.planId, planRevision: 0, requestId: id() }, result = await store.runNext(input);
    assert.equal(result.jobId, job.id, JSON.stringify(result)); assert.equal(result.status, 'succeeded', JSON.stringify(result));
    assert.equal((await store.runNext(input)).replayed, true);
    console.log('PASS actual realization task', realization.plan.tasks.find(task => task.id === job.task_id).title);
  }
  assert.equal(Object.keys(JSON.parse(unreal.state().levels)).length, 3);
  assert.equal(world.compile({ projectId, layout: reference }).replayed, true);
  const profiles = world.proposeQuality({ projectId, layout: { ...reference, expectedEditorRevision: unreal.state().revision } }).map(item => quality.decideProfile({ proposalId: item.proposalId, proposalDigest: item.proposalDigest, approve: true }));
  const run = (profile, extra = {}) => quality.validate({ projectId, runId: id(), profileId: profile.profileId, version: profile.version, bibleRevision: 1, editorRevision: unreal.state().revision, timeoutMs: 180_000, ...extra });
  const baseline = [];
  for (const profile of profiles) {
    const result = await run(profile); assert.equal(result.result.report.outcome, 'passed', JSON.stringify(result.result.report)); baseline.push(result);
  }
  const third = baseline[2].result.inspection.levels[0], thirdDigest = unreal.observe()[levelFile(levelIds[2])];
  const observed = baseline[0].result.inspection.levels[0].actors.find(actor => actor.actorId === endpointIds[0]);
  assert.equal(baseline[0].result.report.results.find(item => item.metric === 'actor.world_position' && item.actorId === endpointIds[0]).actual[0], 500);
  assert.equal(baseline[1].result.report.results.find(item => item.metric === 'actor.world_position' && item.actorId === endpointIds[1]).actual[0], 500);
  const defect = await unreal.apply({ projectId: editorId, operationId: id(), expectedRevision: unreal.state().revision,
    changes: [{ kind: 'set_transform', levelId: levelIds[0], actorId: endpointIds[0], transform: { ...observed.transform, position: [480,0,0] } }] });
  const failed = await run(profiles[0]); assert.equal(failed.result.report.outcome, 'failed');
  assert.equal(failed.result.report.results.find(item => item.metric === 'actor.world_position' && item.actorId === endpointIds[0]).maxDeviation, 20);
  const correctionId = id(), correction = quality.proposeCorrection({ projectId, correctionId, runId: failed.runId, runDigest: failed.runDigest, actorId: endpointIds[0] });
  assert.ok(correction); await assert.rejects(store.runNext({ projectId, planId: correctionId, planRevision: 0, requestId: id() }), { code: 'PLAN_NOT_APPROVED' });
  new ProductionStore(memory).decide(correctionId, 1, true);
  const correctionJob = store.listJobs(projectId, correctionId, 0).jobs[0]; store.queue({ projectId, jobId: correctionJob.id, requestId: id() });
  const fixed = await store.runNext({ projectId, planId: correctionId, planRevision: 0, requestId: id() }); assert.equal(fixed.status, 'succeeded', JSON.stringify(fixed));
  const corrected = await run(profiles[0], { correctionId }); assert.equal(corrected.result.report.outcome, 'passed');
  assert.equal(corrected.result.inspection.levels[0].actors.find(actor => actor.actorId === endpointIds[0]).engineGuid, observed.engineGuid);
  assert.equal(unreal.observe()[levelFile(levelIds[2])], thirdDigest);
  assert.equal(quality.readRun(projectId, baseline[2].runId).validity, 'current');
  const { actorBounds, ...thirdState } = third;
  assert.deepEqual(JSON.parse(unreal.state().levels)[levelIds[2]], thirdState);
  reopen(); bind(); assert.equal(quality.readRun(projectId, corrected.runId).runDigest, corrected.runDigest);
  console.log('PASS actual three-map spatial quality, measured 20 cm endpoint defect, owner correction, reopened GUID and independent map preservation');
  writeFileSync(join(workspace, 'world-layout-acceptance.json'), JSON.stringify({ reference, profileIds: profiles.map(p => p.profileId), baselineRuns: baseline.map(r => r.runId), failedRun: failed.runId, correctedRun: corrected.runId, correctionId, defect, thirdDigest }));
} finally { unreal.close(); memory.close(); }
