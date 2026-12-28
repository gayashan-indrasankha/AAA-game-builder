import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { GameMemory } from '../core/state/game-memory.mjs';
import { UnrealProject } from '../core/state/unreal-project.mjs';
import { RuntimeLinkStore } from '../core/state/runtime-link-store.mjs';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  'memory-grant': { type: 'string' }, 'unreal-grant': { type: 'string' }, proposal: { type: 'string' },
  'proposal-digest': { type: 'string' }, approve: { type: 'boolean' },
} });
const [command] = positionals;
if (positionals.length !== 1 || !values['memory-grant'] || !values['unreal-grant']) throw new Error('Choose history, proposals, approve or reject with both same-root local grants');
const readOnly = !['approve','reject'].includes(command);
const memory = new GameMemory(resolve(values['memory-grant']), { readOnly }), unreal = new UnrealProject(resolve(values['unreal-grant']), { readOnly });
try {
  const runtime = new RuntimeLinkStore(memory, unreal), projectId = memory.grant.projectId;
  let result;
  if (command === 'history') result = runtime.history(projectId);
  else if (command === 'proposals') result = runtime.proposals(projectId);
  else if (['approve','reject'].includes(command)) {
    if (command === 'approve' && !values.approve) throw new Error('Explicit local owner approval required');
    result = runtime.decide({ proposalId: values.proposal, proposalDigest: values['proposal-digest'], approve: command === 'approve' });
  } else throw new Error('Unknown runtime link command');
  console.log(JSON.stringify(result,null,2));
} finally { unreal.close(); memory.close(); }
