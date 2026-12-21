import { randomBytes } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { editorEnvironment, sign, verify } from './editor.mjs';
import { workerResult } from '../../core/schemas/unreal-operation.mjs';

// Unreal's Python commandlet interprets backslash escapes in -script values.
// Normalize the fixed script path, including when installed below a directory
// named runtime, before handing it to Unreal.
const worker = fileURLToPath(new URL('./production_worker.py', import.meta.url)).replaceAll('\\', '/');

// Conservative Windows exclusivity check: even an unrelated running editor blocks
// publication. Process lookup failure cannot be interpreted as absence.
export function assertEditorIdle() {
  const count = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; @(Get-CimInstance Win32_Process -Filter \"Name='UnrealEditor.exe' OR Name='UnrealEditor-Cmd.exe'\").Count"],
  { windowsHide: true, encoding: 'utf8', timeout: 15_000 }).trim();
  if (count !== '0') throw new Error('An Unreal editor is running or process ownership is uncertain');
}

export async function runProductionEditor(project, projectFile, directory, request, { signal, onProcess, timeoutMs = 180_000 } = {}) {
  signal?.throwIfAborted();
  assertEditorIdle();
  mkdirSync(directory);
  const requestFile = join(directory, 'request.json'), responseFile = join(directory, 'response.json');
  const key = randomBytes(32);
  writeFileSync(requestFile, JSON.stringify(sign({ ...request, project_id: project.id, project_file: projectFile }, key)), { flag: 'wx' });
  const stdout = openSync(join(directory, 'stdout.log'), 'wx');
  const stderr = openSync(join(directory, 'stderr.log'), 'wx');
  try {
    const args = [projectFile, '-run=pythonscript', `-script=${worker}`, '-unattended', '-nop4', '-nullrhi',
      '-nosplash', '-NoSound', '-NoAnalytics', '-stdout', '-FullStdOutLogOutput', `-abslog=${join(directory, 'editor.log')}`];
    const child = spawn(project.editor, args, { shell: false, windowsHide: true, cwd: dirname(projectFile),
      env: editorEnvironment(requestFile, responseFile, key), stdio: ['ignore', stdout, stderr] });
    let interrupted = false;
    const stop = () => { interrupted = true; child.kill(); };
    const timer = setTimeout(stop, timeoutMs);
    signal?.addEventListener('abort', stop, { once: true });
    try {
      const exited = new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code) => resolve(code));
      });
      try { onProcess?.(child.pid); } catch (error) { stop(); await exited; throw error; }
      if (signal?.aborted) stop();
      const code = await exited;
      assertEditorIdle();
      if (interrupted || code !== 0) throw new Error('Editor invocation interrupted or failed');
      const reply = workerResult.parse(verify(JSON.parse(readFileSync(responseFile, 'utf8')), key));
      if (!reply.ok || reply.error !== null || reply.project_id !== project.id || reply.operation_id !== request.operation_id) {
        throw new Error('Editor rejected the fixed operation');
      }
      return reply;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    }
  } finally {
    closeSync(stdout); closeSync(stderr); key.fill(0);
  }
}
