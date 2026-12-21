import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { confined } from './core/state/confined-path.mjs';
import { GameMemory } from './core/state/game-memory.mjs';
import { createServer } from './mcp-server/start.mjs';

// Host-supplied workspace only. Never search parents or accept a project path via MCP.
const { values } = parseArgs({ options: { workspace: { type: 'string' }, 'setup-only': { type: 'boolean' } } });
const version = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
if (Number(process.versions.node.split('.')[0]) !== 24) throw new Error('AAA Game Builder requires Node.js 24');
let server;
let status = values['setup-only'] ? 'project_binding_required' : 'initialize_required';
function projectServer(root) {
  if (!root) throw new Error('Host workspace required');
  if (!isAbsolute(root)) throw new Error('Invalid workspace');
  const workspace = realpathSync(resolve(root));
  const comparable = path => process.platform === 'win32' ? path.toLowerCase() : path;
  if (comparable(workspace) !== comparable(resolve(root))) throw new Error('Noncanonical workspace');
  const file = confined(workspace, join(workspace, '.aaa-builder', 'grant.json'));
  const unreal = confined(workspace, join(workspace, '.aaa-unreal', 'grant.json'));
  let memoryReadOnly = true;
  if (existsSync(file)) {
    // The existing local grant is the sole authority. Inspect it read-only before opening writable state.
    const memory = new GameMemory(file, { readOnly: true });
    memoryReadOnly = !(memory.grant.allowProposals || memory.grant.allowJobs);
    memory.close();
  }
  if (existsSync(file) || existsSync(unreal)) return createServer({
    memoryGrant: existsSync(file) ? file : undefined,
    unrealGrant: existsSync(unreal) ? unreal : undefined, memoryReadOnly,
  });
}
if (!values['setup-only']) {
  try { server = projectServer(values.workspace); }
  catch { status = 'invalid_project_or_grant'; }
}
if (!server) {
  server = new McpServer({ name: 'aaa-game-builder', version });
  server.registerTool('builder_setup_status', {
    description: 'Check whether this exact host workspace has initialized local project memory.',
    inputSchema: z.strictObject({}), annotations: { readOnlyHint: true },
  }, () => ({ content: [{ type: 'text', text: JSON.stringify({ status, version,
    action: 'Ask the local owner to initialize or inspect the project grant and configure the project as described in the plugin README, then restart the host session.' }) }] }));
}
await server.connect(new StdioServerTransport());
