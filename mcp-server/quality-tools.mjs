import { z } from 'zod';
import { stableId } from '../core/schemas/game-bible.mjs';
import { profileRequest, qualityRunRequest, qualityCorrectionRequest } from '../core/schemas/quality.mjs';
import { toolResult } from './tool-result.mjs';

export function registerQualityTools(server, quality) {
  const project = z.strictObject({ projectId: stableId });
  const profile = project.extend({ profileId: stableId, version: z.number().int().positive() });
  const run = project.extend({ runId: stableId });
  const correction = project.extend({ correctionId: stableId });
  const read = { readOnlyHint: true }, write = { readOnlyHint: false, destructiveHint: false, idempotentHint: true };
  const register = (name, description, inputSchema, annotations, handler) => server.registerTool(name,
    { description, inputSchema, annotations }, (args, extra) => toolResult(() => handler(args, extra?.signal)));
  register('quality_capabilities', 'Discover supported quality measurements, review outcomes and correction scopes.', project, read, args => quality.capabilities(args.projectId));
  register('quality_profile_propose', 'Propose immutable versioned measurement thresholds for explicit local owner approval.', profileRequest, write, args => quality.proposeProfile(args));
  register('quality_profile_proposals', 'Read quality profile proposals for local owner review.', project, read, args => quality.proposals(args.projectId));
  register('quality_profiles', 'List owner-approved immutable quality profile versions.', project, read, args => quality.profiles(args.projectId));
  register('quality_profile_read', 'Read one exact approved quality profile and digest.', profile, read, args => quality.profile(args.projectId, args.profileId, args.version));
  register('quality_preview', 'Perform read-only verified Unreal quality measurements without persisting an accepted run or changing live packages.', qualityRunRequest.omit({ correctionId: true }), read, (args, signal) => quality.validate(args, { persist: false, signal }));
  register('quality_validate', 'Independently reopen the authorized target and persist actual quality results; live editor resources are read-only.', qualityRunRequest, write, (args, signal) => quality.validate(args, { signal }));
  register('quality_run_read', 'Read immutable quality evidence and report current scoped validity.', run, read, args => quality.readRun(args.projectId, args.runId));
  register('quality_runs', 'List persistent validation runs for a profile.', project.extend({ profileId: stableId }), read, args => quality.runs(args.projectId, args.profileId));
  register('quality_cancel', 'Request cancellation of active read-only quality inspection.', run, write, args => quality.cancel(args.projectId, args.runId));
  register('quality_recover', 'Reconcile an interrupted quality run after verifying editor process absence.', run, write, args => quality.recover(args.projectId, args.runId));
  register('quality_correction_propose', 'Prepare a minimal exact transform correction production plan from a current failed measurement. Local owner plan approval is required.', qualityCorrectionRequest, write, args => quality.proposeCorrection(args));
  register('quality_correction_read', 'Inspect the exact correction proposal, job/checkpoint receipt, revalidation evidence and unresolved outcomes.', correction, read, args => quality.correction(args.projectId, args.correctionId));
}
