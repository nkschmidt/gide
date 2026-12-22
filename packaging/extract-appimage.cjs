// Read the type-2 AppImage filesystem directly; extraction must not depend on executing its runtime.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const input = path.resolve(process.argv[2]);
const output = path.resolve(process.argv[3]);
const bytes = fs.readFileSync(input); let offset = -1;
for (let candidate = bytes.indexOf('hsqs'); candidate >= 0; candidate = bytes.indexOf('hsqs', candidate + 4)) {
    if (candidate + 96 > bytes.length) continue;
    const blockSize = bytes.readUInt32LE(candidate + 12);
    const size = bytes.readBigUInt64LE(candidate + 40);
    if (bytes.readUInt16LE(candidate + 28) === 4 && blockSize >= 4096 && blockSize <= 1048576 && !(blockSize & (blockSize - 1)) && size > 96n && size <= BigInt(bytes.length - candidate)) { offset = candidate; break; }
}
if (offset < 0) throw new Error('No valid type-2 AppImage filesystem found.');
const result = spawnSync('unsquashfs', ['-no-progress', '-o', String(offset), '-d', output, input], { stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) throw new Error('AppImage extraction failed.');
