import { fileURLToPath } from 'node:url';

export function codexConfig(grant, readOnly, { plugin = false } = {}) {
  const server = fileURLToPath(new URL('../../mcp-server/server.mjs', import.meta.url));
  const args = [server, '--memory-grant', grant, ...(readOnly ? ['--read-only'] : [])];
  const name = plugin ? 'aaa_builder_project' : 'aaa_builder';
  return `[mcp_servers.${name}]\ncommand = ${JSON.stringify(process.execPath)}\nargs = ${JSON.stringify(args)}\n`;
}
