import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { GameMemory } from '../core/state/game-memory.mjs';
import { UnrealProject } from '../core/state/unreal-project.mjs';
import { AssetRegistry } from '../core/state/asset-registry.mjs';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  'memory-grant': { type: 'string' }, 'unreal-grant': { type: 'string' }, asset: { type: 'string' },
  package: { type: 'string' }, 'expected-editor-revision': { type: 'string' }, 'expected-bible-revision': { type: 'string' },
  approve: { type: 'boolean' },
} });
const [command] = positionals;
if (positionals.length !== 1 || !values['memory-grant'] || !values['unreal-grant']) throw new Error('Choose register, list or read and supply both local grants');
const memory = new GameMemory(resolve(values['memory-grant']), { readOnly: command !== 'register' });
const unreal = new UnrealProject(resolve(values['unreal-grant']), { readOnly: command !== 'register' });
try {
  const registry = new AssetRegistry(unreal, memory);
  let result;
  if (command === 'register') {
    if (!values.approve || !/^\d+$/.test(values['expected-editor-revision'] ?? '') || !/^\d+$/.test(values['expected-bible-revision'] ?? '')) {
      throw new Error('Explicit local owner approval and both reviewed revisions are required');
    }
    result = await registry.register({ assetId: values.asset, package: values.package,
      expectedEditorRevision: Number(values['expected-editor-revision']), expectedBibleRevision: Number(values['expected-bible-revision']) });
  } else if (command === 'list') result = registry.list(unreal.project.id);
  else if (command === 'read') result = registry.read(unreal.project.id, values.asset);
  else throw new Error('Unknown registry command');
  console.log(JSON.stringify(result, null, 2));
} finally { unreal.close(); memory.close(); }
