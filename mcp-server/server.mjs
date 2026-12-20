import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { parseArgs } from 'node:util';
import { Phase0Project } from '../core/state/phase0-project.mjs';
import { GameMemory } from '../core/state/game-memory.mjs';
import { registerEditorTools } from './editor-tools.mjs';
import { registerMemoryTools } from './game-memory-tools.mjs';

const { values } = parseArgs({ options: {
  grant: { type: 'string' }, 'memory-grant': { type: 'string' }, 'read-only': { type: 'boolean', default: false },
} });
if (Boolean(values.grant) === Boolean(values['memory-grant'])) throw new Error('Exactly one local project grant is required');
const options = { readOnly: values['read-only'] };
const server = new McpServer({ name: values.grant ? 'aaa-game-builder-phase0' : 'aaa-game-builder', version: '0.1.0' });
if (values.grant) registerEditorTools(server, new Phase0Project(values.grant, options));
else registerMemoryTools(server, new GameMemory(values['memory-grant'], options));
await server.connect(new StdioServerTransport());
