import { z } from 'zod';
import { stableId } from '../core/schemas/game-bible.mjs';
import { runtimeLinkRequest, runtimeCompileRequest } from '../core/schemas/runtime-link.mjs';
import { toolResult } from './tool-result.mjs';

export function registerRuntimeLinkTools(server, runtime) {
  const project = z.strictObject({ projectId: stableId });
  const read = { readOnlyHint: true }, write = { readOnlyHint: false, destructiveHint: false, idempotentHint: true };
  const register = (name, description, inputSchema, annotations, handler) => server.registerTool(name, { description, inputSchema, annotations }, args => toolResult(() => handler(args)));
  register('runtime_link_propose', 'Propose a bounded canonical runtime link with exact actor, endpoint and asset evidence for local owner approval.', runtimeLinkRequest, write, args => runtime.propose(args));
  register('runtime_link_proposals', 'Read immutable runtime link proposals and candidate digests.', project, read, args => runtime.proposals(args.projectId));
  register('runtime_link_history', 'Read approved historical runtime link versions.', project, read, args => runtime.history(args.projectId));
  register('runtime_link_read', 'Read one exact approved runtime link contract.', project.extend({ linkId: stableId, version: z.number().int().positive() }), read, args => runtime.read(args.projectId,args.linkId,args.version));
  register('runtime_link_compile', 'Propose an exact production plan for route assembly or current runtime quality validation; separate local owner plan approval required.', runtimeCompileRequest, write, args => runtime.compile(args));
  register('runtime_link_runs', 'List durable runtime quality run identities and statuses.', project, read, args => runtime.runs(args.projectId));
  register('runtime_link_run_read', 'Read persistent measured runtime evidence and current scoped resource validity.', project.extend({ runId: stableId }), read, args => runtime.run(args.projectId,args.runId));
}
