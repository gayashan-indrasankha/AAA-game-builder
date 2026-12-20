import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ROOT, FIXTURE_ROOT, PROJECT_FILE, confined, digest, Phase0Project } from '../core/state/phase0-project.mjs';

const { values } = parseArgs({ options: {
  'unreal-root': { type: 'string' }, write: { type: 'boolean', default: false },
  recover: { type: 'string' }, 'confirm-no-editor': { type: 'boolean', default: false },
} });

if (values.recover) {
  if (!values['confirm-no-editor']) throw new Error('Verify no editor process is using the fixture before local recovery');
  const bridge = new Phase0Project(resolve(values.recover));
  try { console.log(JSON.stringify(bridge.recover())); } finally { bridge.close(); }
} else {
  if (!values['unreal-root']) throw new Error('Supply --unreal-root for the verified existing engine');
  const unrealRoot = realpathSync(resolve(values['unreal-root']));
  const projectId = randomUUID();
  confined(ROOT, FIXTURE_ROOT);
  mkdirSync(FIXTURE_ROOT, { recursive: true });
  const fixture = join(FIXTURE_ROOT, `bridge-${projectId}`);
  mkdirSync(fixture);
  mkdirSync(join(fixture, 'Content'));
  mkdirSync(join(fixture, '.aaa'));
  const projectFile = join(fixture, PROJECT_FILE);
  const plugins = { PythonScriptPlugin: true, EditorScriptingUtilities: true,
    ModelContextProtocol: false, AllToolsets: false, EditorToolset: false,
    FileSystemToolset: false, ShellToolset: false };
  writeFileSync(projectFile, JSON.stringify({ FileVersion: 3,
    Description: 'Original disposable authenticated bridge feasibility fixture',
    Plugins: Object.entries(plugins).map(([Name, Enabled]) => ({ Name, Enabled })) }, null, 2), { flag: 'wx' });
  const grantFile = join(fixture, '.aaa', 'grant.json');
  writeFileSync(grantFile, JSON.stringify({ projectId, projectHash: digest(projectFile), unrealRoot,
    capabilities: values.write ? ['inspect', 'set_two_sided', 'rollback'] : ['inspect'] }, null, 2), { flag: 'wx' });
  console.error(`Private fixture grant: ${grantFile}`);
  const bridge = new Phase0Project(grantFile);
  try { console.log(JSON.stringify({ grantFile, ...bridge.initialize() })); } finally { bridge.close(); }
}
