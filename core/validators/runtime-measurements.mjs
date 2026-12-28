import { z } from 'zod';
import { stableId } from '../schemas/game-bible.mjs';
import { digest } from '../state/production-journal.mjs';

const vector = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);
const hit = z.strictObject({ blocking: z.boolean(), actorId: stableId.nullable(), levelId: stableId.nullable(), path: z.string().nullable(), point: vector, normal: vector });
const arrival = z.strictObject({ position: vector, yaw: z.number().finite(), grounded: z.boolean(), support: hit.nullable(), moveStatus: z.string() });
const sample = z.strictObject({ seconds: z.number().finite().nonnegative(), position: vector, velocity: vector, yaw: z.number().finite(), grounded: z.boolean() });
const leg = z.strictObject({ direction: z.enum(['forward','reverse']), fromLevelId: stableId, toLevelId: stableId, target: vector,
  path: z.strictObject({ valid: z.boolean(), partial: z.boolean(), points: z.array(vector).max(1024), moveRequest: z.string().nullable() }).nullable(),
  samples: z.array(sample).max(1024), arrival: arrival.nullable(), failure: z.string().max(1000).nullable() });
export const runtimeMeasurementSchema = z.strictObject({ world: z.string(), controller: z.string(), capsule: z.strictObject({ radius: z.number().finite(), halfHeight: z.number().finite(), maxWalkSpeed: z.number().finite() }),
  streams: z.array(z.strictObject({ levelId: stableId, loaded: z.boolean(), visible: z.boolean(), package: z.string().nullable(), origin: vector, kind: z.literal('always_loaded') })).max(2),
  actors: z.array(z.strictObject({ actorId: stableId, levelId: stableId, engineGuid: z.string().regex(/^[a-f0-9]{32}$/), mesh: z.string(), assetId: stableId.optional(), assetVersion: z.number().int().positive().optional(), materials: z.array(z.string()).max(32).optional(),
    transform: z.strictObject({ position: vector, rotation: vector, scale: vector }) })).max(64),
  floors: z.array(z.strictObject({ levelId: stableId, hit: hit.nullable() })).max(2), clearance: z.strictObject({ hit: hit.nullable() }), legs: z.array(leg).max(2) });
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a,b,tolerance) => a.every((value, axis) => Math.abs(value - b[axis]) <= tolerance);
const xy = (a,b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const yawDifference = (a,b) => Math.abs(((a-b+540)%360)-180);
const piePackage = id => `/Game/AAABuilder/UEDPIE_0_L_${id.replaceAll('-', '')}`;

export function measureRuntimeLink(record, raw) {
  const report = runtimeMeasurementSchema.parse(raw), { spec } = record, criteria = spec.criteria, results = [];
  function result(metric, expected, actual, passed, units = 'identity', missing = false) {
    results.push({ criterionId: digest([record.linkDigest, metric]), metric, severity: 'error', required: true, validatorVersion: 1,
      units, expected, actual, outcome: missing ? 'not-run' : passed ? 'passed' : 'failed' });
  }
  const endpoints = [spec.source, spec.destination];
  result('runtime.world', piePackage(spec.routeId), report.world, report.world.startsWith(piePackage(spec.routeId) + '.'));
  result('runtime.controller', 'AIController', report.controller, report.controller === 'AIController');
  const streams = endpoints.map(end => report.streams.find(item => item.levelId === end.levelId));
  result('runtime.streams', endpoints.map(end => ({ levelId: end.levelId, origin: end.origin })), report.streams,
    streams.every((item,index) => item?.loaded && item.visible && item.package?.startsWith(piePackage(endpoints[index].levelId) + '.') && near(item.origin,endpoints[index].origin,1)));
  const actorMatches = report.actors.length === spec.expectedActors.length && new Set(report.actors.map(actor => actor.actorId)).size === spec.expectedActors.length && spec.expectedActors.every(expected => {
    const item = report.actors.find(actor => actor.actorId === expected.actorId);
    return item && item.levelId === expected.levelId && item.engineGuid === expected.engineGuid && item.mesh === expected.mesh && item.assetId === expected.assetId && item.assetVersion === expected.assetVersion && same(item.materials,expected.materials);
  });
  result('runtime.actors', spec.expectedActors, report.actors.map(({ transform, ...actor }) => actor), actorMatches);
  const markers = endpoints.map(end => report.actors.find(actor => actor.actorId === end.endpointId));
  result('runtime.endpoints', endpoints.map(end => ({ levelId: end.levelId, engineGuid: end.endpointGuid, position: end.endpointWorld })), markers.map(item => item ? { levelId: item.levelId, engineGuid: item.engineGuid, position: item.transform.position } : null),
    markers.every((actor,index) => actor && actor.engineGuid === endpoints[index].endpointGuid && near(actor.transform.position, endpoints[index].endpointWorld,1)), 'centimeters');
  result('runtime.agent', { radius: criteria.agentRadiusCm, halfHeight: criteria.agentHalfHeightCm, maxWalkSpeed: criteria.maxWalkSpeedCmS }, report.capsule,
    report.capsule.radius === criteria.agentRadiusCm && report.capsule.halfHeight === criteria.agentHalfHeightCm && report.capsule.maxWalkSpeed === criteria.maxWalkSpeedCmS, 'centimeters and centimeters/second');
  const floorValid = (floor, end) => floor?.blocking && floor.levelId === end.levelId && floor.actorId === end.floorActorId && Math.abs(floor.point[2]-spec.surfaceZ) <= 1 && floor.normal[2] >= criteria.minimumUpNormal;
  result('runtime.walkable_surfaces', endpoints.map(end => end.floorActorId), report.floors, endpoints.every(end => floorValid(report.floors.find(item => item.levelId === end.levelId)?.hit,end)), 'centimeters');
  result('runtime.capsule_clearance', null, report.clearance.hit, report.clearance.hit === null, 'collision');
  let directions = [[spec.source,spec.destination,'forward']];
  if (spec.direction === 'bidirectional') directions.push([spec.destination,spec.source,'reverse']);
  for (const [from,to,direction] of directions) {
    const measured = report.legs.find(item => item.direction === direction), path = measured?.path;
    const expectedDistance = xy(from.spawn,to.spawn), expectedYaw = Math.atan2(to.spawn[1]-from.spawn[1],to.spawn[0]-from.spawn[0])*180/Math.PI;
    const base = `runtime.${direction}`;
    const pathLength = path?.points.reduce((sum, point, index) => sum + (index ? xy(point,path.points[index-1]) : 0), 0) ?? 0;
    const minimumDistance = expectedDistance-2*criteria.arrivalToleranceCm;
    const complete = Boolean(path?.valid && !path.partial && path.points.length >= 2 && pathLength >= minimumDistance && xy(path.points[0],from.spawn) <= criteria.arrivalToleranceCm && xy(path.points.at(-1),to.spawn) <= criteria.arrivalToleranceCm);
    result(`${base}.navigation`, { complete: true, minimumDistanceCm: minimumDistance }, path ? { ...path, pathLengthCm: pathLength } : null, complete, 'centimeters', !measured);
    const samples = measured?.samples ?? [];
    const movement = samples.reduce((sum, item, index) => sum + (index ? xy(item.position,samples[index-1].position) : 0), 0);
    const continuous = samples.length >= 3 && samples.every((item,index) => item.grounded && Math.hypot(...item.velocity) <= criteria.maxWalkSpeedCmS + 5 &&
      (!index || (item.seconds > samples[index-1].seconds && xy(item.position,samples[index-1].position) <= (item.seconds-samples[index-1].seconds)*criteria.maxWalkSpeedCmS + 30)));
    const reached = measured?.arrival;
    result(`${base}.traversal`, { from: from.spawn, to: to.spawn, minimumDistanceCm: expectedDistance-2*criteria.arrivalToleranceCm, maxSeconds: criteria.maxLegSeconds },
      { distanceCm: movement, samples: samples.length, continuous, failure: measured?.failure ?? null }, Boolean(measured && !measured.failure && complete && continuous && movement >= expectedDistance-2*criteria.arrivalToleranceCm &&
        xy(samples[0].position,from.spawn) <= criteria.arrivalToleranceCm && Math.abs(samples[0].position[2]-from.spawn[2]) <= criteria.verticalToleranceCm && xy(samples.at(-1).position,to.spawn) <= criteria.arrivalToleranceCm+30 && samples.at(-1).seconds-samples[0].seconds <= criteria.maxLegSeconds), 'centimeters', !measured);
    result(`${base}.arrival`, { target: to.spawn, yaw: expectedYaw, ground: to.floorActorId }, reached ?? null, Boolean(reached && measured.fromLevelId === from.levelId && measured.toLevelId === to.levelId &&
      reached.grounded && reached.moveStatus.includes('IDLE') && xy(reached.position,to.spawn) <= criteria.arrivalToleranceCm && Math.abs(reached.position[2]-to.spawn[2]) <= criteria.verticalToleranceCm &&
      yawDifference(reached.yaw, expectedYaw) <= criteria.headingToleranceDeg && floorValid(reached.support,to)), 'centimeters and degrees', !measured);
  }
  const outcome = results.some(item => item.outcome === 'failed') ? 'failed' : results.some(item => item.outcome !== 'passed') ? 'blocked' : 'passed';
  return { validator: 'unreal.native-pie-runtime-link', validatorVersion: 1, outcome, results };
}
