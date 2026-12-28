import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerUnrealProject, updateUnrealPermissions, enableUnrealProduction, enableUnrealAssets, enableUnrealAssetVersions, enableUnrealAssetImports, enableBlenderAssets, enableQualityValidation, enableWorldLayout, enableRuntimeLinks, UnrealProject } from '../core/state/unreal-project.mjs';
import { GameMemory } from '../core/state/game-memory.mjs';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  project: { type: 'string' }, 'unreal-root': { type: 'string' }, grant: { type: 'string' },
  read: { type: 'boolean' }, write: { type: 'boolean' }, execute: { type: 'boolean' }, rollback: { type: 'boolean' },
  'confirm-exclusive': { type: 'boolean' }, 'read-only': { type: 'boolean' }, 'memory-grant': { type: 'string' }, 'blender-exe': { type: 'string' },
} });
const [command] = positionals;
if (positionals.length !== 1) throw new Error('Choose register, permissions, enable-production, enable-assets, enable-asset-versions, enable-asset-imports, enable-blender, enable-quality, enable-world-layout, enable-runtime-links, describe, recover or codex-config');
const permissions = Object.fromEntries(['read', 'write', 'execute', 'rollback'].map(key => [key, Boolean(values[key])]));
let result;
if (command === 'register') {
  if (!values.project || !values['unreal-root']) throw new Error('Supply reviewed local project descriptor and existing Unreal root');
  result = registerUnrealProject(resolve(values.project), resolve(values['unreal-root']), permissions);
} else {
  if (!values.grant) throw new Error('Supply registered local Unreal grant');
  if (command === 'permissions') result = updateUnrealPermissions(resolve(values.grant), permissions);
  else if (command === 'enable-production') result = enableUnrealProduction(resolve(values.grant));
  else if (command === 'enable-assets') result = enableUnrealAssets(resolve(values.grant));
  else if (['enable-asset-versions', 'enable-asset-imports', 'enable-blender', 'enable-quality', 'enable-world-layout', 'enable-runtime-links'].includes(command)) {
    if (!values['memory-grant']) throw new Error('Supply the same-root local --memory-grant for version coordination');
    const memory = new GameMemory(resolve(values['memory-grant']));
    try {
      if (command === 'enable-quality') result = enableQualityValidation(resolve(values.grant), memory);
      else if (command === 'enable-world-layout') result = enableWorldLayout(resolve(values.grant), memory);
      else if (command === 'enable-runtime-links') result = enableRuntimeLinks(resolve(values.grant), memory);
      else if (command === 'enable-blender') {
        if (!values['blender-exe']) throw new Error('Supply the reviewed existing local --blender-exe');
        result = enableBlenderAssets(resolve(values.grant), memory, resolve(values['blender-exe']));
      } else result = (command === 'enable-asset-imports' ? enableUnrealAssetImports : enableUnrealAssetVersions)(resolve(values.grant), memory);
    }
    finally { memory.close(); }
  }
  else {
    const project = new UnrealProject(resolve(values.grant));
    try {
      if (command === 'describe') result = project.describe(project.project.id);
      else if (command === 'codex-config') {
        const server = fileURLToPath(new URL('../mcp-server/server.mjs', import.meta.url));
        const args = [server, '--unreal-grant', project.project.grantFile];
        if (values['memory-grant']) {
          const memory = new GameMemory(resolve(values['memory-grant']), { readOnly: true });
          try {
            if (memory.grant.workspace !== project.project.workspace) throw new Error('Memory and Unreal project roots must match');
            args.push('--memory-grant', memory.grant.grantFile);
          } finally { memory.close(); }
        }
        if (values['read-only']) args.push('--read-only');
        const name = values['memory-grant'] ? 'aaa_builder_project' : 'aaa_builder_unreal';
        result = `[mcp_servers.${name}]\ncommand = ${JSON.stringify(process.execPath)}\nargs = ${JSON.stringify(args)}\ntool_timeout_sec = 480\n`;
      }
      else if (command === 'recover') {
        if (!values['confirm-exclusive']) throw new Error('Verify project and editor exclusivity before local reconciliation');
        result = await project.recover();
      } else throw new Error('Unknown command');
    } finally { project.close(); }
  }
}
console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
