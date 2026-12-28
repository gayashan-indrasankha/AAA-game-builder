import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { QualityStore } from '../../core/state/quality-store.mjs';
import { WorldLayoutStore } from '../../core/state/world-layout-store.mjs';

const workspace = resolve(process.argv[2]), fixture = JSON.parse(readFileSync(join(workspace, 'obj-import-fixture.json')));
const metadata = join(workspace, 'world-layout-acceptance.json'), accepted = JSON.parse(readFileSync(metadata));
const memory = new GameMemory(fixture.memory.grantFile), unreal = new UnrealProject(fixture.editor.grantFile);
const store = new ProductionStore(memory, { unreal }), quality = new QualityStore(memory, unreal, store), world = new WorldLayoutStore(memory, unreal, store);
const projectId = memory.grant.projectId;
try {
  const approvals = world.proposeQuality({ projectId, layout: { ...accepted.reference, expectedEditorRevision: unreal.state().revision } });
  const profiles = approvals.map(item => item.status === 'approved' ? quality.profile(projectId, item.profileId, 1) : quality.decideProfile({ proposalId: item.proposalId, proposalDigest: item.proposalDigest, approve: true }));
  const evidence = [];
  for (const profile of profiles) {
    const measured = await quality.validate({ projectId, profileId: profile.profileId, version: profile.version, bibleRevision: 1, editorRevision: unreal.state().revision, runId: id(), timeoutMs: 180_000 });
    assert.equal(measured.result.report.outcome, 'passed', JSON.stringify(measured.result.report));
    const geometry = measured.result.report.results.filter(item => item.metric === 'actor.geometry_extent');
    assert.equal(geometry.length, 1); assert.equal(geometry[0].outcome, 'passed');
    assert(geometry[0].actual.min.every((value, axis) => value < geometry[0].actual.max[axis]));
    console.log('PASS genuine reopened geometry AABB', JSON.stringify(geometry[0].actual)); evidence.push(measured.runId);
  }
  writeFileSync(metadata, JSON.stringify({ ...accepted, boundsProfiles: profiles.map(item => item.profileId), boundsRuns: evidence }));
} finally { unreal.close(); memory.close(); }
