const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function difference(expected, actual, angular = false) {
  if (Array.isArray(expected)) return expected.map((value, index) => difference(value, actual[index], angular));
  if (typeof expected === 'object') return Object.fromEntries(Object.keys(expected).map(key => [key, difference(expected[key], actual[key], angular)]));
  return angular ? Math.abs(((actual - expected + 540) % 360) - 180) : Math.abs(actual - expected);
}

function maximum(value) {
  return typeof value === 'number' ? value : Math.max(...Object.values(value).map(maximum));
}

// Structural verification of the authenticated inspection receipt is performed
// by the existing Unreal bridge. These are independent profile measurements.
export function measureQuality(profile, inspection) {
  const mesh = inspection.meshReports?.[0], level = inspection.levels?.[0];
  const results = profile.criteria.map(criterion => {
    const { id, metric, severity, required, validatorVersion } = criterion;
    const base = { criterionId: id, metric, severity, required, validatorVersion };
    if (metric === 'unsupported') return { ...base, outcome: 'blocked', reason: 'UNSUPPORTED_VALIDATOR', requirement: criterion.requirement, domain: criterion.domain };
    if (metric === 'human_review') return { ...base, outcome: 'human-review-required', rubric: criterion.rubric };
    const actor = criterion.actorId ? level?.actors.find(item => item.actorId === criterion.actorId) : undefined;
    let actual;
    switch (metric) {
      case 'mesh.bounds': actual = mesh?.bounds; break;
      case 'mesh.vertices': actual = mesh?.vertices; break;
      case 'mesh.triangles': actual = mesh?.triangles; break;
      case 'mesh.lods': actual = mesh?.lods; break;
      case 'mesh.object': actual = mesh?.object; break;
      case 'mesh.materials': actual = mesh?.materials; break;
      case 'asset.integrity': actual = Boolean(mesh); break;
      case 'level.integrity': actual = Boolean(level); break;
      case 'level.actor_count': actual = level?.actors.length; break;
      case 'level.identity': actual = level?.levelId; break;
      case 'actor.cube': actual = actor ? actor.mesh === '/Engine/BasicShapes/Cube.Cube' && !actor.assetId : null; break;
      case 'actor.world_position': actual = actor ? actor.transform.position.map((value, axis) => value + criterion.origin[axis]) : null; break;
      case 'actor.in_extent': actual = actor ? actor.transform.position.every((value, axis) => value >= criterion.bounds.min[axis] && value <= criterion.bounds.max[axis]) : null; break;
      case 'actor.geometry_extent': {
        const measured = level?.actorBounds?.find(item => item.actorId === criterion.actorId);
        actual = measured ? { min: measured.min, max: measured.max } : undefined;
        break;
      }
      case 'actor.identity': actual = actor?.engineGuid ?? null; break;
      case 'actor.asset': actual = actor?.assetId ? { assetId: actor.assetId, version: actor.assetVersion, object: actor.mesh } : null; break;
      case 'actor.position': actual = actor?.transform.position ?? null; break;
      case 'actor.rotation': actual = actor?.transform.rotation ?? null; break;
      case 'actor.scale': actual = actor?.transform.scale ?? null; break;
      default: return { ...base, outcome: 'blocked', reason: 'UNSUPPORTED_VALIDATOR' };
    }
    const measurement = { ...base, units: criterion.units, expected: criterion.expected, ...(criterion.actorId ? { actorId: criterion.actorId } : {}) };
    if (actual === undefined) return { ...measurement, outcome: 'blocked', reason: 'MEASUREMENT_UNAVAILABLE' };
    if (actual === null) return { ...measurement, actual, outcome: 'failed', reason: 'TARGET_MISSING_OR_UNREGISTERED' };
    if (metric === 'actor.geometry_extent') {
      const delta = { min: actual.min.map((value, axis) => Math.max(0, criterion.expected.min[axis] - value)),
        max: actual.max.map((value, axis) => Math.max(0, value - criterion.expected.max[axis])) };
      const maxDeviation = maximum(delta);
      return { ...measurement, actual, tolerance: criterion.tolerance, deviation: delta, maxDeviation, outcome: maxDeviation <= criterion.tolerance ? 'passed' : 'failed' };
    }
    if (Object.hasOwn(criterion, 'tolerance')) {
      const delta = difference(criterion.expected, actual, metric === 'actor.rotation');
      const maxDeviation = maximum(delta);
      return { ...measurement, actual, tolerance: criterion.tolerance, deviation: delta, maxDeviation, outcome: maxDeviation <= criterion.tolerance ? 'passed' : 'failed' };
    }
    return { ...measurement, actual, outcome: same(actual, criterion.expected) ? 'passed' : 'failed' };
  });
  const required = results.filter(result => result.required);
  const outcome = ['failed', 'blocked', 'not-run', 'human-review-required'].find(state => required.some(result => result.outcome === state)) ?? 'passed';
  return { validator: 'unreal.verified-inspection', validatorVersion: 1, outcome, results };
}

export function unavailableQuality(profile, reason) {
  return { validator: 'unreal.verified-inspection', validatorVersion: 1, outcome: 'blocked', reason,
    results: profile.criteria.map(({ id, metric, severity, required, validatorVersion }) => ({ criterionId: id, metric, severity, required, validatorVersion, outcome: 'not-run', reason })) };
}
