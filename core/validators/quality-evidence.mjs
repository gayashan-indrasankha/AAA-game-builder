import { digest } from '../state/production-journal.mjs';
import { levelFile } from '../schemas/unreal-operation.mjs';
import { MemoryError } from '../state/game-memory.mjs';
import { measureQuality, unavailableQuality } from './quality-measurements.mjs';

export const qualityPins = target => target.kind === 'asset' ? [target.asset] : target.assets;

export function qualityScope(target, inventory) {
  const names = new Set(qualityPins(target).flatMap(pin => pin.dependencies.filter(dep => dep.resource).map(dep => 'Content/' + dep.resource.file)));
  if (target.kind === 'level') names.add(levelFile(target.levelId));
  const result = [...names].sort().map(name => ({ name, digest: inventory[name] }));
  if (result.some(item => typeof item.digest !== 'string')) throw new MemoryError('QUALITY_SCOPE_CHANGED', 'A required scoped resource is missing');
  return result;
}

export function qualityResult(registry, request, record, inspection, inventory, extras = {}) {
  const profile = record.profile, resources = qualityScope(profile.target, inventory), editorProjectId = registry.unreal.project.id;
  const verified = registry.verifyBindings(editorProjectId, qualityPins(profile.target));
  const scopeDigest = digest({ target: profile.target, resources });
  return { runId: request.runId, projectId: request.projectId, editorProjectId,
    bibleRevision: request.bibleRevision, editorRevision: request.editorRevision, inspectionOperationId: request.runId,
    profileId: request.profileId, profileVersion: request.version, profileDigest: record.profileDigest, profile,
    scopeDigest, inputDigest: digest({ profileDigest: record.profileDigest, scopeDigest, bibleRevision: request.bibleRevision, editorRevision: request.editorRevision }),
    resources, inspection, assetEvidence: verified.map(asset => ({ assetId: asset.assetId, version: asset.version, recordDigest: asset.recordDigest,
      source: asset.source, ...(asset.blender ? { blender: asset.blender } : {}) })),
    report: measureQuality(profile, inspection), ...extras };
}

export function blockedQualityResult(request, record, reason) {
  return { runId: request.runId, projectId: request.projectId, bibleRevision: request.bibleRevision, editorRevision: request.editorRevision,
    profileId: request.profileId, profileVersion: request.version, profileDigest: record.profileDigest, profile: record.profile,
    report: unavailableQuality(record.profile, reason) };
}
