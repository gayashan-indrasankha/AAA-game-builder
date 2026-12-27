import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { AssetRegistry } from '../../core/state/asset-registry.mjs';
import { AssetImporter } from '../../core/state/asset-import.mjs';
// The fixture is outside the checkout. Local test-owner decisions run the
// actual extracted package's CLI after native hosts prepare their proposals.
const workspace = resolve(process.argv[2]), runtime = resolve(process.argv[3]);
const phase = process.argv[4], fixture = JSON.parse(readFileSync(join(workspace, 'obj-import-fixture.json')));
const metadata = join(workspace, 'obj-host-fixture.json');
function cli(script, command, ...args) {
  const call = spawnSync(process.execPath, [join(runtime, 'scripts', script), command, ...args], { cwd: workspace, encoding: 'utf8', windowsHide: true, timeout: 180_000 });
  assert.equal(call.status, 0, call.stderr);
  return JSON.parse(call.stdout);
}
const grants = ['--memory-grant', fixture.memory.grantFile, '--unreal-grant', fixture.editor.grantFile];
if (phase === 'setup') {
  cli('unreal-project.mjs', 'enable-asset-imports', '--grant', fixture.editor.grantFile, '--memory-grant', fixture.memory.grantFile);
  if (process.argv[5]) cli('unreal-project.mjs', 'enable-blender', '--grant', fixture.editor.grantFile,
    '--memory-grant', fixture.memory.grantFile, '--blender-exe', resolve(process.argv[5]));
}
const memory = new GameMemory(fixture.memory.grantFile), unreal = new UnrealProject(fixture.editor.grantFile);
const registry = new AssetRegistry(unreal, memory), importer = new AssetImporter(registry);
const projectId = memory.grant.projectId, editorId = unreal.project.id, assetId = fixture.assetId;
const materialPackage = '/Game/AAAAssets/FixtureMaterial';
function request(path, version, active) {
  if (unreal.project.schemaVersion === 6) {
    const proposalId = id(), spec = { schemaVersion: 1, kind: 'right_tetrahedron', origin: [10, 20, 30], dimensions: version === 1 ? [100, 50, 30] : [75, 85, 95] };
    const preview = importer.inspectBlenderSpec(editorId, proposalId, spec, materialPackage);
    return { proposalId, assetId, version, expectedActiveVersion: active, expectedEditorRevision: preview.editorRevision,
      expectedBibleRevision: preview.bibleRevision, source: preview.source, materialPackage, materialDigest: preview.materialDigest, blender: preview.blender };
  }
  const inspected = importer.inspectSource(editorId, path, materialPackage);
  return { proposalId: id(), assetId, version, expectedActiveVersion: active, expectedEditorRevision: inspected.editorRevision,
    expectedBibleRevision: inspected.bibleRevision, source: inspected.source, materialPackage, materialDigest: inspected.materialDigest };
}
function approve(proposal) {
  const review = registry.versionProposal(editorId, proposal.proposalId);
  assert.equal(review.status, 'pending');
  const operationId = id();
  const receipt = cli('asset-registry.mjs', 'approve-import', ...grants, '--proposal', proposal.proposalId, '--proposal-digest', review.proposalDigest, '--operation', operationId, '--approve');
  const record = registry.read(editorId, assetId, proposal.version);
  assert.equal(receipt.assetImport.recordDigest, record.recordDigest);
  return { recordDigest: record.recordDigest, sourceDigest: record.source.digest, operationId, proposalDigest: review.proposalDigest, package: record.package,
    ...(proposal.blender ? { blendDigest: record.blender.blendDigest, rawDigest: record.blender.rawDigest } : {}) };
}
try {
  if (phase === 'setup') {
    writeFileSync(metadata, JSON.stringify({ projectId, unrealProjectId: editorId, assetId, codexRequest: request('SourceAssets/Original 1.obj', 1, 0) }));
  } else {
    const ids = JSON.parse(readFileSync(metadata));
    if (phase === 'next') {
      ids.first = approve(ids.codexRequest); ids.claudeRequest = request('SourceAssets/Original 2.obj', 2, 1);
      writeFileSync(metadata, JSON.stringify(ids));
    } else if (phase === 'finish') {
      ids.second = approve(ids.claudeRequest);
      cli('asset-registry.mjs', 'activate-version', ...grants, '--asset', assetId, '--version', '2', '--record-digest', ids.second.recordDigest,
        '--expected-active-version', '1', '--expected-editor-revision', String(unreal.state().revision), '--expected-bible-revision', '0', '--approve');
      writeFileSync(metadata, JSON.stringify(ids));
    } else if (phase !== 'verify') throw new Error('Choose setup, next, finish or verify');
    if (phase === 'verify' || phase === 'finish') {
      assert.deepEqual(registry.history(editorId, assetId).map(row => row.recordDigest), [ids.first.recordDigest, ids.second.recordDigest]);
      assert.equal(registry.activeVersion(assetId), 2);
      assert.equal(registry.read(editorId, assetId, 1).source.digest, ids.first.sourceDigest);
      assert.equal(registry.read(editorId, assetId, 2).source.digest, ids.second.sourceDigest);
      assert.equal(unreal.state().revision, 2); assert(!unreal.pending());
      assert.equal(unreal.evidence(editorId, ids.first.operationId).status, 'committed');
      assert.equal(unreal.evidence(editorId, ids.second.operationId).status, 'committed');
      if (ids.codexRequest.blender) for (const [version, key] of [[1, 'first'], [2, 'second']]) {
        const record = registry.read(editorId, assetId, version);
        assert.equal(record.blender.blendDigest, ids[key].blendDigest); assert.equal(record.blender.rawDigest, ids[key].rawDigest);
      }
      console.log(`PASS both host-originated ${ids.codexRequest.blender ? 'Blender-derived' : 'OBJ'} proposals, exact local owner publication/activation, and two immutable verified version receipts`);
    }
  }
} finally { unreal.close(); memory.close(); }
