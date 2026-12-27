import { createHash } from 'node:crypto';
import { closeSync, fstatSync, fsyncSync, lstatSync, openSync, readSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { confined } from './confined-path.mjs';
import { BridgeError } from './phase0-project.mjs';
import { objSourcePath, registeredAssetId } from '../schemas/asset-registry.mjs';

const limit = 2 * 1024 * 1024;
const reject = (code, message) => { throw new BridgeError(code, message); };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const decimal = /^-?\d{1,7}(?:\.\d{1,6})?$/;

// The first supported interchange contract deliberately admits only geometry
// records and ASCII comments. In particular no OBJ external-resource directives
// or importer-specific settings can pass this grammar.
export function parseObj(bytes) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > limit || bytes.some(value => value !== 9 && value !== 10 && value !== 13 && (value < 32 || value > 126))) {
    reject('INVALID_OBJ', 'Expected bounded ASCII Wavefront geometry');
  }
  const text = bytes.toString('ascii');
  if (/\r(?!\n)/.test(text)) reject('INVALID_OBJ', 'Unsupported OBJ line endings');
  const vertices = [], faces = new Set(), used = new Set(), unique = new Set();
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const line of text.split(/\r?\n/)) {
    if (line.length > 256) reject('INVALID_OBJ', 'OBJ line exceeds supported limit');
    const content = line.split('#', 1)[0].trim();
    if (!content) continue;
    const [kind, ...values] = content.split(/[ \t]+/);
    if (kind === 'v') {
      if (faces.size || values.length !== 3 || vertices.length >= 10_000 || values.some(value => !decimal.test(value) || Math.abs(Number(value)) > 1_000_000)) {
        reject('INVALID_OBJ', 'Expected bounded vertices before triangulated faces');
      }
      const point = values.map(Number);
      const key = JSON.stringify(point);
      if (unique.has(key)) reject('INVALID_OBJ', 'Duplicate vertex position');
      unique.add(key); vertices.push(point);
      const unreal = [point[0], -point[1], point[2]];
      for (let axis = 0; axis < 3; axis++) {
        min[axis] = Math.min(min[axis], unreal[axis]); max[axis] = Math.max(max[axis], unreal[axis]);
      }
    } else if (kind === 'f') {
      if (values.length !== 3 || faces.size >= 20_000 || values.some(value => !/^[1-9]\d{0,4}$/.test(value) || Number(value) > vertices.length)) {
        reject('INVALID_OBJ', 'Expected positive triangle indices into declared vertices');
      }
      const ids = values.map(Number);
      const faceKey = [...ids].sort((a, b) => a - b).join(',');
      if (new Set(ids).size !== 3 || faces.has(faceKey)) reject('INVALID_OBJ', 'Duplicate or degenerate face');
      const [a, b, c] = ids.map(id => vertices[id - 1]);
      const ab = b.map((value, axis) => value - a[axis]), ac = c.map((value, axis) => value - a[axis]);
      const cross = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
      if (Math.hypot(...cross) <= 1e-8) reject('INVALID_OBJ', 'Degenerate triangle geometry');
      faces.add(faceKey); for (const id of ids) used.add(id);
    } else reject('INVALID_OBJ', 'Only OBJ vertex and triangular face records are supported');
  }
  if (vertices.length < 4 || faces.size < 4 || used.size !== vertices.length || min.some((value, axis) => max[axis] - value <= 0.001)) {
    reject('INVALID_OBJ', 'Incomplete three-dimensional geometry');
  }
  return JSON.parse(JSON.stringify({ vertices: vertices.length, triangles: faces.size, bounds: { min, max } }));
}

function boundedFile(root, path) {
  try {
    const file = confined(root, path, true);
    const first = lstatSync(file);
    if (!first.isFile() || first.nlink !== 1 || first.size < 1 || first.size > limit) reject('INVALID_OBJ', 'Unsupported source resource');
    const fd = openSync(file, 'r');
    try {
      const initial = fstatSync(fd);
      if (!initial.isFile() || initial.nlink !== 1 || initial.size !== first.size || initial.ino !== first.ino) reject('SOURCE_CHANGED', 'Source changed before reading');
      const buffer = Buffer.alloc(initial.size + 1);
      let offset = 0;
      while (offset < buffer.length) {
        const n = readSync(fd, buffer, offset, buffer.length - offset, null);
        if (!n) break;
        offset += n;
      }
      const final = fstatSync(fd), current = lstatSync(confined(root, path, true));
      if (offset !== initial.size || final.size !== initial.size || final.mtimeMs !== initial.mtimeMs || current.ino !== initial.ino || current.nlink !== 1 || current.size !== initial.size || current.mtimeMs !== initial.mtimeMs) {
        reject('SOURCE_CHANGED', 'Source changed while reading');
      }
      return buffer.subarray(0, offset);
    } finally { closeSync(fd); }
  } catch (error) {
    if (error instanceof BridgeError) throw error;
    reject('UNAUTHORIZED_SOURCE', 'Source is missing, linked, or outside the authorized source scope');
  }
}

export function readObj(workspace, sourcePath) {
  const path = objSourcePath.parse(sourcePath);
  const bytes = boundedFile(workspace, join(workspace, path));
  return { bytes, source: { path, size: bytes.length, digest: hash(bytes), units: 'centimeters', axes: 'obj-x-minus-y-z', geometry: parseObj(bytes) } };
}

export function writeObjSnapshot(path, bytes) {
  writeFileSync(path, bytes, { flag: 'wx' });
  const fd = openSync(path, 'r+');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

export function verifyObjSnapshot(workspace, operationId, expected) {
  const bytes = boundedFile(workspace, join(workspace, '.aaa-unreal/operations', registeredAssetId.parse(operationId), 'source.obj'));
  if (bytes.length !== expected.size || hash(bytes) !== expected.digest || JSON.stringify(parseObj(bytes)) !== JSON.stringify(expected.geometry)) {
    reject('SOURCE_CHANGED', 'Immutable source snapshot differs from approved evidence');
  }
  return bytes;
}
