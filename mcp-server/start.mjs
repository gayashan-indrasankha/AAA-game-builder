import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { readFileSync } from 'node:fs';
import { Phase0Project } from '../core/state/phase0-project.mjs';
import { GameMemory } from '../core/state/game-memory.mjs';
import { registerEditorTools } from './editor-tools.mjs';
import { registerMemoryTools } from './game-memory-tools.mjs';
import { ProductionStore } from '../core/orchestration/production-store.mjs';
import { registerProductionTools } from './production-tools.mjs';

export function createServer({ grant, memoryGrant, readOnly = false }) {
  if (Boolean(grant) === Boolean(memoryGrant)) throw new Error('Exactly one local project grant is required');
  const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  const server = new McpServer({ name: grant ? 'aaa-game-builder-phase0' : 'aaa-game-builder', version });
  if (grant) registerEditorTools(server, new Phase0Project(grant, { readOnly }));
  else {
    const memory = new GameMemory(memoryGrant, { readOnly });
    registerMemoryTools(server, memory);
    registerProductionTools(server, new ProductionStore(memory));
  }
  return server;
}

export async function startServer(options) {
  await createServer(options).connect(new StdioServerTransport());
}
