import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { initializeMemory } from '../../core/state/game-memory.mjs';
import { registerUnrealProject, enableUnrealAssets } from '../../core/state/unreal-project.mjs';
import { assertEditorIdle } from '../../bridges/unreal/production-editor.mjs';

const { values } = parseArgs({ options: { 'unreal-root': { type: 'string' }, 'output-root': { type: 'string' } } });
const root = resolve(values['unreal-root']);
const workspace = resolve(values['output-root'] ?? '.phase0-local', 'Asset Fixture ' + randomUUID());
mkdirSync(join(workspace, 'Content'), { recursive: true });
const descriptor = join(workspace, 'AssetFixture.uproject');
const plugins = { PythonScriptPlugin: true, EditorScriptingUtilities: true, ModelContextProtocol: false,
  AllToolsets: false, EditorToolset: false, FileSystemToolset: false, ShellToolset: false, AndroidFileServer: false };
writeFileSync(descriptor, JSON.stringify({ FileVersion: 3, Description: 'Disposable asset registration fixture',
  Plugins: Object.entries(plugins).map(([Name, Enabled]) => ({ Name, Enabled })) }));
assertEditorIdle();
const worker = fileURLToPath(new URL('asset-fixture.py', import.meta.url)).replaceAll('\\', '/');
const run = spawnSync(join(root, 'Engine/Binaries/Win64/UnrealEditor-Cmd.exe'),
  [descriptor, '-run=pythonscript', `-script=${worker}`, '-unattended', '-nop4', '-nullrhi',
    '-nosplash', '-NoSound', '-NoAnalytics', `-abslog=${join(workspace, 'fixture.log')}`],
  { cwd: workspace, windowsHide: true, stdio: 'ignore', timeout: 180_000 });
assert.equal(run.status, 0, 'Local fixture commandlet failed; inspect private log');
assertEditorIdle();
const names = ['Sphere', 'Cone', 'Cylinder'];
const assets = names.map(name => ({ id: randomUUID(), name: 'Fixture ' + name, role: 'Original disposable scene fixture',
  provenance: { status: 'licensed', source: '/Engine/BasicShapes/' + name + ' duplicated locally by fixture owner',
    license: 'Unreal Engine-provided content, local Unreal project testing under owner-supplied license evidence' } }));
for (const name of names) assert(existsSync(join(workspace, 'Content/AAAAssets/Fixture' + name + '.uasset')));
const bible = { schemaVersion: 1, game: { title: 'Static mesh fixture', premise: 'Synthetic asset verification', genre: 'Adventure',
  creativePillars: ['Exploration'], mechanics: [], artDirection: 'Minimal', audioDirection: 'Wind', targetPlatforms: ['Windows'], ratingTarget: null, performanceTarget: null },
world: { coordinateSystem: 'Engine', units: 'centimeters', rules: [], locations: [], connections: [] },
characters: [], chapters: [], scenes: [], assets };
const memory = initializeMemory(workspace, bible, { allowJobs: true, allowProposals: true });
const editor = registerUnrealProject(descriptor, root, { read: true, execute: true, write: true, rollback: true });
enableUnrealAssets(editor.grantFile);
writeFileSync(join(workspace, 'asset-fixture.json'), JSON.stringify({ memory, editor, assets: assets.map((asset, i) => ({
  id: asset.id, package: '/Game/AAAAssets/Fixture' + names[i] })) }));
console.log('PASS actual UE local mesh and material fixture:', workspace);
