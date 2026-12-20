import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { GameMemory, initializeMemory } from '../core/state/game-memory.mjs';
import { codexConfig } from '../hosts/codex/config.mjs';
import { claudeConfig } from '../hosts/claude-code/config.mjs';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  workspace: { type: 'string' }, bible: { type: 'string' }, 'allow-proposals': { type: 'boolean', default: false },
  grant: { type: 'string' }, proposal: { type: 'string' }, 'expected-revision': { type: 'string' },
  host: { type: 'string' }, 'read-only': { type: 'boolean', default: false },
} });
const [command] = positionals;
if (positionals.length !== 1) throw new Error('Choose init, inspect, show-proposal, approve, reject or host-config');

if (command === 'init') {
  if (!values.workspace || !values.bible) throw new Error('Supply --workspace and locally reviewed --bible JSON file');
  console.log(JSON.stringify(initializeMemory(values.workspace, JSON.parse(readFileSync(values.bible, 'utf8')),
    { allowProposals: values['allow-proposals'] }), null, 2));
} else {
  if (!values.grant) throw new Error('Supply the local --grant file');
  const grant = resolve(values.grant);
  const memory = new GameMemory(grant);
  try {
    const projectId = memory.grant.projectId;
    if (command === 'host-config') {
      if (values.host === 'codex') console.log(codexConfig(grant, values['read-only']));
      else if (values.host === 'claude') console.log(claudeConfig(grant, values['read-only']));
      else throw new Error('Choose --host codex or claude');
    } else if (command === 'inspect') {
      console.log(JSON.stringify(memory.read(projectId), null, 2));
    } else if (command === 'show-proposal') {
      console.log(JSON.stringify(memory.proposal(projectId, values.proposal), null, 2));
    } else if (command === 'approve' || command === 'reject') {
      if (!values.proposal || !/^\d+$/.test(values['expected-revision'] ?? '')) throw new Error('Supply --proposal and --expected-revision');
      console.log(JSON.stringify(memory.decide(values.proposal, Number(values['expected-revision']), command === 'approve'), null, 2));
    } else throw new Error('Unknown project-memory command');
  } finally { memory.close(); }
}
