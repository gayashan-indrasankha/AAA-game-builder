import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { layoutSchema, verifyLayout } from '../../core/schemas/world-layout.mjs';
import { realizationPlan, spatialActors, spatialProfile } from '../../core/state/world-layout-journal.mjs';
import { qualityProfile } from '../../core/schemas/quality.mjs';
import { measureQuality } from '../../core/validators/quality-measurements.mjs';
import { digest } from '../../core/state/production-journal.mjs';
import { topologicalTasks } from '../../core/schemas/production-plan.mjs';

const [a,b,c] = [id(),id(),id()], connections = [[a,b],[b,c],[c,a]].map(([fromLocationId,toLocationId]) => ({ id: id(), fromLocationId, toLocationId }));
const bible = { world: { units: 'centimeters', coordinateSystem: 'Engine', locations: [a,b,c].map(id => ({ id })), connections }, assets: [], scenes: [] };
const location = (locationId, x) => ({ locationId, levelId: id(), origin: [x,0,0], localBounds: { min: [-200,-200,-200], max: [200,200,200] }, sceneIds: [], geometry: [] });
const endpoint = (local, world) => ({ id: id(), local, world, heading: 0 });
const origins = new Map([[a,0],[b,100],[c,200]]);
const layout = layoutSchema.parse({ schemaVersion: 1, frame: 'unreal-x-forward-y-right-z-up-centimeters', translationOnly: true, toleranceCm: 1, locations: [a,b,c].map((id,index) => location(id,index*100)),
  connections: connections.map(edge => ({ connectionId: edge.id, fromLocationId: edge.fromLocationId, toLocationId: edge.toLocationId, traversal: 'forward',
    from: endpoint([0,0,0],[origins.get(edge.fromLocationId),0,0]), to: endpoint([origins.get(edge.fromLocationId)-origins.get(edge.toLocationId),0,0],[origins.get(edge.fromLocationId),0,0]) })),
  requiredRoutes: [{ fromLocationId: c, toLocationId: b }] });
verifyLayout(layout, bible); // The directed geographic loop is valid.
const disconnected = structuredClone(layout); disconnected.connections[2].traversal = 'forward'; disconnected.requiredRoutes[0].fromLocationId = id();
assert.throws(() => verifyLayout(disconnected, bible));
assert.throws(() => verifyLayout(layout, { ...bible, world: { ...bible.world, units: 'meters' } }));
assert.throws(() => layoutSchema.parse({ ...layout, translationOnly: false }));
assert.throws(() => layoutSchema.parse({ ...layout, toleranceCm: 2 }));
const record = { layoutId: id(), layoutDigest: digest(layout), version: 1, unrealProjectId: id(), layout };
const ref = { layoutId: record.layoutId, version: 1, layoutDigest: record.layoutDigest, expectedEditorRevision: 10 };
const plan = realizationPlan(record, ref, 'D:\Original World');
assert.deepEqual(plan, realizationPlan(record, ref, 'D:\Original World'));
assert.deepEqual(topologicalTasks(plan.tasks), plan.tasks);
let revision = 10;
for (const task of plan.tasks) {
  assert.equal(task.external.expectedEditorRevision, revision);
  if (task.external.operation.kind === 'apply') revision++;
}
const target = layout.locations[0], actors = spatialActors(record, target).map(actor => ({ ...actor, engineGuid: id().replaceAll('-', ''), mesh: '/Engine/BasicShapes/Cube.Cube' }));
const profile = spatialProfile(record, target, actors);
assert.deepEqual(qualityProfile.parse(profile), profile);
assert.equal(digest(qualityProfile.parse(profile)), digest(profile));
const inspection = { levels: [{ levelId: target.levelId, actors }] };
assert.equal(measureQuality(profile, inspection).outcome, 'passed');
const bad = structuredClone(inspection); bad.levels[0].actors[0].transform.position[0] += 2;
assert.equal(measureQuality(profile, bad).outcome, 'failed');
assert.equal(measureQuality(profile, bad).results.find(item => item.metric === 'actor.world_position' && item.actorId === actors[0].actorId).maxDeviation, 2);
console.log('PASS controlled world layout contract, valid geographic loop, strict frame/unit/route rejection, deterministic realization DAG and spatial quality measurements');
