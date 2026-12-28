import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { QualityStore } from '../../core/state/quality-store.mjs';
import { bindingForAsset } from '../../core/schemas/asset-registry.mjs';

// Reuse a disposable outside-checkout v0.1.6 host fixture with both real
// Blender-derived versions already approved. The packaged CLI performs
// explicit migration and owner approval; native hosts perform validation.
const workspace = resolve(process.argv[2]), runtime = resolve(process.argv[3]), phase = process.argv[4];
const fixture = JSON.parse(readFileSync(join(workspace, 'obj-import-fixture.json'))), prior = JSON.parse(readFileSync(join(workspace, 'obj-host-fixture.json')));
const metadata = join(workspace, 'quality-host-fixture.json');
function cli(script, command, ...args) {
  const result = spawnSync(process.execPath, [join(runtime, 'scripts', script), command, ...args], { cwd: workspace, encoding: 'utf8', windowsHide: true, timeout: 120_000 });
  assert.equal(result.status, 0, result.stderr); return JSON.parse(result.stdout);
}
if (phase === 'setup') cli('unreal-project.mjs', 'enable-quality', '--grant', fixture.editor.grantFile, '--memory-grant', fixture.memory.grantFile);
const memory = new GameMemory(fixture.memory.grantFile), unreal = new UnrealProject(fixture.editor.grantFile);
try {
  const store = new QualityStore(memory, unreal), projectId = memory.grant.projectId, asset = unreal.assetRegistry.read(unreal.project.id, prior.assetId, 2);
  assert.equal(asset.recordDigest, prior.second.recordDigest); assert.equal(unreal.assetRegistry.read(unreal.project.id, prior.assetId, 1).recordDigest, prior.first.recordDigest);
  if (phase === 'setup') {
    const criterion = (metric, extra) => ({ id: id(), description: metric, severity: 'error', required: true, validatorVersion: 1, metric, ...extra });
    const proposal = store.proposeProfile({ projectId, proposalId: id(), profileId: id(), expectedVersion: null, bibleRevision: memory.current().revision,
      profile: { schemaVersion: 1, title: 'Portable asset quality fixture', target: { kind: 'asset', asset: bindingForAsset(asset) }, correction: { maxCorrections: 0, maxAttempts: 1, timeoutMs: 120_000 },
        criteria: [criterion('mesh.bounds', { units: 'centimeters', expected: asset.mesh.bounds, tolerance: 0.001 }), criterion('mesh.triangles', { units: 'count', expected: asset.importGeometry.triangles, tolerance: 0 }), criterion('asset.integrity', { units: 'boolean', expected: true })] } });
    const profile = cli('quality.mjs', 'approve-profile', '--memory-grant', fixture.memory.grantFile, '--unreal-grant', fixture.editor.grantFile, '--proposal', proposal.proposalId, '--proposal-digest', proposal.proposalDigest, '--approve');
    const request = () => ({ projectId, runId: id(), profileId: profile.profileId, version: profile.version, bibleRevision: memory.current().revision, editorRevision: unreal.state().revision, timeoutMs: 180_000 });
    writeFileSync(metadata, JSON.stringify({ projectId, profile, codexRequest: request(), claudeRequest: request() }));
  } else if (phase === 'verify') {
    const ids = JSON.parse(readFileSync(metadata));
    const runs = [ids.codexRequest, ids.claudeRequest].map(request => {
      const run = store.readRun(projectId, request.runId);
      assert.equal(run.result.report.outcome, 'passed'); assert.equal(run.result.profileDigest, ids.profile.profileDigest); assert.equal(run.validity, 'current');
      return run;
    });
    const [first, second] = runs;
    assert.notEqual(first.runId, second.runId);
    for (const field of ['inputDigest', 'scopeDigest', 'bibleRevision', 'editorRevision', 'resources', 'assetEvidence']) assert.deepEqual(first.result[field], second.result[field]);
    assert.deepEqual(first.result.inspection.meshReports, second.result.inspection.meshReports);
    console.log('PASS both actual host quality runs and unchanged historical asset versions');
  } else throw new Error('Choose setup or verify');
} finally { unreal.close(); memory.close(); }
