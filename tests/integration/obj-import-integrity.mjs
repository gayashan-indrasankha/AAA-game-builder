import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { AssetRegistry } from '../../core/state/asset-registry.mjs';
import { AssetImporter } from '../../core/state/asset-import.mjs';
// Controlled integrity tests against a completed disposable imported registry.
const workspace = resolve(process.argv[2]);
const fixture = JSON.parse(readFileSync(join(workspace, 'obj-import-fixture.json')));
const memory = new GameMemory(fixture.memory.grantFile), unreal = new UnrealProject(fixture.editor.grantFile);
const registry = new AssetRegistry(unreal, memory), importer = new AssetImporter(registry);
try {
  const record = registry.read(unreal.project.id, fixture.assetId, 1), op = record.publicationOperationId;
  const decision = { proposalId: record.lineage.proposalId, proposalDigest: record.proposalDigest, operationId: op };
  const row = unreal.db.prepare('SELECT result FROM operations WHERE id=?').get(op);
  const receipt = JSON.parse(row.result); receipt.assetImport.sourceDigest = '0'.repeat(64);
  try {
    unreal.db.prepare('UPDATE operations SET result=? WHERE id=?').run(JSON.stringify(receipt), op);
    assert.throws(() => registry.read(unreal.project.id, fixture.assetId, 1), { code: 'ASSET_INTEGRITY' });
    assert.throws(() => importer.approve(decision), { code: 'ASSET_INTEGRITY' });
  } finally { unreal.db.prepare('UPDATE operations SET result=? WHERE id=?').run(row.result, op); }
  assert(importer.approve(decision).replayed);
  const inbox = join(workspace, record.source.path), saved = readFileSync(inbox);
  try { writeFileSync(inbox, 'Working copy edited after approved import'); assert.equal(registry.read(unreal.project.id, fixture.assetId, 1).recordDigest, record.recordDigest); }
  finally { writeFileSync(inbox, saved); }
  const prior = resolve('dist/0.1.4-final/codex-marketplace/plugins/aaa-game-builder/runtime');
  const { GameMemory: OldMemory } = await import(pathToFileURL(join(prior, 'core/state/game-memory.mjs')));
  const { ProductionStore: OldStore } = await import(pathToFileURL(join(prior, 'core/orchestration/production-store.mjs')));
  const old = new OldMemory(fixture.memory.grantFile);
  try { assert.throws(() => new OldStore(old), { code: 'UNSUPPORTED_SCHEMA' }); } finally { old.close(); }
  console.log('PASS historical import receipt tamper/replay refusal, working-copy independence, actual previous memory-only runtime fenced');
} finally { unreal.close(); memory.close(); }
