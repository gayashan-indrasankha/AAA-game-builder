import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, openSync, closeSync, lstatSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const WORKER = fileURLToPath(new URL('./phase0_worker.py', import.meta.url));

export function sign(payload, key) {
  const serialized = JSON.stringify(payload);
  return { payload: serialized, mac: createHmac('sha256', key).update(serialized).digest('hex') };
}

export function verify(envelope, key) {
  if (!envelope || typeof envelope.payload !== 'string' || !/^[0-9a-f]{64}$/.test(envelope.mac)
      || Object.keys(envelope).length !== 2) throw new Error('Invalid editor response envelope');
  const mac = createHmac('sha256', key).update(envelope.payload).digest();
  if (!timingSafeEqual(mac, Buffer.from(envelope.mac, 'hex'))) throw new Error('Editor authentication failed');
  return JSON.parse(envelope.payload);
}

export function editorEnvironment(request, response, key) {
  const allowed = new Set(['systemroot', 'windir', 'path', 'pathext', 'temp', 'tmp', 'userprofile',
    'localappdata', 'appdata', 'programdata', 'programfiles', 'programfiles(x86)', 'programw6432',
    'computername', 'username', 'os', 'processor_architecture', 'homedrive', 'homepath', 'systemdrive',
    'allusersprofile', 'comspec', 'number_of_processors']);
  const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => allowed.has(name.toLowerCase())));
  return { ...environment, AAA_BRIDGE_REQUEST: request, AAA_BRIDGE_RESPONSE: response, AAA_BRIDGE_KEY: key.toString('hex') };
}

export function editorArguments(project, log) {
  return [project.projectFile, '-run=pythonscript', `-script=${WORKER}`, '-unattended', '-nop4',
    '-nullrhi', '-nosplash', '-NoSound', '-NoAnalytics', '-stdout', '-FullStdOutLogOutput', `-abslog=${log}`];
}

export function runEditor(project, operationId, action, twoSided = null) {
  const invocation = join(project.privateDirectory, 'invocations', operationId);
  mkdirSync(dirname(invocation), { recursive: true });
  if (lstatSync(dirname(invocation)).isSymbolicLink()
      || realpathSync(dirname(invocation)).toLowerCase() !== dirname(invocation).toLowerCase()) {
    throw new Error('Invocation directory is not canonical');
  }
  // Never reuse an old envelope, even when retrying the same durable operation.
  const directory = `${invocation}-${randomBytes(8).toString('hex')}`;
  mkdirSync(directory);
  const request = join(directory, 'request.json');
  const response = join(directory, 'response.json');
  const key = randomBytes(32);
  writeFileSync(request, JSON.stringify(sign({
    project_file: project.projectFile, project_id: project.id, operation_id: operationId,
    action, two_sided: twoSided,
  }, key)), { flag: 'wx' });
  const stdout = openSync(join(directory, 'stdout.log'), 'wx');
  const stderr = openSync(join(directory, 'stderr.log'), 'wx');
  try {
    const result = spawnSync(project.editor, editorArguments(project, join(directory, 'editor.log')), {
      shell: false, windowsHide: true, timeout: 180_000, stdio: ['ignore', stdout, stderr],
      cwd: dirname(project.projectFile), env: editorEnvironment(request, response, key),
    });
    if (result.error || result.status !== 0) throw new Error('Editor commandlet failed or timed out; inspect local evidence');
    const reply = verify(JSON.parse(readFileSync(response, 'utf8')), key);
    if (Object.keys(reply).sort().join(',') !== 'engine_version,error,ok,operation_id,project_id,two_sided'
      || reply.project_id !== project.id || reply.operation_id !== operationId
      || typeof reply.ok !== 'boolean' || typeof reply.engine_version !== 'string'
      || !reply.engine_version.startsWith('5.9.0-61469031')
      || (reply.ok && (typeof reply.two_sided !== 'boolean' || reply.error !== null))) {
      throw new Error('Editor response identity, version or shape mismatch');
    }
    if (!reply.ok) throw new Error('Editor rejected the fixed operation; inspect local evidence');
    return { twoSided: reply.two_sided, engineVersion: reply.engine_version };
  } finally {
    closeSync(stdout);
    closeSync(stderr);
    // The ephemeral key is never written; signed envelopes and private logs remain for evidence.
    key.fill(0);
  }
}
