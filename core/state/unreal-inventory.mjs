import { createHash } from 'node:crypto';
import { closeSync, copyFileSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readSync,
  readdirSync, realpathSync, renameSync, unlinkSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { randomUUID } from 'node:crypto';
import { confined } from './confined-path.mjs';

export function fileDigest(file) {
  const descriptor = openSync(file, 'r');
  const hash = createHash('sha256'), buffer = Buffer.alloc(1024 * 1024);
  try {
    let n;
    while ((n = readSync(descriptor, buffer, 0, buffer.length, null)) !== 0) hash.update(buffer.subarray(0, n));
    return hash.digest('hex');
  } finally { closeSync(descriptor); }
}

function safeFile(root, file) {
  confined(root, file, true);
  const info = lstatSync(file);
  if (!info.isFile() || info.nlink !== 1) throw new Error('Unsupported linked or special project resource');
  return info;
}

export function inventory(root, descriptor) {
  const result = {};
  let bytes = 0;
  function add(file) {
    const info = safeFile(root, file);
    bytes += info.size;
    if (bytes > 4 * 1024 ** 3 || Object.keys(result).length >= 10000) throw new Error('Project exceeds staged inventory limits');
    result[relative(root, file).replaceAll('\\', '/')] = fileDigest(file);
  }
  function walk(directory) {
    confined(root, directory);
    if (!existsSync(directory)) return;
    const info = lstatSync(directory);
    if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(directory).toLowerCase() !== directory.toLowerCase()) {
      throw new Error('Unsupported linked project resource directory');
    }
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = join(directory, entry.name);
      if (entry.isDirectory()) walk(file);
      else add(file);
    }
  }
  add(join(root, descriptor));
  walk(join(root, 'Config'));
  walk(join(root, 'Content'));
  return Object.fromEntries(Object.entries(result).sort(([a], [b]) => a.localeCompare(b)));
}

export const equalInventory = (a, b) => Object.keys(a).length === Object.keys(b).length
  && Object.keys(a).every(key => a[key] === b[key]);
export const changedResources = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])]
  .filter(key => a[key] !== b[key]).sort();

export function copySnapshot(root, target, entries) {
  for (const [name, hash] of Object.entries(entries)) {
    const source = confined(root, join(root, name), true);
    const destination = confined(target, join(target, name));
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(source, destination);
    const fd = openSync(destination, 'r+');
    try { fsyncSync(fd); } finally { closeSync(fd); }
    if (fileDigest(destination) !== hash) throw new Error('Snapshot digest changed during copy');
  }
}

// Call only while exclusive, after the durable publication manifest exists.
// A failed or interrupted replacement leaves the operation pending for reconciliation.
export function publishResource(root, privateDirectory, candidate, name, before, after) {
  const target = confined(root, join(root, name));
  const observed = existsSync(target) ? (safeFile(root, target), fileDigest(target)) : undefined;
  if (observed !== before) throw new Error('Resource changed before publication');
  if (after === undefined) {
    if (observed !== undefined) unlinkSync(target);
    return;
  }
  const source = confined(candidate, join(candidate, name), true);
  if (fileDigest(source) !== after) throw new Error('Candidate digest mismatch');
  const temp = confined(root, join(privateDirectory, 'publish-' + randomUUID()));
  copyFileSync(source, temp);
  const fd = openSync(temp, 'r+');
  try { fsyncSync(fd); } finally { closeSync(fd); }
  mkdirSync(dirname(target), { recursive: true });
  if ((existsSync(target) ? (safeFile(root, target), fileDigest(target)) : undefined) !== before) {
    throw new Error('Resource changed during publication');
  }
  renameSync(temp, target);
  if (fileDigest(target) !== after) throw new Error('Published bytes differ from candidate');
}
