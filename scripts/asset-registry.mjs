import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { GameMemory } from '../core/state/game-memory.mjs';
import { UnrealProject } from '../core/state/unreal-project.mjs';
import { AssetRegistry } from '../core/state/asset-registry.mjs';
import { AssetImporter } from '../core/state/asset-import.mjs';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  'memory-grant': { type: 'string' }, 'unreal-grant': { type: 'string' }, asset: { type: 'string' },
  package: { type: 'string' }, 'expected-editor-revision': { type: 'string' }, 'expected-bible-revision': { type: 'string' },
  approve: { type: 'boolean' }, version: { type: 'string' }, 'expected-active-version': { type: 'string' },
  proposal: { type: 'string' }, 'proposal-digest': { type: 'string' }, 'record-digest': { type: 'string' },
  source: { type: 'string' }, material: { type: 'string' }, request: { type: 'string' }, operation: { type: 'string' },
} });
const [command] = positionals;
const commands = ['register', 'list', 'read', 'history', 'proposals', 'propose-version', 'approve-version', 'reject-version', 'activate-version',
  'inspect-source', 'propose-import', 'approve-import', 'reject-import'];
if (positionals.length !== 1 || !commands.includes(command) || !values['memory-grant'] || !values['unreal-grant']) throw new Error('Choose a registry command and supply both local grants');
const readOnly = ['list', 'read', 'history', 'proposals', 'inspect-source'].includes(command);
const memory = new GameMemory(resolve(values['memory-grant']), { readOnly });
const unreal = new UnrealProject(resolve(values['unreal-grant']), { readOnly });
function integer(key) {
  const value = values[key];
  if (!/^\d+$/.test(value ?? '') || !Number.isSafeInteger(Number(value))) throw new Error('Supply reviewed integer --' + key);
  return Number(value);
}
const revisions = () => ({ expectedEditorRevision: integer('expected-editor-revision'), expectedBibleRevision: integer('expected-bible-revision') });
try {
  const registry = new AssetRegistry(unreal, memory);
  const importer = new AssetImporter(registry);
  let result;
  if (command === 'register') {
    if (!values.approve) throw new Error('Explicit local owner approval required');
    result = await registry.register({ assetId: values.asset, package: values.package,
      ...revisions() });
  } else if (command === 'list') result = registry.list(unreal.project.id);
  else if (command === 'read') result = registry.read(unreal.project.id, values.asset, values.version === undefined ? undefined : integer('version'));
  else if (command === 'history') result = registry.history(unreal.project.id, values.asset);
  else if (command === 'proposals') result = registry.proposals(unreal.project.id);
  else if (command === 'propose-version') result = await registry.proposeVersion({ assetId: values.asset, package: values.package,
    proposalId: values.proposal, expectedActiveVersion: integer('expected-active-version'), ...revisions() }, { owner: true });
  else if (['approve-version', 'reject-version'].includes(command)) {
    if (command === 'approve-version' && !values.approve) throw new Error('Explicit local owner approval required');
    result = registry.decideVersion({ proposalId: values.proposal, proposalDigest: values['proposal-digest'], approve: command === 'approve-version' });
  } else if (command === 'activate-version') {
    if (!values.approve) throw new Error('Explicit local owner activation required');
    result = registry.activateVersion({ assetId: values.asset, version: integer('version'), recordDigest: values['record-digest'],
      expectedActiveVersion: integer('expected-active-version'), ...revisions() });
  } else if (command === 'inspect-source') result = importer.inspectSource(unreal.project.id, values.source, values.material);
  else if (command === 'propose-import') {
    if (!values.request) throw new Error('Supply the reviewed typed JSON --request file');
    result = await importer.propose(JSON.parse(readFileSync(resolve(values.request), 'utf8')), { owner: true });
  } else if (command === 'approve-import') {
    if (!values.approve) throw new Error('Explicit local owner import approval required');
    result = importer.approve({ proposalId: values.proposal, proposalDigest: values['proposal-digest'], operationId: values.operation });
  } else if (command === 'reject-import') result = importer.reject({ proposalId: values.proposal, proposalDigest: values['proposal-digest'] });
  console.log(JSON.stringify(result, null, 2));
} finally { unreal.close(); memory.close(); }
