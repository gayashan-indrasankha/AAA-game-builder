import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { assertEditorIdle } from '../../bridges/unreal/production-editor.mjs';

const { values } = parseArgs({ options: { 'unreal-root': { type: 'string' }, workspace: { type: 'string' } } });
const root = resolve(values['unreal-root']), stage = resolve(values.workspace ?? join('.phase0-local', 'Runtime Feasibility ' + randomUUID()));
const project = join(stage, 'RuntimeProbe.uproject');
assertEditorIdle();
if (!values.workspace) {
  mkdirSync(join(stage, 'Content'), { recursive: true });
  const plugins = { PythonScriptPlugin: true, EditorScriptingUtilities: true, ModelContextProtocol: false, AllToolsets: false, EditorToolset: false, FileSystemToolset: false, ShellToolset: false, AndroidFileServer: false };
  writeFileSync(project, JSON.stringify({ FileVersion: 3, Description: 'Original disposable runtime API feasibility', Plugins: Object.entries(plugins).map(([Name, Enabled]) => ({ Name, Enabled })) }));
  const worker = fileURLToPath(new URL('runtime-feasibility-prepare.py', import.meta.url)).replaceAll('\\', '/');
  const result = spawnSync(join(root, 'Engine/Binaries/Win64/UnrealEditor-Cmd.exe'), [project, '-run=pythonscript', `-script=${worker}`, '-unattended', '-nop4', '-nullrhi', '-nosplash', '-NoSound', '-NoAnalytics', `-abslog=${join(stage, 'prepare.log')}`], { cwd: stage, windowsHide: true, stdio: 'ignore', timeout: 180_000 });
  console.log('Runtime feasibility workspace:', stage);
  assert.equal(result.status, 0, 'Preparation commandlet failed');
  console.log(readFileSync(join(stage, 'prepared.json'), 'utf8'));
  assertEditorIdle();
} else {
  const resultPath = join(stage, 'runtime-result.json');
  if (existsSync(resultPath)) renameSync(resultPath, join(stage, `runtime-result-${randomUUID()}.json`));
  const worker = fileURLToPath(new URL('runtime-feasibility-play.py', import.meta.url)).replaceAll('\\', '/');
  const result = spawnSync(join(root, 'Engine/Binaries/Win64/UnrealEditor.exe'), [project, '/Game/RuntimeProbe/Route', `-ExecCmds=py ${worker}`, '-unattended', '-nop4', '-nullrhi', '-nosplash', '-NoSound', '-NoAnalytics', '-NoLoadStartupPackages', `-abslog=${join(stage, 'play.log')}`], { cwd: stage, windowsHide: true, stdio: 'ignore', timeout: 180_000 });
  console.log('Runtime process exit:', result.status, result.error?.code ?? '');
  assertEditorIdle();
  const { samples, ...report } = JSON.parse(readFileSync(join(stage, 'runtime-result.json'), 'utf8'));
  console.log(JSON.stringify({ ...report, sampleCount: samples.length, firstSample: samples[0], lastSample: samples.at(-1) }, null, 2));
  assert.equal(report.ok, true, report.error);
}
