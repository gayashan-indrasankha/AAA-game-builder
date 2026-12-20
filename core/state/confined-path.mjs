import { existsSync, lstatSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

const comparable = path => process.platform === 'win32' ? path.toLowerCase() : path;

// Resolve each existing ancestor, rejecting symlinks/junctions and noncanonical paths.
export function confined(root, path, requireFile = false) {
  root = resolve(root);
  path = resolve(path);
  const rel = relative(root, path);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error('Path outside authorized project');
  }
  if (comparable(realpathSync(root)) !== comparable(root)) throw new Error('Noncanonical project root');
  let current = root;
  for (const part of rel.split(/[\\/]/)) {
    current = join(current, part);
    try {
      if (lstatSync(current).isSymbolicLink() || comparable(realpathSync(current)) !== comparable(current)) {
        throw new Error('Links are not authorized');
      }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  if (requireFile && (!existsSync(path) || !statSync(path).isFile())) throw new Error('Required project file missing');
  return path;
}
