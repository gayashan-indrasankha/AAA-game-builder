import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { gameBibleSchema } from '../../core/schemas/game-bible.mjs';
import { FIXTURE_ROOT, ROOT } from '../../core/state/phase0-project.mjs';

const { values } = parseArgs({ options: { 'phase0-grant': { type: 'string' } } });
const locationId = randomUUID(), neighborId = randomUUID(), characterId = randomUUID();
const chapterId = randomUUID(), sceneId = randomUUID(), secondSceneId = randomUUID(), assetId = randomUUID();
const bible = {
  schemaVersion: 1,
  game: { title: 'Harbor of Glass', premise: 'An apprentice repairs a coastal beacon.', genre: 'Adventure',
    creativePillars: ['Exploration'], mechanics: ['Signal routing'], artDirection: 'Weathered coastal architecture',
    audioDirection: 'Wind and bells', targetPlatforms: ['Windows'], ratingTarget: null, performanceTarget: null },
  world: { coordinateSystem: 'Engine world coordinates', units: 'centimeters', rules: ['Tides change access'],
    locations: [{ id: locationId, name: 'Beacon', description: 'Old signal tower', rules: [] },
      { id: neighborId, name: 'Quay', description: 'Stone harbor', rules: [] }],
    connections: [{ id: randomUUID(), fromLocationId: neighborId, toLocationId: locationId, description: 'Stepped path' }] },
  characters: [{ id: characterId, name: 'Iona', appearance: 'Canvas coat', motivation: 'Restore the beacon',
    personality: 'Patient', voiceIdentity: null, rigAssetId: null }],
  chapters: [{ id: chapterId, title: 'First signal', summary: 'Reach the tower.' }],
  scenes: [{ id: sceneId, chapterId, locationId: neighborId, title: 'Arrival', objective: 'Find the steps',
    characterIds: [characterId], assetIds: [], dependsOnSceneIds: [],
    dialogue: [{ id: randomUUID(), speakerId: characterId, line: 'The tide is turning.' }] },
  { id: secondSceneId, chapterId, locationId, title: 'Repair', objective: 'Restore the signal', characterIds: [characterId],
    assetIds: [assetId], dependsOnSceneIds: [sceneId], dialogue: [] }],
  assets: [{ id: assetId, name: 'Beacon lens', role: 'Signal prop', provenance: { status: 'planned', source: null, license: null } }],
};

assert(gameBibleSchema.safeParse(bible).success);
let invalid = structuredClone(bible); invalid.characters[0].id = locationId;
assert(!gameBibleSchema.safeParse(invalid).success);
invalid = structuredClone(bible); invalid.scenes[0].locationId = randomUUID();
assert(!gameBibleSchema.safeParse(invalid).success);
invalid = structuredClone(bible); invalid.scenes[0].dependsOnSceneIds = [secondSceneId];
assert(!gameBibleSchema.safeParse(invalid).success);
invalid = structuredClone(bible); invalid.assets[0].provenance.status = 'licensed';
assert(!gameBibleSchema.safeParse(invalid).success);
console.log('PASS MEM-SCHEMA: exact typed identity, dangling reference, dependency cycle, and provenance validation');

mkdirSync(FIXTURE_ROOT, { recursive: true });
const workspace = join(FIXTURE_ROOT, `memory-${randomUUID()}`);
mkdirSync(workspace);
const initial = join(workspace, 'initial-bible.json');
writeFileSync(initial, JSON.stringify(bible));
function cli(...args) {
  const result = spawnSync(process.execPath, [resolve(ROOT, 'scripts/project-memory.mjs'), ...args], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
const { grantFile, projectId } = JSON.parse(cli('init', '--workspace', workspace, '--bible', initial, '--allow-proposals'));
assert.equal(JSON.parse(cli('inspect', '--grant', grantFile)).revision, 0);
const duplicateInit = spawnSync(process.execPath, [resolve(ROOT, 'scripts/project-memory.mjs'), 'init', '--workspace', workspace,
  '--bible', initial, '--allow-proposals'], { encoding: 'utf8' });
assert.notEqual(duplicateInit.status, 0);
assert.equal(JSON.parse(cli('inspect', '--grant', grantFile)).projectId, projectId);
const claude = JSON.parse(cli('host-config', '--grant', grantFile, '--host', 'claude', '--read-only'));
assert.deepEqual(claude.mcpServers.aaa_builder.args.slice(1), ['--memory-grant', grantFile, '--read-only']);
assert.match(cli('host-config', '--grant', grantFile, '--host', 'codex'), /\[mcp_servers\.aaa_builder\]/);
console.log('PASS MEM-INIT: normal local CLI initialization and both host config generators');

async function connect(args = ['--memory-grant', grantFile]) {
  const transport = new StdioClientTransport({ command: process.execPath,
    args: [resolve(ROOT, 'mcp-server/server.mjs'), ...args], cwd: ROOT, stderr: 'inherit' });
  const client = new Client({ name: 'aaa-memory-verifier', version: '0.1.0' });
  await client.connect(transport);
  return client;
}
async function call(client, name, args, error = null) {
  const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 200_000 });
  const content = result.content[0].text;
  if (error === 'SCHEMA') { assert(result.isError, content); return; }
  const data = JSON.parse(content);
  if (error) { assert(result.isError, content); assert.equal(data.code, error); }
  else assert(!result.isError, content);
  return data;
}

const client = await connect();
const proposalId = randomUUID(), staleId = randomUUID();
const candidate = structuredClone(bible); candidate.scenes[0].dialogue[0].line = 'The tide is rising.';
const stale = structuredClone(bible); stale.game.title = 'Harbor of Dawn';
try {
  const list = (await client.listTools()).tools;
  assert.deepEqual(list.filter(tool => !tool.name.startsWith('production_')).map(tool => tool.name).sort(), ['game_bible_history', 'game_bible_proposal_read', 'game_bible_proposals',
    'game_bible_propose', 'game_bible_read', 'project_describe']);
  const described = await call(client, 'project_describe', {});
  assert.equal(described.projectId, projectId); assert.equal(described.revision, 0);
  assert.deepEqual((await call(client, 'game_bible_read', { projectId })).bible, bible);
  await call(client, 'game_bible_read', { projectId: randomUUID() }, 'UNAUTHORIZED');
  const request = { projectId, proposalId, expectedRevision: 0, reason: 'Refine the first spoken line', candidate };
  assert.equal((await call(client, 'game_bible_propose', request)).status, 'pending');
  assert((await call(client, 'game_bible_propose', request)).replayed);
  await call(client, 'game_bible_propose', { ...request, reason: 'Conflicting reuse' }, 'ID_CONFLICT');
  await call(client, 'game_bible_propose', { projectId, proposalId: staleId, expectedRevision: 0, reason: 'Alternative title', candidate: stale });
  const deleted = structuredClone(candidate); deleted.world.connections = [];
  await call(client, 'game_bible_propose', { ...request, proposalId: randomUUID(), candidate: deleted }, 'IDENTITY_CHANGE');
  assert.deepEqual((await call(client, 'game_bible_read', { projectId })).bible, bible);
  await assert.rejects(() => client.callTool({ name: 'game_bible_approve', arguments: { projectId, proposalId } }).then(result => {
    if (result.isError) throw new Error('Approval is unavailable over MCP');
  }));
  const readonly = await connect(['--memory-grant', grantFile, '--read-only']);
  try { await call(readonly, 'game_bible_propose', { ...request, proposalId: randomUUID() }, 'UNAUTHORIZED'); }
  finally { await readonly.close(); }
  console.log('PASS MEM-PROPOSE: schema, grant, pending canon, stable IDs, replay, conflict and no remote approval');
} finally { await client.close(); }

assert.equal(JSON.parse(cli('show-proposal', '--grant', grantFile, '--proposal', proposalId)).status, 'pending');
assert.equal(JSON.parse(cli('approve', '--grant', grantFile, '--proposal', proposalId, '--expected-revision', '0')).revision, 1);
const restarted = await connect();
try {
  const accepted = await call(restarted, 'game_bible_read', { projectId });
  assert.equal(accepted.revision, 1); assert.deepEqual(accepted.bible, candidate);
  assert.deepEqual((await call(restarted, 'game_bible_read', { projectId, revision: 0 })).bible, bible);
  assert.equal((await call(restarted, 'game_bible_history', { projectId })).length, 2);
  assert.equal((await call(restarted, 'game_bible_proposal_read', { projectId, proposalId })).status, 'approved');
  await call(restarted, 'game_bible_propose', { projectId, proposalId: randomUUID(), expectedRevision: 0, reason: 'Outdated', candidate: stale }, 'STALE_REVISION');
  const denied = spawnSync(process.execPath, [resolve(ROOT, 'scripts/project-memory.mjs'), 'approve', '--grant', grantFile,
    '--proposal', staleId, '--expected-revision', '1'], { encoding: 'utf8' });
  assert.notEqual(denied.status, 0); assert.match(denied.stderr, /STALE_REVISION|Review against/);
  assert.equal(JSON.parse(cli('reject', '--grant', grantFile, '--proposal', staleId, '--expected-revision', '1')).revision, 1);
  assert.deepEqual((await call(restarted, 'game_bible_read', { projectId })).bible, candidate);
  console.log('PASS MEM-APPROVAL: local approval/rejection, stale proposal protection, history, stable canon and restarted server');
} finally { await restarted.close(); }

if (values['phase0-grant']) {
  const fixtureGrant = resolve(values['phase0-grant']);
  const { readFileSync } = await import('node:fs');
  const id = JSON.parse(readFileSync(fixtureGrant, 'utf8')).projectId;
  const editor = await connect(['--grant', fixtureGrant, '--read-only']);
  let inspected;
  try {
    assert.equal((await editor.listTools()).tools.length, 3);
    inspected = await call(editor, 'project_inspect', { projectId: id });
    assert.equal(inspected.twoSided, false);
    assert.match(inspected.engineVersion, /^5\.9\.0-61469031/);
  } finally { await editor.close(); }
  const writer = await connect(['--grant', fixtureGrant]);
  try {
    const changed = await call(writer, 'editor_set_material_two_sided', { projectId: id, operationId: randomUUID(),
      expectedRevision: inspected.revision, twoSided: true });
    assert.equal(changed.revision, inspected.revision + 1);
    const restored = await call(writer, 'project_rollback', { projectId: id, operationId: randomUUID(),
      expectedRevision: changed.revision, checkpointId: changed.checkpointId });
    assert.equal(restored.revision, inspected.revision + 2); assert.equal(restored.twoSided, false);
  } finally { await writer.close(); }
  console.log('PASS MEM-REGRESSION: shared entry point still performs actual authorized Unreal edit and restores it');
}
console.log(`PASS Phase 1 initial memory slice; private grant: ${grantFile}`);
