import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { UnrealProject, updateUnrealPermissions } from '../../core/state/unreal-project.mjs';
import { equalInventory } from '../../core/state/unreal-inventory.mjs';

// Use only the disposable initialized integration fixture. Leave it read-only
// for subsequent host lifecycle tests.
const grant = resolve(process.argv[2]);
const original = new UnrealProject(grant);
const projectId = original.project.id;
const revision = original.describe(projectId).revision;
const before = original.observe();
const request = { projectId, operationId: randomUUID(), expectedRevision: revision,
  changes: [{ kind: 'create_level', levelId: randomUUID() }] };
try {
  await assert.rejects(original.apply({ ...request, changes: [{ kind: 'create_level', levelId: '../Outside' }] }));
  await assert.rejects(original.apply({ ...request, arbitraryPython: 'invalid' }));
  updateUnrealPermissions(grant, { read: true, write: false, execute: false, rollback: false });
  assert.throws(() => original.describe(projectId), { code: 'UNAUTHORIZED' });
  const read = new UnrealProject(grant);
  try {
    assert.deepEqual(read.describe(projectId).capabilities, ['read']);
    await assert.rejects(read.inspect(projectId), { code: 'UNAUTHORIZED' });
    await assert.rejects(read.apply(request), { code: 'UNAUTHORIZED' });
  } finally { read.close(); }
  updateUnrealPermissions(grant, { read: true, write: false, execute: true, rollback: false });
  const inspect = new UnrealProject(grant);
  try {
    assert.deepEqual(inspect.describe(projectId).capabilities, ['read', 'execute']);
    await assert.rejects(inspect.apply(request), { code: 'UNAUTHORIZED' });
    await assert.rejects(inspect.rollback({ projectId, operationId: randomUUID(), expectedRevision: revision,
      checkpointId: randomUUID() }), { code: 'UNAUTHORIZED' });
    assert(equalInventory(inspect.observe(), before));
  } finally { inspect.close(); }
  console.log('PASS independent read, execution, write and rollback grants, stale session fencing and strict schema');
} finally { original.close(); }
