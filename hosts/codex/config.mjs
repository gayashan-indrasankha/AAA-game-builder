import { fileURLToPath } from 'node:url';

export function codexConfig(grant, readOnly) {
  const server = fileURLToPath(new URL('../../mcp-server/server.mjs', import.meta.url));
  const args = [server, '--memory-grant', grant, ...(readOnly ? ['--read-only'] : [])];
  return `[mcp_servers.aaa_builder]\ncommand = ${JSON.stringify(process.execPath)}\nargs = ${JSON.stringify(args)}\n`;
}
