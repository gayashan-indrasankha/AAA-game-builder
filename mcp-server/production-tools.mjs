import { z } from 'zod';
import { stableId } from '../core/schemas/game-bible.mjs';
import { planRequest, jobRequest, runRequest } from '../core/orchestration/production-store.mjs';
import { toolResult } from './tool-result.mjs';

export function registerProductionTools(server, production) {
  const projectId = stableId.describe('Locally authorized project ID');
  const planId = stableId;
  const planRevision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
  const read = { readOnlyHint: true };
  const write = { readOnlyHint: false, destructiveHint: false, idempotentHint: true };
  const reconciledRead = production.external.unreal && !production.memory.readOnly && production.memory.grant.allowJobs ? write : read;
  const register = (name, description, inputSchema, annotations, handler) =>
    server.registerTool(name, { description, inputSchema, annotations }, args => toolResult(() => handler(args)));

  register('production_capabilities', 'Discover available fixed job executors and their exact required scopes and artifact contracts.',
    z.strictObject({ projectId }), read, args => production.capabilities(args.projectId));
  register('production_plan_propose', 'Propose requirements and a dependency-aware plan against an approved Bible revision. Only the local owner may approve.',
    planRequest, write, args => production.propose(args));
  register('production_plan_proposals', 'List pending and decided production proposals.', z.strictObject({ projectId }), read,
    args => production.proposals(args.projectId));
  register('production_plan_proposal_read', 'Review the exact proposed work packages and scopes.', z.strictObject({ projectId, proposalId: stableId }), read,
    args => production.proposal(args.projectId, args.proposalId));
  register('production_plan_history', 'List immutable approved plan versions and Bible revisions.', z.strictObject({ projectId, planId }), read,
    args => production.versions(args.projectId, args.planId));
  register('production_plan_read', 'Read an approved plan version and whether it is executable currently.', z.strictObject({ projectId, planId, planRevision: planRevision.optional() }), read,
    args => production.version(args.projectId, args.planId, args.planRevision));
  register('production_jobs', 'List persistent jobs for an approved plan version and reconcile observed editor drift when authorized.', z.strictObject({ projectId, planId, planRevision: planRevision.optional() }), reconciledRead,
    args => production.listJobs(args.projectId, args.planId, args.planRevision));
  register('production_job_evidence', 'Read job checkpoints, attempt results, accepted artifacts and state transitions; reconcile observed editor drift when authorized.', z.strictObject({ projectId, jobId: stableId }), reconciledRead,
    args => production.evidence(args.projectId, args.jobId));
  register('production_job_queue', 'Request queuing for an approved job. Dependency/capability-blocked work waits for readiness.', jobRequest, write,
    args => production.queue(args));
  register('production_job_run_next', 'Claim and asynchronously run one dependency-ready job using an available allowlisted executor.', runRequest, write,
    args => production.runNext(args));
  register('production_job_cancel', 'Cancel queued or active work; external attempts retain a durable reconciliation fence until the editor settles.', jobRequest, write,
    args => production.cancel(args));
  register('production_job_retry', 'Retry failed work within the approved attempt budget.', jobRequest, write,
    args => production.retry(args));
  register('production_job_recover', 'Reconcile interrupted work. External attempts require verified editor state and may recover an already committed receipt.', jobRequest, write,
    args => production.recover(args));
}
