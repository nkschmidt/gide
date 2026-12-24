const {repositoryWork}=require('../lib/node/harness/modules/repository-workflow-state');
require('reflect-metadata');
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {TaskContextMemory}=require('../lib/node/harness/modules/task-context-memory');
const {repositoryComparison}=require('../lib/node/harness/modules/repository-comparison');
const {RepositoryWorkflowObserver}=require('../lib/node/harness/modules/repository-workflow-observer');
const {ToolRegistry}=require('../lib/node/harness/core/contracts');
const {registerGitTools}=require('../lib/node/harness/modules/git-tools');
const {SqliteStore}=require('../lib/node/harness/storage/sqlite-store');
const {updateAcceptance,invalidateAcceptance}=require('../lib/node/harness/core/task-acceptance');
const {TaskRuntime}=require('../lib/node/harness/core/runtime');
const {ModelProviderRegistry}=require('../lib/node/harness/core/model-providers');
const {DefaultPolicy}=require('../lib/node/harness/core/tool-access');
const {OutputSizeLimit}=require('../lib/node/harness/modules/file-tools');
const {ResultCompletionPolicy}=require('../lib/node/harness/core/task-completion');
const {registerCleanup}=require('./test-cleanup.cjs');

test('context overlays share one selected snapshot and skip scans when no overlay exists',async()=>{
 const task={id:'task'},calls=[],actions=['one','two'].map(repository=>({tool:'context_update',state:'succeeded',args:{repository,expectedGeneration:'generation',topics:[]}}));
 const store={task:()=>task,runs:()=>[{id:'run'}],actions:()=>actions};
 const memory={previewChain:async()=>({summary:'Overlay',topics:[]}),verifyEvidence:async()=>true,index:async()=>{throw Error('Index must not reload the project');}};
 const source={capture:async(_t,_c,repos)=>{calls.push(repos);return Object.fromEntries(repos.map(id=>[id,{fingerprint:id,canonical:false}]));}};
 const overlays=new TaskContextMemory(memory,store,source),ctx={taskId:'task',projectPath:'/project',signal:new AbortController().signal};
 const index=()=>({repositories:['one','two','untouched'].map(id=>({id,context:{generation:'generation',topics:[]}}))});
 await overlays.index(index(),ctx);assert.deepEqual(calls,[['one','two']]);calls.length=0;await overlays.index({repositories:[index().repositories[0]]},ctx);assert.deepEqual(calls,[['one']]);
 actions.length=0;calls.length=0;await overlays.index(index(),ctx);assert.deepEqual(calls,[]);
});

test('explicit workflow lineage pins development diff for review despite later HEAD movement',async t=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gide-lineage-')));registerCleanup(t,()=>fs.rm(root,{recursive:true,force:true}));
 const repo=path.join(root,'repositories','back');await fs.mkdir(repo,{recursive:true});await fs.writeFile(path.join(root,'project.theia-workspace'),JSON.stringify({governedRepositories:[{id:'back',path:'repositories/back'}]}));
 const git=args=>execFileSync('git',args,{cwd:repo,encoding:'utf8'}).trim();git(['init','-b','main']);await fs.writeFile(path.join(repo,'app.txt'),'before\n');git(['add','.']);git(['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-m','Initial']);const base=git(['rev-parse','HEAD']);
 await fs.writeFile(path.join(repo,'app.txt'),'after\n');git(['add','.']);git(['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-m','Task']);const target=git(['rev-parse','HEAD']);
 const development={instanceId:'development',phase:'completed',state: {'repository-work': {back:{head:base,branch:'feature/task',base:'main'}}},comparisons:[{resource:{type:'repository',id:'back'},baseline:base,target,origin:'development'}]};
 const task={id:'task',projectPath:root,workflowHistory:[development],workflow:{instanceId:'review',state: {'repository-work': {}},input:{workflowRunId:'development'}}};const observer=new RepositoryWorkflowObserver();
 assert.equal(repositoryComparison(task,'back').baseline,base);assert.equal(observer.context(task).repositories[0].targetCommit,target);
 let result=await observer.capture(task,new AbortController().signal);assert.equal(result.data.repositories[0].files[0].path,'app.txt');assert.match(result.summary,/app.txt/);
 await fs.writeFile(path.join(repo,'later.txt'),'Unrelated later change');git(['add','.']);git(['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-m','Later']);result=await observer.capture(task,new AbortController().signal);assert.deepEqual(result.data.repositories[0].files.map(file=>file.path),['app.txt']);
 const registry=new ToolRegistry();registerGitTools(registry,{store:{task:()=>task}});const executor=registry.get('git_diff'),context={projectPath:root,taskId:'task',signal:new AbortController().signal};
 const read=async args=>JSON.parse(await executor.execute(args,await executor.prepare(args,context),context));const summary=await read({repository:'back',path:''});assert.equal(summary.baseCommit,base);assert.equal(summary.targetCommit,target);assert.equal(summary.patch,undefined);assert.ok(summary.statistics);
 const patch=await read({repository:'back',path:'app.txt',view:'patch'});assert.match(patch.patch,/after/);assert.doesNotMatch(patch.patch,/later/);
 task.workflow.input=undefined;assert.equal(repositoryComparison(task,'back'),undefined,'unrelated history cannot supply a baseline');
 task.workflow.input={workflowRunId:'development'};repositoryWork(task.workflow).back={head:target,base:'main',branch:'feature/new'};assert.equal(repositoryComparison(task,'back').baseline,target,'current work has its own baseline');
});

test('task acceptance persists across workflow changes, retains omitted goals and requires acknowledgement to close unresolved work',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-acceptance-')),store=new SqliteStore(path.join(root,'tasks.sqlite'));
 registerCleanup(t,()=>{store.close();return fs.rm(root,{recursive:true,force:true});});const tools=new ToolRegistry(),runtime=new TaskRuntime(store,new ModelProviderRegistry([{id:'fixture',respond:async()=>({outcome:'message',text:'Done',calls:[]})}]),tools,new DefaultPolicy(),new OutputSizeLimit());registerCleanup(t,()=>runtime.shutdown());
 let task=runtime.create(root);store.putMessage({id:'user',taskId:task.id,role:'user',text:'Change the code and verify production.',createdAt:1});
 const item=(id,status)=>({id,text:id,status,explanation:status==='met'?'Verified source result.':'Production was not checked.',references:['user']});
 task.acceptance=updateAcceptance(task,[item('source','met'),item('production','not_verified')],store);store.putTask(task);
 task=store.task(task.id);task.workflow={instanceId:'review',phase:'completed',state: {'repository-work': {}}};store.putTask(task);task.acceptance=updateAcceptance(task,[item('source','met')],store);store.putTask(task);assert.equal(store.task(task.id).acceptance.criteria.length,2);
 assert.equal(new ResultCompletionPolicy().closes({...task,completion:'on-result'},{state:'completed'}),true);assert.throws(()=>runtime.complete(task.id),/remaining acceptance/);assert.throws(()=>runtime.complete(task.id,0),/remaining acceptance/);
 const before=structuredClone(task.acceptance);assert.throws(()=>updateAcceptance(task,[{...item('source','met'),references:['invented']}],store),/valid/);assert.deepEqual(task.acceptance,before);
 invalidateAcceptance(task,['implementation'],'Implementation requested again');assert.equal(task.acceptance.criteria[0].status,'met');store.putTask(task);
 runtime.complete(task.id,task.acceptance.revision);const closed=store.task(task.id);assert.ok(closed.closedAt);assert.equal(closed.acceptance.criteria[1].status,'not_verified');assert.ok(store.events(task.id).some(event=>event.type==='task.closed'&&event.data.remainingAcknowledged));
});

test('provider usage is numeric-only, aggregates the entire execution and excludes foreign executions',async t=>{
 const {TaskTiming}=require('../lib/node/harness/core/performance');const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-usage-')),store=new SqliteStore(path.join(root,'tasks.sqlite'));registerCleanup(t,()=>{store.close();return fs.rm(root,{recursive:true,force:true});});
 const task={id:'task',providerId:'fixture',projectPath:root,title:'Usage',state:'idle',draft:'',createdAt:1,updatedAt:1};store.putTask(task);store.putRun({id:'run',taskId:'task',kind:'model',state:'running',steps:1,createdAt:1,updatedAt:1});
 const timing=new TaskTiming(store,'task','run',{stepId:'verify'});
 for(let n=0;n<120;n++)timing.usage({inputTokens:100,cachedInputTokens:60,outputTokens:20,secret:'never persist'});
 timing.usage({inputTokens:10,cachedInputTokens:50,outputTokens:10});timing.usage({inputTokens:-1,cachedInputTokens:0,outputTokens:1});
 assert.deepEqual(store.modelUsage('task'),{calls:120,inputTokens:12000,cachedInputTokens:7200,outputTokens:2400});assert.equal(store.events('task').length,100);assert.doesNotMatch(JSON.stringify(store.events('task')),/secret|never persist/);
});
test('ChatGPT provider exposes completed-response token counters without inventing missing usage',async()=>{
 const {OpenAiProvider}=require('../lib/node/harness/modules/openai-provider');
 const output=[{type:'message',content:[{type:'output_text',text:'Done'}]}];
 const provider=usage=>new OpenAiProvider({streamResponse:async()=>new Response('data: '+JSON.stringify({type:'response.completed',response:{status:'completed',output,...(usage?{usage}:{})}})+'\n\n')});
 const reply=await provider({input_tokens:100,output_tokens:20,input_tokens_details:{cached_tokens:75}}).respond([],[],'',new AbortController().signal);
 assert.deepEqual(reply.usage,{inputTokens:100,outputTokens:20,cachedInputTokens:75});assert.equal((await provider().respond([],[],'',new AbortController().signal)).usage,undefined);
});
