import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { writeFileSync } from 'node:fs';
import { GameMemory } from '../../core/state/game-memory.mjs';
import { UnrealProject } from '../../core/state/unreal-project.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';

// The local test owner explicitly approves two jobs on the disposable fixture.
const [memoryGrant, unrealGrant] = process.argv.slice(2).map(value => resolve(value));
const memory = new GameMemory(memoryGrant), unreal = new UnrealProject(unrealGrant);
try {
  const store = new ProductionStore(memory, { unreal });
  const id = randomUUID, projectId = memory.grant.projectId, planId = id(), levelId = id(), proposalId = id();
  const revision = unreal.state().revision, requirement = id();
  function task(executor, expectedRevision, changes, dependencies = []) {
    const artifact = id();
    return { id: id(), title: executor, description: 'Original installed-host test', requirementIds: [requirement],
      dependsOnTaskIds: dependencies, executor, requiredCapabilities: [executor],
      authorizationScopes: ['bible.read', 'evidence.write', 'unreal.read', 'unreal.execute', ...(changes ? ['unreal.write'] : [])],
      bibleInputs: { game: true, worldRules: false, entityIds: [] },
      expectedArtifacts: [{ id: artifact, kind: 'unreal_receipt', description: 'Verified external result' }],
      acceptanceCriteria: [{ id: id(), description: 'Editor revision matches', check: 'artifact_value',
        artifactId: artifact, field: 'editorRevision', equals: expectedRevision + (changes ? 1 : 0) }],
      maxAttempts: 1, timeoutMs: 240_000, external: { schemaVersion: 1, unrealProjectId: unreal.project.id,
        workspace: memory.grant.workspace, expectedEditorRevision: expectedRevision, levelIds: [levelId],
        operation: changes ? { kind: 'apply', changes } : { kind: 'inspect' } } };
  }
  const create = task('unreal.create_level', revision, [{ kind: 'create_level', levelId }]);
  const inspect = task('unreal.inspect', revision + 1, null, [create.id]);
  const bibleRevision = memory.current().revision;
  store.propose({ projectId, proposalId, planId, expectedPlanRevision: null, bibleRevision, reason: 'Explicit disposable install test',
    plan: { schemaVersion: 1, title: 'Cross-host real production', requirements: [{ id: requirement, description: 'Create and reopen map', bibleEntityIds: [] }],
      tasks: [create, inspect] } });
  store.decide(proposalId, bibleRevision, true);
  const jobs = store.listJobs(projectId, planId, 0).jobs;
  for (const job of jobs) store.queue({ projectId, jobId: job.id, requestId: id() });
  const fixture = { projectId, planId, planRevision: 0, levelId, expectedRevision: revision + 1,
    unrealProjectId: unreal.project.id, createJobId: jobs.find(job => job.task_id === create.id).id,
    inspectJobId: jobs.find(job => job.task_id === inspect.id).id, createRequestId: id(), inspectRequestId: id() };
  writeFileSync(join(memory.grant.workspace, 'external-host-fixture.json'), JSON.stringify(fixture));
  console.log('PASS explicitly approved disposable installed-host production plan');
} finally { unreal.close(); memory.close(); }
