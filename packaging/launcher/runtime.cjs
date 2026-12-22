'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const modes = new Set(['desktop', 'headless']);
function parseArguments(argv) {
    const separator = argv.indexOf('--');
    const options = separator < 0 ? argv : argv.slice(0, separator);
    const headless = options.includes('--headless');
    if (options.some(arg => arg.startsWith('--headless='))) throw new Error('Use --headless without a value.');
    const args = argv.filter((arg, index) => !(arg === '--headless' && (separator < 0 || index < separator)));
    if (!headless) return { mode: 'desktop', args };
    if (options.includes('--help') || options.includes('-h')) return { mode: 'help', args: [] };
    const value = (name, fallback) => {
        const values = options.flatMap((arg, index) => arg === name ? [options[index + 1]] : arg.startsWith(name + '=') ? [arg.slice(name.length + 1)] : []);
        if (values.length > 1) throw new Error(`${name} may only be specified once.`);
        if (values.length && (!values[0] || values[0].startsWith('--'))) throw new Error(`${name} requires a value.`);
        return values[0] ?? fallback;
    };
    const hostname = value('--hostname', '127.0.0.1');
    const portText = value('--port', '3000');
    if (!/^\d+$/.test(portText) || Number(portText) > 65535) throw new Error('--port must be an integer from 0 to 65535.');
    if (/\s|[/\\]/.test(hostname)) throw new Error('--hostname must be a host name or IP address.');
    const defaults = [];
    for (const [name, fallback] of [['--hostname', hostname], ['--port', portText]]) {
        if (!options.some(arg => arg === name || arg.startsWith(name + '='))) defaults.push(name, fallback);
    }
    // Defaults must precede the end-of-options marker, if supplied.
    const insert = args.indexOf('--');
    args.splice(insert < 0 ? args.length : insert, 0, ...defaults);
    return { mode: 'headless', args, hostname, port: Number(portText) };
}
function readManifest(file) {
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (manifest.version !== 1 || !manifest.profiles) throw new Error('Unsupported runtime manifest. Reinstall the application.');
    for (const mode of modes) {
        if (typeof manifest.profiles[mode]?.entry !== 'string' || (manifest.profiles[mode].args !== undefined && (!Array.isArray(manifest.profiles[mode].args) || manifest.profiles[mode].args.some(arg => typeof arg !== 'string')))) throw new Error(`Missing ${mode} runtime profile.`);
    }
    return manifest;
}
function supervise(child, host = process) {
    const signals = ['SIGINT', 'SIGTERM'];
    const listeners = new Map(signals.map(signal => [signal, () => { if (!child.killed) child.kill(signal); }]));
    for (const [signal, listener] of listeners) host.on(signal, listener);
    const cleanup = () => { for (const [signal, listener] of listeners) host.removeListener(signal, listener); };
    child.once('error', error => { cleanup(); console.error(`GIDE could not start: ${error.message}`); host.exitCode = 1; });
    child.once('exit', (code, signal) => { cleanup(); host.exitCode = code ?? (signal === 'SIGINT' ? 130 : 143); });
    return child;
}
function run(manifestFile, argv) {
    const selected = parseArguments(argv);
    if (selected.mode === 'help') {
        console.log('Usage: gide [--headless] [--hostname 127.0.0.1] [--port 3000] [workspace]\n\n--headless runs the web IDE without Electron or a graphical session.\nThe server has no built-in user authentication. Keep the loopback default or use a trusted access gateway.');
        return;
    }
    const manifest = readManifest(manifestFile);
    const root = path.dirname(manifestFile);
    const entry = path.resolve(root, manifest.profiles[selected.mode].entry);
    if (!fs.statSync(entry).isFile()) throw new Error(`Missing ${selected.mode} entry point. Reinstall the application.`);
    process.env.GIDE_RUNTIME_MODE = selected.mode;
    process.env.GIDE_RESOURCES_DIR = root;
    delete process.env.ELECTRON_RUN_AS_NODE;
    delete process.env.THEIA_ELECTRON_VERSION;
    if (selected.mode === 'desktop') return supervise(spawn(entry, [...manifest.profiles.desktop.args || [], ...selected.args], { stdio: 'inherit', windowsHide: true }));
    // Use the ordinary browser composition of the same kernel, in this Node process.
    // Nothing from the Electron profile is imported here.
    process.argv = [process.execPath, entry, ...selected.args];
    console.log(`GIDE headless starting on ${selected.hostname}:${selected.port}`);
    if (!['localhost', '127.0.0.1', '::1'].includes(selected.hostname)) console.warn('This listener has no built-in user authentication. Protect remote access with a trusted gateway.');
    require(entry);
    Promise.resolve(globalThis.serverAddress).then(address => {
        if (address && typeof address !== 'string') {
            const host = address.address.includes(':') ? `[${address.address}]` : address.address;
            console.log(`GIDE ready: http://${host}:${address.port}`);
        }
    }).catch(error => { console.error(`GIDE startup failed: ${error.message || error}`); process.exitCode = 1; });
}
module.exports = { parseArguments, readManifest, supervise, run };
if (require.main === module) {
    try { run(path.resolve(process.argv[2]), process.argv.slice(3)); }
    catch (error) { console.error(`GIDE: ${error.message}`); process.exitCode = 1; }
}
