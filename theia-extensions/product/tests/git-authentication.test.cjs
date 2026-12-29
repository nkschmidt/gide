const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {HostGitAuthentication,HostGitConfiguration}=require('../lib/node/harness/modules/git-authentication');
const {runWithEnvironment}=require('../lib/node/harness/core/execution-context');
const {runNative}=require('../lib/node/harness/modules/native-process');
const {analyzeGitCommand}=require('../lib/node/harness/modules/command-profiles');
const signal=()=>new AbortController().signal;

test('host authentication uses ordered trusted helpers, excludes repository helpers and masks headers',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-auth-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 execFileSync('git',['init'],{cwd:root,stdio:'ignore'});
 const marker=path.join(root,'untrusted-ran');
 const bad=path.join(root,'bad.cjs');await fs.writeFile(bad,`require('fs').writeFileSync(${JSON.stringify(marker)},'bad');`);
 const good=path.join(root,'good.cjs');await fs.writeFile(good,`if(process.argv[2]==='get')console.log('username=synthetic-user\\npassword=synthetic-password');`);
 const helper=file=>`!"${process.execPath}" "${file}"`;
 execFileSync('git',['config','credential.helper',helper(bad)],{cwd:root});
 const calls=[];
 const source=new HostGitAuthentication({read:async(directory,scope)=>{calls.push([directory,scope]);return scope==='system'?[{key:'credential.helper',value:helper(good)}]:[{key:'http.https://example.invalid/.extraheader',value:'Authorization: Bearer synthetic-header-secret'}];}});
 const context=await source.resolve(root,signal());
 assert.deepEqual(calls,[[root,'system'],[root,'global'],[root,'local']]);
 const output=execFileSync('git',['credential','fill'],{cwd:root,env:context.environment(),input:'protocol=https\nhost=example.invalid\n\n',encoding:'utf8'});
 assert.match(output,/password=synthetic-password/);await assert.rejects(()=>fs.access(marker));
 assert.equal(context.redact('Authorization: Bearer synthetic-header-secret'),'[REDACTED]');
 assert.equal(context.redact('synthetic-header-secret'),'[REDACTED]');
 assert.doesNotMatch(JSON.stringify({revision:context.revision}),/synthetic/);
 const local=await source.resolve(root,signal(),'none');assert.equal(local.environment().GIT_CONFIG_COUNT,'1');assert.equal(calls.length,6);
});

test('host configuration reads explicit scopes and filters unrelated settings',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-auth-config-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const config=path.join(root,'host.gitconfig');await fs.writeFile(config,'[credential]\n helper = synthetic\n[http]\n sslVerify = false\n extraHeader = Authorization: Bearer fake\n[alias]\n bad = !false\n');
 const old=process.env.GIT_CONFIG_GLOBAL;process.env.GIT_CONFIG_GLOBAL=config;
 try{const values=await new HostGitConfiguration().read(root,'global',signal());assert.deepEqual(values,[{key:'credential.helper',value:'synthetic'},{key:'http.extraheader',value:'Authorization: Bearer fake'}]);}
 finally{if(old===undefined)delete process.env.GIT_CONFIG_GLOBAL;else process.env.GIT_CONFIG_GLOBAL=old;}
});

test('profile variables cannot override host Git authentication and configuration changes have new revisions',async()=>{
 let helper='one';const source=new HostGitAuthentication({read:async(_dir,scope)=>scope==='global'?[{key:'credential.helper',value:helper}]:[]});
 const connection=await source.resolve(os.tmpdir(),signal());
 await runWithEnvironment({snapshot:{hasSecrets:false},variables:{GIT_CONFIG_COUNT:'999',GIT_SSH_COMMAND:'evil',SSH_AUTH_SOCK:'evil',HOME:'evil',APP_TOKEN:'profile-value'},secrets:[],mask:x=>x},async()=>{
  const env=connection.environment();assert.notEqual(env.GIT_CONFIG_COUNT,'999');assert.equal(env.GIT_SSH_COMMAND,undefined);assert.notEqual(env.SSH_AUTH_SOCK,'evil');assert.notEqual(env.HOME,'evil');assert.equal(env.APP_TOKEN,'profile-value');
  const updates=[];const result=await runNative({program:process.execPath,arguments:['-e','console.log(process.env.GIT_CONFIG_COUNT);process.exit(3)'],cwd:os.tmpdir(),environment:env,environmentMode:'explicit',execution:{update:x=>updates.push(x)},timeoutMs:5000,outputLimit:1000},signal());
  assert.equal(result.output.trim(),env.GIT_CONFIG_COUNT);assert.equal(result.exitCode,3);assert.equal(updates.at(-1).state,'failed');assert.equal(updates.at(-1).output,undefined);
 });
 helper='two';assert.notEqual((await source.resolve(os.tmpdir(),signal())).revision,connection.revision);
});

test('fast-forward-only pull is a known integration mutation with normal policy unchanged',()=>{
 const action=analyzeGitCommand(['pull','--ff-only']);assert.equal(action.category,'integrate');assert.ok(action.effects.includes('write'));assert.ok(!action.unrecognizedFlags?.length);
 const {GitCommand}=require('../lib/node/harness/modules/git-command');const tool=new GitCommand();assert.equal(tool.access.categories.find(x=>x.id==='integrate').defaultDecision,'ask');
});

test('safe host author identity works for local Git and repository identity takes priority',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-git-identity-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 execFileSync('git',['init','-b','main'],{cwd:root,stdio:'ignore'});
 const source=new HostGitAuthentication({read:async(_dir,scope)=>scope==='global'?[{key:'user.name',value:'Global Author'},{key:'user.email',value:'global@example.invalid'},{key:'credential.helper',value:'!false'}]:scope==='local'?[{key:'user.name',value:'Local Author'},{key:'credential.helper',value:'!false'}]:[]});
 const context=await source.resolve(root,signal(),'none'),env=context.environment();
 const identity=execFileSync('git',['var','GIT_AUTHOR_IDENT'],{cwd:root,env,encoding:'utf8'});
 assert.match(identity,/Local Author <global@example.invalid>/);
 assert.doesNotMatch(Object.values(env).join('\n'),/!false/);
 assert.doesNotMatch(JSON.stringify({revision:context.revision}),/Author|example/);
});
