import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [runtime, authorizedWorkspace] = process.argv.slice(2);
const sandbox = mkdtempSync(join(dirname(authorizedWorkspace), 'Launcher Test '));
const empty = join(sandbox, 'Uninitialized Project');
const invalid = join(sandbox, 'Invalid Grant');
mkdirSync(empty);
mkdirSync(join(invalid, '.aaa-builder'), { recursive: true });
writeFileSync(join(invalid, '.aaa-builder', 'grant.json'), '{"invalid":true}');

async function setup(args, cwd, expected) {
  const client = new Client({ name: 'plugin-launch-verifier', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath,
    args: [join(runtime, 'launch.mjs'), ...args], cwd, stderr: 'inherit' }));
  try {
    assert.deepEqual((await client.listTools()).tools.map(tool => tool.name), ['builder_setup_status']);
    const response = await client.callTool({ name: 'builder_setup_status', arguments: {} });
    assert.equal(JSON.parse(response.content[0].text).status, expected);
    const arbitrary = await client.callTool({ name: 'builder_setup_status', arguments: { workspace: authorizedWorkspace } });
    assert(arbitrary.isError);
  } finally { await client.close(); }
}

// The setup server never binds to ambient cwd; the explicit workspace must match a local grant.
await setup(['--setup-only'], authorizedWorkspace, 'project_binding_required');
await setup(['--workspace', empty], authorizedWorkspace, 'initialize_required');
assert(!existsSync(join(empty, '.aaa-builder')));
await setup(['--workspace', invalid], authorizedWorkspace, 'invalid_project_or_grant');
await setup([], authorizedWorkspace, 'invalid_project_or_grant');
assert(!existsSync(join(invalid, '.aaa-builder', 'memory.sqlite')));
console.log('PASS: extracted launcher fails closed, no implicit workspace or initialization, strict setup schema');
