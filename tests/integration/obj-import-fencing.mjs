import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject, updateUnrealPermissions } from '../../core/state/unreal-project.mjs';
import { AssetRegistry } from '../../core/state/asset-registry.mjs';
import { AssetImporter } from '../../core/state/asset-import.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { equalInventory, publishResource } from '../../core/state/unreal-inventory.mjs';
import { assertEditorIdle } from '../../bridges/unreal/production-editor.mjs';
const workspace = resolve(process.argv[2]);
const fixture = JSON.parse(readFileSync(join(workspace, 'obj-import-fixture.json')));
const memory = new GameMemory(fixture.memory.grantFile);
let unreal = new UnrealProject(fixture.editor.grantFile), registry = new AssetRegistry(unreal, memory), importer = new AssetImporter(registry);
const editorId = unreal.project.id, projectId = memory.grant.projectId;
if (process.argv[3] === '--child') {
  try { await importer.propose(JSON.parse(process.argv[4])); } finally { unreal.close(); memory.close(); }
  process.exit(0);
}
const baseline = unreal.observe(), revision = unreal.state().revision;
const materialPackage = '/Game/AAAAssets/IndependentMaterial';
const request = () => { const inspected = importer.inspectSource(editorId, 'SourceAssets/Independent.obj', materialPackage);
  return { proposalId: id(), assetId: fixture.independentId, version: 1, expectedActiveVersion: 0, expectedEditorRevision: inspected.editorRevision,
    expectedBibleRevision: inspected.bibleRevision, source: inspected.source, materialPackage, materialDigest: inspected.materialDigest }; };
const approval = review => ({ operationId: id(), proposalId: review.proposalId, proposalDigest: review.proposalDigest });
const state = operationId => unreal.evidence(editorId, operationId).status;
const unchanged = () => { assert(equalInventory(baseline, unreal.observe())); assert.equal(unreal.state().revision, revision); assert.equal(registry.row(fixture.independentId), null); };
async function launched(operationId) {
  for (let i = 0; i < 200; i++) {
    if (unreal.db.prepare('SELECT pid FROM operation_leases WHERE operation_id=?').get(operationId)?.pid) return;
    await delay(100);
  }
  throw new Error('Actual editor invocation was not recorded');
}
async function idle() {
  for (let i = 0; i < 180; i++) { try { assertEditorIdle(); return; } catch { await delay(1000); } }
  throw new Error('Editor remains active; owner reconciliation required');
}
async function settleFailed(operationId) {
  if (unreal.pending()) await unreal.recover();
  assert.equal(state(operationId), 'failed'); unchanged();
}
try {
  const interrupted = request();
  const child = spawn(process.execPath, [resolve('tests/integration/obj-import-fencing.mjs'), workspace, '--child', JSON.stringify(interrupted)], { stdio: 'ignore', windowsHide: true });
  const closed = once(child, 'close');
  await launched(interrupted.proposalId); child.kill(); await closed; await idle();
  assert.equal(unreal.pending().id, interrupted.proposalId);
  await assert.rejects(importer.propose(interrupted)); await unreal.recover(); unchanged();
  await assert.rejects(importer.propose(interrupted), { code: 'TERMINAL_OPERATION' });
  console.log('PASS actual controller interruption during OBJ commandlet, durable pending review, verified owner reconciliation and terminal replay refusal');

  const cancelled = request(), run = importer.propose(cancelled).then(() => null, error => error);
  await launched(cancelled.proposalId);
  unreal.cancel(editorId, cancelled.proposalId);
  assert(await run); await settleFailed(cancelled.proposalId);
  const timed = request(), short = new UnrealProject(fixture.editor.grantFile, { timeoutMs: 100 });
  try { await assert.rejects(new AssetImporter(new AssetRegistry(short, memory)).propose(timed)); } finally { short.close(); }
  await settleFailed(timed.proposalId);
  console.log('PASS actual staged OBJ cancellation and timed-out process, unchanged live inventory and no registry publication');

  const changed = request(), changedRun = importer.propose(changed).then(() => null, error => error);
  await launched(changed.proposalId);
  const source = join(workspace, changed.source.path), bytes = readFileSync(source);
  try { writeFileSync(source, 'Controlled source modification during actual staging'); assert(await changedRun); await settleFailed(changed.proposalId); }
  finally { writeFileSync(source, bytes); }
  const revoke = request(), revokeRun = importer.propose(revoke).then(() => null, error => error);
  await launched(revoke.proposalId);
  const permissions = unreal.project.permissions;
  updateUnrealPermissions(fixture.editor.grantFile, { ...permissions, write: false });
  assert(await revokeRun);
  unreal.close(); updateUnrealPermissions(fixture.editor.grantFile, permissions);
  unreal = new UnrealProject(fixture.editor.grantFile); registry = new AssetRegistry(unreal, memory); importer = new AssetImporter(registry);
  await settleFailed(revoke.proposalId);
  console.log('PASS source changed during real staging and live editor grant revocation fenced review/publication');

  const reviewed = await importer.propose(request()), target = join(workspace, 'Content', reviewed.candidate.package.slice(6) + '.uasset');
  const stageFile = join(unreal.directory(reviewed.proposalId), 'stage/Content', reviewed.candidate.package.slice(6) + '.uasset'), saved = readFileSync(stageFile);
  try { writeFileSync(stageFile, 'Controlled candidate change'); assert.throws(() => importer.approve(approval(reviewed)), { code: 'ASSET_INTEGRITY' }); }
  finally { writeFileSync(stageFile, saved); }
  const expired = approval(reviewed);
  const faulty = new UnrealProject(fixture.editor.grantFile, { publisher: (...args) => {
    publishResource(...args);
    faulty.db.prepare('UPDATE operation_leases SET expires_at=0 WHERE operation_id=?').run(expired.operationId);
  } });
  try { assert.throws(() => new AssetImporter(new AssetRegistry(faulty, memory)).approve(expired), { code: 'RECOVERY_REQUIRED' }); }
  finally { faulty.close(); }
  assert(existsSync(target)); await unreal.recover(); unchanged(); assert(!existsSync(target));
  const levelId = id();
  await unreal.apply({ projectId: editorId, operationId: id(), expectedRevision: revision, changes: [{ kind: 'create_level', levelId }] });
  assert.throws(() => importer.approve(approval(reviewed)), { code: 'STALE_ASSET' });
  assert.equal(importer.reject({ proposalId: reviewed.proposalId, proposalDigest: reviewed.proposalDigest }).status, 'rejected');
  assert(!existsSync(target));
  console.log('PASS candidate hash tampering, controlled deadline after real package replacement, recovery, stale reviewed revision and explicit rejection');

  unreal.assetRegistry = registry;
  const store = new ProductionStore(memory, { unreal }), v1 = registry.read(editorId, fixture.assetId, 1), v2 = registry.read(editorId, fixture.assetId, 2);
  const jobs = memory.db.prepare("SELECT * FROM production_jobs WHERE status='succeeded'").all();
  const affected = jobs.find(job => store.task(job).external?.assets?.some(pin => pin.assetId === fixture.assetId && pin.version === 1));
  const independent = jobs.find(job => store.task(job).external?.assets?.some(pin => pin.assetId === fixture.legacyId));
  assert(affected && independent);
  const snapshot = join(unreal.directory(v1.operationId), 'source.obj'), original = readFileSync(snapshot);
  try {
    writeFileSync(snapshot, 'Controlled historical snapshot drift');
    assert.equal(store.evidence(projectId, affected.id).job.status, 'invalidated');
    assert.equal(store.evidence(projectId, independent.id).job.status, 'succeeded');
    assert.equal(registry.read(editorId, fixture.assetId, 2).recordDigest, v2.recordDigest);
  } finally { writeFileSync(snapshot, original); }
  assert.equal(registry.read(editorId, fixture.assetId, 1).recordDigest, v1.recordDigest);
  assert.equal(store.evidence(projectId, affected.id).job.status, 'invalidated');
  console.log('PASS controlled imported source snapshot drift invalidates affected exact-version evidence without reviving work or affecting independent assets');
} finally { unreal.close(); memory.close(); }
