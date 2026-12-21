import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerUnrealProject, updateUnrealPermissions, UnrealProject } from '../core/state/unreal-project.mjs';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  project: { type: 'string' }, 'unreal-root': { type: 'string' }, grant: { type: 'string' },
  read: { type: 'boolean' }, write: { type: 'boolean' }, execute: { type: 'boolean' }, rollback: { type: 'boolean' },
  'confirm-exclusive': { type: 'boolean' }, 'read-only': { type: 'boolean' },
} });
const [command] = positionals;
if (positionals.length !== 1) throw new Error('Choose register, permissions, describe, recover or codex-config');
const permissions = Object.fromEntries(['read', 'write', 'execute', 'rollback'].map(key => [key, Boolean(values[key])]));
let result;
if (command === 'register') {
  if (!values.project || !values['unreal-root']) throw new Error('Supply reviewed local project descriptor and existing Unreal root');
  result = registerUnrealProject(resolve(values.project), resolve(values['unreal-root']), permissions);
} else {
  if (!values.grant) throw new Error('Supply registered local Unreal grant');
  if (command === 'permissions') result = updateUnrealPermissions(resolve(values.grant), permissions);
  else {
    const project = new UnrealProject(resolve(values.grant));
    try {
      if (command === 'describe') result = project.describe(project.project.id);
      else if (command === 'codex-config') {
        const server = fileURLToPath(new URL('../mcp-server/server.mjs', import.meta.url));
        const args = [server, '--unreal-grant', project.project.grantFile, ...(values['read-only'] ? ['--read-only'] : [])];
        result = `[mcp_servers.aaa_builder_unreal]\ncommand = ${JSON.stringify(process.execPath)}\nargs = ${JSON.stringify(args)}\ntool_timeout_sec = 420\n`;
      }
      else if (command === 'recover') {
        if (!values['confirm-exclusive']) throw new Error('Verify project and editor exclusivity before local reconciliation');
        result = await project.recover();
      } else throw new Error('Unknown command');
    } finally { project.close(); }
  }
}
console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
