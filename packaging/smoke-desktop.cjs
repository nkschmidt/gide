// Launch the shipped executable, not the source tree. Requires a graphical display (Xvfb in Linux CI).
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const assert = require('node:assert/strict');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function freePort() {
    const server = net.createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port;
}
async function evaluate(url, expression) {
    const socket = new WebSocket(url);
    try {
        return await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Renderer inspection timed out.')), 10000);
            socket.addEventListener('open', () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } })));
            socket.addEventListener('message', event => { const data = JSON.parse(event.data); if (data.id !== 1) return; clearTimeout(timer); if (data.error || data.result?.exceptionDetails) reject(new Error('Renderer inspection failed.')); else resolve(data.result.result.value); });
            socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Renderer inspection connection failed.')); });
        });
    } finally { socket.close(); }
}
async function main() {
    const executable = path.resolve(process.argv[2]);
    assert.ok(executable, 'Pass the packaged executable.');
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gide-desktop-smoke-'));
    await fs.mkdir(path.join(root, 'home'));
    const port = await freePort(); let logs = ''; let closed = false;
    const child = spawn(executable, [...new Set([...process.argv.slice(3), '--disable-gpu']), '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`, `--user-data-dir=${root}/electron-profile`], {
        cwd: root, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, HOME: path.join(root, 'home'), USERPROFILE: path.join(root, 'home'), XDG_CONFIG_HOME: path.join(root, 'config'), XDG_CACHE_HOME: path.join(root, 'cache'), XDG_DATA_HOME: path.join(root, 'data'), THEIA_NO_SPLASH: '1', HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9', NO_PROXY: '127.0.0.1,localhost' }
    });
    const descendants = new Set([child.pid]);
    const captureDescendants = async () => {
        if (process.platform !== 'linux') return;
        for (const pid of descendants) {
            try {
                const children = await fs.readFile(`/proc/${pid}/task/${pid}/children`, 'utf8');
                for (const value of children.trim().split(/\s+/)) if (value) descendants.add(Number(value));
            } catch { /* The process may already have exited. */ }
        }
    };
    const tracking = setInterval(() => { void captureDescendants(); }, 500); tracking.unref();
    const append = data => { logs = (logs + data.toString()).slice(-1024 * 1024); if (process.env.GIDE_SMOKE_VERBOSE !== '0') process.stdout.write(data); };
    child.stdout.on('data', append); child.stderr.on('data', append); child.on('close', () => { closed = true; });
    child.on('error', error => { logs += error.message; closed = true; });
    try {
        let diagnostics = 'No renderer endpoint was reached.';
        const deadline = Date.now() + Number(process.env.GIDE_SMOKE_TIMEOUT_MS || 180000);
        while (Date.now() < deadline) {
            if (closed) throw new Error('Packaged desktop exited before becoming ready.');
            if (/Failed to start the electron application|Cannot find module|MODULE_NOT_FOUND/.test(logs)) throw new Error('Packaged desktop has an unresolved runtime dependency.');
            try {
                const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) });
                const targets = await response.json(); diagnostics = JSON.stringify(targets.map(target => ({ type: target.type, url: target.url, title: target.title })));
                for (const target of targets.filter(target => target.type === 'page' && /index\.html/.test(target.url))) {
                    const state = await evaluate(target.webSocketDebuggerUrl, `({ ready: Boolean(document.getElementById('theia-app-shell') && document.querySelector('.governance-widget') && document.body.innerText.includes('Create project')), text: document.body.innerText.slice(0, 1000), hasShell: Boolean(document.getElementById('theia-app-shell')), hasProjectWidget: Boolean(document.querySelector('.governance-widget')) })`);
                    diagnostics = JSON.stringify(state);
                    if (state.ready) {
                        assert.match(logs, /Theia app listening on/);
                        console.log('PASS: packaged Electron main started, backend is listening, frontend connected, and project creation UI rendered.');
                        return;
                    }
                }
            } catch (error) { if (error.code === 'ERR_ASSERTION') throw error; diagnostics = error.message; }
            await sleep(500);
        }
        throw new Error(`Packaged desktop did not render project creation before the deadline. Last observation: ${diagnostics}`);
    } catch (error) { console.error(logs); throw error; }
    finally {
        clearInterval(tracking); await captureDescendants();
        if (!closed) {
            try {
                const version = await (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) })).json();
                const connection = new WebSocket(version.webSocketDebuggerUrl);
                await new Promise(resolve => { const timer = setTimeout(resolve, 1000); connection.addEventListener('open', () => connection.send(JSON.stringify({ id: 2, method: 'Browser.close' }))); connection.addEventListener('close', () => { clearTimeout(timer); resolve(); }); connection.addEventListener('error', () => { clearTimeout(timer); resolve(); }); });
                connection.close();
                for (let attempt = 0; attempt < 20 && !closed; attempt++) await sleep(100);
            } catch { /* Fall back to stopping the isolated test process tree. */ }
        }
        if (process.platform !== 'win32') { try { process.kill(-child.pid, 'SIGTERM'); } catch {} await sleep(1500); try { process.kill(-child.pid, 'SIGKILL'); } catch {} }
        else child.kill();
        for (const pid of [...descendants].reverse()) { try { process.kill(pid, 'SIGKILL'); } catch {} }
        child.stdout.destroy(); child.stderr.destroy(); child.unref();
        await fs.rm(root, { recursive: true, force: true });
    }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
