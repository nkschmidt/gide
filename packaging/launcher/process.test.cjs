const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const launcher = path.join(__dirname,'runtime.cjs');
const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
function start(manifest,args) {
    const child=spawn(process.execPath,[launcher,manifest,...args],{stdio:['ignore','pipe','pipe']});
    const state={child,output:'',closed:false,code:undefined};
    child.stdout.on('data',data=>state.output+=data);child.stderr.on('data',data=>state.output+=data);
    child.on('close',code=>{state.closed=true;state.code=code;});return state;
}
async function until(state,predicate) {const end=Date.now()+10000;while(!predicate()&&Date.now()<end)await delay(20);assert.ok(predicate(),state.output);}
test('headless never imports the desktop entry, retains workspace args, and reports startup failures',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-runtime-process-'));
    const manifest=path.join(root,'runtime.json');
    await fs.writeFile(path.join(root,'desktop.js'),'throw new Error("Desktop entry must never load in headless mode");');
    await fs.writeFile(path.join(root,'headless.js'),`console.log(JSON.stringify({args:process.argv.slice(2),mode:process.env.GIDE_RUNTIME_MODE,electron:process.versions.electron||null}));globalThis.serverAddress=Promise.resolve({address:'127.0.0.1',port:12345});`);
    await fs.writeFile(manifest,JSON.stringify({version:1,profiles:{desktop:{entry:'desktop.js'},headless:{entry:'headless.js'}}}));
    try {
        const good=start(manifest,['--headless','--port','0','workspace with spaces']);await until(good,()=>good.closed);
        assert.equal(good.code,0,good.output);assert.match(good.output,/"mode":"headless"/);assert.match(good.output,/"electron":null/);
        assert.match(good.output,/workspace with spaces/);assert.doesNotMatch(good.output,/Desktop entry must never/);
        await fs.writeFile(path.join(root,'headless.js'),`globalThis.serverAddress=Promise.reject(new Error('listener unavailable'));`);
        const failed=start(manifest,['--headless']);await until(failed,()=>failed.closed);assert.equal(failed.code,1);assert.match(failed.output,/listener unavailable/);
        const invalid=start(manifest,['--headless','--port','broken']);await until(invalid,()=>invalid.closed);assert.equal(invalid.code,1);assert.doesNotMatch(invalid.output,/listener unavailable/);
    }finally{await fs.rm(root,{recursive:true,force:true});}
});
