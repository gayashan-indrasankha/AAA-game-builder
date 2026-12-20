import { z } from 'zod';
import { gameBibleSchema, stableId } from '../core/schemas/game-bible.mjs';
import { toolResult } from './tool-result.mjs';

export function registerMemoryTools(server, memory) {
  const projectId = stableId.describe('Locally authorized project ID from project_describe');
  const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
  const readOnly = { readOnlyHint: true };

  server.registerTool('project_describe', {
    description: 'Discover the local grant, current Game Bible revision and permitted actions.',
    inputSchema: z.strictObject({}), annotations: readOnly,
  }, () => toolResult(() => memory.describe()));

  server.registerTool('game_bible_read', {
    description: 'Read approved canon at the current or specified historic revision.',
    inputSchema: z.strictObject({ projectId, revision: revision.optional() }), annotations: readOnly,
  }, (args) => toolResult(() => memory.read(args.projectId, args.revision)));

  server.registerTool('game_bible_history', {
    description: 'List immutable approved revisions and the reasons for each approval.',
    inputSchema: z.strictObject({ projectId }), annotations: readOnly,
  }, args => toolResult(() => memory.history(args.projectId)));

  server.registerTool('game_bible_propose', {
    description: 'Propose a validated complete Game Bible revision. Preserve all existing entity IDs. Accepted canon changes only after separate local owner approval.',
    inputSchema: z.strictObject({ projectId, proposalId: stableId, expectedRevision: revision,
      reason: z.string().trim().min(1).max(2000), candidate: gameBibleSchema }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }, args => toolResult(() => memory.propose(args)));

  server.registerTool('game_bible_proposals', {
    description: 'List pending and decided proposals without altering canon.',
    inputSchema: z.strictObject({ projectId }), annotations: readOnly,
  }, args => toolResult(() => memory.proposals(args.projectId)));

  server.registerTool('game_bible_proposal_read', {
    description: 'Read an editable candidate revision and approval status.',
    inputSchema: z.strictObject({ projectId, proposalId: stableId }), annotations: readOnly,
  }, args => toolResult(() => memory.proposal(args.projectId, args.proposalId)));
}
