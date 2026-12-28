const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { parseArguments, supervise } = require('./runtime.cjs');
const { browserManifest } = require('./build-headless.cjs');
const { locations } = require('./package-hooks.cjs');
test('headless is opt-in and defaults to loopback; arguments remain literal', () => {
    assert.deepEqual(parseArguments(['a b.theia-workspace']), { mode: 'desktop', args: ['a b.theia-workspace'] });
    const parsed = parseArguments(['--headless', 'a b.theia-workspace']);
    assert.equal(parsed.hostname, '127.0.0.1'); assert.equal(parsed.port, 3000);
    assert.deepEqual(parsed.args, ['a b.theia-workspace', '--hostname', '127.0.0.1', '--port', '3000']);
    const explicit = parseArguments(['--headless', '--port=0', '--hostname', '::1', '--', '--headless']);
    assert.equal(explicit.port, 0); assert.equal(explicit.hostname, '::1'); assert.equal(explicit.args.at(-1), '--headless');
});
test('invalid listener options fail before starting a process', () => {
    for (const args of [['--port'], ['--port', '-1'], ['--port=1.5'], ['--port=65536'], ['--port=3','--port=4'], ['--hostname','--port=3'], ['--hostname=a/b']]) {
        assert.throws(() => parseArguments(['--headless', ...args]));
    }
    assert.throws(() => parseArguments(['--headless=false']));
    assert.equal(parseArguments(['--headless','--help']).mode, 'help');
});
test('desktop lifecycle forwards the original signal, exit status, and cleans listeners', () => {
    const host = new EventEmitter(), child = new EventEmitter(), received = [];
    child.kill = signal => received.push(signal);
    supervise(child, host); host.emit('SIGINT'); host.emit('SIGTERM');
    assert.deepEqual(received, ['SIGINT','SIGTERM']);
    child.emit('exit', 42, null); assert.equal(host.exitCode, 42);
    assert.equal(host.listenerCount('SIGINT'), 0); assert.equal(host.listenerCount('SIGTERM'), 0);
});
test('the headless profile uses the same product kernel without desktop bindings', () => {
    const manifest = browserManifest(require('../../applications/electron/package.json'));
    assert.equal(manifest.dependencies['@gide/product'], require('../../theia-extensions/product/package.json').version);
    assert.equal(manifest.dependencies['@theia/electron'], undefined);
    assert.equal(manifest.theia.target, 'browser');
    assert.equal(manifest.theia.frontend.config.electron, undefined);
    assert.equal(manifest.theia.backend.config.frontendConnectionTimeout, -1);
});
test('packaged layouts separate the native entry from the desktop executable', () => {
    for (const platform of ['darwin','linux','win32']) {
        const layout = locations('/app', platform, 'GIDE');
        assert.notEqual(layout.desktopName, 'GIDE'); assert.ok(layout.resources.endsWith(platform==='darwin'?'Resources':'resources'));
        assert.ok(layout.desktopName.endsWith(platform==='win32'?'.exe':'-desktop'));
    }
});
