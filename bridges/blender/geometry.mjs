import { createHash, randomBytes } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { confined } from '../../core/state/confined-path.mjs';
import { fileDigest } from '../../core/state/unreal-inventory.mjs';
import { BridgeError } from '../../core/state/phase0-project.mjs';
import { blenderGeneration, blenderInstallation, blenderSpec } from '../../core/schemas/blender-asset.mjs';
import { parseObj } from '../../core/state/obj-source.mjs';
import { editorEnvironment, sign, verify } from '../unreal/editor.mjs';

const worker = fileURLToPath(new URL('./geometry_worker.py', import.meta.url));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const reject = (code, message) => { throw new BridgeError(code, message); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const buildHash = '02f0899d78e3';

export function blenderInstallationFor(executable) {
  if (!isAbsolute(executable) || basename(executable).toLowerCase() !== 'blender.exe'
      || realpathSync(executable).toLowerCase() !== resolve(executable).toLowerCase()) reject('BLENDER_CONFIGURATION', 'Select a canonical local Blender executable');
  const stdout = execFileSync(executable, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  if (!/^Blender 5\.3\.0\r?\n/.test(stdout) || !stdout.includes('build hash: ' + buildHash)) reject('BLENDER_VERSION', 'Expected the verified Blender 5.3.0 build');
  return blenderInstallation.parse({ executable: realpathSync(executable), version: '5.3.0', executableDigest: fileDigest(executable) });
}

export function verifyInstallation(installation, generation) {
  if (!installation || generation.version !== installation.version || generation.executableDigest !== installation.executableDigest
      || realpathSync(installation.executable).toLowerCase() !== installation.executable.toLowerCase()
      || fileDigest(installation.executable) !== installation.executableDigest) reject('BLENDER_CONFIGURATION', 'Approved Blender executable or generation pin changed');
}

// Conservative process check also covers the launch-before-PID-persistence crash window.
// Do not kill unrelated Blender processes or infer termination from a lease timeout.
export function assertBlenderIdle() {
  const count = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; @(Get-CimInstance Win32_Process -Filter \"Name='blender.exe'\").Count"],
  { encoding: 'utf8', windowsHide: true, timeout: 15_000 }).trim();
  if (count !== '0') reject('BLENDER_BUSY', 'Blender process ownership or termination is uncertain');
}

function expected(spec) {
  const { origin: [x, y, z], dimensions: [dx, dy, dz] } = blenderSpec.parse(spec);
  const vertices = [[x, y, z], [x + dx, y, z], [x, y + dy, z], [x, y, z + dz]];
  const triangles = [[0, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3]];
  const lines = [...vertices.map(point => 'v ' + point.map(v => v.toFixed(6)).join(' ')),
    ...triangles.map(face => 'f ' + face.map(i => i + 1).join(' '))];
  return { vertices, triangles, bytes: Buffer.from(lines.join('\n') + '\n', 'ascii') };
}

export function expectedBlenderSource(proposalId, spec) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(proposalId)) reject('BLENDER_CONTRACT', 'Expected a stable operation UUID');
  const { bytes } = expected(spec);
  return { path: `SourceAssets/Generated-${proposalId}.obj`, size: bytes.length, digest: hash(bytes),
    units: 'centimeters', axes: 'obj-x-minus-y-z', geometry: parseObj(bytes) };
}

function exactFile(directory, name, limit) {
  const path = confined(directory, join(directory, name), true), info = lstatSync(path);
  if (!info.isFile() || info.nlink !== 1 || info.size < 1 || info.size > limit) reject('BLENDER_INTEGRITY', 'Unexpected linked or oversized Blender artifact');
  const bytes = readFileSync(path), after = lstatSync(path);
  if (bytes.length !== info.size || after.ino !== info.ino || after.mtimeMs !== info.mtimeMs || after.nlink !== 1) reject('BLENDER_INTEGRITY', 'Blender artifact changed during read');
  return bytes;
}

function validateExport(directory, spec) {
  if (!same(readdirSync(directory).sort(), ['mesh.blend', 'raw.obj', 'request.json', 'response.json', 'stderr.log', 'stdout.log'])) reject('BLENDER_VALIDATION', 'Unexpected Blender output artifact');
  const raw = exactFile(directory, 'raw.obj', 2 * 1024 * 1024);
  const text = raw.toString('ascii').replaceAll('\r\n', '\n');
  if (raw.some(byte => byte > 127) || !text.startsWith('# Blender 5.3.0\n# www.blender.org\no Original\n')
      || text.split('\n').filter(line => line === 's 0').length !== 1) reject('BLENDER_VALIDATION', 'Unexpected native exporter profile');
  const geometry = Buffer.from(text.split('\n').slice(3).filter(line => line !== 's 0').join('\n'), 'ascii');
  if (!geometry.equals(expected(spec).bytes)) reject('BLENDER_VALIDATION', 'Export vertex coordinates, winding or topology changed');
  parseObj(geometry);
  const blend = exactFile(directory, 'mesh.blend', 16 * 1024 * 1024);
  return { bytes: geometry, rawDigest: hash(raw), blendDigest: hash(blend), blendSize: blend.length };
}

function validateReport(report, operationId, spec) {
  const { vertices, triangles } = expected(spec);
  if (!same(report, { operationId, version: '5.3.0', buildHash, pythonVersion: '3.13.13', vertices, triangles })) {
    reject('BLENDER_VALIDATION', 'Reopened Blender mesh evidence differs from approved specification');
  }
}

export function verifyBlenderEvidence(workspace, operationId, generation, evidence) {
  blenderGeneration.parse(generation);
  expectedBlenderSource(operationId, generation.spec);
  const directory = confined(workspace, join(workspace, '.aaa-unreal/operations', operationId, 'blender'));
  if (!same(generation, evidence?.generation) || !/^[a-f0-9]{64}$/.test(evidence.workerDigest)) reject('BLENDER_INTEGRITY', 'Generation evidence identity changed');
  const exported = validateExport(directory, generation.spec);
  validateReport(evidence.report, operationId, generation.spec);
  if (evidence.rawDigest !== exported.rawDigest || evidence.blendDigest !== exported.blendDigest || evidence.blendSize !== exported.blendSize
      || evidence.sourceDigest !== hash(exported.bytes)) reject('BLENDER_INTEGRITY', 'Immutable Blender artifact evidence changed');
  return exported.bytes;
}

export async function runBlender(installation, generation, operationId, directory, { signal, onProcess, timeoutMs = 60_000 } = {}) {
  blenderGeneration.parse(generation);
  signal?.throwIfAborted();
  verifyInstallation(installation, generation);
  assertBlenderIdle();
  const workerDigest = fileDigest(worker);
  mkdirSync(directory);
  const requestFile = join(directory, 'request.json'), responseFile = join(directory, 'response.json');
  const key = randomBytes(32);
  writeFileSync(requestFile, JSON.stringify(sign({ operationId, generation }, key)), { flag: 'wx' });
  const stdout = openSync(join(directory, 'stdout.log'), 'wx'), stderr = openSync(join(directory, 'stderr.log'), 'wx');
  try {
    const args = ['--background', '--factory-startup', '--disable-autoexec', '--offline-mode', '--threads', '2',
      '--python-exit-code', '12', '--python', worker];
    const child = spawn(installation.executable, args, { shell: false, windowsHide: true, cwd: directory,
      env: editorEnvironment(requestFile, responseFile, key), stdio: ['ignore', stdout, stderr] });
    let interrupted = false;
    const stop = () => { interrupted = true; child.kill(); };
    const exited = new Promise((resolve, reject) => {
      child.once('error', reject); child.once('close', resolve);
    });
    const timer = setTimeout(stop, Math.min(timeoutMs, 60_000));
    signal?.addEventListener('abort', stop, { once: true });
    try {
      try { onProcess?.(child.pid); } catch (error) { stop(); await exited; throw error; }
      if (signal?.aborted) stop();
      const code = await exited;
      assertBlenderIdle();
      if (interrupted || code !== 0) reject('BLENDER_FAILED', 'Blender execution interrupted or failed; inspect private operation evidence');
      for (const [name, limit] of [['raw.obj', 2 * 1024 * 1024], ['mesh.blend', 16 * 1024 * 1024], ['response.json', 16 * 1024]]) {
        exactFile(directory, name, limit);
        const fd = openSync(confined(directory, join(directory, name), true), 'r+');
        try { fsyncSync(fd); } finally { closeSync(fd); }
      }
      const report = verify(JSON.parse(exactFile(directory, 'response.json', 16 * 1024)), key);
      validateReport(report, operationId, generation.spec);
      const { bytes, ...fingerprints } = validateExport(directory, generation.spec);
      verifyInstallation(installation, generation);
      if (fileDigest(worker) !== workerDigest) reject('BLENDER_INTEGRITY', 'Fixed worker changed during execution');
      return { bytes, evidence: { generation, report, ...fingerprints, sourceDigest: hash(bytes), workerDigest } };
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
  } finally { closeSync(stdout); closeSync(stderr); key.fill(0); }
}
