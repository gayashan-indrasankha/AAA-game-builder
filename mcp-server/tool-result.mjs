import { ZodError } from 'zod';
import { BridgeError } from '../core/state/phase0-project.mjs';
import { MemoryError } from '../core/state/game-memory.mjs';

export async function toolResult(callback) {
  try {
    const data = await callback();
    return { content: [{ type: 'text', text: JSON.stringify(data) }] };
  } catch (error) {
    const data = error instanceof BridgeError || error instanceof MemoryError ? { code: error.code, message: error.message }
      : error instanceof ZodError ? { code: 'INVALID_SCHEMA', message: 'Request violates schema or dependency constraints' }
      : { code: 'BRIDGE_ERROR', message: 'Local project rejected request or encountered an error' };
    return { isError: true, content: [{ type: 'text', text: JSON.stringify(data) }] };
  }
}
