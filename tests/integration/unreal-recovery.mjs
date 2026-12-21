import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { equalInventory, publishResource } from '../../core/state/unreal-inventory.mjs';
import { assertEditorIdle } from '../../bridges/unreal/production-editor.mjs';

const { values } = parseArgs({ options: { grant: { type: 'string' }, contend: { type: 'boolean' },
  'crash-child': { type: 'string' } } });
const grant = resolve(values.grant);
if (values.contend) {
  const contender = new UnrealProject(grant);
  try { await assert.rejects(contender.inspect(contender.project.id), { code: 'BUSY' }); }
  finally { contender.close(); }
  process.exit(0);
}
if (values['crash-child']) {
  const child = new UnrealProject(grant);
  try { await child.apply(JSON.parse(values['crash-child'])); } finally { child.close(); }
  process.exit(0);
}
const bridge = new UnrealProject(grant);
const projectId = bridge.project.id;
const baseline = bridge.observe();
const revision = bridge.describe(projectId).revision;
const makeRequest = () => ({ projectId, operationId: randomUUID(), expectedRevision: revision, changes: [
  { kind: 'create_level', levelId: randomUUID() }, { kind: 'create_level', levelId: randomUUID() },
] });
const script = resolve('tests/integration/unreal-recovery.mjs');
try {
  // Real commandlet writes and independently verifies two packages, then the
  // test deliberately interrupts publication immediately after the first real replacement.
  const broken = new UnrealProject(grant, { publisher: (...args) => {
    publishResource(...args);
    throw new Error('Controlled publication interruption');
  } });
  const interrupted = makeRequest();
  try { await assert.rejects(broken.apply(interrupted), { code: 'OPERATION_FAILED' }); }
  finally { broken.close(); }
  assert(!equalInventory(bridge.observe(), baseline));
  assert.equal(bridge.evidence(projectId, interrupted.operationId).status, 'publishing');
  await assert.rejects(bridge.inspect(projectId), { code: 'RECOVERY_REQUIRED' });
  const note = join(bridge.project.workspace, 'Content/OwnerNote.txt');
  const original = readFileSync(note);
  writeFileSync(note, 'Controlled unrelated drift');
  await assert.rejects(bridge.recover(), { code: 'RECOVERY_CONFLICT' });
  assert.equal(readFileSync(note, 'utf8'), 'Controlled unrelated drift');
  writeFileSync(note, original);
  assert((await bridge.recover()).restored);
  assert(equalInventory(bridge.observe(), baseline));
  assert.equal(bridge.evidence(projectId, interrupted.operationId).status, 'failed');
  await assert.rejects(bridge.apply(interrupted), { code: 'TERMINAL_OPERATION' });
  console.log('PASS interrupted actual two-package publication: known partial bytes restored, revision preserved and replay fenced');

  const cancelled = makeRequest();
  const pending = bridge.apply(cancelled);
  // Attach the rejection handler before waiting for the real editor process.
  const cancellation = assert.rejects(pending, { code: 'OPERATION_FAILED' });
  for (let tick = 0; tick < 100 && !bridge.evidence(projectId, cancelled.operationId).lease?.pid; tick++) await delay(100);
  const contender = spawnSync(process.execPath, [script, '--grant', grant, '--contend'], { encoding: 'utf8' });
  assert.equal(contender.status, 0, contender.stderr);
  assert(bridge.cancel(projectId, cancelled.operationId).cancellationRequested);
  await cancellation;
  assert(equalInventory(bridge.observe(), baseline));
  assert.equal(bridge.evidence(projectId, cancelled.operationId).status, 'failed');
  console.log('PASS cross-process lock and cancellation of actual Unreal commandlet; unchanged live inventory');

  const timed = new UnrealProject(grant, { timeoutMs: 100 });
  const timeout = makeRequest();
  try { await assert.rejects(timed.apply(timeout), { code: 'OPERATION_FAILED' }); }
  finally { timed.close(); }
  assert.equal(bridge.evidence(projectId, timeout.operationId).status, 'failed');
  assert(equalInventory(bridge.observe(), baseline));
  console.log('PASS actual timed-out editor process exit reconciled to unchanged live inventory');

  const crashed = makeRequest();
  const child = spawn(process.execPath, [script, '--grant', grant, '--crash-child', JSON.stringify(crashed)], { stdio: 'ignore', windowsHide: true });
  const exited = once(child, 'close');
  let workerPid;
  for (let tick = 0; tick < 150 && !workerPid; tick++) {
    try { workerPid = bridge.evidence(projectId, crashed.operationId).lease?.pid; } catch { /* not begun */ }
    if (!workerPid) await delay(100);
  }
  assert(workerPid, 'Child did not record the actual UE worker PID');
  child.kill();
  await exited;
  assert.equal(bridge.evidence(projectId, crashed.operationId).status, 'staging');
  await assert.rejects(bridge.inspect(projectId), { code: 'RECOVERY_REQUIRED' });
  // Never infer exit from the journal lease or signal an unverified PID. Wait
  // until actual process inventory proves no editor remains.
  let idle = false;
  for (let tick = 0; tick < 90 && !idle; tick++) {
    try { assertEditorIdle(); idle = true; } catch { await delay(2000); }
  }
  assert(idle, 'Editor process remains active; leave durable fence for local intervention');
  assert(equalInventory(bridge.observe(), baseline));
  assert((await bridge.recover()).restored);
  assert.equal(bridge.evidence(projectId, crashed.operationId).status, 'failed');
  console.log('PASS actual controller crash during Unreal execution, durable pending fence and verified local recovery');

  const fresh = makeRequest();
  const created = await bridge.apply(fresh);
  assert.equal(created.resources.length, 2);
  const undone = await bridge.rollback({ projectId, operationId: randomUUID(), expectedRevision: created.revision,
    checkpointId: created.checkpointId });
  assert.equal(undone.revision, revision + 2);
  assert(equalInventory(bridge.observe(), baseline));
  assert(created.resources.every(row => !existsSync(resolve(bridge.project.workspace, row.name))));
  console.log('PASS actual multi-package checkpoint rollback removes only newly created managed maps');
} finally { bridge.close(); }
