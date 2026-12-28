import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { readFileSync } from 'node:fs';
import { Phase0Project } from '../core/state/phase0-project.mjs';
import { GameMemory } from '../core/state/game-memory.mjs';
import { registerEditorTools } from './editor-tools.mjs';
import { registerMemoryTools } from './game-memory-tools.mjs';
import { ProductionStore } from '../core/orchestration/production-store.mjs';
import { registerProductionTools } from './production-tools.mjs';
import { UnrealProject } from '../core/state/unreal-project.mjs';
import { registerUnrealTools } from './unreal-tools.mjs';
import { AssetRegistry } from '../core/state/asset-registry.mjs';
import { registerAssetTools } from './asset-tools.mjs';
import { QualityStore } from '../core/state/quality-store.mjs';
import { registerQualityTools } from './quality-tools.mjs';
import { WorldLayoutStore } from '../core/state/world-layout-store.mjs';
import { registerWorldLayoutTools } from './world-layout-tools.mjs';
import { RuntimeLinkStore } from '../core/state/runtime-link-store.mjs';
import { registerRuntimeLinkTools } from './runtime-link-tools.mjs';

export function createServer({ grant, memoryGrant, unrealGrant, readOnly = false, memoryReadOnly = readOnly }) {
  if ((!grant && !memoryGrant && !unrealGrant) || (grant && (memoryGrant || unrealGrant))) throw new Error('An authorized local project grant is required');
  const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  const server = new McpServer({ name: grant ? 'aaa-game-builder-phase0' : 'aaa-game-builder', version });
  if (grant) registerEditorTools(server, new Phase0Project(grant, { readOnly }));
  else {
    const memory = memoryGrant ? new GameMemory(memoryGrant, { readOnly: memoryReadOnly }) : null;
    const unreal = unrealGrant ? new UnrealProject(unrealGrant, { readOnly }) : null;
    if (memory && unreal && memory.grant.workspace !== unreal.project.workspace) throw new Error('Memory and Unreal project roots must match');
    if (memory && unreal) {
      unreal.assetRegistry = new AssetRegistry(unreal, memory);
      registerAssetTools(server, unreal.assetRegistry);
    }
    if (memory) {
      registerMemoryTools(server, memory);
      const production = new ProductionStore(memory, { unreal });
      registerProductionTools(server, production);
      if (unreal?.project.schemaVersion >= 7) registerQualityTools(server, new QualityStore(memory, unreal, production));
      if (unreal?.project.schemaVersion >= 8) registerWorldLayoutTools(server, new WorldLayoutStore(memory, unreal, production));
      if (unreal?.project.schemaVersion === 9) registerRuntimeLinkTools(server, new RuntimeLinkStore(memory, unreal, production));
    }
    if (unreal) registerUnrealTools(server, unreal);
  }
  return server;
}

export async function startServer(options) {
  await createServer(options).connect(new StdioServerTransport());
}
