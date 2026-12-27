import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { GameMemory } from '../core/state/game-memory.mjs';
import { UnrealProject } from '../core/state/unreal-project.mjs';
import { QualityStore } from '../core/state/quality-store.mjs';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  'memory-grant': { type: 'string' }, 'unreal-grant': { type: 'string' }, proposal: { type: 'string' },
  'proposal-digest': { type: 'string' }, approve: { type: 'boolean' }, correction: { type: 'string' }, run: { type: 'string' },
} });
const [command] = positionals;
if (positionals.length !== 1 || !values['memory-grant'] || !values['unreal-grant']) throw new Error('Choose profiles, proposals, approve-profile, reject-profile, read-run or read-correction with both local grants');
const readOnly = !['approve-profile', 'reject-profile'].includes(command);
const memory = new GameMemory(resolve(values['memory-grant']), { readOnly }), unreal = new UnrealProject(resolve(values['unreal-grant']), { readOnly });
try {
  const quality = new QualityStore(memory, unreal), projectId = memory.grant.projectId;
  let result;
  if (command === 'profiles') result = quality.profiles(projectId);
  else if (command === 'proposals') result = quality.proposals(projectId);
  else if (command === 'read-run') result = quality.readRun(projectId, values.run);
  else if (command === 'read-correction') result = quality.correction(projectId, values.correction);
  else if (['approve-profile', 'reject-profile'].includes(command)) {
    if (command === 'approve-profile' && !values.approve) throw new Error('Explicit local owner approval required');
    result = quality.decideProfile({ proposalId: values.proposal, proposalDigest: values['proposal-digest'], approve: command === 'approve-profile' });
  } else throw new Error('Unknown quality command');
  console.log(JSON.stringify(result, null, 2));
} finally { unreal.close(); memory.close(); }
