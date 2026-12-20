import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { parseArgs } from 'node:util';
import { Phase0Project, BridgeError, UUID } from '../core/state/phase0-project.mjs';

const { values } = parseArgs({ options: {
  grant: { type: 'string' }, 'read-only': { type: 'boolean', default: false },
} });
if (!values.grant) throw new Error('Local project grant is required');
const project = new Phase0Project(values.grant, { readOnly: values['read-only'] });
const server = new McpServer({ name: 'aaa-game-builder-phase0', version: '0.1.0' });
const id = z.string().regex(UUID);
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const projectId = id.describe('ID from the locally authorized disposable fixture');
const operationId = id.describe('Unique stable operation ID; reuse only for identical retry');

function result(callback) {
  try {
    const data = callback();
    return { content: [{ type: 'text', text: JSON.stringify(data) }] };
  } catch (error) {
    const data = error instanceof BridgeError ? { code: error.code, message: error.message }
      : { code: 'BRIDGE_ERROR', message: 'Local bridge rejected request or encountered an error' };
    return { isError: true, content: [{ type: 'text', text: JSON.stringify(data) }] };
  }
}

server.registerTool('project_inspect', {
  description: 'Read the saved original fixture material property, project revision, and actual Unreal build.',
  inputSchema: z.strictObject({ projectId }),
  annotations: { readOnlyHint: true },
}, (args) => result(() => project.inspect(args.projectId)));

server.registerTool('editor_set_material_two_sided', {
  description: 'Set only the fixture material two-sided property; requires local write grant and current revision, creates checkpoint.',
  inputSchema: z.strictObject({ projectId, operationId, expectedRevision: revision, twoSided: z.boolean() }),
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
}, (args) => result(() => project.set(args.projectId, args.operationId, args.expectedRevision, args.twoSided)));

server.registerTool('project_rollback', {
  description: 'Restore the latest committed material checkpoint using the current project revision and local rollback grant.',
  inputSchema: z.strictObject({ projectId, operationId, expectedRevision: revision, checkpointId: id }),
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
}, (args) => result(() => project.rollback(args.projectId, args.operationId, args.expectedRevision, args.checkpointId)));

await server.connect(new StdioServerTransport());
