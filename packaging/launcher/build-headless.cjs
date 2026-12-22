'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { verifyExtensionBuild } = require('../verify-extension-build.cjs');
const application = path.resolve(__dirname, '../../applications/electron');
const buildDirectory = path.join(application, 'lib/headless-build');
function execute(args, cwd = application) {
    const result = spawnSync(process.execPath, args, { cwd, stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined } });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`Headless build failed (${result.status}): ${args.join(' ')}`);
}
function browserManifest(desktop) {
    const { '@theia/electron': _electron, ...dependencies } = desktop.dependencies;
    const { electron: _window, ...frontend } = desktop.theia.frontend.config;
    return { private: true, name: 'governed-ide-headless-runtime', version: desktop.version, dependencies,
        theia: { target: 'browser', frontend: { config: frontend }, backend: { config: { ...desktop.theia.backend.config, frontendConnectionTimeout: -1 } } } };
}
async function buildHeadless() {
    if (Number(process.versions.node.split('.')[0]) < 24) throw new Error('Node 24 or newer is required.');
    const desktop = JSON.parse(fs.readFileSync(path.join(application, 'package.json'), 'utf8'));
    fs.rmSync(buildDirectory, { recursive: true, force: true });
    fs.mkdirSync(buildDirectory, { recursive: true });
    fs.writeFileSync(path.join(buildDirectory, 'package.json'), JSON.stringify(browserManifest(desktop), null, 2));
    verifyExtensionBuild(buildDirectory);
    // Build browser-native bindings before collecting them into the standalone Node profile.
    const cli = require.resolve('@theia/cli/lib/theia.js');
    execute([cli, 'rebuild:browser', '--cacheRoot', '../..']);
    execute([cli, 'build', '--app-target=browser', '--mode=production'], buildDirectory);
    await require('../speech/build-assets.cjs').buildSpeechAssets(path.join(buildDirectory, 'lib/frontend'));
    for (const file of ['backend/main.js', 'frontend/index.html', 'frontend/bundle.js']) {
        if (!fs.statSync(path.join(buildDirectory, 'lib', file)).isFile()) throw new Error(`Missing headless artifact: ${file}`);
    }
    fs.copyFileSync(process.execPath, path.join(buildDirectory, process.platform === 'win32' ? 'node.exe' : 'node'));
    console.log(`Headless Node ${process.versions.node} profile built for ${process.platform}/${process.arch}.`);
    return buildDirectory;
}
module.exports = { buildHeadless, browserManifest, buildDirectory };
if (require.main === module) buildHeadless().catch(error => { console.error(error); process.exitCode = 1; });
