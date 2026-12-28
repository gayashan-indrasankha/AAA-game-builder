import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject, enableUnrealAssetImports, enableQualityValidation, enableWorldLayout, enableRuntimeLinks } from '../../core/state/unreal-project.mjs';
import { AssetImporter } from '../../core/state/asset-import.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { WorldLayoutStore } from '../../core/state/world-layout-store.mjs';
import { QualityStore } from '../../core/state/quality-store.mjs';
import { RuntimeLinkStore } from '../../core/state/runtime-link-store.mjs';
import { bindingForAsset } from '../../core/schemas/asset-registry.mjs';
import { levelFile } from '../../core/schemas/unreal-operation.mjs';

const workspace = resolve(process.argv[2]), fixture = JSON.parse(readFileSync(join(workspace, 'obj-import-fixture.json'))), metadata = join(workspace, 'runtime-link-fixture.json');
let memory = new GameMemory(fixture.memory.grantFile), unreal = new UnrealProject(fixture.editor.grantFile), store = new ProductionStore(memory, { unreal });
const projectId = memory.grant.projectId, editorId = unreal.project.id;
function reopen() {
  unreal.close(); memory.close(); memory = new GameMemory(fixture.memory.grantFile); unreal = new UnrealProject(fixture.editor.grantFile); store = new ProductionStore(memory,{ unreal });
}
const pose = (position,scale=[1,1,1]) => ({ position, rotation: [0,0,0], scale });
const criteria = { arrivalToleranceCm: 40, verticalToleranceCm: 15, headingToleranceDeg: 25, agentRadiusCm: 34, agentHalfHeightCm: 88, maxWalkSpeedCmS: 300, maxLegSeconds: 25, minimumUpNormal: 0.95 };
const apply = changes => unreal.apply({ projectId: editorId, operationId: id(), expectedRevision: unreal.state().revision, changes });
try {
  if (process.argv[3] !== '--resume') {
    const locationIds = [id(),id(),id()], levelIds = [id(),id(),id()], floors = [id(),id(),id()], obstacleId = id(), propId = id(), connectionId = id(), endpointIds = [id(),id()];
    const bible = memory.read(projectId).bible;
    bible.world.locations = locationIds.map((locationId,index) => ({ id: locationId, name: ['West passage','East passage','Independent overlook'][index], description: 'Original bounded runtime validation fixture', rules: [] }));
    bible.world.connections = [{ id: connectionId, fromLocationId: locationIds[0], toLocationId: locationIds[1], description: 'Canonical shared boundary' }];
    const canon = id(); memory.propose({ projectId, proposalId: canon, expectedRevision: 0, reason: 'Synthetic original runtime canon', candidate: bible }); memory.decide(canon,0,true);
    enableUnrealAssetImports(fixture.editor.grantFile,memory); reopen();
    const importer = new AssetImporter(unreal.assetRegistry), source = importer.inspectSource(editorId,'SourceAssets/Original 1.obj','/Game/AAAAssets/FixtureMaterial');
    const review = await importer.propose({ proposalId: id(), assetId: fixture.assetId, version: 1, expectedActiveVersion: 0, expectedEditorRevision: source.editorRevision, expectedBibleRevision: source.bibleRevision,
      source: source.source, materialPackage: source.materialPackage, materialDigest: source.materialDigest });
    importer.approve({ operationId: id(), proposalId: review.proposalId, proposalDigest: review.proposalDigest });
    const asset = bindingForAsset(unreal.assetRegistry.read(editorId,fixture.assetId,1));
    enableQualityValidation(fixture.editor.grantFile,memory); reopen(); enableWorldLayout(fixture.editor.grantFile,memory); reopen();
    const bounds = { min: [-500,-350,-100], max: [500,350,400] };
    const layout = { schemaVersion: 1, frame: 'unreal-x-forward-y-right-z-up-centimeters', translationOnly: true, toleranceCm: 1,
      locations: locationIds.map((locationId,i) => ({ locationId, levelId: levelIds[i], origin: [[0,0,0],[1000,0,0],[0,3000,0]][i], localBounds: bounds, sceneIds: [], geometry: [
        { kind: 'cube', actorId: floors[i], transform: pose([0,0,-25],[10,5,0.5]) }, ...(i === 0 ? [
          { kind: 'cube', actorId: obstacleId, transform: pose([200,170,100],[0.5,0.5,2]) },
          { kind: 'registered_mesh', actorId: propId, asset, transform: pose([100,-160,0]) }] : [])] })),
      connections: [{ connectionId, fromLocationId: locationIds[0], toLocationId: locationIds[1], traversal: 'bidirectional', from: { id: endpointIds[0], local: [500,0,250], world: [500,0,250], heading: 0 },
        to: { id: endpointIds[1], local: [-500,0,250], world: [500,0,250], heading: 0 } }], requiredRoutes: [{ fromLocationId: locationIds[0], toLocationId: locationIds[1] }, { fromLocationId: locationIds[1], toLocationId: locationIds[0] }] };
    const world = new WorldLayoutStore(memory,unreal,store), proposed = world.propose({ projectId, unrealProjectId: editorId, worldId: id(), layoutId: id(), proposalId: id(),
      expectedVersion: null, bibleRevision: 1, layout, reason: 'Original three-location runtime acceptance fixture' });
    const approved = world.decide({ proposalId: proposed.proposalId, proposalDigest: proposed.proposalDigest, approve: true }).layout;
    const reference = { layoutId: approved.layoutId, version: approved.version, layoutDigest: approved.layoutDigest };
    // Existing authenticated owner-authorized typed map edits seed the original fixture in two batches.
    const seeded = await apply([...levelIds.map(levelId => ({ kind: 'create_level', levelId })), ...levelIds.map((levelId,i) => ({ kind: 'place_cube', levelId, actorId: floors[i], transform: layout.locations[i].geometry[0].transform })),
      ...endpointIds.map((actorId,i) => ({ kind: 'place_cube', actorId, levelId: levelIds[i], transform: pose(layout.connections[0][i ? 'to' : 'from'].local,[0.2,0.2,0.5]) }))]);
    assert.equal(seeded.levels.length,3);
    await apply([{ kind: 'place_cube', levelId: levelIds[0], actorId: obstacleId, transform: layout.locations[0].geometry[1].transform },
      { kind: 'place_static_mesh', levelId: levelIds[0], actorId: propId, assetId: asset.assetId, assetVersion: asset.version, transform: layout.locations[0].geometry[2].transform }]);
    const profiles = world.proposeQuality({ projectId, layout: { ...reference, expectedEditorRevision: unreal.state().revision } }), quality = new QualityStore(memory,unreal,store);
    const approvedProfiles = profiles.map(item => quality.decideProfile({ proposalId: item.proposalId, proposalDigest: item.proposalDigest, approve: true }));
    const independent = await quality.validate({ projectId, runId: id(), profileId: approvedProfiles[2].profileId, version: 1, bibleRevision: 1, editorRevision: unreal.state().revision, timeoutMs: 180_000 });
    assert.equal(independent.result.report.outcome,'passed');
    enableRuntimeLinks(fixture.editor.grantFile,memory); assert.throws(() => memory.authorize(projectId), { code: 'UNAUTHORIZED' }); reopen();
    const previous = resolve('dist/0.1.8-final/codex-marketplace/plugins/aaa-game-builder/runtime');
    const { UnrealProject: OldEditor } = await import(pathToFileURL(join(previous,'core/state/unreal-project.mjs')));
    const { ProductionStore: OldProduction } = await import(pathToFileURL(join(previous,'core/orchestration/production-store.mjs')));
    assert.throws(() => new OldEditor(fixture.editor.grantFile)); assert.throws(() => new OldProduction(memory), { code: 'UNSUPPORTED_SCHEMA' });
    assert.equal(unreal.assetRegistry.read(editorId,asset.assetId,asset.version).recordDigest,asset.recordDigest);
    const request = { projectId, unrealProjectId: editorId, linkId: id(), proposalId: id(), expectedVersion: null, bibleRevision: 1, layout: reference, connectionId, routeId: id(), editorRevision: unreal.state().revision,
      sourceFloorActorId: floors[0], destinationFloorActorId: floors[1], sourceSpawnLocal: [0,0,100], destinationSpawnLocal: [0,0,100], playerStartLocal: [-400,180,100], surfaceZ: 0, criteria, reason: 'Reviewed fixed native PIE route profile' };
    const runtime = new RuntimeLinkStore(memory,unreal,store);
    assert.throws(() => runtime.propose({ ...request, projectId: id() }), { code: 'UNAUTHORIZED' });
    assert.throws(() => runtime.propose({ ...request, editorRevision: request.editorRevision-1 }), { code: 'STALE_REVISION' });
    assert.throws(() => runtime.propose({ ...request, destinationSpawnLocal: [0,340,100] }), { code: 'INVALID_RUNTIME_LINK' });
    const proposal = runtime.propose(request); assert.equal(runtime.propose(request).replayed,true);
    assert.throws(() => runtime.decide({ proposalId: request.proposalId, proposalDigest: 'a'.repeat(64), approve: true }), { code: 'RUNTIME_LINK_INTEGRITY' });
    const approvedLink = runtime.decide({ proposalId: request.proposalId, proposalDigest: proposal.proposalDigest, approve: true }).link;
    const link = { linkId: request.linkId, version: approvedLink.version, linkDigest: approvedLink.linkDigest };
    const realization = runtime.compile({ projectId, link, editorRevision: unreal.state().revision });
    assert.equal(runtime.compile({ projectId, link, editorRevision: unreal.state().revision }).replayed,true);
    await assert.rejects(store.runNext({ projectId, planId: realization.planId, planRevision: 0, requestId: id() }), { code: 'PLAN_NOT_APPROVED' });
    await assert.rejects(unreal.apply({ projectId: editorId, operationId: id(), expectedRevision: unreal.state().revision, changes: [{ kind: 'create_runtime_route', levelId: request.routeId, spec: approvedLink.spec }] }), { code: 'RUNTIME_LINK_APPROVAL_REQUIRED' });
    new ProductionStore(memory).decide(realization.proposalId,1,true);
    for (const job of store.listJobs(projectId,realization.planId,0).jobs) store.queue({ projectId,jobId:job.id,requestId:id() });
    writeFileSync(metadata,JSON.stringify({ projectId,editorId,request,link,planId: realization.planId, layout: reference, levelIds, locationIds, endpointIds, floors, obstacleId, propId, asset, profiles: approvedProfiles, independentRun: independent.runId, independentHash: unreal.observe()[levelFile(levelIds[2])] }));
    console.log('PASS original three-map fixture, schema-9 migration, immutable runtime contract, unauthorized/stale/invalid-link rejection');
  }
  const data = JSON.parse(readFileSync(metadata)), runtime = new RuntimeLinkStore(memory,unreal,store);
  for (const job of store.listJobs(projectId,data.planId,0).jobs) {
    if (job.status === 'succeeded') continue;
    if (job.status === 'reconciling') store.recover({ projectId,jobId:job.id,requestId:id() });
    if (store.requireJob(job.id).status === 'failed') store.retry({ projectId,jobId:job.id,requestId:id() });
    const input = { projectId,planId:data.planId,planRevision:0,requestId:id() }, result = await store.runNext(input);
    console.log('Production job result', result.status, result.reason ?? '', result.jobId);
    assert.equal(result.jobId,job.id); assert.equal(result.status,'succeeded',JSON.stringify(result));
    assert.equal((await store.runNext(input)).replayed,true);
  }
  const [creation,validation,downstream] = store.listJobs(projectId,data.planId,0).jobs;
  assert.equal(downstream.status,'succeeded');
  const receipt = store.evidence(projectId,creation.id).artifacts[0].payload, measured = store.evidence(projectId,validation.id).artifacts[0].payload;
  const run = runtime.run(projectId,measured.runtimeRunId);
  assert.equal(run.result.report.outcome,'passed'); assert.equal(run.validity,'current');
  assert.equal(unreal.observe()[levelFile(data.levelIds[2])],data.independentHash);
  const saved = { ...data, routeCheckpoint: receipt.checkpointId, routeHash: unreal.observe()[levelFile(data.request.routeId)], baselineRun: run.runId, baselineRunDigest: run.runDigest };
  writeFileSync(metadata,JSON.stringify(saved));
  reopen(); assert.deepEqual(new RuntimeLinkStore(memory,unreal,store).read(projectId,data.link.linkId,data.link.version).linkDigest,data.link.linkDigest);
  console.log('PASS actual published persistent route, independent runtime reopen, native Character traversal in both directions and durable production gate');
} finally { unreal.close(); memory.close(); }
