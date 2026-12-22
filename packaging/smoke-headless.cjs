// Exercise the actual installed entry point with no display, isolated data and no source dependencies.
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
    const executable = path.resolve(process.argv[2]);
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gide-headless-smoke-'));
    await fs.mkdir(path.join(root, 'home'));
    let logs = '', closed = false, exitCode, url;
    const child = spawn(executable, ['--headless','--port','0'], { cwd: root, detached: process.platform !== 'win32', stdio: ['ignore','pipe','pipe'], env: {
        ...process.env, DISPLAY: '', WAYLAND_DISPLAY: '', NODE_PATH: '', NODE_OPTIONS: '',
        HOME: path.join(root,'home'), USERPROFILE: path.join(root,'home'), XDG_CONFIG_HOME: path.join(root,'config'),
        XDG_CACHE_HOME: path.join(root,'cache'), XDG_DATA_HOME: path.join(root,'data'),
        HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9', NO_PROXY: '127.0.0.1,localhost'
    } });
    const capture = data => { logs = (logs + data).slice(-1024*1024); const ready = /GIDE ready: (http:\/\/[^\s]+)/.exec(logs); if(ready)url=ready[1]; };
    child.stdout.on('data',capture);child.stderr.on('data',capture);child.on('close',code=>{closed=true;exitCode=code;});child.on('error',error=>{logs+=error.message;closed=true;exitCode=1;});
    try {
        const deadline = Date.now()+120000;
        while(!url && !closed && Date.now()<deadline)await sleep(100);
        assert.ok(url,`Headless server did not become ready: ${logs}`);
        assert.equal(new URL(url).hostname,'127.0.0.1','Default listener must stay on loopback.');
        const response=await fetch(url,{signal:AbortSignal.timeout(10000)});assert.equal(response.status,200);
        const html=await response.text();assert.match(html,/bundle\.js/);
        const bundle=await fetch(`${url}/bundle.js`,{signal:AbortSignal.timeout(10000)});assert.equal(bundle.status,200);
        assert.ok((await bundle.text()).includes('Project settings'));
        assert.doesNotMatch(logs,/Electron main:|Failed to start the electron application|Cannot find module|MODULE_NOT_FOUND/);
        if(process.platform==='win32') {
            // taskkill is used only by the test. The installed launcher owns a kill-on-close Job.
            const stop=spawn('taskkill',['/pid',String(child.pid),'/t','/f'],{stdio:'ignore'});await new Promise(resolve=>stop.on('close',resolve));
        } else child.kill('SIGTERM');
        const stopDeadline=Date.now()+35000;while(!closed&&Date.now()<stopDeadline)await sleep(100);
        assert.ok(closed,`Headless server ignored shutdown. ${logs}`);
        if(process.platform!=='win32')assert.equal(exitCode,0,logs);
        await assert.rejects(fetch(url,{signal:AbortSignal.timeout(1500)}),'Listener must close on shutdown.');
        console.log('PASS: packaged headless launcher ran standalone Node without DISPLAY, served the web IDE on loopback, and stopped its listener.');
    } finally {
        if(!closed) { try { process.platform==='win32'?child.kill():process.kill(-child.pid,'SIGKILL'); }catch{} }
        child.stdout.destroy();child.stderr.destroy();child.unref();
        await fs.rm(root,{recursive:true,force:true});
    }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
