import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync, symlinkSync, rmdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { confined, digest, loadProject, Phase0Project } from '../../core/state/phase0-project.mjs';
import { editorArguments, editorEnvironment, sign } from '../../bridges/unreal/editor.mjs';

const { values } = parseArgs({ options: { grant: { type: 'string' } } });
assert(values.grant, 'Supply initialized fixture --grant');
const grant = resolve(values.grant);
const project = loadProject(grant);
const baseline = digest(project.asset);
const directory = join(project.privateDirectory, `auth-negative-${randomUUID()}`);
mkdirSync(directory);
const request = join(directory, 'request.json');
const response = join(directory, 'response.json');
const log = join(directory, 'editor.log');
const key = randomBytes(32);
writeFileSync(request, JSON.stringify(sign({ project_file: project.projectFile, project_id: project.id,
  operation_id: randomUUID(), action: 'set_two_sided', two_sided: true }, randomBytes(32))));
const result = spawnSync(project.editor, editorArguments(project, log), {
  shell: false, windowsHide: true, timeout: 180_000, stdio: 'ignore', cwd: project.directory,
  env: editorEnvironment(request, response, key),
});
assert(!result.error, 'Editor must execute the negative probe, not time out');
assert(!existsSync(response), 'Worker must not respond to an unauthenticated envelope');
assert.match(readFileSync(log, 'utf8'), /Request authentication failed/);
assert.equal(digest(project.asset), baseline);
console.log('PASS AUTH-03: real Unreal worker declined forged request and left material package unchanged');

assert.throws(() => confined(project.directory, join(project.directory, '..', 'outside')), /outside authorized/);
const target = join(directory, 'target');
const junction = join(directory, 'junction');
mkdirSync(target);
symlinkSync(target, junction, 'junction');
try { assert.throws(() => confined(project.directory, join(junction, 'anything')), /Links are not authorized/); }
finally { rmdirSync(junction); rmdirSync(target); }
const sidecar = project.asset.replace(/\.uasset$/, '.uexp');
writeFileSync(sidecar, 'synthetic unsupported sidecar', { flag: 'wx' });
const bridge = new Phase0Project(grant);
try { assert.throws(() => bridge.inspect(project.id), error => error.code === 'UNSUPPORTED_PACKAGE'); }
finally { bridge.close(); unlinkSync(sidecar); }
assert.equal(digest(project.asset), baseline);
console.log('PASS FS-01: traversal, junction, and unsupported package sidecar blocked');

const owner = new Phase0Project(grant);
const contender = new Phase0Project(grant);
try {
  owner.lockDb.exec('BEGIN IMMEDIATE');
  assert.throws(() => contender.inspect(project.id), error => error.code === 'BUSY');
  owner.lockDb.exec('ROLLBACK');
  assert.equal(digest(project.asset), baseline);
} finally { contender.close(); owner.close(); }
console.log('PASS LOCK-01: independent SQLite connection rejects concurrent fixture access');

const operationId = randomUUID();
const before = new Phase0Project(grant, { editor: () => { throw new Error('Simulated launch failure before editor save'); } });
const revision = before.current().revision;
try { assert.throws(() => before.set(project.id, operationId, revision, true), error => error.code === 'RECOVERY_REQUIRED'); }
finally { before.close(); }
const recovery = new Phase0Project(grant);
try {
  assert(recovery.recover().failed);
  assert.throws(() => recovery.set(project.id, operationId, revision, true), error => error.code === 'OPERATION_FAILED');
  assert.equal(recovery.current().revision, revision);
  assert.equal(digest(project.asset), baseline);
  const changed = recovery.set(project.id, randomUUID(), revision, true);
  const restored = recovery.rollback(project.id, randomUUID(), changed.revision, changed.checkpointId);
  assert.equal(restored.twoSided, false);
} finally { recovery.close(); }
console.log('PASS RECOVERY-02: unchanged package after simulated pre-save failure, terminal retry and new real edit/restore');
