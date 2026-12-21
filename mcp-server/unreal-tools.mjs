import { z } from 'zod';
import { applyRequest, rollbackRequest, unrealId } from '../core/schemas/unreal-operation.mjs';
import { toolResult } from './tool-result.mjs';

export function registerUnrealTools(server, project) {
  const projectId = unrealId.describe('Locally registered Unreal project UUID');
  const operationId = unrealId.describe('Stable unique operation UUID');
  const read = { readOnlyHint: true };
  const mutation = { readOnlyHint: false, destructiveHint: false, idempotentHint: true };
  function register(name, description, inputSchema, annotations, handler) {
    server.registerTool(name, { description, inputSchema, annotations }, args => toolResult(() => handler(args)));
  }
  register('unreal_describe', 'Discover registered Unreal identity, engine, revision, and scoped permissions.',
    z.strictObject({}), read, () => project.describe(project.project.id));
  register('unreal_inspect', 'Inspect registered assets and reopen selected builder-managed levels in a staged Unreal project.',
    z.strictObject({ projectId, levelIds: z.array(unrealId).max(8) }), read,
    args => project.inspect(args.projectId, args.levelIds));
  register('unreal_apply', 'Create managed nonpartitioned levels, place engine cubes or owner-registered static meshes, or update managed actor transforms using a staged, checkpointed batch.',
    applyRequest, mutation, args => project.apply(args));
  register('unreal_operation_evidence', 'Read durable operation outcome and checkpoint evidence.',
    z.strictObject({ projectId, operationId }), read, args => project.evidence(args.projectId, args.operationId));
  register('unreal_cancel', 'Request cancellation of an active staged operation in this server. Publication remains fenced.',
    z.strictObject({ projectId, operationId }), mutation, args => project.cancel(args.projectId, args.operationId));
  register('unreal_rollback', 'Restore the latest verified checkpoint with exact resource digests and rollback permission.',
    rollbackRequest, { ...mutation, destructiveHint: true }, args => project.rollback(args));
}
