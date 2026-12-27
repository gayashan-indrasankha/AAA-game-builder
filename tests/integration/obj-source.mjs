import assert from 'node:assert/strict';
import { parseObj } from '../../core/state/obj-source.mjs';
const original = 'v 10 20 30\nv 110 20 30\nv 10 70 30\nv 10 20 60\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 3 1 4\n';
const valid = parseObj(Buffer.from(original));
assert.deepEqual(valid, { vertices: 4, triangles: 4, bounds: { min: [10, -70, 30], max: [110, -20, 60] } });
assert.deepEqual(parseObj(Buffer.from(original.replaceAll('\n', '\r\n'))), valid);
for (const invalid of ['# comment\rmtllib hidden.mtl\n' + original, 'mtllib external.mtl\n' + original, 'usemtl X\n' + original,
  original.replace('f 1 3 2', 'f 1 3 2 4'), original.replace('f 1 3 2', 'f -1 3 2'), original.replace('v 10 20 30', 'v NaN 20 30'),
  original.replace('v 110 20 30', 'v 10 20 30'), original + 'f 1 2 3\n', original.replace('v 110 20 30', 'v 10000000 20 30'),
  original + 'v 1 2 3\n', original + 'vt 0 0\n', original + 'vn 0 0 1\n', original + '\0', '#'.repeat(2 * 1024 * 1024 + 1)]) {
  assert.throws(() => parseObj(Buffer.from(invalid)), { code: 'INVALID_OBJ' });
}
console.log('PASS strict bounded OBJ geometry grammar, unsupported directives, line ending and topology rejection');
