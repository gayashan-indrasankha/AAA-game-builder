import { fileURLToPath } from 'node:url';

export function claudeConfig(grant, readOnly) {
  const server = fileURLToPath(new URL('../../mcp-server/server.mjs', import.meta.url));
  return JSON.stringify({ mcpServers: { aaa_builder: { type: 'stdio', command: process.execPath,
    args: [server, '--memory-grant', grant, ...(readOnly ? ['--read-only'] : [])] } } }, null, 2);
}
