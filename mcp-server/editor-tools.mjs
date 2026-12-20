import { z } from 'zod';
import { UUID } from '../core/schemas/identity.mjs';
import { toolResult } from './tool-result.mjs';

export function registerEditorTools(server, project) {
  const id = z.string().regex(UUID);
  const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
  const projectId = id.describe('ID from the locally authorized disposable fixture');
  const operationId = id.describe('Unique stable operation ID; reuse only for identical retry');

  server.registerTool('project_inspect', {
    description: 'Read the saved original fixture material property, project revision, and actual Unreal build.',
    inputSchema: z.strictObject({ projectId }), annotations: { readOnlyHint: true },
  }, (args) => toolResult(() => project.inspect(args.projectId)));

  server.registerTool('editor_set_material_two_sided', {
    description: 'Set only the fixture material two-sided property; requires local write grant and current revision, creates checkpoint.',
    inputSchema: z.strictObject({ projectId, operationId, expectedRevision: revision, twoSided: z.boolean() }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }, (args) => toolResult(() => project.set(args.projectId, args.operationId, args.expectedRevision, args.twoSided)));

  server.registerTool('project_rollback', {
    description: 'Restore the latest committed material checkpoint using the current project revision and local rollback grant.',
    inputSchema: z.strictObject({ projectId, operationId, expectedRevision: revision, checkpointId: id }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }, (args) => toolResult(() => project.rollback(args.projectId, args.operationId, args.expectedRevision, args.checkpointId)));
}
