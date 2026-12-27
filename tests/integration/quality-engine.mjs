import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject, enableUnrealAssetImports, enableBlenderAssets, enableQualityValidation } from '../../core/state/unreal-project.mjs';
import { AssetRegistry } from '../../core/state/asset-registry.mjs';
import { AssetImporter } from '../../core/state/asset-import.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { QualityStore } from '../../core/state/quality-store.mjs';
import { bindingForAsset } from '../../core/schemas/asset-registry.mjs';
import { equalInventory } from '../../core/state/unreal-inventory.mjs';
import { assertEditorIdle } from '../../bridges/unreal/production-editor.mjs';

const workspace = resolve(process.argv[2]), fixture = JSON.parse(readFileSync(join(workspace, 'obj-import-fixture.json')));
let memory = new GameMemory(fixture.memory.grantFile), unreal = new UnrealProject(fixture.editor.grantFile);
let store, registry, quality;
const projectId = memory.grant.projectId, editorId = unreal.project.id, assetId = fixture.assetId;
function bind(options = {}) {
  store = new ProductionStore(memory, { unreal, ...options }); registry = unreal.assetRegistry; quality = new QualityStore(memory, unreal, store);
}
function reopen(options = {}) {
  unreal.close(); memory.close(); memory = new GameMemory(fixture.memory.grantFile); unreal = new UnrealProject(fixture.editor.grantFile);
  bind(options);
}
if (process.argv[3] === '--child') {
  try { bind(); await quality.validate(JSON.parse(process.argv[4])); } finally { unreal.close(); memory.close(); }
  process.exit(0);
}
const good = { position: [100, 200, 300], rotation: [0, 0, 0], scale: [1, 1, 1] }, bad = { ...good, position: [142, 200, 300] };
const criterion = (metric, extra = {}) => ({ id: id(), description: metric, severity: 'error', required: true, validatorVersion: 1, metric, ...extra });
const correctionPolicy = { maxCorrections: 1, maxAttempts: 2, timeoutMs: 240_000 };
function approveProfile(profile, profileId = id(), expectedVersion = null) {
  const proposal = quality.proposeProfile({ projectId, proposalId: id(), profileId, expectedVersion, bibleRevision: 0, profile });
  return quality.decideProfile({ proposalId: proposal.proposalId, proposalDigest: proposal.proposalDigest, approve: true });
}
const runRequest = (profile, extra = {}) => ({ projectId, runId: id(), profileId: profile.profileId, version: profile.version, bibleRevision: 0, editorRevision: unreal.state().revision, timeoutMs: 180_000, ...extra });
const job = (planId, task) => store.listJobs(projectId, planId, 0).jobs.find(row => row.task_id === task.id);
function task(executor, revision, levelIds, operation, assets, deps = [], profile = null) {
  const requirementId = id(), artifactId = id();
  return { requirement: { id: requirementId, description: executor, bibleEntityIds: [] }, task: { id: id(), title: executor, description: 'Original disposable production task',
    requirementIds: [requirementId], dependsOnTaskIds: deps.map(item => item.id), executor, requiredCapabilities: [executor],
    authorizationScopes: ['bible.read', 'evidence.write', 'unreal.read', 'unreal.execute', ...(operation.kind === 'apply' ? ['unreal.write'] : [])],
    bibleInputs: { game: true, worldRules: false, entityIds: [...new Set(assets.map(pin => pin.assetId))] }, expectedArtifacts: [{ id: artifactId, kind: 'unreal_receipt', description: 'Verified editor receipt' }],
    acceptanceCriteria: [{ id: id(), description: 'Receipt exists', check: 'artifact_present', artifactId }], maxAttempts: 1, timeoutMs: 240_000,
    external: { schemaVersion: assets.length ? 2 : 1, unrealProjectId: editorId, workspace, expectedEditorRevision: revision, levelIds,
      ...(assets.length ? { assets } : {}), operation }, ...(profile ? { qualityProfile: { profileId: profile.profileId, version: profile.version, profileDigest: profile.profileDigest } } : {}) } };
}
function approvePlan(items) {
  const planId = id(), proposalId = id();
  store.propose({ projectId, planId, proposalId, expectedPlanRevision: null, bibleRevision: 0, reason: 'Synthetic fixture owner approval',
    plan: { schemaVersion: 1, title: 'Original quality fixture', requirements: items.map(item => item.requirement), tasks: items.map(item => item.task) } });
  new ProductionStore(memory).decide(proposalId, 0, true); return planId;
}
async function execute(planId, item) {
  const row = job(planId, item); store.queue({ projectId, jobId: row.id, requestId: id() });
  const receipt = await store.runNext({ projectId, planId, planRevision: 0, requestId: id() });
  assert.equal(receipt.jobId, row.id); return receipt;
}
async function launched(runId) {
  for (let i = 0; i < 400; i++) {
    if (existsSync(join(unreal.directory(runId), 'inspect/request.json'))) return;
    await delay(25);
  }
  throw new Error('Actual inspection request was not launched');
}
async function idle() {
  for (let i = 0; i < 180; i++) { try { assertEditorIdle(); return; } catch { await delay(500); } }
  assertEditorIdle();
}

try {
  let original, pin, levelId, actorId, plan, defect, assetProfile, sceneProfile;
  if (process.argv[3] === '--resume-placement') {
    // Resume only the disposable fixture after the earlier generation/placement
    // passed, without recreating or overwriting established assets and jobs.
    bind(); original = registry.read(editorId, assetId, 1); pin = bindingForAsset(original);
    assetProfile = quality.profiles(projectId).find(item => item.profile.target.kind === 'asset');
    sceneProfile = quality.profiles(projectId).find(item => item.profile.target.kind === 'level');
    levelId = sceneProfile.profile.target.levelId; actorId = sceneProfile.profile.criteria.find(item => item.metric === 'actor.position').actorId;
    const version = memory.db.prepare('SELECT plan_id,document FROM production_versions ORDER BY rowid LIMIT 1').get();
    plan = version.plan_id; defect = { task: JSON.parse(version.document).tasks[2] };
    assert.equal(job(plan, defect.task).status, 'approved'); assert.deepEqual(parseLevel(unreal, levelId).actors[0].transform, good);
  } else {
  enableUnrealAssetImports(fixture.editor.grantFile, memory);
  unreal.close(); memory.close(); memory = new GameMemory(fixture.memory.grantFile); unreal = new UnrealProject(fixture.editor.grantFile);
  enableBlenderAssets(fixture.editor.grantFile, memory, resolve(process.argv[3]));
  unreal.close(); memory.close(); memory = new GameMemory(fixture.memory.grantFile); unreal = new UnrealProject(fixture.editor.grantFile);
  registry = new AssetRegistry(unreal, memory);
  const importer = new AssetImporter(registry), proposalId = id();
  const preview = importer.inspectBlenderSpec(editorId, proposalId, { schemaVersion: 1, kind: 'right_tetrahedron', origin: [10, 20, 30], dimensions: [100, 50, 30] }, '/Game/AAAAssets/FixtureMaterial');
  const review = await importer.propose({ proposalId, assetId, version: 1, expectedActiveVersion: 0, expectedEditorRevision: preview.editorRevision,
    expectedBibleRevision: preview.bibleRevision, ...{ source: preview.source, materialPackage: preview.materialPackage, materialDigest: preview.materialDigest, blender: preview.blender } });
  importer.approve({ operationId: id(), proposalId, proposalDigest: review.proposalDigest });
  original = registry.read(editorId, assetId, 1); const grant = unreal.project.blender;
  enableQualityValidation(fixture.editor.grantFile, memory); assert.throws(() => memory.authorize(projectId)); reopen();
  assert.equal(unreal.project.schemaVersion, 7); assert.deepEqual(unreal.project.blender, grant); assert.equal(registry.read(editorId, assetId, 1).recordDigest, original.recordDigest);
  const old = resolve('dist/0.1.6-final/codex-marketplace/plugins/aaa-game-builder/runtime');
  if (existsSync(old)) {
    const { UnrealProject: OlderEditor } = await import(pathToFileURL(join(old, 'core/state/unreal-project.mjs')));
    const { GameMemory: OlderMemory } = await import(pathToFileURL(join(old, 'core/state/game-memory.mjs')));
    const { ProductionStore: OlderStore } = await import(pathToFileURL(join(old, 'core/orchestration/production-store.mjs')));
    assert.throws(() => new OlderEditor(fixture.editor.grantFile));
    const oldMemory = new OlderMemory(fixture.memory.grantFile); try { assert.throws(() => new OlderStore(oldMemory)); } finally { oldMemory.close(); }
  }
  pin = bindingForAsset(original); levelId = id(); actorId = id(); const rev = unreal.state().revision;
  const create = task('unreal.create_level', rev, [levelId], { kind: 'apply', changes: [{ kind: 'create_level', levelId }] }, []);
  const place = task('unreal.place_static_mesh', rev + 1, [levelId], { kind: 'apply', changes: [{ kind: 'place_static_mesh', levelId, actorId, assetId, assetVersion: 1, transform: good }] }, [pin], [create.task]);
  defect = task('unreal.set_asset_transform', rev + 2, [levelId], { kind: 'apply', changes: [{ kind: 'set_transform', levelId, actorId, transform: bad }] }, [pin], [place.task]);
  plan = approvePlan([create, place, defect]);
  assert.equal((await execute(plan, create.task)).status, 'succeeded'); assert.equal((await execute(plan, place.task)).status, 'succeeded');
  assetProfile = approveProfile({ schemaVersion: 1, title: 'Asset exact geometry', target: { kind: 'asset', asset: pin }, correction: correctionPolicy,
    criteria: [criterion('mesh.bounds', { units: 'centimeters', expected: preview.source.geometry.bounds, tolerance: 0.001 }), criterion('mesh.vertices', { units: 'count', expected: 4, tolerance: 0 }),
      criterion('mesh.triangles', { units: 'count', expected: 4, tolerance: 0 }), criterion('mesh.object', { units: 'identity', expected: original.mesh.object }),
      criterion('mesh.materials', { units: 'identity', expected: original.mesh.materials }), criterion('asset.integrity', { units: 'boolean', expected: true }),
      criterion('unsupported', { required: false, domain: 'collision', requirement: 'Future collision gate' }), criterion('human_review', { required: false, rubric: 'Review visual direction' })] });
  const actualActor = parseLevel(unreal, levelId).actors[0];
  sceneProfile = approveProfile({ schemaVersion: 1, title: 'Exact managed actor placement', target: { kind: 'level', levelId, assets: [pin] }, correction: correctionPolicy,
    criteria: [criterion('actor.position', { actorId, units: 'centimeters', expected: good.position, tolerance: 0.01 }), criterion('actor.rotation', { actorId, units: 'degrees', expected: good.rotation, tolerance: 0.01 }),
      criterion('actor.scale', { actorId, units: 'ratio', expected: good.scale, tolerance: 0.001 }), criterion('actor.identity', { actorId, units: 'identity', expected: actualActor.engineGuid }),
      criterion('actor.asset', { actorId, units: 'identity', expected: { assetId, version: 1, object: original.mesh.object } }), criterion('level.integrity', { units: 'boolean', expected: true })] });
  }
  const assetRun = await quality.validate(runRequest(assetProfile)); assert.equal(assetRun.result.report.outcome, 'passed', JSON.stringify(assetRun.result.report));
  assert(assetRun.result.report.results.some(item => item.outcome === 'blocked')); assert(assetRun.result.report.results.some(item => item.outcome === 'human-review-required'));
  const validReq = runRequest(sceneProfile), client = new Client({ name: 'quality-fixture', version: '1' });
  let valid;
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve('mcp-server/server.mjs'), '--memory-grant', fixture.memory.grantFile, '--unreal-grant', fixture.editor.grantFile], cwd: workspace }));
    const tools = (await client.listTools()).tools.map(tool => tool.name); assert(tools.includes('quality_validate') && tools.includes('quality_correction_propose') && !tools.includes('quality_profile_approve'));
    const res = await client.callTool({ name: 'quality_validate', arguments: validReq }, undefined, { timeout: 240_000 });
    assert(!res.isError, JSON.stringify(res)); valid = JSON.parse(res.content[0].text); assert.equal(valid.result.report.outcome, 'passed', JSON.stringify(valid));
  } finally { await client.close(); }
  assert((await quality.validate(validReq)).replayed);
  console.log('PASS actual Blender asset generation/import, schema-7 migration and older-runtime refusal, genuine independent asset and scene quality measurements through shared MCP');

  assert.equal((await execute(plan, defect.task)).status, 'succeeded');
  assert.equal(quality.readRun(projectId, valid.runId).validity, 'stale'); assert.equal(quality.readRun(projectId, assetRun.runId).validity, 'current');
  const inspect = task('unreal.inspect_asset_level', unreal.state().revision, [levelId], { kind: 'inspect' }, [pin], [], sceneProfile);
  const validationPlan = approvePlan([inspect]); const detected = await execute(validationPlan, inspect.task);
  assert.equal(detected.status, 'failed', JSON.stringify(detected));
  const failed = quality.readRun(projectId, detected.operationId ?? store.evidence(projectId, detected.jobId).externalAttempts[0].operation_id);
  assert.equal(failed.result.report.outcome, 'failed', JSON.stringify(failed));
  const measured = failed.result.report.results.find(item => item.metric === 'actor.position'); assert.deepEqual(measured.actual, bad.position); assert.equal(measured.maxDeviation, 42);
  const correctionId = id(), correctionRequest = { projectId, correctionId, runId: failed.runId, runDigest: failed.runDigest, actorId };
  const correction = quality.proposeCorrection(correctionRequest); assert.deepEqual(correction.change.transform, good);
  assert.equal(correction.proposalStatus, 'pending'); assert(quality.proposeCorrection(correctionRequest).replayed);
  await assert.rejects(store.runNext({ projectId, planId: correctionId, planRevision: 0, requestId: id() }));
  const readOnly = new GameMemory(fixture.memory.grantFile, { readOnly: true }), readEditor = new UnrealProject(fixture.editor.grantFile, { readOnly: true });
  try { assert.throws(() => new QualityStore(readOnly, readEditor).proposeCorrection({ ...correctionRequest, correctionId: id() }), { code: 'UNAUTHORIZED' }); }
  finally { readEditor.close(); readOnly.close(); }
  new ProductionStore(memory).decide(correctionId, 0, true);
  const correctionJob = store.listJobs(projectId, correctionId, 0).jobs[0]; store.queue({ projectId, jobId: correctionJob.id, requestId: id() });
  // Actual publication succeeds, followed by a controlled controller-side acknowledgement fault.
  const lossy = new ProductionStore(memory, { unreal, afterEditorCommit: () => { throw new Error('Controlled lost acknowledgement'); } });
  const corrected = await lossy.runNext({ projectId, planId: correctionId, planRevision: 0, requestId: id() });
  assert.equal(corrected.status, 'reconciling', JSON.stringify(corrected));
  assert.equal(store.recover({ projectId, jobId: correctionJob.id, requestId: id() }).status, 'succeeded');
  const receipt = quality.correction(projectId, correctionId).receipt; assert(receipt.checkpointId);
  const revalidated = await quality.validate(runRequest(sceneProfile, { correctionId })); assert.equal(revalidated.result.report.outcome, 'passed', JSON.stringify(revalidated));
  reopen(); assert.equal(quality.correction(projectId, correctionId).status, 'accepted');
  assert.equal(quality.readRun(projectId, revalidated.runId).runDigest, revalidated.runDigest);
  console.log('PASS real plan-bound quality gate detected measured 42 cm defect, unauthorized execution refused, exact correction owner approval, lost acknowledgement and verified revalidation across restart');

  const originalEvidence = readFileSync(join(unreal.directory(original.operationId), 'blender/mesh.blend'));
  try {
    writeFileSync(join(unreal.directory(original.operationId), 'blender/mesh.blend'), 'Controlled source artifact drift');
    assert.equal(quality.readRun(projectId, assetRun.runId).validity, 'stale');
  } finally { writeFileSync(join(unreal.directory(original.operationId), 'blender/mesh.blend'), originalEvidence); }
  const stored = memory.db.prepare('SELECT result FROM quality_runs WHERE id=?').get(failed.runId).result;
  try { memory.db.prepare('UPDATE quality_runs SET result=? WHERE id=?').run(JSON.stringify({ runId: failed.runId, invalid: true }), failed.runId); assert.throws(() => quality.readRun(projectId, failed.runId), { code: 'QUALITY_INTEGRITY' }); }
  finally { memory.db.prepare('UPDATE quality_runs SET result=? WHERE id=?').run(stored, failed.runId); }
  await unreal.rollback({ projectId: editorId, operationId: id(), expectedRevision: unreal.state().revision, checkpointId: receipt.checkpointId });
  assert.equal(quality.readRun(projectId, revalidated.runId).validity, 'stale'); assert.equal(quality.readRun(projectId, assetRun.runId).validity, 'current');
  const rolled = await quality.validate(runRequest(sceneProfile)); assert.equal(rolled.result.report.outcome, 'failed');
  assert.throws(() => quality.proposeCorrection({ ...correctionRequest, correctionId: id(), runId: rolled.runId, runDigest: rolled.runDigest }), { code: 'CORRECTION_LIMIT' });
  const baseline = unreal.observe();
  const cancelled = runRequest(sceneProfile), pending = quality.validate(cancelled); await launched(cancelled.runId); quality.cancel(projectId, cancelled.runId);
  const cancellation = await pending; await idle(); if (cancellation.status === 'running') quality.recover(projectId, cancelled.runId);
  assert.equal(quality.readRun(projectId, cancelled.runId).result.report.outcome, 'blocked'); assert(equalInventory(unreal.observe(), baseline));
  const interrupted = runRequest(sceneProfile), child = spawn(process.execPath, [resolve('tests/integration/quality-engine.mjs'), workspace, '--child', JSON.stringify(interrupted)], { windowsHide: true, stdio: 'ignore' });
  const closed = once(child, 'close'); await launched(interrupted.runId); child.kill(); await closed; await idle();
  assert.equal(quality.readRun(projectId, interrupted.runId).status, 'running');
  assert.equal(quality.recover(projectId, interrupted.runId).result.report.outcome, 'blocked');
  assert.equal((await quality.validate(interrupted)).replayed, true);
  assert(equalInventory(unreal.observe(), baseline)); assert.equal(registry.read(editorId, assetId, 1).recordDigest, original.recordDigest);
  console.log('PASS genuine map rollback, scoped Blender/source and run digest drift, bounded corrections, actual inspection cancellation and controller interruption/recovery with unchanged live packages');
} finally { unreal.close(); memory.close(); }

function parseLevel(bridge, levelId) { return JSON.parse(bridge.state().levels)[levelId]; }
