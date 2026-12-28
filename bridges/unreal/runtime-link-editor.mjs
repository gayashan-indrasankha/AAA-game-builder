import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { editorEnvironment, sign, verify } from './editor.mjs';
import { assertEditorIdle } from './production-editor.mjs';
import { runtimeSpecSchema } from '../../core/schemas/runtime-link.mjs';
import { levelReport, unrealId } from '../../core/schemas/unreal-operation.mjs';

const prepareWorker = fileURLToPath(new URL('./runtime-link-worker.py', import.meta.url)).replaceAll('\\', '/');
const playWorker = fileURLToPath(new URL('./runtime-link-play.py', import.meta.url)).replaceAll('\\', '/');
const equalPath = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
const fixedFile = path => {
  const actual = realpathSync(path);
  if (!equalPath(actual, resolve(path)) || !lstatSync(path).isFile() || lstatSync(path).isSymbolicLink()) throw new Error('Expected canonical local file');
  return actual;
};
const fixedDirectory = path => {
  const actual = realpathSync(path);
  if (!equalPath(actual, resolve(path)) || !lstatSync(path).isDirectory() || lstatSync(path).isSymbolicLink()) throw new Error('Expected canonical local directory');
  return actual;
};
const engineVersion = z.string().startsWith('5.9.0-61469031');
const replyFields = { project_id: unrealId, operation_id: unrealId, engine_version: engineVersion, ok: z.boolean(), error: z.string().max(1000).nullable() };
const prepareReply = z.strictObject({ ...replyFields, route: levelReport.nullable() });
const playReply = z.strictObject({ ...replyFields, runtime: z.record(z.string(), z.unknown()).nullable() });

async function runRuntimeWorker(project, projectFile, directory, rawSpec, operationId, action, options) {
  const { signal, onProcess, timeoutMs = 180_000 } = options;
  const spec = runtimeSpecSchema.parse(rawSpec);
  unrealId.parse(operationId); unrealId.parse(project.id);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 600_000) throw new Error('Unsupported runtime timeout');
  signal?.throwIfAborted();
  const operation = fixedDirectory(join(project.privateDirectory, 'operations', operationId));
  const staged = fixedDirectory(join(operation, 'stage'));
  if (!equalPath(fixedFile(projectFile), join(staged, project.descriptor))) throw new Error('Runtime worker requires its exact staged project');
  const label = action === 'runtime_prepare' ? 'apply' : action === 'runtime_inspect' ? 'reopen' : 'play';
  if (!equalPath(resolve(directory), join(operation, label))) throw new Error('Runtime worker requires its fixed operation directory');
  const engineRoot = fixedDirectory(project.unrealRoot);
  const binaries = fixedDirectory(join(engineRoot, 'Engine', 'Binaries', 'Win64'));
  const commandlet = fixedFile(join(binaries, 'UnrealEditor-Cmd.exe'));
  if (!equalPath(fixedFile(project.editor), commandlet)) throw new Error('Runtime editor identity mismatch');
  const play = action === 'runtime_play';
  const executable = play ? fixedFile(join(binaries, 'UnrealEditor.exe')) : commandlet;
  const worker = play ? playWorker : prepareWorker;
  // The path is fixed by this installation. Unreal truncates an ExecCmds
  // value at an embedded double quote, so use a fixed bootstrap expression
  // with the canonical worker path supplied only in the child environment.
  fixedFile(worker);
  assertEditorIdle();
  mkdirSync(directory);
  const key = randomBytes(32);
  const requestFile = join(directory, 'request.json'), responseFile = join(directory, 'response.json');
  let stdout, stderr;
  try {
    writeFileSync(requestFile, JSON.stringify(sign({ project_file: projectFile, project_id: project.id, operation_id: operationId, action, spec }, key)), { flag: 'wx' });
    stdout = openSync(join(directory, 'stdout.log'), 'wx');
    stderr = openSync(join(directory, 'stderr.log'), 'wx');
    const command = play ? [`/Game/AAABuilder/L_${spec.routeId.replaceAll('-', '')}`, "-ExecCmds=py __import__('runpy').run_path(__import__('os').environ['AAA_RUNTIME_WORKER'])", '-NoLoadStartupPackages']
      : ['-run=pythonscript', `-script=${worker}`];
    const args = [projectFile, ...command, '-unattended', '-nop4', '-nullrhi', '-nosplash', '-NoSound', '-NoAnalytics',
      '-stdout', '-FullStdOutLogOutput', `-abslog=${join(directory, 'editor.log')}`];
    const child = spawn(executable, args, { shell: false, windowsHide: true, cwd: dirname(projectFile),
      env: { ...editorEnvironment(requestFile, responseFile, key), ...(play ? { AAA_RUNTIME_WORKER: worker } : {}) }, stdio: ['ignore', stdout, stderr] });
    let interrupted = false;
    const stop = () => { interrupted = true; child.kill(); };
    const timer = setTimeout(stop, timeoutMs);
    signal?.addEventListener('abort', stop, { once: true });
    try {
      const exited = new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', code => resolve(code));
      });
      try { if (child.pid) onProcess?.(child.pid); } catch (error) { stop(); await exited; throw error; }
      if (signal?.aborted) stop();
      const code = await exited;
      // This verifies actual process absence, including a possible separately
      // spawned editor. Uncertainty remains a failed operation for recovery.
      assertEditorIdle();
      if (interrupted || code !== 0) throw new Error('Runtime invocation interrupted or failed');
      fixedFile(responseFile);
      if (lstatSync(responseFile).size > 4 * 1024 * 1024) throw new Error('Runtime evidence exceeds bounded response size');
      const reply = (play ? playReply : prepareReply).parse(verify(JSON.parse(readFileSync(responseFile, 'utf8')), key));
      if (reply.project_id !== project.id || reply.operation_id !== operationId || !reply.ok || reply.error !== null || !(play ? reply.runtime : reply.route)) {
        throw new Error('Runtime worker rejected the fixed operation; inspect private evidence');
      }
      return reply;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    }
  } finally {
    if (stdout !== undefined) closeSync(stdout);
    if (stderr !== undefined) closeSync(stderr);
    key.fill(0);
  }
}

export function prepareRuntimeRoute(project, projectFile, directory, spec, operationId, options = {}) {
  return runRuntimeWorker(project, projectFile, directory, spec, operationId, options.inspect ? 'runtime_inspect' : 'runtime_prepare', options);
}

export function playRuntimeRoute(project, projectFile, directory, spec, operationId, options = {}) {
  return runRuntimeWorker(project, projectFile, directory, spec, operationId, 'runtime_play', options);
}
