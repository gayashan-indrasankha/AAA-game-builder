import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const workspace = resolve(process.argv[2]), runtime = resolve(process.argv[3]), mode = process.argv[4];
const load = relative => import(pathToFileURL(join(runtime, relative)));
const { GameMemory } = await load('core/state/game-memory.mjs');
const { UnrealProject } = await load('core/state/unreal-project.mjs');
const { ProductionStore } = await load('core/orchestration/production-store.mjs');
const { WorldLayoutStore } = await load('core/state/world-layout-store.mjs');
const { QualityStore } = await load('core/state/quality-store.mjs');
const fixture = JSON.parse(readFileSync(join(workspace, 'obj-import-fixture.json'))), data = JSON.parse(readFileSync(join(workspace, 'world-layout-fixture.json')));
const memory = new GameMemory(fixture.memory.grantFile, { readOnly: mode === 'verify' }), unreal = new UnrealProject(fixture.editor.grantFile, { readOnly: mode === 'verify' });
const store = new ProductionStore(memory, { unreal }), quality = new QualityStore(memory, unreal, store), world = new WorldLayoutStore(memory, unreal, store), projectId = memory.grant.projectId;
const metadata = join(workspace, 'world-host-fixture.json');
try {
  if (mode === 'setup') {
    const history = world.history(projectId), record = history.at(-1);
    const layoutReference = { layoutId: record.layoutId, version: record.version, layoutDigest: record.layoutDigest };
    const candidates = world.proposeQuality({ projectId, layout: { ...layoutReference, expectedEditorRevision: unreal.state().revision } });
    const selected = candidates[record.layout.locations.findIndex(item => item.levelId === data.levelIds[2])];
    const profile = selected.status === 'approved' ? quality.profile(projectId, selected.profileId, 1) : quality.decideProfile({ proposalId: selected.proposalId, proposalDigest: selected.proposalDigest, approve: true });
    const request = () => ({ projectId, runId: id(), profileId: profile.profileId, version: profile.version, editorRevision: unreal.state().revision,
      bibleRevision: record.bibleRevision, timeoutMs: 180_000 });
    const { version, layoutDigest, proposalDigest, approvedAt, ...prior } = record;
    const proposalRequest = { ...prior, expectedVersion: version, proposalId: id(), reason: 'Read-only host permission test' };
    writeFileSync(metadata, JSON.stringify({ projectId, layoutReference, historyDigests: history.map(item => item.layoutDigest), levelId: data.levelIds[2], profile,
      proposalRequest, codexRequest: request(), claudeRequest: request() }), { flag: 'wx' });
    console.log('PASS prepared distinct native requests for current independent world location');
  } else if (mode === 'verify') {
    const ids = JSON.parse(readFileSync(metadata));
    assert.deepEqual(world.history(projectId).map(item => item.layoutDigest), ids.historyDigests);
    for (const input of [ids.codexRequest, ids.claudeRequest]) {
      const run = quality.readRun(projectId, input.runId); assert.equal(run.validity, 'current'); assert.equal(run.result.report.outcome, 'passed');
      assert.equal(run.result.profileDigest, ids.profile.profileDigest);
      assert.equal(run.result.inspection.levels[0].levelId, ids.levelId);
    }
    console.log('PASS extracted runtime revalidates both native spatial receipts and immutable layout history');
  } else throw new Error('Choose setup or verify');
} finally { unreal.close(); memory.close(); }
