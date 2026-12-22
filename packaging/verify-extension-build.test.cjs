const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { verifyExtensionBuild } = require('./verify-extension-build.cjs');
test('packaging rejects an unresolved extension before esbuild can preserve its require in try/catch', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gide-package-modules-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const extension = path.join(root, 'node_modules', 'fixture-extension');
    await fs.mkdir(extension, { recursive: true });
    await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ dependencies: { 'fixture-extension': '1.0.0' } }));
    await fs.writeFile(path.join(extension, 'package.json'), JSON.stringify({ name: 'fixture-extension', theiaExtensions: [{ frontend: 'frontend', backend: 'backend', electronMain: 'electron-main' }] }));
    for (const name of ['frontend', 'backend']) await fs.writeFile(path.join(extension, `${name}.js`), 'throw new Error("must not execute modules during preflight")');
    assert.throws(() => verifyExtensionBuild(root), /Missing compiled electronMain extension: fixture-extension\/electron-main/);
    await fs.writeFile(path.join(extension, 'electron-main.js'), 'throw new Error("preflight only resolves")');
    assert.equal(verifyExtensionBuild(root).length, 3);
});
