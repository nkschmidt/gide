'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { buildHeadless, buildDirectory } = require('./build-headless.cjs');
function targetArchitecture(context) { return require('builder-util').Arch[context.arch]; }
function assertNativeTarget(context) {
    if (context.electronPlatformName !== process.platform || targetArchitecture(context) !== process.arch) {
        throw new Error('Build the unified desktop/headless package on its target OS and architecture. Native Node bindings and the launcher must match.');
    }
}
async function beforePack(context) { assertNativeTarget(context); await buildHeadless(); }
function locations(appOutDir, platform, executable) {
    if (platform === 'darwin') {
        const contents = path.join(appOutDir, `${executable}.app`, 'Contents');
        return { resources: path.join(contents, 'Resources'), executable: path.join(contents, 'MacOS', executable), desktopName: `${executable}-desktop` };
    }
    const suffix = platform === 'win32' ? '.exe' : '';
    return { resources: path.join(appOutDir, 'resources'), executable: path.join(appOutDir, executable + suffix), desktopName: executable + '-desktop' + suffix };
}
function compileLauncher(output) {
    const source = path.join(__dirname, 'bootstrap.c');
    const compiler = process.env.CC || (process.platform === 'win32' ? 'cl.exe' : 'cc');
    const args = process.platform === 'win32'
        ? ['/nologo', '/W4', '/O2', source, `/Fe:${output}`, `/Fo:${path.join(path.dirname(output), 'gide-launcher.obj')}`, '/link', '/SUBSYSTEM:WINDOWS', 'shell32.lib']
        : ['-std=c11', '-D_POSIX_C_SOURCE=200809L', '-Wall', '-Wextra', '-Werror', '-O2', ...(process.platform === 'darwin' ? ['-mmacosx-version-min=13.5'] : []), source, '-o', output];
    const result = spawnSync(compiler, args, { stdio: 'inherit' });
    if (result.error) throw new Error(`Install a C compiler for the native launcher (${compiler}): ${result.error.message}`);
    if (result.status !== 0) throw new Error('Native launcher compilation failed.');
    if (process.platform === 'win32') fs.rmSync(path.join(path.dirname(output), 'gide-launcher.obj'), { force: true });
}
async function afterPack(context) {
    assertNativeTarget(context);
    const executableName = context.packager.appInfo.productFilename;
    const name = process.platform === 'linux' ? context.packager.executableName : executableName;
    const target = locations(context.appOutDir, process.platform, name);
    const runtime = path.join(target.resources, 'runtime');
    fs.mkdirSync(runtime, { recursive: true });
    fs.cpSync(require('../speech/build-native.cjs').output, path.join(runtime, 'speech'), { recursive: true });
    const nodeName = process.platform === 'win32' ? 'node.exe' : 'node';
    fs.copyFileSync(path.join(buildDirectory, nodeName), path.join(runtime, nodeName));
    fs.chmodSync(path.join(runtime, nodeName), 0o755);
    // Runtime licenses travel with the executable, including Node's bundled dependencies.
    const nodeLicense = process.env.GIDE_NODE_LICENSE || [path.resolve(path.dirname(process.execPath), '../LICENSE'), path.join(path.dirname(process.execPath), 'LICENSE')].find(file => fs.existsSync(file));
    if (!nodeLicense) throw new Error('Provide the official Node distribution with its LICENSE beside ../bin/node (or set GIDE_NODE_LICENSE).');
    fs.copyFileSync(nodeLicense, path.join(runtime, 'LICENSE.node.txt'));
    fs.cpSync(path.join(buildDirectory, 'lib'), path.join(target.resources, 'headless', 'lib'), { recursive: true });
    fs.mkdirSync(path.join(target.resources, 'launcher'), { recursive: true });
    fs.copyFileSync(path.join(__dirname, 'runtime.cjs'), path.join(target.resources, 'launcher', 'runtime.cjs'));
    const desktop = path.join(path.dirname(target.executable), target.desktopName);
    fs.renameSync(target.executable, desktop);
    if (process.platform === 'darwin') {
        // Sign the renamed Electron child before the replacement main executable.
        // codesign treats the latter as the bundle entry point and verifies its
        // sibling components even when both have the same directory depth.
        const signed = spawnSync('codesign', ['--force', '--sign', '-', '--timestamp=none',
            '--entitlements', path.resolve(__dirname, '../../applications/electron/entitlements.plist'), desktop], { stdio: 'inherit' });
        if (signed.error) throw signed.error;
        if (signed.status !== 0) throw new Error('Could not ad-hoc sign the nested Electron executable.');
    }
    fs.writeFileSync(path.join(target.resources, 'runtime.json'), JSON.stringify({ version: 1, nodeVersion: process.versions.node,
        profiles: { desktop: { entry: path.relative(target.resources, desktop) }, headless: { entry: 'headless/lib/backend/main.js' } } }, null, 2));
    compileLauncher(target.executable);
    console.log(`Installed unified launcher: ${target.executable}`);
}
module.exports = { beforePack, afterPack, locations, compileLauncher };
