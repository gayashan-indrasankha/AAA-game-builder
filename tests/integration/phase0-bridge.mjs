import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Phase0Project, ROOT, loadProject, digest } from '../../core/state/phase0-project.mjs';
import { runEditor, sign, verify } from '../../bridges/unreal/editor.mjs';

const { values } = parseArgs({ options: { grant: { type: 'string' } } });
assert(values.grant, 'Pass a newly initialized fixture --grant');
const grant = resolve(values.grant);
const fixture = loadProject(grant);
const projectId = fixture.id;
const names = ['editor_set_material_two_sided', 'project_inspect', 'project_rollback'];

async function connect(readOnly = false) {
  const transport = new StdioClientTransport({ command: process.execPath,
    args: [resolve(ROOT, 'mcp-server/phase0-server.mjs'), '--grant', grant, ...(readOnly ? ['--read-only'] : [])],
    cwd: ROOT, stderr: 'inherit' });
  const client = new Client({ name: 'aaa-phase0-verifier', version: '0.1.0' });
  await client.connect(transport);
  return client;
}

async function call(client, name, args, code = null) {
  const response = await client.callTool({ name, arguments: args }, undefined, { timeout: 200_000 });
  const text = response.content[0].text;
  if (code === 'SCHEMA') {
    assert(response.isError, `Expected schema rejection, got ${text}`);
    return;
  }
  const data = JSON.parse(text);
  if (code) { assert(response.isError, `${name} unexpectedly succeeded`); assert.equal(data.code, code); }
  else assert(!response.isError, `${name} failed: ${text}`);
  return data;
}

const key = Buffer.alloc(32, 7);
const signed = sign({ action: 'inspect' }, key);
assert.deepEqual(verify(signed, key), { action: 'inspect' });
assert.throws(() => verify({ ...signed, payload: '{"action":"set_two_sided"}' }, key), /authentication/);
assert.throws(() => verify(signed, Buffer.alloc(32, 8)), /authentication/);
console.log('PASS AUTH-01: signed envelope verification rejects modified payload and wrong key');

let client = await connect();
const baselineHash = digest(fixture.asset);
try {
  const tools = (await client.listTools()).tools;
  assert.deepEqual(tools.map(tool => tool.name).sort(), names);
  for (const tool of tools) assert.equal(tool.inputSchema.additionalProperties, false);
  console.log('PASS MCP-01: SDK initialize and exact strict tool discovery');
  const initial = await call(client, 'project_inspect', { projectId });
  assert.equal(initial.revision, 0); assert.equal(initial.twoSided, false);
  console.log('PASS EDITOR-01: real initial editor inspection');
  await call(client, 'project_inspect', { projectId: randomUUID() }, 'UNAUTHORIZED');
  await call(client, 'project_inspect', { projectId, path: '../other-project' }, 'SCHEMA');
  await call(client, 'editor_set_material_two_sided', { projectId, operationId: randomUUID(), expectedRevision: 0, twoSided: 'true' }, 'SCHEMA');
  await assert.rejects(() => client.callTool({ name: 'execute_python', arguments: { code: 'print(1)' } }).then(r => {
    if (r.isError) throw new Error('unavailable');
  }));
  const restricted = await connect(true);
  try { await call(restricted, 'editor_set_material_two_sided', { projectId, operationId: randomUUID(), expectedRevision: 0, twoSided: true }, 'UNAUTHORIZED'); }
  finally { await restricted.close(); }
  assert.equal(digest(fixture.asset), baselineHash);
  console.log('PASS AUTH-02: foreign project, path, invalid type, arbitrary execution, read-only write denied; package unchanged');
  const operationId = randomUUID();
  const change = { projectId, operationId, expectedRevision: 0, twoSided: true };
  const changed = await call(client, 'editor_set_material_two_sided', change);
  assert.equal(changed.revision, 1); assert.equal(changed.twoSided, true); assert(changed.checkpointId);
  const updatedHash = digest(fixture.asset);
  assert.notEqual(updatedHash, baselineHash);
  const replay = await call(client, 'editor_set_material_two_sided', change);
  assert(replay.replayed); assert.equal(replay.checkpointId, changed.checkpointId); assert.equal(digest(fixture.asset), updatedHash);
  await call(client, 'editor_set_material_two_sided', { ...change, twoSided: false }, 'ID_CONFLICT');
  await call(client, 'editor_set_material_two_sided', { ...change, operationId: randomUUID(), twoSided: false }, 'STALE_REVISION');
  await call(client, 'project_rollback', { projectId, operationId: randomUUID(), expectedRevision: 1, checkpointId: randomUUID() }, 'INVALID_CHECKPOINT');
  console.log('PASS EDITOR-02: real saved change, checkpoint, identical replay, ID conflict, stale revision and bad checkpoint');
  await client.close();
  client = await connect();
  const reopened = await call(client, 'project_inspect', { projectId });
  assert.equal(reopened.revision, 1); assert.equal(reopened.twoSided, true);
  const restored = await call(client, 'project_rollback', { projectId, operationId: randomUUID(), expectedRevision: 1, checkpointId: changed.checkpointId });
  assert.equal(restored.revision, 2); assert.equal(restored.twoSided, false);
  const after = await call(client, 'project_inspect', { projectId });
  assert.equal(after.revision, 2); assert.equal(after.twoSided, false);
  console.log('PASS EDITOR-03: server restart, reopened artist asset, rollback and independent reinspection');
} finally { await client.close(); }

// Controlled loss of acknowledgment after a real commandlet has completed.
const failure = new Phase0Project(grant, { editor: (...args) => {
  runEditor(...args);
  throw new Error('Simulated lost acknowledgment after actual editor exit');
} });
const failedOperation = randomUUID();
try {
  assert.throws(() => failure.set(projectId, failedOperation, 2, true), error => error.code === 'RECOVERY_REQUIRED');
  assert(failure.pending());
  assert.throws(() => failure.inspect(projectId), error => error.code === 'RECOVERY_REQUIRED');
} finally { failure.close(); }
const reopened = new Phase0Project(grant);
try {
  const recovered = reopened.recover();
  assert.equal(recovered.operationId, failedOperation); assert.equal(recovered.revision, 3); assert.equal(recovered.twoSided, true);
  const restored = reopened.rollback(projectId, randomUUID(), 3, recovered.checkpointId);
  assert.equal(restored.revision, 4); assert.equal(restored.twoSided, false);
  assert.equal(reopened.inspect(projectId).twoSided, false);
  console.log('PASS RECOVERY-01: real save with lost acknowledgment, durable pending journal, restart, reconciling inspection and restoration');
} finally { reopened.close(); }
console.log('PASS Phase 0 bridge SDK integration suite; fixture revision 4, twoSided=false');
