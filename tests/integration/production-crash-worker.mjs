import { GameMemory } from '../../core/state/game-memory.mjs';
import { ProductionStore } from '../../core/orchestration/production-store.mjs';
import { controlledExecutors } from './controlled-executors.mjs';

const [grant, raw] = process.argv.slice(2);
const memory = new GameMemory(grant);
const store = new ProductionStore(memory, { executors: controlledExecutors(() => console.log('ATTEMPT_STARTED')) });
try { await store.runNext(JSON.parse(raw)); } finally { memory.close(); }
