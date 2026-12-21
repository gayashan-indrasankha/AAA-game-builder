import { digest } from '../state/production-journal.mjs';

// The first real capability creates a durable structured canon snapshot only.
// Future editor adapters must be registered by trusted implementation code.
export const productionExecutors = new Map([
  ['canon.snapshot', {
    capabilities: ['canon.snapshot'], scopes: ['bible.read', 'evidence.write'],
    artifactKinds: ['canon_snapshot'], artifactCount: 1,
    async execute({ task, inputs, bibleRevision, signal }) {
      signal.throwIfAborted();
      if (task.expectedArtifacts.length !== 1 || task.expectedArtifacts[0].kind !== 'canon_snapshot') {
        throw new Error('Canon snapshot requires one canon_snapshot artifact');
      }
      return [{ id: task.expectedArtifacts[0].id, kind: 'canon_snapshot',
        payload: { bibleRevision, ...inputs } }];
    },
  }],
]);

const sameSet = (a, b) => a.length === b.length && a.every(item => b.includes(item));

export function authorizedExecutor(registry, task) {
  const executor = registry.get(task.executor);
  if (!executor || !sameSet(task.requiredCapabilities, executor.capabilities)
    || !sameSet(task.authorizationScopes, executor.scopes)
    || (executor.artifactCount !== undefined && task.expectedArtifacts.length !== executor.artifactCount)
    || (executor.artifactKinds && task.expectedArtifacts.some(artifact => !executor.artifactKinds.includes(artifact.kind)))) return null;
  return executor;
}

export function validateArtifacts(task, output) {
  const checks = [];
  const rows = Array.isArray(output) ? output : [];
  const byId = new Map(rows.map(row => [row?.id, row]));
  const expected = new Map(task.expectedArtifacts.map(row => [row.id, row]));
  let shape = Array.isArray(output) && rows.length === expected.size && byId.size === rows.length;
  for (const row of rows) {
    if (!row || Object.keys(row).sort().join(',') !== 'id,kind,payload' || !expected.has(row.id)
      || row.kind !== expected.get(row.id).kind || row.payload === null || typeof row.payload !== 'object'
      || Array.isArray(row.payload)) shape = false;
  }
  try { if (Buffer.byteLength(JSON.stringify(rows)) > 2 * 1024 * 1024) shape = false; } catch { shape = false; }
  checks.push({ check: 'artifact_contract', passed: shape });
  for (const criterion of task.acceptanceCriteria) {
    const row = byId.get(criterion.artifactId);
    const passed = shape && Boolean(row) && (criterion.check === 'artifact_present'
      || (Object.hasOwn(row.payload, criterion.field) && row.payload[criterion.field] === criterion.equals));
    checks.push({ criterionId: criterion.id, check: criterion.check, artifactId: criterion.artifactId, passed });
  }
  const passed = checks.every(check => check.passed);
  return { passed, checks, artifacts: passed ? rows.map(row => ({ ...row, digest: digest(row.payload) })) : [] };
}
