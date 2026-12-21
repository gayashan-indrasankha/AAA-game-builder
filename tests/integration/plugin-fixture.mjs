import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

// Load the extracted package, independently of the development checkout.
const [runtime, workspace] = process.argv.slice(2);
const { initializeMemory, GameMemory } = await import(pathToFileURL(join(runtime, 'core/state/game-memory.mjs')));
const { ProductionStore } = await import(pathToFileURL(join(runtime, 'core/orchestration/production-store.mjs')));
const id = randomUUID;
const location = id(), requirement = id(), artifact = id(), planId = id(), proposalId = id();
const bible = { schemaVersion: 1, game: { title: 'Packaging coast', premise: 'Synthetic fixture',
  genre: 'Adventure', creativePillars: ['Exploration'], mechanics: [], artDirection: 'Coastal',
  audioDirection: 'Wind', targetPlatforms: ['Windows'], ratingTarget: null, performanceTarget: null },
world: { coordinateSystem: 'Engine', units: 'centimeters', rules: [], locations: [
  { id: location, name: 'Beacon', description: 'A light', rules: [] }], connections: [] },
characters: [], chapters: [], scenes: [], assets: [] };
const { projectId, grantFile } = initializeMemory(workspace, bible, { allowProposals: true });
const memory = new GameMemory(grantFile);
try {
  const production = new ProductionStore(memory);
  production.propose({ projectId, proposalId, planId, expectedPlanRevision: null, bibleRevision: 0,
    reason: 'Local synthetic packaging fixture', plan: { schemaVersion: 1, title: 'Packaging plan',
      requirements: [{ id: requirement, description: 'Record location', bibleEntityIds: [] }],
      tasks: [{ id: id(), title: 'Snapshot', description: 'Record canon', requirementIds: [requirement],
        dependsOnTaskIds: [], executor: 'canon.snapshot', requiredCapabilities: ['canon.snapshot'],
        authorizationScopes: ['bible.read', 'evidence.write'], bibleInputs: { game: false, worldRules: false,
          entityIds: [location] }, expectedArtifacts: [{ id: artifact, kind: 'canon_snapshot', description: 'Record' }],
        acceptanceCriteria: [{ id: id(), description: 'Record exists', check: 'artifact_present', artifactId: artifact }],
        maxAttempts: 2, timeoutMs: 1000 }] } });
  // Synthetic local owner approval only, as part of the fixture.
  production.decide(proposalId, 0, true);
  assert.equal(memory.describe().revision, 0);
} finally { memory.close(); }
writeFileSync(join(workspace, 'fixture-ids.json'), JSON.stringify({ projectId, planId, proposalId }));
console.log('PASS: extracted runtime initialized and approved synthetic plan');
