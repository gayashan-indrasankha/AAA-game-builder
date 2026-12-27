import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { qualityProfile } from '../../core/schemas/quality.mjs';
import { measureQuality, unavailableQuality } from '../../core/validators/quality-measurements.mjs';

const actorId = id(), levelId = id(), criterion = (metric, extra) => ({ id: id(), description: metric, severity: 'error', required: true, validatorVersion: 1, metric, ...extra });
const profile = qualityProfile.parse({ schemaVersion: 1, title: 'Controlled measurement contract', target: { kind: 'level', levelId, assets: [] },
  correction: { maxCorrections: 1, maxAttempts: 2, timeoutMs: 1000 }, criteria: [
    criterion('actor.position', { actorId, units: 'centimeters', expected: [10, 20, 30], tolerance: 0.1 }),
    criterion('actor.rotation', { actorId, units: 'degrees', expected: [179, 0, 0], tolerance: 2 }),
    criterion('human_review', { rubric: 'Review artistic composition', required: false }),
    criterion('unsupported', { domain: 'animation', requirement: 'Test foot contact', required: false }),
  ] });
const observation = { levels: [{ levelId, actors: [{ actorId, transform: { position: [10, 20, 30.05], rotation: [-179, 0, 0], scale: [1, 1, 1] } }] }] };
const report = measureQuality(profile, observation);
assert.equal(report.outcome, 'passed'); assert.deepEqual(report.results.map(item => item.outcome), ['passed', 'passed', 'human-review-required', 'blocked']);
const requiredReview = structuredClone(profile); requiredReview.criteria[2].required = true;
assert.equal(measureQuality(requiredReview, observation).outcome, 'human-review-required');
const unsupported = structuredClone(profile); unsupported.criteria[3].required = true;
assert.equal(measureQuality(unsupported, observation).outcome, 'blocked');
assert.equal(measureQuality(profile, { levels: [{ levelId, actors: [] }] }).outcome, 'failed');
assert(unavailableQuality(profile, 'INTERRUPTED').results.every(item => item.outcome === 'not-run'));
assert.throws(() => qualityProfile.parse({ ...profile, criteria: [{ ...profile.criteria[0], units: 'meters' }] }));
assert.throws(() => qualityProfile.parse({ ...profile, criteria: [{ ...profile.criteria[0], expected: [Infinity, 0, 0] }] }));
assert.throws(() => qualityProfile.parse({ ...profile, criteria: [profile.criteria[0], { ...profile.criteria[0], id: id() }] }));
assert.throws(() => qualityProfile.parse({ ...profile, criteria: profile.criteria.map(item => ({ ...item, required: false })) }));
console.log('PASS controlled strict quality schema, typed tolerances, missing targets, human review, unsupported and not-run outcomes');
