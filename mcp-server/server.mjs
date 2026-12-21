import { parseArgs } from 'node:util';
import { startServer } from './start.mjs';

const { values } = parseArgs({ options: {
  grant: { type: 'string' }, 'memory-grant': { type: 'string' }, 'unreal-grant': { type: 'string' }, 'read-only': { type: 'boolean', default: false },
} });
await startServer({ grant: values.grant, memoryGrant: values['memory-grant'], unrealGrant: values['unreal-grant'], readOnly: values['read-only'] });
