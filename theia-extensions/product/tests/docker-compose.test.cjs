const {registerCleanup}=require('./test-cleanup.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{execFileSync,spawnSync}=require('node:child_process');
const {DockerToolMethod,dockerMethod}=require('../lib/node/harness/modules/docker-tools');
const {DockerConnectionProvider}=require('../lib/node/harness/connections/docker');
const {RepositoryDockerCommandInputs}=require('../lib/node/harness/modules/docker-command-inputs');
const {runNative}=require('../lib/node/harness/modules/native-process');
async function fixture(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gide-compose-'))),repo=path.join(root,'repo'),project=path.join(root,'project');await fs.mkdir(repo);await fs.mkdir(project);
 const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8'}).trim();git('init','-q','-b','main');git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid');
 await fs.writeFile(path.join(repo,'source.txt'),'fixture');git('add','.');git('commit','-qm','Initial');await fs.mkdir(path.join(project,'repositories'));await fs.symlink(repo,path.join(project,'repositories','sample'),'dir');await fs.writeFile(path.join(project,'project.theia-workspace'),JSON.stringify({governedRepositories:[{id:'sample',path:repo}]}));
 registerCleanup(t,()=>fs.rm(root,{recursive:true,force:true}));const calls=[],connection={id:'docker',label:'Fixture',target:'unix:///does-not-exist.sock',identity:'fixture',program:process.execPath,argumentsPrefix:[],environment:{PATH:process.env.PATH,HOME:root,COMPOSE_FILE:path.join(root,'outside.yaml'),COMPOSE_ENV_FILES:path.join(root,'outside.env')},warning:'Fixture connection.'};
 const provider={validateArguments:argv=>new DockerConnectionProvider().validateArguments(argv),resolve:async()=>connection};
 const runner=async request=>{calls.push(request);return{state:'passed',exitCode:0,signal:null,truncated:false,output:'validated'};};
 const context={projectPath:project,taskId:'fixture-task',signal:new AbortController().signal};
 const write=async(name,text)=>{await fs.mkdir(path.dirname(path.join(repo,name)),{recursive:true});await fs.writeFile(path.join(repo,name),text);};
 return{root,repo,project,git,write,calls,connection,provider,runner,context,tool:new DockerToolMethod('read',provider,runner)};
}
const args=(...argv)=>({repository:'sample',arguments:['compose',...argv]});
const model='services:\n  web:\n    image: busybox:latest\n';
test('Compose config syntax handles interspersed, attached and combined flags without treating values as subcommands',()=>{
 for(const argv of [
  ['compose','config'],['compose','-f','compose.yaml','config','-q'],['compose','--file=compose.yaml','config','--format','json'],['compose','config','-fcompose.yaml','--services'],['compose','-qfcompose.yaml','config'],['compose','-pproject','config','--no-interpolate']
 ])assert.equal(dockerMethod(argv),'read',JSON.stringify(argv));
 for(const argv of [
  ['compose','-f','config','up'],['compose','--env-file','config','down'],['compose','--project-directory','config','build'],['compose','config','-qooutside.yaml'],['compose','config','--output=outside.yaml'],['compose','config','--resolve-image-digests'],['compose','config','--lock-image-digests'],['compose','config','--future-read-flag'],['compose','-f']
 ])assert.equal(dockerMethod(argv),'manage',JSON.stringify(argv));
});
test('config binds explicit repo inputs, pins defaults and disables environment-routed discovery',async t=>{
 const f=await fixture(t);await f.write('compose.yaml',model);await f.write('.env','SENTINEL=LOCAL_ONLY\n');
 const input=args('-fcompose.yaml','config','-q'),plan=await f.tool.prepare(input,f.context);assert.equal(f.calls.length,0);assert.ok(plan.target.inputs.some(item=>item.path===path.join(f.repo,'compose.yaml')));assert.ok(!JSON.stringify(plan).includes('LOCAL_ONLY'));
 const result=JSON.parse(await f.tool.execute(input,plan,f.context));assert.equal(result.exitCode,0);assert.equal(f.calls.length,1);
 const request=f.calls[0];assert.equal(request.environmentMode,'explicit');assert.equal(request.environment.COMPOSE_FILE,undefined);assert.equal(request.environment.COMPOSE_ENV_FILES,undefined);assert.equal(request.environment.COMPOSE_DISABLE_ENV_FILE,'1');assert.ok(request.arguments.includes(path.join(f.repo,'compose.yaml')));assert.ok(request.arguments.includes(path.join(f.repo,'.env')));assert.ok(request.arguments.includes('--project-directory'));
});
test('includes, extends, env, labels, config and secret files belong to one revalidated bounded graph',async t=>{
 const f=await fixture(t);
 await f.write('compose.yaml','include:\n  - nested/compose.yaml\nservices:\n  web:\n    extends:\n      file: base.yaml\n      service: base\n    env_file: app.env\n    label_file: labels.txt\nconfigs:\n  settings:\n    file: config.txt\nsecrets:\n  token:\n    file: secret.txt\n');
 await f.write('base.yaml','services:\n  base:\n    image: busybox:latest\n    env_file: base.env\n');
 await f.write('nested/compose.yaml','services:\n  worker:\n    image: busybox:latest\n    env_file: worker.env\n');
 for(const name of ['app.env','base.env','labels.txt','config.txt','secret.txt','nested/worker.env','nested/.env'])await f.write(name,'VALUE=LOCAL_ONLY\n');
 const input=args('config','--quiet'),plan=await f.tool.prepare(input,f.context);const names=plan.target.inputs.map(item=>path.relative(f.repo,item.path).replaceAll('\\','/'));
 for(const name of ['compose.yaml','base.yaml','nested/compose.yaml','app.env','base.env','labels.txt','config.txt','secret.txt','nested/worker.env','nested/.env'])assert.ok(names.includes(name),name);
 await f.write('nested/worker.env','VALUE=changed\n');await assert.rejects(()=>f.tool.execute(input,plan,f.context),/changed after review/);assert.equal(f.calls.length,0);
});
test('default discovery stays in the task repository and changes to absent defaults invalidate preparation',async t=>{
 const f=await fixture(t);await fs.writeFile(path.join(f.root,'compose.yaml'),model);await assert.rejects(()=>f.tool.prepare(args('config'),f.context),/No Compose file/);
 await f.write('compose.yaml',model);const input=args('config'),plan=await f.tool.prepare(input,f.context);
 await f.write('.env','NEW=value\n');await assert.rejects(()=>f.tool.execute(input,plan,f.context),/changed after review/);assert.equal(f.calls.length,0);
});
test('absolute Shell temp inputs and all transitive outside, linked, remote or interpolated input paths are rejected',async t=>{
 const f=await fixture(t);const outside=path.join(f.root,'outside.env');await fs.writeFile(outside,'OUTSIDE_SECRET=private\n');
 await f.write('compose.yaml',model);
 for(const input of [args('-f',outside,'config'),args('--env-file',outside,'config'),args('--project-directory',f.root,'config'),args('-f','-','config'),args('-f','https://example.invalid/compose.yaml','config')])await assert.rejects(()=>f.tool.prepare(input,f.context));
 for(const text of [
  'include: [../outside.env]\n'+model,
  'include: [https://example.invalid/compose.yaml]\n'+model,
  'include: [${CONFIG}]\n'+model,
  'services:\n  web:\n    image: busybox\n    env_file: ../outside.env\n',
  'services:\n  web:\n    image: busybox\n    env_file: ${ENV_FILE}\n',
  'services:\n  web:\n    extends:\n      file: ../outside.env\n      service: web\n',
  model+'secrets:\n  token:\n    file: ../outside.env\n',
  model+'configs:\n  setting:\n    file: ../outside.env\n',
  'jobs:\n  task:\n    image: busybox\n    env_file: ../outside.env\n'
 ]){await f.write('compose.yaml',text);await assert.rejects(()=>f.tool.prepare(args('config'),f.context),undefined,text);}
 await fs.symlink(outside,path.join(f.repo,'linked.env'));await fs.link(outside,path.join(f.repo,'hard.env'));
 for(const name of ['linked.env','hard.env']){await f.write('compose.yaml',`services:\n  web:\n    image: busybox\n    env_file: ${name}\n`);await assert.rejects(()=>f.tool.prepare(args('config'),f.context));}
 assert.equal(f.calls.length,0);assert.equal(await fs.readFile(outside,'utf8'),'OUTSIDE_SECRET=private\n');
});
test('unknown YAML tags, recursive includes, large graphs and cancellation fail before execution',async t=>{
 const f=await fixture(t);
 for(const text of ['include: [compose.yaml]\n'+model,'services: !unrecognized {}\n','services:\n  web:\n    image: busybox\n    env_file:\n'+Array.from({length:130},(_,n)=>`      - path: absent-${n}.env\n        required: false\n`).join('')]){await f.write('compose.yaml',text);await assert.rejects(()=>f.tool.prepare(args('config'),f.context));}
 await f.write('compose.yaml',model);await assert.rejects(()=>f.tool.prepare(args('config'),{...f.context,signal:AbortSignal.abort()}));assert.equal(f.calls.length,0);
});
test('config cannot select another Docker connection or smuggle a mutating/network command through read policy',async t=>{
 const f=await fixture(t);await f.write('compose.yaml',model);
 for(const argv of [['--context','other','config'],['--host=tcp://other:2375','config'],['config','-o','output.yaml'],['config','--resolve-image-digests'],['up'],['run','web','sh'],['config','--future-flag']])await assert.rejects(()=>f.tool.prepare(args(...argv),f.context));
 assert.equal(f.calls.length,0);
});
test('the input-preparation interface is injected and does not change ordinary command policies',async t=>{
 const f=await fixture(t);let inspected=0;const delegate=new RepositoryDockerCommandInputs();const port={prepare:async(...input)=>{inspected++;return delegate.prepare(...input);}};
 const tool=new DockerToolMethod('read',f.provider,f.runner,port),input={repository:'sample',arguments:['ps','--quiet']};const plan=await tool.prepare(input,f.context);await tool.execute(input,plan,f.context);assert.equal(inspected,2);assert.equal(tool.access.categories[0].defaultDecision,'allow');assert.equal(f.calls.length,1);
});
test('config resolves the task worktree without reading the canonical checkout configuration',async t=>{
 const f=await fixture(t);await f.write('compose.yaml',model);f.git('add','.');f.git('commit','-qm','Compose fixture');
 const context={...f.context,workspaces:new(require('../lib/node/harness/modules/git-task-workspaces').GitTaskWorkspaces)(path.join(f.root,'worktrees'))};
 await f.write('compose.yaml','include: [../outside.yaml]\n');const input=args('config','-q'),plan=await f.tool.prepare(input,context);
 assert.notEqual(plan.target.root,f.repo);assert.ok(plan.target.inputs.some(item=>item.path===path.join(plan.target.root,'compose.yaml')));assert.ok(!plan.target.inputs.some(item=>item.path===path.join(f.repo,'compose.yaml')));
 await f.tool.execute(input,plan,context);assert.equal(f.calls[0].cwd,plan.target.root);assert.equal(await fs.readFile(path.join(f.repo,'compose.yaml'),'utf8'),'include: [../outside.yaml]\n');
});
test('project environment values remain scoped and fingerprinted while Compose discovery controls stay pinned',async t=>{
 const f=await fixture(t);await f.write('compose.yaml',model);const {runWithEnvironment}=require('../lib/node/harness/core/execution-context'),input=args('config');
 const scoped=(value,operation)=>runWithEnvironment({variables:{APP_SETTING:value,COMPOSE_PROJECT_NAME:'task-project',COMPOSE_FILE:path.join(f.root,'outside.yaml'),COMPOSE_ENV_FILES:path.join(f.root,'outside.env')}},operation);
 const plan=await scoped('private-value',()=>f.tool.prepare(input,f.context));assert.ok(!JSON.stringify(plan).includes('private-value'));
 await assert.rejects(()=>scoped('changed-value',()=>f.tool.execute(input,plan,f.context)),/changed after review/);assert.equal(f.calls.length,0);
 await scoped('private-value',()=>f.tool.execute(input,plan,f.context));assert.equal(f.calls[0].environment.APP_SETTING,'private-value');assert.equal(f.calls[0].environment.COMPOSE_PROJECT_NAME,'task-project');assert.equal(f.calls[0].environment.COMPOSE_FILE,undefined);assert.equal(f.calls[0].environmentMode,'explicit');
});
test('config retains Allow/Ask/Deny and stale approvals cannot run a changed configuration',async t=>{
 const {ToolRegistry}=require('../lib/node/harness/core/contracts'),{TaskRuntime}=require('../lib/node/harness/core/runtime'),{SqliteStore}=require('../lib/node/harness/storage/sqlite-store'),{ModelProviderRegistry}=require('../lib/node/harness/core/model-providers'),{DefaultPolicy,OutputSizeLimit}=require('../lib/node/harness/modules/file-tools'),{scriptedProvider}=require('./scripted-provider.cjs');
 const until=async fn=>{for(let n=0;n<500;n++){if(fn())return;await new Promise(r=>setTimeout(r,10));}assert.fail('Task did not reach expected state');};
 for(const decision of ['allow','ask','deny','stale']){
  const f=await fixture(t);await f.write('compose.yaml',model);const registry=new ToolRegistry();f.tool.access.categories[0].defaultDecision=decision==='stale'?'ask':decision;registry.register(f.tool);
  const store=new SqliteStore(path.join(f.root,'tasks.sqlite')),runtime=new TaskRuntime(store,new ModelProviderRegistry([scriptedProvider({id:'fixture',respond:async()=>{throw Error('Standalone command must not call the model');}})]),registry,new DefaultPolicy(),new OutputSizeLimit());registerCleanup(t,()=>{runtime.shutdown();store.close();});
  const task=runtime.create(f.project);runtime.invoke(task.id,'docker_read',args('config','-q'));
  if(['ask','stale'].includes(decision)){
   await until(()=>store.task(task.id).state==='awaiting_approval');assert.equal(f.calls.length,0);const request=runtime.snapshot(task.id).interactions.find(item=>item.kind==='action_approval'&&item.state==='pending');
   if(decision==='stale')await f.write('compose.yaml',model+'name: changed\n');await runtime.respondInteraction(request.id,{approved:true});
  }
  await until(()=>store.runs(task.id).every(run=>['completed','failed','blocked'].includes(run.state)));const action=store.actionRecords(store.runs(task.id)[0].id)[0];
  assert.equal(action.state,['deny','stale'].includes(decision)?'failed':'succeeded');assert.equal(f.calls.length,['deny','stale'].includes(decision)?0:1);if(decision==='stale')assert.match(action.error,/changed after review/);
 }
});
test('real Compose validates and renders local config without a running Docker Engine or external input discovery',async t=>{
 const f=await fixture(t),docker=spawnSync('docker',['--version'],{encoding:'utf8'});if(docker.status!==0)return t.skip('Docker CLI is not installed.');
 const configuration=path.join(f.root,'docker-config');await fs.mkdir(configuration);
 const check=spawnSync('docker',['--config',configuration,'compose','version'],{encoding:'utf8'});if(check.status!==0)return t.skip('Compose plugin is not installed.');
 Object.assign(f.connection,await new DockerConnectionProvider({platform:process.platform,home:f.root,env:process.env,settings:async()=>({schemaVersion:1,host:f.connection.target,configDirectory:configuration}),executable:require('../lib/node/harness/modules/native-process').nativeExecutable,inspect:async()=>{throw Error('Explicit host must not inspect a context');}}).resolve(f.context));
 await f.write('compose.yaml','include:\n  - path: nested/compose.yaml\n    env_file: shared.env\nservices:\n  web:\n    image: busybox:latest\n    env_file: web.env\n    volumes:\n      - /production/data:/data:ro\n');
 await f.write('web.env','VALUE=local-fixture\n');await f.write('shared.env','NESTED_VALUE=nested-fixture\n');await f.write('nested/compose.yaml','services:\n  worker:\n    image: busybox:latest\n    environment:\n      VALUE: ${NESTED_VALUE}\n');
 const tool=new DockerToolMethod('read',f.provider,runNative);
 for(const option of ['--quiet','--services']){const input=args('config',option),plan=await tool.prepare(input,f.context),result=JSON.parse(await tool.execute(input,plan,f.context));assert.equal(result.exitCode,0,result.output);if(option==='--services')assert.match(result.output,/web/);}
 const input=args('config','--format','json'),plan=await tool.prepare(input,f.context),result=JSON.parse(await tool.execute(input,plan,f.context));assert.equal(result.exitCode,0,result.output);const output=JSON.parse(result.output);assert.equal(output.services.worker.environment.VALUE,'nested-fixture');assert.equal(output.services.web.environment.VALUE,'local-fixture');
});
