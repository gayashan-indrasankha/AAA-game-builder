import { z } from 'zod';
import { stableId } from '../core/schemas/game-bible.mjs';
import { layoutRequest, realizationRequest, connectionEvidenceRequest } from '../core/schemas/world-layout.mjs';
import { toolResult } from './tool-result.mjs';

export function registerWorldLayoutTools(server, world) {
  const project = z.strictObject({ projectId: stableId });
  const read = { readOnlyHint: true }, write = { readOnlyHint: false, destructiveHint: false, idempotentHint: true };
  const register = (name, description, inputSchema, annotations, handler) => server.registerTool(name,
    { description, inputSchema, annotations }, args => toolResult(() => handler(args)));
  register('world_layout_propose', 'Propose an exact canonical centimeter layout for local owner review.', layoutRequest, write, args => world.propose(args));
  register('world_layout_proposals', 'Read canonical layout proposals and review digests.', project, read, args => world.proposals(args.projectId));
  register('world_layout_history', 'Read immutable owner-approved world layout revisions.', project, read, args => world.history(args.projectId));
  register('world_layout_read', 'Read one exact approved spatial layout.', project.extend({ layoutId: stableId, version: z.number().int().positive() }), read, args => world.read(args.projectId, args.layoutId, args.version));
  register('world_layout_compile', 'Compile an initial realization plan for local owner approval. No editor mutations are performed.', realizationRequest, write, args => world.compile(args));
  register('world_layout_quality_propose', 'Propose exact per-location spatial quality profiles for local owner review after managed realization.', realizationRequest, write, args => world.proposeQuality(args));
  register('world_layout_connections', 'Evaluate paired world-space endpoints from current persistent authenticated spatial quality evidence.', connectionEvidenceRequest, read, args => world.connections(args));
}
