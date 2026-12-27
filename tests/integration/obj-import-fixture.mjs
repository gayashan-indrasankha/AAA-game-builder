import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { GameMemory, initializeMemory } from '../../core/state/game-memory.mjs';
import { registerUnrealProject, enableUnrealAssetVersions } from '../../core/state/unreal-project.mjs';
import { assertEditorIdle } from '../../bridges/unreal/production-editor.mjs';
const { values } = parseArgs({ options: { 'unreal-root': { type: 'string' }, 'output-root': { type: 'string' } } });
const root = resolve(values['unreal-root']), workspace = resolve(values['output-root'] ?? '.phase0-local', 'OBJ Import Fixture ' + randomUUID());
mkdirSync(join(workspace, 'Content'), { recursive: true });
mkdirSync(join(workspace, 'SourceAssets'));
const descriptor = join(workspace, 'ImportFixture.uproject');
const plugins = { PythonScriptPlugin: true, EditorScriptingUtilities: true, ModelContextProtocol: false,
  AllToolsets: false, EditorToolset: false, FileSystemToolset: false, ShellToolset: false, AndroidFileServer: false };
writeFileSync(descriptor, JSON.stringify({ FileVersion: 3, Description: 'Disposable original OBJ import fixture', Plugins: Object.entries(plugins).map(([Name, Enabled]) => ({ Name, Enabled })) }));
const tetra = (x, y, z) => `v 10 20 30\nv ${x} 20 30\nv 10 ${y} 30\nv 10 20 ${z}\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 3 1 4\n`;
writeFileSync(join(workspace, 'SourceAssets/Original 1.obj'), tetra(110, 70, 60));
writeFileSync(join(workspace, 'SourceAssets/Original 2.obj'), tetra(85, 105, 125));
writeFileSync(join(workspace, 'SourceAssets/Independent.obj'), tetra(60, 45, 70));
assertEditorIdle();
const worker = fileURLToPath(new URL('asset-fixture.py', import.meta.url)).replaceAll('\\', '/');
const run = spawnSync(join(root, 'Engine/Binaries/Win64/UnrealEditor-Cmd.exe'), [descriptor, '-run=pythonscript', `-script=${worker}`, '-unattended', '-nop4', '-nullrhi', '-nosplash', '-NoSound', '-NoAnalytics', `-abslog=${join(workspace, 'fixture.log')}`], { cwd: workspace, windowsHide: true, stdio: 'ignore', timeout: 180_000 });
assert.equal(run.status, 0, 'Local fixture commandlet failed');
assertEditorIdle();
const assets = [
  { id: randomUUID(), name: 'Original tetrahedral prop', role: 'Disposable static mesh import', provenance: { status: 'original', source: 'Original geometry authored locally by fixture owner', license: null } },
  { id: randomUUID(), name: 'Independent original prop', role: 'Independent import and failure fixture', provenance: { status: 'original', source: 'Original geometry authored locally by fixture owner', license: null } },
  { id: randomUUID(), name: 'Prior registered cylinder', role: 'Independent historical fixture', provenance: { status: 'licensed', source: '/Engine/BasicShapes/Cylinder duplicated locally', license: 'Unreal Engine-provided content for local test' } },
];
const bible = { schemaVersion: 1, game: { title: 'Original OBJ import fixture', premise: 'Synthetic import verification', genre: 'Adventure', creativePillars: ['Exploration'], mechanics: [], artDirection: 'Minimal', audioDirection: 'Wind', targetPlatforms: ['Windows'], ratingTarget: null, performanceTarget: null }, world: { coordinateSystem: 'Engine', units: 'centimeters', rules: [], locations: [], connections: [] }, characters: [], chapters: [], scenes: [], assets };
const memory = initializeMemory(workspace, bible, { allowJobs: true, allowProposals: true });
const editor = registerUnrealProject(descriptor, root, { read: true, execute: true, write: true, rollback: true });
const local = new GameMemory(memory.grantFile);
try { enableUnrealAssetVersions(editor.grantFile, local); } finally { local.close(); }
writeFileSync(join(workspace, 'obj-import-fixture.json'), JSON.stringify({ memory, editor, assetId: assets[0].id, independentId: assets[1].id, legacyId: assets[2].id }));
console.log('PASS original local OBJ fixture:', workspace);
