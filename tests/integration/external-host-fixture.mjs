import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { writeFileSync } from 'node:fs';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { bindingForAsset } from '../../core/schemas/asset-registry.mjs';

// The local test owner explicitly approves two jobs on the disposable fixture.
const [memoryGrant, unrealGrant] = process.argv.slice(2, 4).map(value => resolve(value));
const assetId = process.argv[4];
const independentAssetId = process.argv[5];
const memory = new GameMemory(memoryGrant), unreal = new UnrealProject(unrealGrant);
try {
  const store = new ProductionStore(memory, { unreal });
  const id = randomUUID, projectId = memory.grant.projectId, planId = id(), levelId = id(), proposalId = id();
  const assets = assetId ? [bindingForAsset(unreal.assetRegistry.read(unreal.project.id, assetId))] : [];
  if (assets.length) {
    // Create the disposable empty target as the local test owner. The installed
    // host must perform the approved registered mesh placement itself.
    await unreal.apply({ projectId: unreal.project.id, operationId: id(), expectedRevision: unreal.state().revision,
      changes: [{ kind: 'create_level', levelId }] });
  }
  const revision = unreal.state().revision, requirement = id();
  function task(executor, expectedRevision, changes, dependencies = [], pins = assets, scopedLevel = levelId) {
    const artifact = id();
    return { id: id(), title: executor, description: 'Original installed-host test', requirementIds: [requirement],
      dependsOnTaskIds: dependencies, executor, requiredCapabilities: [executor],
      authorizationScopes: ['bible.read', 'evidence.write', 'unreal.read', 'unreal.execute', ...(changes ? ['unreal.write'] : [])],
      bibleInputs: { game: true, worldRules: false, entityIds: pins.map(asset => asset.assetId) },
      expectedArtifacts: [{ id: artifact, kind: 'unreal_receipt', description: 'Verified external result' }],
      acceptanceCriteria: [{ id: id(), description: 'Editor revision matches', check: 'artifact_value',
        artifactId: artifact, field: 'editorRevision', equals: expectedRevision + (changes ? 1 : 0) }],
      maxAttempts: 1, timeoutMs: 240_000, external: { schemaVersion: pins.length ? 2 : 1, unrealProjectId: unreal.project.id,
        workspace: memory.grant.workspace, expectedEditorRevision: expectedRevision, levelIds: [scopedLevel],
        ...(pins.length ? { assets: pins } : {}),
        operation: changes ? { kind: 'apply', changes } : { kind: 'inspect' } } };
  }
  const actorId = assetId ? id() : null;
  const create = assets.length ? task('unreal.place_static_mesh', revision, [{ kind: 'place_static_mesh', levelId, actorId,
    assetId, assetVersion: assets[0].version, transform: { position: [100, 200, 300], rotation: [0, 15, 0], scale: [1, 1, 1] } }])
    : task('unreal.create_level', revision, [{ kind: 'create_level', levelId }]);
  const inspect = task(assets.length ? 'unreal.inspect_asset_level' : 'unreal.inspect', revision + 1, null, [create.id]);
  const bibleRevision = memory.current().revision;
  let independentJobId;
  if (independentAssetId) {
    const pin = bindingForAsset(unreal.assetRegistry.read(unreal.project.id, independentAssetId));
    const level = Object.values(JSON.parse(unreal.state().levels)).find(item => item.actors.some(actor => actor.assetId === independentAssetId)
      && item.actors.every(actor => !actor.assetId || actor.assetId === independentAssetId));
    if (!level) throw new Error('Independent registered fixture map required');
    const observation = task('unreal.inspect_asset_level', revision, null, [], [pin], level.levelId);
    const observationPlan = id(), observationProposal = id();
    store.propose({ projectId, planId: observationPlan, proposalId: observationProposal, expectedPlanRevision: null, bibleRevision,
      reason: 'Explicit independent disposable fixture inspection', plan: { schemaVersion: 1, title: 'Independent map evidence',
        requirements: [{ id: requirement, description: 'Verify independent registered map', bibleEntityIds: [] }], tasks: [observation] } });
    store.decide(observationProposal, bibleRevision, true);
    independentJobId = store.listJobs(projectId, observationPlan, 0).jobs[0].id;
    store.queue({ projectId, jobId: independentJobId, requestId: id() });
    const result = await store.runNext({ projectId, planId: observationPlan, planRevision: 0, requestId: id() });
    if (result.status !== 'succeeded') throw new Error('Independent map observation failed');
  }
  store.propose({ projectId, proposalId, planId, expectedPlanRevision: null, bibleRevision, reason: 'Explicit disposable install test',
    plan: { schemaVersion: 1, title: 'Cross-host real production', requirements: [{ id: requirement, description: 'Create and reopen map', bibleEntityIds: [] }],
      tasks: [create, inspect] } });
  store.decide(proposalId, bibleRevision, true);
  const jobs = store.listJobs(projectId, planId, 0).jobs;
  for (const job of jobs) store.queue({ projectId, jobId: job.id, requestId: id() });
  const fixture = { projectId, planId, planRevision: 0, levelId, expectedRevision: revision + 1,
    unrealProjectId: unreal.project.id, createJobId: jobs.find(job => job.task_id === create.id).id,
    inspectJobId: jobs.find(job => job.task_id === inspect.id).id, createRequestId: id(), inspectRequestId: id(),
    ...(assets.length ? { asset: assets[0], actorId } : {}), ...(independentJobId ? { independentJobId } : {}) };
  writeFileSync(join(memory.grant.workspace, 'external-host-fixture.json'), JSON.stringify(fixture));
  console.log('PASS explicitly approved disposable installed-host production plan');
} finally { unreal.close(); memory.close(); }
