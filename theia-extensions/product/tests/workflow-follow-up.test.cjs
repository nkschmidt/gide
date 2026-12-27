const {repositoryWork}=require('../lib/node/harness/modules/repository-workflow-state');
const {workflowEngine}=require('./workflow-fixture.cjs');
const {registerCleanup}=require('./test-cleanup.cjs');
const { ModelProviderRegistry } = require('../lib/node/harness/core/model-providers');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { SqliteStore } = require('../lib/node/harness/storage/sqlite-store');
const { ToolRegistry } = require('../lib/node/harness/core/contracts');
const { WorkflowEngine } = require('../lib/node/harness/core/workflow-engine');
const { TaskRuntime } = require('../lib/node/harness/core/runtime');
const { DefaultPolicy, OutputSizeLimit } = require('../lib/node/harness/modules/file-tools');
const { AskUserTool } = require('../lib/node/harness/modules/question-tool');
const { registerTaskMemoryTools } = require('../lib/node/harness/modules/task-memory-tools');
const { scriptedProvider } = require('./scripted-provider.cjs');

const step = id => ({ id, title: id, instructions: 'Review the change.', definitionOfReady: [], definitionOfDone: [], tools: [], enabled: true, approval: false });
const document = (id, name, nextWorkflows = []) => ({ schemaVersion: 5, id, name, description: '', revision: 1, updatedAt: 1, nextWorkflows, steps: [step('review')] });
const until = async check => {
    for (let i = 0; i < 150; i++) {
        if (check()) return;
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('Expected state not reached');
};

test('continuation reuses the task, archives exact evidence and starts once with independent permissions', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'governed-follow-up-'));
    const database = path.join(root, 'tasks.sqlite');
    const store = new SqliteStore(database);
    let runtime;
    registerCleanup(t,async () => { runtime?.shutdown(); await new Promise(resolve => setTimeout(resolve, 20)); store.close(); await fs.rm(root, { recursive: true, force: true }); });
    const docs = { development: document('development', 'Development', ['code-review']), 'code-review': document('code-review', 'Code Review') };
    const definitions = { get: async (_project, id) => {
        if (!docs[id]) throw new Error('Workflow not found.');
        return structuredClone(docs[id]);
    } };
    const registry = new ToolRegistry();
    const engine = workflowEngine(store, definitions, registry);
    engine.register(registry);
    registry.register(new AskUserTool());
    registerTaskMemoryTools(registry, store);
    let calls = 0;
    let instructions = '';
    const provider = scriptedProvider({ id: 'follow-up-fixture', respond: async (_messages, _tools, text) => {
        calls++;
        instructions = text;
        return { text: '', calls: [{ id: 'review-question', tool: 'ask_user', args: { question: 'Which scenario matters most?', options: [] } }] };
    } });
    runtime = new TaskRuntime(store, new ModelProviderRegistry([provider]), registry, new DefaultPolicy(), new OutputSizeLimit(), undefined, engine);
    const source = runtime.create(root);
    source.title = 'Update Docker';
    source.state = 'waiting_workflow';
    source.workflowMode = 'selected';
    source.workflow = {
        ...engine.snapshot(docs.development), phase: 'completed', index: 1,
        state: {'repository-work': { back: { base: 'main', branch: 'feature/docker', head: 'base-commit' } }},
        results: [{ stepId: 'review', revision: 2, inputs: {}, summary: 'Docker was updated and verified.', approvedAt: 1,
            ready: [], done: [], artifacts: [{ path: 'changesets/docker.md', digest: 'approved-plan' }] }]
    };
    store.putTask(source);
    store.putMessage({ id: 'original', taskId: source.id, role: 'user', text: 'Update Node in Docker.', createdAt: 1 });
    const foreign = runtime.create(root);
    store.putMessage({ id: 'foreign-message', taskId: foreign.id, role: 'user', text: 'Other private task', createdAt: 1 });

    assert.deepEqual((await runtime.followUpOptions(source.id)).map(item => item.id), ['code-review','chat']);
    await assert.rejects(() => runtime.startFollowUp(foreign.id, 'code-review', 'active-task'), /Complete the current workflow/);
    await assert.rejects(() => runtime.startFollowUp(source.id, 'missing', 'bad-target'), /not configured/);

    const writeRun = store.putRun.bind(store);
    store.putRun = () => { throw new Error('Simulated persistence failure'); };
    await assert.rejects(() => runtime.startFollowUp(source.id, 'code-review', 'same-click'), /Simulated persistence/);
    assert.equal(store.task(source.id).workflow.id, 'development');
    assert.equal(store.task(source.id).workflowHistory, undefined);
    store.putRun = writeRun;
    const [first, retry] = await Promise.all([
        runtime.startFollowUp(source.id, 'code-review', 'same-click'),
        runtime.startFollowUp(source.id, 'code-review', 'same-click')
    ]);
    assert.equal(first.id, retry.id);
    assert.equal(first.id, source.id);
    assert.equal(store.tasks(root).length, 2);
    await until(() => store.task(first.id).state === 'waiting_input');
    assert.equal(calls, 1);
    const child = store.task(first.id);
    assert.equal(child.workflow.id, 'code-review');
    assert.equal(child.workflow.index, 0);
    assert.equal(child.workflow.phase, 'active');
    assert.deepEqual(repositoryWork(child.workflow), {});
    assert.deepEqual(child.workflow.results, []);
    assert.equal(child.workflow.ready, undefined);
    assert.equal(child.workflowHistory.length, 1);
    assert.equal(child.workflow.input.workflowRunId, source.workflow.instanceId);
    assert.notEqual(child.workflow.instanceId, source.workflow.instanceId);
    assert.equal(store.task(source.id).closedAt, source.closedAt);
    assert.match(instructions, /Docker was updated and verified/);
    assert.match(instructions, /sourceWorkflowRunId/);
    assert.equal(store.messageRecords(child.id).filter(message => message.role === 'user').length, 2);

    const context = { projectPath: root, taskId: child.id, signal: new AbortController().signal };
    const reader = registry.get('task_memory_read_source');
    const read = async (resource, id) => {
        const args = { resource, id, offset: 0, limit: 12000 };
        return JSON.parse(await reader.execute(args, await reader.prepare(args, context), context));
    };
    assert.equal(JSON.parse((await read('step', 'review')).text).summary, source.workflow.results[0].summary);
    assert.equal((await read('message', 'original')).text, 'Update Node in Docker.');
    await assert.rejects(() => read('message', 'foreign-message'), /not found/);

    const exact = registry.get('task_memory_read_step');
    const args = { id: `${source.workflow.instanceId}/review@2`, offset: 0, limit: 12000 };
    assert.equal(JSON.parse(JSON.parse(await exact.execute(args, await exact.prepare(args, context), context)).text).summary, 'Docker was updated and verified.');
    const copiedRevision = child.workflow.definitionRevision;
    docs['code-review'].revision++;
    docs['code-review'].steps[0].instructions = 'Changed future definition.';
    assert.equal(store.task(child.id).workflow.definitionRevision, copiedRevision);
    assert.equal((await runtime.startFollowUp(source.id, 'code-review', 'same-click')).id, child.id);
    docs.development.nextWorkflows = [];
    assert.deepEqual(await runtime.followUpOptions(source.id), []);
    await assert.rejects(() => runtime.startFollowUp(source.id, 'code-review', 'new-click'), /active run|pending question|Complete the current workflow/);
    assert.equal((await runtime.startFollowUp(source.id, 'code-review', 'same-click')).id, child.id);
    const reopened = new SqliteStore(database);
    assert.equal(reopened.task(child.id).workflowHistory[0].instanceId, source.workflow.instanceId);
    reopened.close();
});

test('workflow completion leaves the task writable; repeated workflows isolate approvals, actions and durable history', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gide-workflow-chain-'));
    const store = new SqliteStore(path.join(root, 'tasks.sqlite'));
    let runtime;
    registerCleanup(t,async () => { runtime?.shutdown(); await new Promise(resolve => setTimeout(resolve, 30)); store.close(); await fs.rm(root, { recursive: true, force: true }); });
    const docs = { development: document('development', 'Development', ['code-review']), 'code-review': document('code-review', 'Code Review', ['development']) };
    for (const doc of Object.values(docs)) doc.steps[0].approval = true;
    const definitions = { get: async (_project, id) => structuredClone(docs[id]), list: async () => Object.values(docs) };
    const tools = new ToolRegistry(); const engine = workflowEngine(store, definitions, tools); engine.register(tools); tools.register(new AskUserTool()); registerTaskMemoryTools(tools, store);
    let calls = 0; let discussionCalls = 0; const passes = new Map();
    const provider = scriptedProvider({ id: 'chain-fixture', respond: async (_messages, _tools, instructions) => {
        calls++;
        if (instructions.includes('WORKFLOW COMPLETED:')) { discussionCalls++; return { text: 'The result can be discussed; execution requires a workflow selection.', calls: [] }; }
        const task = store.tasks(root)[0]; const instance = task.workflow.instanceId;
        const turn = (passes.get(instance) || 0) + 1; passes.set(instance, turn);
        return { text: '', calls: [{ id: `chain-${calls}`, tool: turn === 1 ? 'workflow_ready' : 'workflow_report', args: turn === 1 ? { criteria: [] } : { status: 'completed', summary: `Completed ${instance}`, criteria: [], artifacts: [] } }] };
    } });
    runtime = new TaskRuntime(store, new ModelProviderRegistry([provider]), tools, new DefaultPolicy(), new OutputSizeLimit(), undefined, engine);
    const task = runtime.create(root); await runtime.setWorkflow(task.id, 'development'); runtime.send(task.id, 'Implement a feature', 'initial');
    await until(() => store.task(task.id).state === 'waiting_review');
    const first = runtime.snapshot(task.id).interactions.find(item => item.kind === 'workflow_approval' && item.state === 'pending');
    const firstAction = runtime.snapshot(task.id).actions[0];
    await runtime.respondInteraction(first.id, { approved: true });
    assert.equal(store.task(task.id).state, 'waiting_workflow'); assert.equal(store.task(task.id).closedAt, undefined);
    runtime.saveDraft(task.id, 'A follow-up question');
    runtime.send(task.id, 'Explain the outcome', 'discussion');
    await until(() => store.task(task.id).state === 'waiting_workflow');
    assert.equal(discussionCalls, 1);
    const before = calls;
    const [a, b] = await Promise.all([runtime.startFollowUp(task.id, 'code-review', 'review-click'), runtime.startFollowUp(task.id, 'code-review', 'review-click')]);
    assert.equal(a.id, task.id); assert.equal(b.id, task.id); assert.equal(store.tasks(root).length, 1);
    await until(() => store.task(task.id).state === 'waiting_review');
    assert.equal(calls, before + 2);
    const second = runtime.snapshot(task.id).interactions.find(item => item.kind === 'workflow_approval' && item.state === 'pending');
    assert.notEqual(first.workflowRunId, second.workflowRunId);
    assert.throws(() => runtime.assertWorkflowAction(firstAction), /workflow step or version changed/);
    await runtime.respondInteraction(first.id, { approved: true });
    assert.equal(store.task(task.id).workflow.waitingFor, second.id);
    assert.throws(() => runtime.complete(task.id), /Complete the active workflow/);
    await runtime.respondInteraction(second.id, { approved: true });
    await runtime.startFollowUp(task.id, 'development', 'fix-click');
    await until(() => store.task(task.id).state === 'waiting_review');
    const third = runtime.snapshot(task.id).interactions.find(item => item.kind === 'workflow_approval' && item.state === 'pending');
    assert.notEqual(third.workflowRunId, first.workflowRunId);
    assert.equal(third.revision, second.revision);
    assert.equal(store.task(task.id).workflowHistory.length, 2);
    assert.equal(store.task(task.id).workflowHistory[0].results[0].approvedAt > 0, true);
    await runtime.respondInteraction(third.id, { approved: true });
    const reopened = new SqliteStore(path.join(root, 'tasks.sqlite'));
    assert.equal(reopened.task(task.id).workflowHistory.length, 2); reopened.close();
    runtime.complete(task.id); runtime.complete(task.id);
    assert.ok(store.task(task.id).closedAt);
    assert.equal(store.events(task.id).filter(item => item.type === 'task.closed').length, 1);
    assert.throws(() => runtime.send(task.id, 'Too late', 'closed'), /task is closed/);
    await assert.rejects(() => runtime.startFollowUp(task.id, 'code-review', 'after-close'), /task is closed/);
});

test('a chat continuation proposal uses the same selection protocol and does not invalidate its own answer', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gide-workflow-route-'));
    const store = new SqliteStore(path.join(root, 'tasks.sqlite')); let runtime;
    registerCleanup(t,async () => { runtime?.shutdown(); await new Promise(resolve => setTimeout(resolve, 30)); store.close(); await fs.rm(root, { recursive: true, force: true }); });
    const docs = { development: document('development', 'Development', ['code-review']), 'code-review': document('code-review', 'Code Review') };
    const tools = new ToolRegistry(); const engine = workflowEngine(store, { get: async (_project, id) => structuredClone(docs[id]) }, tools); engine.register(tools); tools.register(new AskUserTool());
    let count = 0;
    runtime = new TaskRuntime(store, new ModelProviderRegistry([scriptedProvider({ id: 'route-fixture', respond: async (_messages, _tools, instructions) => ({ text: '', calls: [{ id: `route-${++count}`, tool: instructions.includes('WORKFLOW COMPLETED:') ? 'workflow_route' : 'ask_user', args: instructions.includes('WORKFLOW COMPLETED:') ? { id: 'code-review', reason: 'Review the implemented change.' } : { question: 'Which scenario should be reviewed?', options: [] } }] }) })]), tools, new DefaultPolicy(), new OutputSizeLimit(), undefined, engine);
    const task = runtime.create(root); task.workflow = { ...engine.snapshot(docs.development), phase: 'completed', index: 1 }; task.workflowMode = 'selected'; store.putTask(task);
    runtime.send(task.id, 'Review it now', 'route'); await until(() => store.task(task.id).state === 'waiting_input');
    const selection = runtime.snapshot(task.id).interactions.find(item => item.kind === 'workflow_selection');
    await runtime.respondInteraction(selection.id, { optionId: 'code-review' });
    await until(() => runtime.snapshot(task.id).interactions.some(item => item.kind === 'question' && item.state === 'pending'));
    assert.equal(store.task(task.id).workflow.id, 'code-review'); assert.equal(store.task(task.id).workflowHistory.length, 1);
    assert.equal(store.interaction(selection.id).state, 'answered'); assert.equal(store.tasks(root).length, 1);
});

test('explicit continuation refresh enables the same workflow while preserving the task and requiring a real selection',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-repeat-workflow-'));const store=new SqliteStore(path.join(root,'tasks.sqlite'));let runtime;
 registerCleanup(t,async()=>{runtime?.shutdown();await new Promise(resolve=>setTimeout(resolve,30));store.close();await fs.rm(root,{recursive:true,force:true});});
 const docs={build:document('build','Build',['review']),review:document('review','Review')};const definitions={get:async(_project,id)=>structuredClone(docs[id])};const tools=new ToolRegistry();const engine=workflowEngine(store,definitions,tools);engine.register(tools);tools.register(new AskUserTool());
 let calls=0;runtime=new TaskRuntime(store,new ModelProviderRegistry([scriptedProvider({id:'repeat-fixture',respond:async(_messages,_tools,instructions)=>{calls++;return instructions.includes('WORKFLOW COMPLETED:')?{text:'',calls:[{id:'route',tool:'workflow_route',args:{id:'review',reason:'Previously available process.'}}]}:{text:'',calls:[{id:'question',tool:'ask_user',args:{question:'Which implementation detail comes next?',options:[]}}]};}})]),tools,new DefaultPolicy(),new OutputSizeLimit(),undefined,engine);
 const task=runtime.create(root);task.workflow={...engine.snapshot(docs.build),phase:'completed',index:1,results:[{stepId:'review',revision:2,inputs:{},summary:'Prototype completed.',approvedAt:1,ready:[],done:[],artifacts:[]}]};task.workflowMode='selected';task.acceptance={revision:1,criteria:[{id:'api',text:'Implement real API',status:'open',explanation:'Still required',references:[]}]};task.approvalSettings={tools:'inherit',mcp:'inherit'};store.putTask(task);store.putMessage({id:'original',taskId:task.id,role:'user',text:'Build a prototype, then integrate the real API.',createdAt:1});
 runtime.send(task.id,'Continue implementation','continue');await until(()=>store.task(task.id).state==='waiting_input');const selection=runtime.snapshot(task.id).interactions.find(item=>item.kind==='workflow_selection'&&item.state==='pending');
 const before=store.task(task.id),history=store.messageRecords(task.id),actions=store.actionRecords(selection.runId);docs.build.nextWorkflows=['build','review'];docs.build.revision++;
 const refreshed=await engine.refreshContinuations(task.id,before.workflow.instanceId);assert.equal(calls,1);assert.deepEqual(refreshed.workflow,{...before.workflow,nextWorkflows:['build','review']});assert.deepEqual(refreshed.approvalSettings,before.approvalSettings);assert.deepEqual(refreshed.acceptance,before.acceptance);assert.deepEqual(store.messageRecords(task.id),history);assert.deepEqual(store.actionRecords(selection.runId),actions);assert.equal(refreshed.executionId,before.executionId);
 const updated=store.interaction(selection.id);assert.deepEqual(updated.question.options.map(item=>item.id),['build','review','chat']);assert.equal(updated.state,'pending');assert.equal(updated.response,undefined);assert.equal(updated.recommendedId,undefined);assert.equal(store.events(task.id).find(item=>item.type==='workflow.selection_refreshed').data.previousQuestion.question,'Previously available process.');
 await runtime.respondInteraction(selection.id,{optionId:'build'});await until(()=>runtime.snapshot(task.id).interactions.some(item=>item.kind==='question'&&item.state==='pending'));
 const next=store.task(task.id);assert.equal(next.id,task.id);assert.equal(store.tasks(root).length,1);assert.equal(next.workflow.id,'build');assert.notEqual(next.workflow.instanceId,before.workflow.instanceId);assert.equal(next.workflow.input.workflowRunId,before.workflow.instanceId);assert.deepEqual(next.workflowHistory[0].results,before.workflow.results);assert.equal(next.workflow.ready,undefined);assert.deepEqual(next.workflow.results,[]);assert.deepEqual(next.acceptance,before.acceptance);assert.equal(next.executionId,before.executionId);assert.equal(store.interaction(selection.id).state,'answered');
 await assert.rejects(()=>engine.refreshContinuations(task.id,before.workflow.instanceId),/current completed workflow/);
});

test('continuation refresh rejects stale sources, closed tasks and unavailable targets without changing saved evidence',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-refresh-guard-'));const store=new SqliteStore(path.join(root,'tasks.sqlite'));registerCleanup(t,async()=>{store.close();await fs.rm(root,{recursive:true,force:true});});
 const definition=document('custom','Custom',['custom']);let changed=false;const definitions={get:async()=>{if(changed){const current=store.task('task');current.workflow.instanceId='replacement';store.putTask(current);}return structuredClone(definition);}};
 const tools=new ToolRegistry(),engine=workflowEngine(store,definitions,tools);const task={id:'task',projectPath:root,title:'Retain history',providerId:'fixture',state:'idle',draft:'',createdAt:1,updatedAt:1,workflow:{...engine.snapshot({...definition,nextWorkflows:[]}),phase:'completed',index:1}};store.putTask(task);
 const original=store.task('task');definition.steps[0].enabled=false;await assert.rejects(()=>engine.refreshContinuations('task',task.workflow.instanceId),/at least one enabled step/);assert.deepEqual(store.task('task'),original);
 definition.steps[0].enabled=true;const closed=store.task('task');closed.closedAt=1;store.putTask(closed);await assert.rejects(()=>engine.refreshContinuations('task',task.workflow.instanceId),/current completed workflow/);assert.deepEqual(store.task('task'),closed);
 delete closed.closedAt;store.putTask(closed);changed=true;await assert.rejects(()=>engine.refreshContinuations('task',task.workflow.instanceId),/changed during refresh/);assert.deepEqual(store.task('task').workflow.nextWorkflows,[]);
});
