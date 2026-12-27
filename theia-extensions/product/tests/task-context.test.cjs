const {workflowEngine}=require('./workflow-fixture.cjs');
const {registerCleanup}=require('./test-cleanup.cjs');
const { ModelProviderRegistry } = require('../lib/node/harness/core/model-providers');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises'); const os = require('node:os'); const path = require('node:path');
const { SqliteStore } = require('../lib/node/harness/storage/sqlite-store');
const { TaskContextManager, ModelTaskSummarizer, BpeTokenCounter } = require('../lib/node/harness/core/task-context');
const {JournalTaskReferences}=require('../lib/node/harness/core/task-references');
const { historyBoundaries } = require('../lib/node/harness/core/task-memory-history');
const { registerTaskMemoryTools } = require('../lib/node/harness/modules/task-memory-tools');
const { ToolRegistry } = require('../lib/node/harness/core/contracts');
const { modelInput } = require('../lib/node/harness/core/model-input');
const counter = { id: 'fixture-counter', count: text => Math.ceil(text.length / 4) };
const budget = { windowTokens: 12000, reserveTokens: 2000, triggerRatio: .7, targetRatio: .45, batchTokens: 7000, summaryTokens: 1000, recentMessages: 6, resultCharacters: 1000 };
const summary = sources => ({ goal: { text: 'Implement the requested change; preserve the user constraints.', refs: [sources[0].id] }, requirements: [], decisions: [], progress: [], verification: [], openQuestions: [], nextSteps: [] });
async function fixture(t) {
 const root = await fs.mkdtemp(path.join(os.tmpdir(), 'governed-task-context-')); const file = path.join(root, 'tasks.sqlite'); const store = new SqliteStore(file);
 const task = { providerId: 'fixture', id: crypto.randomUUID(), projectPath: root, title: 'Context test', state: 'idle', draft: '', createdAt: 1, updatedAt: 1 }; store.putTask(task);
 registerCleanup(t,async () => { try { store.close(); } catch {} await fs.rm(root, { recursive: true, force: true }); });
 const message = (id, role, text, more = {}) => { const item = { id, taskId: task.id, role, text, createdAt: Date.now(), ...more }; store.putMessage(item); return item; };
 return { root, file, store, task, message };
}
function history(f, count = 70) { for (let n = 0; n < count; n++) f.message(`m${n}`, n % 2 ? 'assistant' : 'user', `${n}: ${'The requested behavior and evidence are described here. '.repeat(20)}`); }

test('full tool results are stored once, shared by action and message, and recovered losslessly', async t => {
 const f = await fixture(t); const run = { id: 'r', taskId: f.task.id, kind: 'model', state: 'completed', steps: 1, createdAt: 1, updatedAt: 1 }; f.store.putRun(run);
 const output = JSON.stringify({ output: 'full output\n'.repeat(1000), exitCode: 1 });
 f.store.putAction({ id: 'a', taskId: f.task.id, runId: 'r', callId: 'c', tool: 'test', args: {}, state: 'succeeded', reason: '', result: output, createdAt: 1, updatedAt: 1 });
 f.message('result:a', 'tool', output, { callId: 'c', runId: 'r' });
 const record = f.store.messageRecords(f.task.id)[0]; assert.equal(record.text, ''); assert.ok(record.resultRef);
 assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM task_results').get().n, 1); assert.equal(f.store.action('a').result, output); assert.equal(f.store.messages(f.task.id)[0].text, output);
 const reopened = new SqliteStore(f.file); assert.equal(reopened.result(f.task.id, record.resultRef).text, output); reopened.close();
 const other = { ...f.task, id: 'other' }; f.store.putTask(other); assert.throws(() => f.store.result(other.id, record.resultRef), /not found/);
});

test('reads reject inline tool results instead of converting stored records', async t => {
 const f = await fixture(t);
 const unsupported = { id: 'inline-result', taskId: f.task.id, role: 'tool', callId: 'inline-call', text: 'Inline result', createdAt: 2 };
 f.store.db.prepare('INSERT INTO messages VALUES(?,?,?)').run(unsupported.id, unsupported.taskId, JSON.stringify(unsupported));
 assert.throws(() => f.store.messageRecords(f.task.id), /Unsupported task message format/);
 assert.equal(JSON.parse(f.store.db.prepare('SELECT body FROM messages WHERE id=?').get(unsupported.id).body).text, 'Inline result');
});

test('checkpoints preserve full history, pin the original request, survive recovery, and do not rerun tools', async t => {
 const f = await fixture(t); history(f); const original = f.store.messages(f.task.id); let calls = 0;
 const state = { ...f.task, workflow: { id: 'fixture', index: 3, phase: 'active', revision: 7, state: {'repository-work': { back: { branch: 'feature/existing', base: 'main', head: 'recorded-head' } }}, results: [{ approvedAt: 1, artifacts: [{ path: 'changesets/approved.md', digest: 'approved-digest' }] }], steps: [] } }; f.store.putTask(state);
 const manager = new TaskContextManager(f.store, { summarize: async (_previous, sources) => { calls++; return summary(sources); } }, counter, budget);
 const projected = await manager.prepare(f.task, [], 'Instructions', new AbortController().signal); const checkpoint = f.store.checkpoint(f.task.id);
 assert.ok(checkpoint); assert.ok(calls > 0); assert.equal(projected[0].id, 'm0'); assert.ok(projected.some(message => message.id === checkpoint.id));
 assert.deepEqual(f.store.messages(f.task.id), original); assert.deepEqual(f.store.task(f.task.id), state); assert.ok(projected.length < original.length); assert.deepEqual(f.store.runs(f.task.id), []);
 const reopened = new SqliteStore(f.file); let repeated = 0; const next = new TaskContextManager(reopened, { summarize: async () => { repeated++; throw new Error('unexpected'); } }, counter, budget);
 await next.prepare(f.task, [], 'Instructions', new AbortController().signal); assert.equal(repeated, 0); assert.equal(reopened.checkpoint(f.task.id).id, checkpoint.id); reopened.close();
});

test('concurrent builders reuse one committed checkpoint and independently prepare fresh context', async t => {
 const f = await fixture(t); history(f); let release; let entered; let duplicate = 0;
 const started = new Promise(resolve => { entered = resolve; }); const gate = new Promise(resolve => { release = resolve; });
 const first = new TaskContextManager(f.store, { summarize: async (_prev, sources) => { entered(); await gate; return summary(sources); } }, counter, budget);
 const pending = first.prepare(f.task, [], '', new AbortController().signal); await started;
 const second = new TaskContextManager(f.store, { summarize: async (_prev, sources) => { duplicate++; return summary(sources); } }, counter, budget);
 const waiting = second.prepare(f.task, [], '', new AbortController().signal); f.message('arrived', 'user', 'Keep the new requirement.'); release();
 const [one,two] = await Promise.all([pending,waiting]); const head = f.store.checkpoint(f.task.id);
 assert.equal(duplicate,0);assert.ok(one.some(message=>message.id==='arrived'));assert.ok(two.some(message=>message.id==='arrived'));assert.ok(two.some(message=>message.id===head.id));
});

test('large execution previews retain real failure status and output ahead of source metadata', () => {
 const { BoundedTaskResultView } = require('../lib/node/harness/core/task-result-view');
 const raw = JSON.stringify({ id: 'job', state: 'failed', sourceBefore: 'source observations '.repeat(5000), exitCode: 1, output: 'Cannot connect to the Docker daemon.', sourceChanged: false });
 const view = JSON.parse(new BoundedTaskResultView().project(raw, 'result:source', 1000));
 assert.equal(view.excerpt.exitCode, 1); assert.equal(view.excerpt.state, 'failed'); assert.match(view.excerpt.output, /Docker daemon/); assert.equal(view.resultRef, 'result:source'); assert.ok(JSON.stringify(view).length < 2000);
});

test('failed or cancelled summarization preserves the current checkpoint and complete transcript', async t => {
 const f = await fixture(t); history(f); let fail = false;
 const manager = new TaskContextManager(f.store, { summarize: async (_prev, sources) => { if (fail) throw new Error('provider unavailable'); return summary(sources); } }, counter, budget);
 await manager.prepare(f.task, [], '', new AbortController().signal); const head = f.store.checkpoint(f.task.id);
 for (let n = 70; n < 140; n++) f.message(`m${n}`, 'user', 'A subsequent requirement. '.repeat(50)); fail = true;
 const original = f.store.messages(f.task.id); await assert.rejects(() => manager.prepare(f.task, [], '', new AbortController().signal), /Could not prepare task memory/);
 assert.equal(f.store.checkpoint(f.task.id).id, head.id); assert.deepEqual(f.store.messages(f.task.id), original);
 const abort = new AbortController(); const cancelled = new TaskContextManager(f.store, { summarize: async (_prev, sources) => { abort.abort(); return summary(sources); } }, counter, budget);
 await assert.rejects(() => cancelled.prepare(f.task, [], '', abort.signal), /abort/i); assert.equal(f.store.checkpoint(f.task.id).id, head.id);
});

test('appended messages remain fresh, stale source rewrites cannot commit, and references cannot escape the task', async t => {
 const f = await fixture(t); history(f); let appended = false;
 const manager = new TaskContextManager(f.store, { summarize: async (_prev, sources) => { if (!appended) { appended = true; f.message('newest', 'user', 'An important new requirement arrived while preparing context.'); } return summary(sources); } }, counter, budget);
 const projected = await manager.prepare(f.task, [], '', new AbortController().signal); assert.equal(projected.at(-1).id, 'newest');
 const head = f.store.checkpoint(f.task.id); for (let n = 70; n < 140; n++) f.message(`m${n}`, 'user', 'More requirements. '.repeat(70));
 const badRefs = new TaskContextManager(f.store, { summarize: async (_prev, sources) => ({ ...summary(sources), goal: { text: 'Other task', refs: ['foreign-task-message'] } }) }, counter, budget);
 await assert.rejects(() => badRefs.prepare(f.task, [], '', new AbortController().signal), /source references/); assert.equal(f.store.checkpoint(f.task.id).id, head.id);
 const stale = new TaskContextManager(f.store, { summarize: async (_prev, sources) => { f.message(sources[0].id, 'user', 'Source changed during preparation.'); return summary(sources); } }, counter, budget);
 await assert.rejects(() => stale.prepare(f.task, [], '', new AbortController().signal), /changed while preparing/); assert.equal(f.store.checkpoint(f.task.id).id, head.id);
});

test('checkpoint boundaries and projections preserve complete tool-call/result pairs and bound large output', async t => {
 const f = await fixture(t); f.message('u', 'user', 'Inspect the repository.');
 f.message('a', 'assistant', '', { continuation: [{ type: 'reasoning', encrypted_content: 'opaque' }, { type: 'function_call', call_id: 'one', name: 'read', arguments: '{}' }, { type: 'function_call', call_id: 'two', name: 'read', arguments: '{}' }] });
 f.message('o1', 'tool', 'x'.repeat(10000), { callId: 'one' }); f.message('o2', 'tool', 'second result', { callId: 'two' });
 assert.deepEqual(historyBoundaries(f.store.messageRecords(f.task.id)), [1, 4]);
 const manager = new TaskContextManager(f.store, { summarize: async () => { throw new Error('not needed'); } }, counter, budget);
 const projected = await manager.prepare(f.task, [], '', new AbortController().signal); const wire = modelInput(projected);
 assert.equal(wire.filter(item => item.type === 'function_call').length, 2); assert.equal(wire.filter(item => item.type === 'function_call_output').length, 2);
 const partial = JSON.parse(projected.find(message => message.id === 'o1').text); assert.equal(partial.truncated, true); assert.equal(f.store.result(f.task.id, new JournalTaskReferences(f.store.messageRecords(f.task.id)).resolve(partial.resultRef,'result')).text.length, 10000); assert.ok(partial.excerpt.length <= 1000);
});

test('memory tools provide paged exact data, search, and neighborhoods inside this task only', async t => {
 const f = await fixture(t); f.message('decision', 'user', 'Use the existing architecture; do not add a dependency.'); f.message('result', 'tool', 'LOG '.repeat(10000), { callId: 'call' });
 const foreign = { ...f.task, id: 'foreign' }; f.store.putTask(foreign); f.store.putMessage({ id: 'foreign-message', taskId: foreign.id, role: 'user', text: 'private foreign data', createdAt: 1 });
 const tools = new ToolRegistry(); registerTaskMemoryTools(tools, f.store); const context = { taskId: f.task.id, projectPath: f.root, signal: new AbortController().signal };
 const invoke = async (name, args, ctx = context) => { const executor = tools.get(name); return JSON.parse(await executor.execute(args, await executor.prepare(args, ctx), ctx)); };
 const found = await invoke('task_memory_search', { query: 'dependency', offset: 0, limit: 10 }); assert.equal(found.matches[0].id, '@m1');
 const ref = f.store.messageRecords(f.task.id).find(message => message.id === 'result').resultRef;
 const page = await invoke('task_memory_read_result', { id: ref, offset: 4, limit: 100 }); assert.equal(page.text, 'LOG '.repeat(25)); assert.equal(page.nextOffset, 104);
 const near = await invoke('task_memory_read_range', { anchor: 'decision', before: 0, after: 1 }); assert.equal(near.messages.length, 2);
 const step = { id: 'study', title: 'Study', instructions: 'Study the project.', definitionOfReady: [], definitionOfDone: [], tools: [], approval: false, enabled: true };
 const previousReport = { stepId: 'study', revision: 2, summary: 'Detailed historical architecture findings retained on demand.', ready: [], done: [], artifacts: [] };
 f.task.workflow = { id: 'test', name: 'Test', index: 1, phase: 'active', revision: 3, steps: [step, { ...step, id: 'implement' }], results: [previousReport], state: {'repository-work': {}} };
 f.store.putTask(f.task);
 const report = await invoke('task_memory_read_step', { id: 'study', offset: 0, limit: 12000 });
 assert.equal(JSON.parse(report.text).summary, previousReport.summary);
 await assert.rejects(() => invoke('task_memory_read_step', { id: 'missing', offset: 0, limit: 100 }), /not found/);
 await assert.rejects(() => invoke('task_memory_read_step', { id: 'study', offset: 0, limit: 100 }, { ...context, taskId: foreign.id }), /not found/);
 const { WorkflowEngine } = require('../lib/node/harness/core/workflow-engine');
 const instructions = await workflowEngine(f.store, {}, tools).instructions(f.task);
 assert.ok(instructions.includes('"step":"study"'));
 assert.ok(!instructions.includes(previousReport.summary));

 await assert.rejects(() => invoke('task_memory_read', { id: 'foreign-message', offset: 0, limit: 100 }), /not found/);
 await assert.rejects(() => invoke('task_memory_read', { id: 'decision', offset: 0, limit: 12001 }), /limit/);
 await assert.rejects(() => invoke('task_memory_search', { query: 'private', offset: 0, limit: 10 }, { ...context, projectPath: '/different-project' }), /limited/);
 assert.equal((await invoke('task_memory_search', { query: 'private', offset: 0, limit: 10 })).matches.length, 0);
 f.message('receipt', 'user', 'The engine recorded the actual approval.', { providerOnly: true });
 f.message('function', 'assistant', '', { providerOnly: true, continuation: [{ type: 'reasoning', encrypted_content: 'opaque-secret-reasoning' }, { type: 'function_call', call_id: 'history-call', name: 'read', arguments: '{"path":"file.ts"}' }] });
 assert.match((await invoke('task_memory_read', { id: 'receipt', offset: 0, limit: 1000 })).text, /actual approval/);
 const call = await invoke('task_memory_read', { id: 'function', offset: 0, limit: 1000 }); assert.match(call.text, /file.ts/); assert.doesNotMatch(call.text, /opaque-secret-reasoning/);
});

test('summary adapter has only one non-executable output tool, and budget counts multilingual text with BPE', async () => {
 const sources = [{ id: 'm', role: 'user', text: 'Добавить поиск по товарам.' }]; let received;
 const summarizer = new ModelTaskSummarizer(new ModelProviderRegistry([{ id: 'fixture', respond: async (...args) => { received = args; return { outcome: 'actions', text: '', calls: [{ id: 'c', tool: 'submit_task_summary', args: summary(JSON.parse(args[0][0].text).sources) }] }; } }]));
 assert.deepEqual(await summarizer.summarize(undefined, sources, new AbortController().signal, { providerId: 'fixture' }), summary(sources)); assert.deepEqual(received[1].map(tool => tool.name), ['submit_task_summary']); assert.equal(received[4].allowMessage, false);
 const bpe = new BpeTokenCounter(); assert.ok(bpe.count('Добавить поиск по товарам.') > 0); assert.ok(bpe.count('<|endoftext|>') > 0);
});

test('runtime reports memory preparation failures explicitly and retry does not replay completed actions', async t => {
 const f = await fixture(t); history(f); const { TaskRuntime } = require('../lib/node/harness/core/runtime'); const { DefaultPolicy, OutputSizeLimit } = require('../lib/node/harness/modules/file-tools');
 let fail = true; let modelCalls = 0;
 const memory = new TaskContextManager(f.store, { summarize: async (_previous, sources) => { if (fail) throw new Error('summary failure'); return summary(sources); } }, counter, { ...budget, windowTokens: 20000, batchTokens: 9000 });
 f.store.putRun({ id: 'completed-run', taskId: f.task.id, state: 'completed', kind: 'model', steps: 1, createdAt: 1, updatedAt: 1 });
 f.store.putAction({ id: 'completed-action', taskId: f.task.id, runId: 'completed-run', callId: 'completed-call', tool: 'mutation', args: {}, state: 'succeeded', reason: '', result: 'Performed once.', createdAt: 1, updatedAt: 1 });
 const runtime = new TaskRuntime(f.store, new ModelProviderRegistry([{ id: 'fixture', respond: async () => { modelCalls++; return { outcome: 'message', text: 'Continued using task memory.', calls: [] }; } }]), new ToolRegistry(), new DefaultPolicy(), new OutputSizeLimit(), undefined, undefined, memory);
 registerCleanup(t,() => runtime.shutdown());
 const until = async predicate => { for (let n = 0; n < 300; n++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 10)); } assert.fail('Runtime did not settle.'); };
 runtime.send(f.task.id, 'Retry verification after starting the environment.', 'retry'); await until(() => f.store.task(f.task.id).state === 'failed');
 assert.match(f.store.runs(f.task.id).at(-1).error, /Could not prepare task memory/); assert.equal(modelCalls, 0); assert.equal(f.store.action('completed-action').state, 'succeeded');
 fail = false; runtime.resume(f.task.id); await until(() => f.store.task(f.task.id).state === 'completed'); assert.equal(modelCalls, 1);
 assert.equal(f.store.runs(f.task.id).flatMap(run => f.store.actions(run.id)).length, 1); assert.ok(f.store.checkpoint(f.task.id).version >= 1);
});

test('provider errors during summarization preserve recovery diagnostics and the current checkpoint', async t => {
 const f = await fixture(t); history(f); const { ModelConnectionError, modelProblem } = require('../lib/common/model-connection');
 const failure = new ModelConnectionError(modelProblem('claude-cli', 'authentication'));
 const manager = new TaskContextManager(f.store, { summarize: async () => { throw failure; } }, counter, budget);
 await assert.rejects(manager.prepare(f.task, [], '', new AbortController().signal), error => error === failure);
 assert.equal(f.store.checkpoint(f.task.id), undefined); assert.equal(f.store.messageRecords(f.task.id).length, 70);
});
test('large batch results retain every member ID and later errors in compact transport',()=>{
 const {BoundedTaskResultView}=require('../lib/node/harness/core/task-result-view');
 const value={results:[{id:'first',matches:Array.from({length:100},()=>({path:'src/first.ts',line:1,text:'x'.repeat(200)}))},{id:'second',matches:Array.from({length:100},()=>({path:'src/second.ts',line:2,text:'y'.repeat(200)}))},{id:'failed',error:'Search timed out; narrow the query.'}]};
 const raw=JSON.stringify(value);const projected=JSON.parse(new BoundedTaskResultView().project(raw,'result:batch',6000));
 assert.equal(projected.resultRef,'result:batch');assert.equal(projected.truncated,true);assert.deepEqual(projected.excerpt.results.map(row=>row.id),['first','second','failed']);assert.match(projected.excerpt.results[2].error,/timed out/);assert.ok(projected.excerpt.results[0].truncated);assert.ok(JSON.stringify(projected).length<9000);assert.equal(value.results[0].matches.length,100);
});

test('request-local source indices preserve old and new canonical references and keep large schemas bounded',async()=>{
 const sources=Array.from({length:1200},(_,i)=>({id:'message-'+i,role:'tool',text:'Evidence',resultRef:'result-'+i}));const prior={...summary([{id:'older-message'}]),decisions:[{text:'Previous decision',refs:['result-5']}]};let wire;
 const provider={id:'fixture',respond:async(messages,tools)=>{const packet=JSON.parse(messages[0].text);wire={packet,tools};return{outcome:'actions',text:'',calls:[{id:'one',tool:'submit_task_summary',args:{...packet.previous,progress:[{text:'New result',refs:[packet.sources[5].id,packet.sources[5].resultRef]}]}}]};}};
 const result=await new ModelTaskSummarizer(new ModelProviderRegistry([provider])).summarize(prior,sources,new AbortController().signal,{providerId:'fixture'});
 assert.deepEqual(result.goal.refs,['older-message']);assert.deepEqual(result.decisions[0].refs,['result-5']);assert.deepEqual(result.progress[0].refs,['message-5','result-5']);assert.deepEqual(prior.goal.refs,['older-message']);
 const refs=wire.tools[0].parameters.properties.goal.properties.refs.items;assert.equal(refs.type,'integer');assert.equal(refs.minimum,0);assert.equal(refs.maximum,2400);assert.ok(JSON.stringify(wire.tools).length<5000);assert.equal(wire.packet.previous.goal.refs[0],0);assert.equal(wire.packet.previous.decisions[0].refs[0],wire.packet.sources[5].resultRef);
});
test('summary adapter rejects paths, unknown indices and canonical IDs returned instead of provided source indices',async()=>{
 for(const invalid of ['repositories/back/file.ts','message',3,-1,'0']){const provider={id:'fixture',respond:async()=>({outcome:'actions',text:'',calls:[{id:'one',tool:'submit_task_summary',args:summary([{id:invalid}])}]})};await assert.rejects(()=>new ModelTaskSummarizer(new ModelProviderRegistry([provider])).summarize(undefined,[{id:'message',role:'user',text:'Request'}],new AbortController().signal,{providerId:'fixture'}),/source references at goal.refs\[0\]/);}
});
test('invalid summary is corrected from the same evidence without changing history or replaying tools',async t=>{
 const f=await fixture(t);history(f);let corrected=false;let rejected;let sourcesAtFailure;let attempts=0;const original=f.store.messages(f.task.id);
 const manager=new TaskContextManager(f.store,{summarize:async(previous,sources,_signal,_task,request)=>{const feedback=request.correction;attempts++;if(!corrected&&!feedback){sourcesAtFailure=sources;rejected=true;return{...summary(sources),progress:[{text:'Fact',refs:['missing-source']}]};}if(feedback){assert.deepEqual(sources,sourcesAtFailure);assert.equal(feedback.issues[0].path,'progress[0].refs[0]');assert.equal(feedback.issues[0].code,'source_reference');assert.equal(f.store.checkpoint(f.task.id),undefined);corrected=true;}return summary(sources);}},counter,budget);
 await manager.prepare(f.task,[],'',new AbortController().signal);assert.equal(rejected,true);assert.equal(corrected,true);assert.ok(attempts>=2);assert.ok(f.store.checkpoint(f.task.id));assert.deepEqual(f.store.messages(f.task.id),original);assert.equal(f.store.runs(f.task.id).length,0);const event=f.store.events(f.task.id).find(e=>e.type==='context.summary_rejected');assert.equal(event.data.retrying,true);assert.ok(!JSON.stringify(event).includes('missing-source'));
});
test('persistent invalid summaries stop after bounded repair and distinguish long prose from reference errors',async t=>{
 const f=await fixture(t);history(f);let attempts=0;const original=f.store.messages(f.task.id);const manager=new TaskContextManager(f.store,{summarize:async(_previous,sources)=>{attempts++;return{...summary(sources),goal:{text:'s'.repeat(501),refs:[sources[0].id]}};}},counter,budget);
 await assert.rejects(()=>manager.prepare(f.task,[],'',new AbortController().signal),error=>{assert.match(error.message,/goal.text \(text_length\)/);assert.doesNotMatch(error.message,/source references/);return true;});assert.equal(attempts,2);assert.equal(f.store.checkpoint(f.task.id),undefined);assert.deepEqual(f.store.messages(f.task.id),original);
});
test('cancellation during rejected-summary repair preserves the old checkpoint and does not make another request',async t=>{
 const f=await fixture(t);history(f);const abort=new AbortController();let attempts=0;const manager=new TaskContextManager(f.store,{summarize:async(_previous,sources)=>{attempts++;abort.abort();return{...summary(sources),goal:{text:'Invalid',refs:['unknown']}};}},counter,budget);
 await assert.rejects(()=>manager.prepare(f.task,[],'',abort.signal),/abort/i);assert.equal(attempts,1);assert.equal(f.store.checkpoint(f.task.id),undefined);
});
test('summary validation diagnostics exclude untrusted field names, prose and reference values',()=>{
 const {summaryIssues}=require('../lib/node/harness/core/summary-validation');const bad={...summary([{id:'known'}]),'PRIVATE-OUTPUT':[{text:'private',refs:['PRIVATE-REF']}]};assert.deepEqual(summaryIssues(bad,['requirements','decisions','progress','verification','openQuestions','nextSteps'],new Set(['known']),()=>0,100),[{path:'summary',code:'shape'}]);
});

test('long canonical citations do not consume the projected summary budget; recovery and retrieval preserve originals', async t => {
 const f=await fixture(t);for(let n=0;n<70;n++)f.message(crypto.randomUUID(),n%2?'assistant':'user','Source evidence and requirements. '.repeat(35));
 const original=f.store.messageRecords(f.task.id);let largest=0;
 const summarizer={summarize:async(_previous,sources,_signal,_task,request)=>{
  assert.equal(request.budget.maximumTokens,budget.summaryTokens);
  const refs=sources.slice(0,6).map(source=>source.id);const fact=()=>({text:'Preserve verified requirements.',refs:[...refs]});
  const result={goal:fact(),...Object.fromEntries(['requirements','decisions','progress','verification','openQuestions','nextSteps'].map(field=>[field,Array.from({length:4},fact)]))};
  largest=Math.max(largest,counter.count(JSON.stringify(result)));return result;
 }};
 const manager=new TaskContextManager(f.store,summarizer,counter,budget);
 const projected=await manager.prepare(f.task,[],'',new AbortController().signal);const head=f.store.checkpoint(f.task.id);assert.ok(head);assert.ok(largest>budget.summaryTokens);
 const memory=projected.find(message=>message.id===head.id);const compact=JSON.parse(memory.text.slice(memory.text.indexOf('\n')+1));
 assert.ok(counter.count(JSON.stringify(compact))<=budget.summaryTokens);assert.ok(compact.goal.refs.every(ref=>/^@m\d+$/.test(ref)));assert.ok(head.summary.goal.refs.every(ref=>original.some(message=>message.id===ref)));
 assert.deepEqual(f.store.messageRecords(f.task.id),original);assert.equal(f.store.events(f.task.id).filter(event=>event.type==='context.summary_rejected').length,0);
 const reopened=new SqliteStore(f.file);registerCleanup(t,()=>reopened.close());
 const restored=new TaskContextManager(reopened,{summarize:async()=>assert.fail('Unchanged history must reuse its checkpoint')},counter,budget);
 const again=await restored.prepare(reopened.task(f.task.id),[],'',new AbortController().signal);assert.equal(again.find(message=>message.id===head.id).text,memory.text);
 const tools=new ToolRegistry();registerTaskMemoryTools(tools,reopened);const context={projectPath:f.root,taskId:f.task.id,signal:new AbortController().signal};const reader=tools.get('task_memory_read');
 const args={id:compact.goal.refs[0],offset:0,limit:12000};const result=JSON.parse(await reader.execute(args,await reader.prepare(args,context),context));
 assert.equal(result.text,original.find(message=>message.id===head.summary.goal.refs[0]).text);
});

test('compact result refs retrieve exact history and reject hidden, wrong-kind, foreign-task and foreign-project access',async t=>{
 const f=await fixture(t);f.message('hidden','user','Never expose this.',{localOnly:true});f.message('visible','user','Visible evidence.');f.message('output','tool','full output '.repeat(2000),{callId:'read'});
 const tools=new ToolRegistry();registerTaskMemoryTools(tools,f.store);const context={projectPath:f.root,taskId:f.task.id,signal:new AbortController().signal};
 const invoke=async(name,args,ctx=context)=>{const reader=tools.get(name);return JSON.parse(await reader.execute(args,await reader.prepare(args,ctx),ctx));};
 const page=await invoke('task_memory_read_result',{id:'@r3',offset:0,limit:12000});assert.equal(page.text,'full output '.repeat(1000));assert.equal(page.nextOffset,12000);
 const found=await invoke('task_memory_search',{query:'full output',offset:0,limit:10});assert.equal(found.matches[0].resultRef,'@r3');
 for(const id of ['@r1','@r2','@r999','@m3'])await assert.rejects(()=>invoke('task_memory_read_result',{id,offset:0,limit:100}),/not found/);
 for(const id of ['@m1','hidden','@r3'])await assert.rejects(()=>invoke('task_memory_read',{id,offset:0,limit:100}),/not found/);
 const other={...f.task,id:crypto.randomUUID()};f.store.putTask(other);await assert.rejects(()=>invoke('task_memory_read_result',{id:'@r3',offset:0,limit:100},{...context,taskId:other.id}),/not found/);
 await assert.rejects(()=>invoke('task_memory_read_result',{id:'@r3',offset:0,limit:100},{...context,projectPath:'/another'}),/limited/);
});

test('summary repair receives the actual compact token count and configured budget',async t=>{
 const f=await fixture(t);history(f);let repaired=false;
 const manager=new TaskContextManager(f.store,{summarize:async(_previous,sources,_signal,_task,request)=>{
  if(request.correction){const issue=request.correction.issues.find(item=>item.code==='token_budget');assert.ok(issue.actualTokens>issue.maximumTokens);assert.equal(issue.maximumTokens,budget.summaryTokens);assert.equal(request.budget.targetTokens,400);repaired=true;return summary(sources);}
  if(repaired)return summary(sources);
  const fact=()=>({text:'Meaningful long evidence. '.repeat(19),refs:[sources[0].id]});return{goal:fact(),...Object.fromEntries(['requirements','decisions','progress','verification','openQuestions','nextSteps'].map(field=>[field,Array.from({length:4},fact)]))};
 }},counter,budget);
 await manager.prepare(f.task,[],'',new AbortController().signal);assert.ok(repaired);assert.ok(f.store.checkpoint(f.task.id));
});

test('summary provider gets the selected budget instead of a fixed limit',async()=>{
 let wire;const provider={id:'fixture',respond:async(messages,_tools,instructions)=>{wire={packet:JSON.parse(messages[0].text),instructions};return{outcome:'actions',text:'',calls:[{id:'one',tool:'submit_task_summary',args:summary(JSON.parse(messages[0].text).sources)}]};}};
 const constraints={budget:{maximumTokens:700,targetTokens:300}};
 await new ModelTaskSummarizer(new ModelProviderRegistry([provider])).summarize(undefined,[{id:'source',role:'user',text:'Evidence.'}],new AbortController().signal,{providerId:'fixture'},constraints);
 assert.deepEqual(wire.packet.budget,constraints.budget);assert.match(wire.instructions,/Aim for 300 tokens, maximum 700/);assert.doesNotMatch(wire.instructions,/no more than 5000/);
});

test('linked workflow message retrieval resolves late references with a bounded journal scan',async t=>{
 const f=await fixture(t);for(let n=0;n<100;n++)f.message(crypto.randomUUID(),'user','Original message '+n);
 const current=f.store.task(f.task.id);current.workflowHistory=[{instanceId:'source-run',phase:'completed',name:'Development',steps:[],results:[],state: {'repository-work': {}},index:0}];current.workflow={instanceId:'review-run',phase:'active',name:'Review',steps:[],results:[],state: {'repository-work': {}},index:0,input:{workflowRunId:'source-run'}};f.store.putTask(current);
 let reads=0;const observed=new Proxy(f.store,{get(target,key){const value=target[key];return key==='messageRecords'?(...args)=>{reads++;return value.apply(target,args);}:typeof value==='function'?value.bind(target):value;}});
 const tools=new ToolRegistry();registerTaskMemoryTools(tools,observed);const reader=tools.get('task_memory_read_source');const args={resource:'message',id:'@m100',offset:0,limit:1000};const context={projectPath:f.root,taskId:f.task.id,signal:new AbortController().signal};
 const value=JSON.parse(await reader.execute(args,await reader.prepare(args,context),context));assert.equal(value.text,'Original message 99');assert.ok(reads<=2,'Resolving a late message must not reload the journal for every candidate');
});

test('summary timing inherits its owning run, workflow step and model turn',async t=>{
 const {TaskTiming}=require('../lib/node/harness/core/performance');const f=await fixture(t);history(f);
 f.store.putRun({id:'owning-run',taskId:f.task.id,kind:'model',state:'running',steps:4,createdAt:1,updatedAt:1});
 const timing=new TaskTiming(f.store,f.task.id,'owning-run',{workflowRunId:'workflow',stepId:'verify',modelTurn:'4'});
 const manager=new TaskContextManager(f.store,{summarize:async(_previous,sources)=>summary(sources)},counter,budget);
 await manager.prepare(f.task,[],'Instructions',new AbortController().signal,timing);
 const spans=f.store.events(f.task.id).filter(event=>event.type==='performance.span'&&event.data.stage==='context.summarize');
 assert.ok(spans.length);assert.ok(spans.every(span=>span.runId==='owning-run'&&span.data.workflowRunId==='workflow'&&span.data.stepId==='verify'&&span.data.modelTurn==='4'));
});

test('large fixed instructions and a formerly protected twelve-message tail leave room for ordinary turns',async t=>{
 const f=await fixture(t);for(let n=0;n<70;n++)f.message('large-'+n,n%2?'assistant':'user','Evidence and requirements. '.repeat(80));
 let calls=0;const localBudget={...budget,windowTokens:16000,reserveTokens:2000,recentMessages:12};const instructions='Instruction '.repeat(1600);
 const manager=new TaskContextManager(f.store,{summarize:async(_previous,sources)=>{calls++;return summary(sources);}},counter,localBudget);
 await manager.prepare(f.task,[],instructions,new AbortController().signal);const initial=calls;assert.ok(initial>0);
 const checkpoint=f.store.checkpoint(f.task.id);assert.ok(checkpoint);
 for(let n=0;n<8;n++){f.message('small-'+n,'assistant','Small successful action.');await manager.prepare(f.task,[],instructions,new AbortController().signal);}
 assert.equal(calls,initial,'Small ordinary turns must reuse the prepared checkpoint');
 const stats=f.store.contextUsage(f.task.id);assert.equal(stats.preparations,9);assert.equal(stats.reused,8);assert.ok(stats.savedTokens>0);assert.ok(stats.last.headroomTokens>0);assert.ok(['hard_limit','headroom'].includes(stats.lastCompaction.reason));
 assert.equal(f.store.messages(f.task.id).length,78);assert.ok(f.store.checkpoint(f.task.id).id===checkpoint.id);
});

test('large fixed overhead below the actual capacity does not fail merely because it exceeds a target ratio',async t=>{
 const f=await fixture(t);f.message('request','user','Keep the current task.');let calls=0;
 const manager=new TaskContextManager(f.store,{summarize:async()=>{calls++;throw Error('not needed');}},counter,budget);
 const projected=await manager.prepare(f.task,[],'I'.repeat(21000),new AbortController().signal);assert.equal(projected[0].id,'request');assert.equal(calls,0);assert.equal(f.store.contextUsage(f.task.id).reused,1);
});

test('cached token accounting reuses exact wire text, invalidates a changed counter and remains bounded',()=>{
 const {CachedTokenCounter}=require('../lib/node/harness/core/task-context');let calls=0,id='one';const cached=new CachedTokenCounter({get id(){return id;},count:text=>{calls++;return text.length;}},2);
 cached.count('a');cached.count('a');assert.equal(calls,1);id='two';cached.count('a');assert.equal(calls,2);cached.count('b');cached.count('c');cached.count('a');assert.equal(calls,5);
});

test('unchanged preparation avoids recounting and changed instruction/schema inputs are measured afresh',async t=>{
 const f=await fixture(t);f.message('request','user','Preserve policies.');let counts=0;const measured={id:'measured',count:text=>{counts++;return Math.ceil(text.length/4);}};
 const manager=new TaskContextManager(f.store,{summarize:async()=>assert.fail('No compaction needed')},measured,budget);
 const signal=new AbortController().signal;await manager.prepare(f.task,[],'Rules',signal);const initial=counts;await manager.prepare(f.task,[],'Rules',signal);assert.equal(counts,initial);
 await manager.prepare(f.task,[{name:'read',description:'Read only',parameters:{type:'object',properties:{}}}],'Changed rules',signal);assert.ok(counts>initial);
});

test('a cancelled context waiter cannot cancel the owner; independent tasks do not share its lease',async t=>{
 const f=await fixture(t);history(f);let entered,release;const started=new Promise(resolve=>entered=resolve),gate=new Promise(resolve=>release=resolve);
 const owner=new TaskContextManager(f.store,{summarize:async(_previous,sources)=>{entered();await gate;return summary(sources);}},counter,budget);
 const pending=owner.prepare(f.task,[],'',new AbortController().signal);await started;
 const waiter=new TaskContextManager(f.store,{summarize:async()=>assert.fail('No duplicate summary')},counter,budget);const abort=new AbortController();const waiting=waiter.prepare(f.task,[],'',abort.signal);abort.abort();await assert.rejects(()=>waiting,/abort/i);
 const other={...f.task,id:'independent'};f.store.putTask(other);f.store.putMessage({id:'independent-user',taskId:other.id,role:'user',text:'Independent task',createdAt:1});
 assert.equal((await waiter.prepare(other,[],'',new AbortController().signal))[0].id,'independent-user');release();await pending;assert.ok(f.store.checkpoint(f.task.id));
});

test('compaction keeps original and latest user requests verbatim and never splits the latest tool exchange',async t=>{
 const f=await fixture(t);f.message('initial','user','Original constraints must remain explicit.');
 for(let n=0;n<60;n++)f.message('old-'+n,'assistant','Observed result. '.repeat(160));f.message('feedback','user','New constraint: do not publish or change external state.');
 for(let n=0;n<20;n++)f.message('more-'+n,'assistant','Continuing implementation. '.repeat(100));
 f.message('latest-call','assistant','',{continuation:[{type:'function_call',name:'read',call_id:'last-one',arguments:'{}'},{type:'function_call',name:'read',call_id:'last-two',arguments:'{}'}]});f.message('latest-one','tool','One',{callId:'last-one'});f.message('latest-two','tool','Two',{callId:'last-two'});
 const original=f.store.messages(f.task.id);const manager=new TaskContextManager(f.store,{summarize:async(_previous,sources)=>summary(sources)},counter,budget);const projected=await manager.prepare(f.task,[],'',new AbortController().signal);
 for(const id of ['initial','feedback','latest-call','latest-one','latest-two'])assert.ok(projected.some(message=>message.id===id));assert.equal(projected.find(message=>message.id==='feedback').text,original.find(message=>message.id==='feedback').text);assert.deepEqual(f.store.messages(f.task.id),original);
 assert.ok(historyBoundaries(f.store.messageRecords(f.task.id)).includes(f.store.messageRecords(f.task.id).findIndex(message=>message.id===f.store.checkpoint(f.task.id).throughMessageId)+1));
});

test('mandatory oversized latest call groups fail explicitly without erasing history or requesting ineffective summaries',async t=>{
 const f=await fixture(t);f.message('initial','user','Inspect.');f.message('call','assistant','',{continuation:[{type:'function_call',name:'fixture',call_id:'call',arguments:'x'.repeat(50000)}]});f.message('result','tool','Done',{callId:'call'});let calls=0;
 const original=f.store.messages(f.task.id);const manager=new TaskContextManager(f.store,{summarize:async()=>{calls++;assert.fail('Cannot compact the mandatory group');}},counter,budget);
 await assert.rejects(()=>manager.prepare(f.task,[],'',new AbortController().signal),/complete tool-call batch/);assert.equal(calls,0);assert.deepEqual(f.store.messages(f.task.id),original);assert.equal(f.store.checkpoint(f.task.id),undefined);
});

test('context metrics remain scoped and aggregate beyond the bounded event history without prompts or output',async t=>{
 const {TaskTiming}=require('../lib/node/harness/core/performance');const f=await fixture(t);const timing=new TaskTiming(f.store,f.task.id);
 for(let n=0;n<120;n++)timing.metric('context.prepared',{decision:'reused',reason:'below_trigger',afterTokens:500,capacityTokens:10000,fixedTokens:200,headroomTokens:9500,triggerTokens:7500,targetTokens:5000,checkpointVersion:1});timing.metric('context.compaction',{reason:'headroom',beforeTokens:9000,afterTokens:500,savedTokens:8500});
 const metrics=f.store.contextUsage(f.task.id);assert.equal(metrics.preparations,120);assert.equal(metrics.reused,120);assert.equal(metrics.compactions,1);assert.equal(metrics.savedTokens,8500);assert.equal(metrics.last.afterTokens,500);assert.equal(f.store.events(f.task.id).length,100);assert.equal(f.store.contextUsage(f.task.id,'unrelated-execution').preparations,0);assert.doesNotMatch(JSON.stringify(metrics),/text|instructions|sourceHash|PRIVATE/);
});

test('background compaction does not hold up a fitting foreground request and retains appended input',async t=>{
 const f=await fixture(t);history(f,20);let entered,release;const started=new Promise(resolve=>entered=resolve),gate=new Promise(resolve=>release=resolve);let calls=0;
 const manager=new TaskContextManager(f.store,{summarize:async(_previous,sources)=>{calls++;entered();await gate;return summary(sources);}},counter,budget);t.after(()=>manager.cancelBackground());
 const controller=new AbortController(),timing={measure:async(_stage,work)=>work()};
 manager.prefetch(f.task,[],'',controller.signal,timing);await started;
 let finished=false;const fitting=manager.prepare(f.task,[],'',controller.signal).then(result=>{finished=true;return result;});await new Promise(resolve=>setImmediate(resolve));assert.equal(finished,true,'fitting context must not await the summarizer');
 f.message('new-requirement','user','Keep the newly appended requirement.');release();await fitting;
 for(let n=0;n<100&&!f.store.checkpoint(f.task.id);n++)await new Promise(resolve=>setImmediate(resolve));
 assert.ok(f.store.checkpoint(f.task.id));const result=await manager.prepare(f.task,[],'',controller.signal);assert.equal(result.at(-1).id,'new-requirement');assert.equal(calls,1);assert.equal(f.store.messages(f.task.id).length,21);
});
test('background cancellation and stale source rewrites cannot publish a checkpoint',async t=>{
 for(const mode of ['cancel','rewrite','execution']){
  const f=await fixture(t);history(f,24);let entered,release;const started=new Promise(resolve=>entered=resolve),gate=new Promise(resolve=>release=resolve);
  const manager=new TaskContextManager(f.store,{summarize:async(_previous,sources)=>{entered();await gate;return summary(sources);}},counter,budget);t.after(()=>manager.cancelBackground());const abort=new AbortController();manager.prefetch(f.task,[],'',abort.signal,{measure:async(_stage,work)=>work()});await started;
  if(mode==='cancel')abort.abort();else if(mode==='rewrite')f.message('m0','user','Changed source.');else{const task=f.store.task(f.task.id);f.store.beginExecution(f.task.id,{state:'idle',draft:'',updatedAt:Date.now(),providerId:task.providerId},{requestKey:'another-execution',trigger:'manual'});}
  release();for(let n=0;n<15;n++)await new Promise(resolve=>setImmediate(resolve));assert.equal(f.store.checkpoint(f.task.id),undefined);assert.equal(f.store.messages(f.task.id,f.task.executionId).length,24);
 }
});
test('provider-declared context windows change allocation without changing task history or model decisions',async t=>{
 const f=await fixture(t);history(f,50);let calls=0;const manager=new TaskContextManager(f.store,{summarize:async(_previous,sources)=>{calls++;return summary(sources);}},counter,budget);
 const original=f.store.messages(f.task.id);await manager.prepare(f.task,[],'',new AbortController().signal,undefined,{windowTokens:64000});assert.equal(calls,0);assert.deepEqual(f.store.messages(f.task.id),original);
 await manager.prepare(f.task,[],'',new AbortController().signal);assert.ok(calls>0);assert.deepEqual(f.store.messages(f.task.id),original);
});

test('cancelling a foreground observer does not wait for or cancel another builder background work',async t=>{
 const f=await fixture(t);history(f,30);let entered,release;const started=new Promise(resolve=>entered=resolve),gate=new Promise(resolve=>release=resolve);
 const owner=new TaskContextManager(f.store,{summarize:async(_previous,sources)=>{entered();await gate;return summary(sources);}},counter,budget);t.after(()=>owner.cancelBackground());owner.prefetch(f.task,[],'',new AbortController().signal,{measure:async(_stage,work)=>work()});await started;
 const waiter=new TaskContextManager(f.store,{summarize:async()=>assert.fail('Must reuse shared work')},counter,budget),abort=new AbortController();const waiting=waiter.prepare(f.task,[],'',abort.signal);await new Promise(resolve=>setImmediate(resolve));abort.abort();await assert.rejects(()=>waiting,/abort/i);
 assert.equal(f.store.checkpoint(f.task.id),undefined);release();for(let n=0;n<100&&!f.store.checkpoint(f.task.id);n++)await new Promise(resolve=>setImmediate(resolve));assert.ok(f.store.checkpoint(f.task.id));
});
