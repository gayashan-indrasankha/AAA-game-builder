import { setTimeout as delay } from 'node:timers/promises';

// Test registry is deliberately unavailable to the actual shared MCP server.
export function controlledExecutors(onStart = () => {}) {
  const names = ['controlled.fail_once', 'controlled.invalid', 'controlled.wait', 'controlled.fail', 'controlled.interrupt'];
  return new Map(names.map(name => [name, {
    capabilities: [name], scopes: ['test.controlled', 'evidence.write'],
    async execute({ task, attempt, signal }) {
      onStart();
      if (name === 'controlled.fail' || (name === 'controlled.fail_once' && attempt === 1)) throw new Error('Controlled execution failure');
      if (name === 'controlled.wait' || (name === 'controlled.interrupt' && attempt === 1)) await delay(5000, undefined, { signal });
      return [{ id: task.expectedArtifacts[0].id, kind: name === 'controlled.invalid' ? 'wrong_kind' : 'test_record', payload: { value: 'pass' } }];
    },
  }]));
}
