require('reflect-metadata');
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process'),{createHash,randomUUID}=require('node:crypto');
const {registerCleanup}=require('./test-cleanup.cjs');
const {RepositoryLifecycle}=require('../lib/node/repositories/lifecycle');
const {ProjectServiceImpl}=require('../lib/node/project-backend-module');
const {ProjectMemory}=require('../lib/node/harness/modules/project-memory');
const {RepositoryResearch,registerResearchBehavior}=require('../lib/node/harness/modules/repository-research');
const {TaskContextMemory}=require('../lib/node/harness/modules/task-context-memory');
const {ContextMaintenance}=require('../lib/node/harness/modules/context-maintenance');
const {GitContextSourceObserver}=require('../lib/node/harness/modules/context-source-observer');
const {repositoryIdentity}=require('../lib/node/harness/modules/repository-identity');
const {repositoryContextActions}=require('../lib/node/harness/modules/repository-context-actions');
const {observedSources}=require('../lib/node/harness/modules/observed-sources');
const {SqliteStore}=require('../lib/node/harness/storage/sqlite-store');
const {TaskRuntime}=require('../lib/node/harness/core/runtime');
const {ToolRegistry}=require('../lib/node/harness/core/contracts');
const {ModelProviderRegistry}=require('../lib/node/harness/core/model-providers');
const {DefaultPolicy}=require('../lib/node/harness/core/tool-access');
const {OutputSizeLimit}=require('../lib/node/harness/modules/file-tools');
const gate=()=>{let release;const promise=new Promise(resolve=>{release=resolve;});return{promise,release};};
const until=async fn=>{for(let n=0;n<1000;n++){if(fn())return;await new Promise(r=>setTimeout(r,5));}assert.fail('Timed out');};
async function fixture(t,publish=true){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gide-disconnect-'))),project=path.join(root,'project');await fs.mkdir(path.join(project,'repositories'),{recursive:true});await fs.writeFile(path.join(project,'project.theia-workspace'),JSON.stringify({folders:[{path:'.'}],governedProject:{name:'Fixture'},governedRepositories:[]}));
 const lifecycle=new RepositoryLifecycle(),service=new ProjectServiceImpl();service.repositoryLifecycle=lifecycle;const repos={};
 for(const id of ['back','other']){const folder=path.join(root,id);repos[id]=folder;await fs.mkdir(folder);await fs.writeFile(path.join(folder,'app.ts'),'export const moduleName = "'+id+'";\n');execFileSync('git',['init','-q','-b','main'],{cwd:folder});execFileSync('git',['add','.'],{cwd:folder});execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','Initial'],{cwd:folder});await service.connectRepository({projectPath:project,id,kind:'local',source:folder,access:'read-write'});}
 const store=new SqliteStore(path.join(root,'tasks.sqlite')),tools=new ToolRegistry();registerResearchBehavior(tools);const started=[];const models=new ModelProviderRegistry([{id:'fixture',respond:async(_m,_t,_i,signal)=>{started.push(true);await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));throw Error('Cancelled');}}]);
 const runtime=new TaskRuntime(store,models,tools,new DefaultPolicy(),new OutputSizeLimit()),memory=new ProjectMemory(lifecycle),research=new RepositoryResearch(runtime,store,models,lifecycle),sources=new GitContextSourceObserver(),overlays=new TaskContextMemory(memory,store,sources,lifecycle),maintenance=new ContextMaintenance(store,sources,overlays,lifecycle);lifecycle.registerProvider(()=>[research,memory,overlays,maintenance]);
 registerCleanup(t,async()=>{runtime.shutdown();for(const task of store.tasks(project))await runtime.cancelAndWait(task.id);store.close();await fs.rm(root,{recursive:true,force:true});});
 const evidence=async id=>{const content=await fs.readFile(path.join(repos[id],'app.ts'),'utf8'),file='repositories/'+id+'/app.ts';return new Map([[file,{path:file,content,digest:createHash('sha256').update(content).digest('hex')}]]);};
 const value=id=>({repository:id,summary:'Source module architecture.',topics:[{id:'architecture',title:'Architecture',summary:'Module boundary.',whenToUse:'When changing this source module.',facts:[{text:'The source exports a module name.',evidence:['repositories/'+id+'/app.ts']}],examples:[],unknowns:[]}]});
 const generations={};if(publish)for(const id of ['back','other'])generations[id]=await memory.publish(project,value(id),await evidence(id),new AbortController().signal);
 return{root,project,repos,lifecycle,service,store,tools,runtime,memory,research,sources,overlays,maintenance,started,evidence,value,generations};
}
const manifest=async f=>JSON.parse(await fs.readFile(path.join(f.project,'context/memory/index.json'),'utf8'));
test('disconnect stops analysis and removes only its context, index and derived state while retaining source and task history',async t=>{
 const f=await fixture(t),analysis=await f.research.start(f.project,'back');await until(()=>f.started.length===1);const task=f.runtime.create(f.project),run={id:randomUUID(),taskId:task.id,kind:'model',state:'completed',steps:1,createdAt:1,updatedAt:1};f.store.putRun(run);f.store.putMessage({id:'history',taskId:task.id,role:'user',text:'Keep this conversation.',createdAt:1});
 const content=await fs.readFile(path.join(f.repos.back,'app.ts'),'utf8'),digest=createHash('sha256').update(content).digest('hex'),file='repositories/back/app.ts';
 f.store.putAction({id:'old-read',taskId:task.id,runId:run.id,callId:'old-read',tool:'files_read',args:{paths:[file]},state:'succeeded',reason:'Read',prepared:{files:[{inputPath:file,repository:'back',digest}]},result:JSON.stringify({files:[{path:file,content,digest}]}),createdAt:1,updatedAt:1});
 f.store.putAction({id:'old-update',taskId:task.id,runId:run.id,callId:'old-update',tool:'context_update',args:{repository:'back',expectedGeneration:f.generations.back.generation,topics:[]},state:'succeeded',reason:'Stage',result:'{}',createdAt:2,updatedAt:2});
 const current=f.store.task(task.id);current.maintenance={'project-context':{version:1,observed:{back:{fingerprint:'b'},other:{fingerprint:'o'}},checked:{back:'b',other:'o'},receipts:{back:{fingerprint:'b'},other:{fingerprint:'o'}}}};f.store.putTask(current);const history=f.store.messages(task.id),actions=f.store.actions(run.id);
 const otherIndex=(await manifest(f)).repositories.other;await f.service.removeRepository(f.project,'back');
 assert.equal(f.store.task(analysis.id).state,'cancelled');assert.equal((await f.service.listRepositories(f.project)).some(repo=>repo.id==='back'),false);await assert.rejects(fs.access(path.join(f.project,'repositories/back')));await assert.rejects(fs.access(path.join(f.project,'context/memory/repositories/back')));
 assert.equal((await manifest(f)).repositories.back,undefined);assert.equal((await manifest(f)).repositories.other,otherIndex);assert.equal(await fs.readFile(path.join(f.repos.back,'app.ts'),'utf8'),content);assert.deepEqual(f.store.messages(task.id),history);assert.deepEqual(f.store.actions(run.id),actions);
 const state=f.store.task(task.id).maintenance['project-context'];assert.equal(state.observed.back,undefined);assert.equal(state.receipts.back,undefined);assert.equal(state.observed.other.fingerprint,'o');assert.deepEqual(repositoryContextActions(f.store,task.id,'back'),[]);assert.equal(observedSources(f.store,task.id,'back').size,0);
 await f.service.removeRepository(f.project,'back');assert.equal((await manifest(f)).repositories.other,otherIndex);
});
test('reconnecting the same checkout gets a fresh connection and rejects publication from an old research identity',async t=>{
 const f=await fixture(t),old=await f.research.start(f.project,'back');await until(()=>f.started.length===1);const identity=await repositoryIdentity('back',{projectPath:f.project,signal:new AbortController().signal}),other=await repositoryIdentity('other',{projectPath:f.project,signal:new AbortController().signal});
 await f.service.removeRepository(f.project,'back');await f.service.connectRepository({projectPath:f.project,id:'back',kind:'local',source:f.repos.back,access:'read-write'});
 assert.notEqual((await repositoryIdentity('back',{projectPath:f.project,signal:new AbortController().signal})).revision,identity.revision);assert.equal((await repositoryIdentity('other',{projectPath:f.project,signal:new AbortController().signal})).revision,other.revision);
 assert.equal((await f.memory.index(f.project,new AbortController().signal)).repositories.find(repo=>repo.id==='back').context,undefined);const fresh=await f.research.start(f.project,'back');assert.notEqual(fresh.id,old.id);assert.equal(f.store.task(old.id).state,'cancelled');
 const evidence=await f.evidence('back');await assert.rejects(()=>f.memory.publish(f.project,f.value('back'),evidence,new AbortController().signal,undefined,{revision:identity.revision}),/checkout changed/);
});
test('an in-flight publication settles before cleanup and cannot recreate memory after disconnect',async t=>{
 const f=await fixture(t,false),entered=gate(),release=gate();registerCleanup(t,()=>release.release());const atomic=f.memory.atomic.bind(f.memory);t.mock.method(f.memory,'atomic',async(...args)=>{entered.release();await release.promise;return atomic(...args);});
 const evidence=await f.evidence('back'),publish=f.memory.publish(f.project,f.value('back'),evidence,new AbortController().signal);await entered.promise;let removed=false;const disconnect=f.service.removeRepository(f.project,'back').then(()=>{removed=true;});await until(()=>{try{f.lifecycle.assertAvailable(f.project,'back');return false;}catch{return true;}});
 assert.equal(removed,false);await assert.rejects(()=>f.memory.publish(f.project,f.value('back'),evidence,new AbortController().signal),/disconnecting/);release.release();await Promise.all([publish,disconnect]);await assert.rejects(fs.access(path.join(f.project,'context/memory/repositories/back')));assert.equal((await manifest(f)).repositories.back,undefined);
 await assert.rejects(()=>f.memory.publish(f.project,f.value('back'),evidence,new AbortController().signal),/not connected/);
});
test('cleanup failure leaves registration intact, all owners get cleanup, and retry is idempotent',async t=>{
 const f=await fixture(t);let fail=true,called=0;f.lifecycle.registerProvider(()=>[{id:'extra-cache',cleanup:async()=>{called++;if(fail)throw Error('Failure');}}]);
 await assert.rejects(()=>f.service.removeRepository(f.project,'back'),/cleanup failed/);assert.ok((await f.service.listRepositories(f.project)).some(repo=>repo.id==='back'));assert.ok(await fs.readFile(path.join(f.repos.back,'app.ts')));fail=false;await f.service.removeRepository(f.project,'back');assert.equal(called,2);assert.ok(!(await f.service.listRepositories(f.project)).some(repo=>repo.id==='back'));
});
test('cleanup rejects linked storage and never follows it outside the context tree',async t=>{
 const f=await fixture(t),outside=path.join(f.root,'outside');await fs.mkdir(outside);await fs.writeFile(path.join(outside,'keep.txt'),'keep');const folder=path.join(f.project,'context/memory/repositories/back');await fs.rm(folder,{recursive:true});await fs.symlink(outside,folder,'dir');
 await assert.rejects(()=>f.service.removeRepository(f.project,'back'),/cleanup failed/);assert.equal(await fs.readFile(path.join(outside,'keep.txt'),'utf8'),'keep');assert.ok((await f.service.listRepositories(f.project)).some(repo=>repo.id==='back'));
 for(const id of ['../back','.','back/elsewhere'])await assert.rejects(()=>f.service.removeRepository(f.project,id),/Invalid/);
});
test('a source observation captured before removal cannot resurrect cleared maintenance state',async t=>{
 const f=await fixture(t),task=f.runtime.create(f.project),entered=gate(),release=gate();registerCleanup(t,()=>release.release());const current=f.store.task(task.id);current.maintenance={'project-context':{version:1,observed:{back:{fingerprint:'old'}},checked:{back:'old'},receipts:{}}};f.store.putTask(current);
 t.mock.method(f.sources,'capture',async()=>{entered.release();await release.promise;return{back:{fingerprint:'old'}};});const observe=f.maintenance.observe(current,{projectPath:f.project,taskId:task.id,signal:new AbortController().signal});await entered.promise;await f.service.removeRepository(f.project,'back');release.release();await observe;assert.equal(f.store.task(task.id).maintenance['project-context'].observed.back,undefined);
});

test('cleanup cannot recursively erase an unexpected checkout inside the context storage tree',async t=>{
 const f=await fixture(t),folder=path.join(f.project,'context/memory/repositories/back');execFileSync('git',['init','-q'],{cwd:folder});await fs.writeFile(path.join(folder,'source.txt'),'preserve source');
 await assert.rejects(()=>f.service.removeRepository(f.project,'back'),/cleanup failed/);assert.equal(await fs.readFile(path.join(folder,'source.txt'),'utf8'),'preserve source');assert.ok(await fs.stat(path.join(folder,'.git')));assert.ok((await f.service.listRepositories(f.project)).some(repo=>repo.id==='back'));
});
test('quiesce waits for the actual worker to settle before any cleanup begins',async()=>{
 const lifecycle=new RepositoryLifecycle(),entered=gate(),release=gate(),events=[];lifecycle.registerProvider(()=>[{id:'producer',quiesce:async()=>{events.push('stop');entered.release();await release.promise;},cleanup:async()=>events.push('cleanup')}]);const removal=lifecycle.remove({projectPath:'/project',repository:'back'},async()=>events.push('disconnect'));await entered.promise;assert.deepEqual(events,['stop']);assert.throws(()=>lifecycle.assertAvailable('/project','back'),/disconnecting/);release.release();await removal;assert.deepEqual(events,['stop','cleanup','disconnect']);
});

test('runtime cancellation waits for the real research response to settle before clearing memory',async t=>{
 const f=await fixture(t),entered=gate(),stopping=gate(),release=gate();registerCleanup(t,()=>release.release());
 const provider=f.runtime.models.resolve('fixture');t.mock.method(provider,'respond',async(_m,_t,_i,signal)=>{entered.release();await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));stopping.release();await release.promise;throw Error('Stopped');});
 const analysis=await f.research.start(f.project,'back');await entered.promise;let finished=false;const removal=f.service.removeRepository(f.project,'back').then(()=>{finished=true;});await stopping.promise;
 assert.equal(finished,false);assert.equal((await manifest(f)).repositories.back,f.generations.back.generation);release.release();await removal;assert.equal((await manifest(f)).repositories.back,undefined);assert.equal(f.store.task(analysis.id).state,'cancelled');
});
