const {RepositoryResearch,registerResearchBehavior}=require('../lib/node/harness/modules/repository-research');
const {developmentInstructions}=require('../lib/node/harness/modules/development-guidance');
const {registerCleanup}=require('./test-cleanup.cjs');
const { ProgressRunPolicy } = require('../lib/node/harness/core/run-progress');
const { ModelProviderRegistry } = require('../lib/node/harness/core/model-providers');
const { scriptedProvider } = require('./scripted-provider.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { TaskRuntime } = require('../lib/node/harness/core/runtime');
const { ToolRegistry } = require('../lib/node/harness/core/contracts');
const { SqliteStore } = require('../lib/node/harness/storage/sqlite-store');
const { ReadFilesExecutor, DefaultPolicy, OutputSizeLimit } = require('../lib/node/harness/modules/file-tools');
const { registerRepositoryTools } = require('../lib/node/harness/modules/repository-tools');
const { ProjectMemory } = require('../lib/node/harness/modules/project-memory');
const { repositoryIdentity } = require('../lib/node/harness/modules/repository-identity');
const { registerMemoryTools, observedSources } = require('../lib/node/harness/modules/memory-tools');

const code = 'export function createInvoice(input) { return database.transaction(() => repository.save(input)); }\n';
const sourcePath = 'repositories/back/main.ts';
const fact = 'Invoice creation wraps persistence in a database transaction.';
const when = 'When adding a business operation that must persist several related changes.';
function publication() {
    return { repository: 'back', summary: 'Back-end business operations with transaction-scoped persistence.', topics: [
        { id: 'architecture', title: 'Architecture', summary: 'Handlers delegate persistence through business operations.', whenToUse: 'When deciding where to place a new business operation.', facts: [{ text: 'The invoice operation delegates persistence to a repository.', evidence: [sourcePath] }], examples: [{ purpose: 'Follow this entry point for a new invoice operation.', path: sourcePath, symbol: 'createInvoice' }], unknowns: ['Deployment topology has not been verified.'] },
        { id: 'data', title: 'Data access', summary: 'Transaction entry points.', whenToUse: when, facts: [{ text: fact, evidence: [sourcePath] }], examples: [{ purpose: 'Use the existing transaction boundary as a reference.', path: sourcePath, symbol: 'createInvoice' }], unknowns: ['The underlying database engine has not been verified.'] }
    ] };
}
function planCall() { return call('context_plan', { repository: 'back', mode: 'replace', areas: [{ id: 'modules/invoices', title: 'Invoice operations', kind: 'module', paths: ['main.ts'] }] }); }
function stageCall(value = publication()) { return call('context_stage', { repository: 'back', topics: value.topics.map(topic => ({ ...topic, areas: ['modules/invoices'] })) }); }
function finishCall(generation = null) { return call('context_publish', { repository: 'back', summary: publication().summary, expectedGeneration: generation, retire: [] }); }
function call(tool, args) { const id = randomUUID(); return { text: '', calls: [{ id, tool, args }], continuation: [{ type: 'function_call', call_id: id, name: tool, arguments: JSON.stringify(args) }] }; }
async function until(check) { for (let i = 0; i < 1500; i++) { const value = check(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 10)); } assert.fail('Expected research state was not reached'); }
async function fixture(t, respond, budget) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'governed-memory-')); const project = path.join(root, 'project'); const repo = path.join(root, 'repo');
    await fs.mkdir(path.join(project, 'repositories'), { recursive: true }); await fs.mkdir(repo);
    execFileSync('git', ['init', '-q', repo]); await fs.writeFile(path.join(repo, 'main.ts'), code); await fs.writeFile(path.join(repo, 'README.md'), 'Synthetic invoice backend.');
    await fs.symlink(repo, path.join(project, 'repositories', 'back'));
    await fs.writeFile(path.join(project, 'project.theia-workspace'), JSON.stringify({ folders: [{ path: '.' }], governedProject: { name: 'Invoice project', description: 'Synthetic test project' }, governedRepositories: [{ id: 'back', path: repo }] }));
    const store = new SqliteStore(path.join(root, 'runtime', 'tasks.sqlite')); const memory = new ProjectMemory(); const tools = new ToolRegistry();registerResearchBehavior(tools);tools.guidance=developmentInstructions; tools.register(new ReadFilesExecutor()); registerRepositoryTools(tools);
    let runtime,research;
    registerMemoryTools(tools, { memory, store, index: (project, signal) => memory.index(project, signal), analyze: async (project, repository) => research.start(project, repository) });
    const models=new ModelProviderRegistry([scriptedProvider({ id: 'fake', respond: respond || (async () => ({ text: 'Done.', calls: [] })) })]);
    runtime = new TaskRuntime(store, models, tools, new DefaultPolicy(), new OutputSizeLimit(), memory, undefined, undefined, budget);
    research=new RepositoryResearch(runtime,store,models);
    const context = { projectPath: project, signal: new AbortController().signal };
    registerCleanup(t,async () => { runtime.shutdown(); await new Promise(resolve => setTimeout(resolve, 50)); store.close(); await fs.rm(root, { recursive: true, force: true }); });
    return { root, project, repo, memory, store, runtime, research, models, tools, context };
}
async function observed(f) {
    const prepared = await f.tools.get('files_read').prepare({ paths: [sourcePath] }, f.context);
    return new Map([[sourcePath, { path: sourcePath, digest: prepared.files[0].digest, content: code }]]);
}

test('research reads evidence, publishes bounded memory, and new tasks retrieve only selected topics', async t => {
    let researchTurns = 0; let normalTurns = 0; let requested;
    const f = await fixture(t, async (messages, definitions, instructions) => {
        if (instructions.includes('DEDICATED RESEARCH TASK:')) {
            assert.ok(definitions.some(tool => tool.name === 'context_publish')); assert.ok(!definitions.some(tool => tool.name === 'repository_analyze'));
            if (++researchTurns === 1) return call('files_read', { paths: [sourcePath] });
            if (researchTurns === 2) return planCall();
            if (researchTurns === 3) return stageCall();
            return finishCall();
        }
        assert.ok(!definitions.some(tool => tool.name === 'context_publish'));
        assert.match(instructions, /Invoice project/); assert.ok(!instructions.includes('Shared invoice product')); assert.ok(!instructions.includes('Synthetic test project')); assert.match(instructions, /data:/); assert.ok(instructions.includes(when));
        assert.ok(instructions.length < 11000); assert.ok(!instructions.includes(fact)); assert.ok(!instructions.includes(code.trim()));
        if (++normalTurns === 1) return call('context_get', { repository: 'back', topics: ['data'] });
        requested = JSON.parse(messages.filter(message => message.role === 'tool').at(-1).text);
        return { text: 'I will follow the existing transaction boundary.', calls: [] };
    });
    await fs.mkdir(path.join(f.project, 'context')); await fs.writeFile(path.join(f.project, 'context', 'project.md'), 'Shared invoice product. Legacy manual overview must be ignored.');
    const research = await f.research.start(f.project, 'back');
    assert.deepEqual(f.runtime.list(f.project), [], 'system research is not a user chat');
    assert.equal(f.research.jobs(f.project)[0].id, research.id);
    assert.equal((await f.research.start(f.project, 'back')).id, research.id, 'duplicate requests reuse the active research task');
    await until(() => ['completed', 'failed'].includes(f.runtime.snapshot(research.id).task.state));
    assert.equal(f.runtime.snapshot(research.id).task.state, 'completed', JSON.stringify(f.runtime.snapshot(research.id).actions.map(action => action.error)));
    assert.deepEqual(f.runtime.list(f.project), [], 'completed research remains hidden');
    assert.equal(researchTurns, 4); assert.equal(f.runtime.snapshot(research.id).approvals.length, 0);
    const index = await f.memory.index(f.project, f.context.signal); assert.equal(index.project, 'Invoice project'); assert.equal(index.repositories[0].context.topics.length, 2);
    assert.doesNotMatch(JSON.stringify(index), /createInvoice|database\.transaction/);
    const task = f.runtime.create(f.project); f.runtime.send(task.id, 'Add a related business operation', randomUUID());
    assert.deepEqual(f.runtime.list(f.project).map(item => item.id), [task.id]);
    await until(() => f.runtime.snapshot(task.id).task.state === 'completed');
    assert.deepEqual(requested.topics.map(topic => topic.id), ['data']); assert.equal(requested.topics[0].facts[0].text, fact);
    assert.equal(requested.sources[0].path, sourcePath); assert.doesNotMatch(JSON.stringify(requested), /export function/);
    const reopened = new ProjectMemory(); assert.equal((await reopened.get(f.project, 'back', ['data'], f.context.signal)).topics[0].facts[0].text, fact);
    const observedMap = observedSources(f.store, research.id, 'back'); assert.equal(observedMap.size, 1);
});

test('stored system jobs stay separate from ordinary chats after recovery without deleting their history', async t => {
    const f = await fixture(t);
    const chat = f.runtime.create(f.project);
    const system = f.runtime.create(f.project);
    system.kind = 'repository-analysis'; system.repository = 'back'; system.state = 'failed';
    f.store.putTask(system);
    f.store.event(system.id, undefined, 'research.test-history');
    const recovered = new TaskRuntime(f.store, new ModelProviderRegistry([scriptedProvider({ id: 'fake', respond: async () => ({ text: '', calls: [] }) })]), f.tools, new DefaultPolicy(), new OutputSizeLimit(), f.memory);
    assert.deepEqual(recovered.list(f.project).map(task => task.id), [chat.id]);
    assert.equal(new RepositoryResearch(recovered,f.store,f.models).jobs(f.project)[0].id, system.id);
    assert.ok(recovered.snapshot(system.id).events.some(event => event.type === 'research.test-history'));
    system.state = 'cancelled'; f.store.putTask(system);
    assert.deepEqual(recovered.list(f.project).map(task => task.id), [chat.id]);
    recovered.shutdown();
});

test('memory publication rejects invented evidence, copied code, oversized prose and broad topic requests', async t => {
    const f = await fixture(t); const evidence = await observed(f); const valid = publication();
    const invented = structuredClone(valid); invented.topics[0].facts[0].evidence = ['repositories/back/not-read.ts'];
    assert.throws(() => f.memory.validate(invented, evidence), /successfully read/);
    const copied = structuredClone(valid); copied.topics[0].facts[0].text = code.trim(); assert.throws(() => f.memory.validate(copied, evidence), /copy source/);
    const fenced = structuredClone(valid); fenced.topics[0].facts[0].text = '```ts\ncode\n```'; assert.throws(() => f.memory.validate(fenced, evidence), /without code/);
    const long = structuredClone(valid); long.summary = 'x'.repeat(351); assert.throws(() => f.memory.validate(long, evidence), /350/);
    await f.memory.publish(f.project, valid, evidence, f.context.signal);
    await assert.rejects(() => f.memory.get(f.project, 'back', ['architecture', 'data', 'patterns'], f.context.signal), /one or two/);
    await assert.rejects(() => f.memory.get(f.project, 'back', ['../../main.ts'], f.context.signal), /topic IDs/);
    await assert.rejects(() => f.memory.get(f.project, 'unknown', ['data'], f.context.signal), /not connected/);
});

test('source changes mark context stale and prevent publishing a map based on old reads', async t => {
    const f = await fixture(t); const evidence = await observed(f); await f.memory.publish(f.project, publication(), evidence, f.context.signal);
    assert.equal((await f.memory.index(f.project, f.context.signal)).repositories[0].context.freshness, 'current');
    await fs.writeFile(path.join(f.repo, 'main.ts'), code + '// changed after research\n');
    const selected = await f.memory.get(f.project, 'back', ['data'], f.context.signal); assert.equal(selected.freshness, 'changed');
    await assert.rejects(() => f.memory.publish(f.project, publication(), evidence, f.context.signal), /changed during analysis/);
    assert.equal((await f.memory.index(f.project, f.context.signal)).repositories[0].context.topics.length, 2, 'previous published map remains available');
});

test('context writes stay within the project and cancelled publication preserves the previous generation', async t => {
    const f = await fixture(t); const evidence = await observed(f); const first = await f.memory.publish(f.project, publication(), evidence, f.context.signal);
    const controller = new AbortController(); controller.abort();
    await assert.rejects(() => f.memory.publish(f.project, publication(), evidence, controller.signal));
    assert.equal((await f.memory.index(f.project, f.context.signal)).repositories[0].context.generation, first.generation);
    const other = path.join(f.root, 'other-project'); await fs.mkdir(path.join(other, 'repositories'), { recursive: true }); await fs.symlink(f.root, path.join(other, 'context')); await fs.symlink(f.repo, path.join(other, 'repositories', 'back'));
    await fs.writeFile(path.join(other, 'project.theia-workspace'), JSON.stringify({ governedRepositories: [{ id: 'back', path: f.repo }] }));
    await assert.rejects(() => f.memory.publish(other, publication(), evidence, f.context.signal), /real project directories/);
});

test('ordinary tasks cannot publish memory and research without publication cannot report completion', async t => {
    const f = await fixture(t);
    const publish = f.tools.get('context_publish'); assert.equal(publish.available(f.context), false);
    await assert.rejects(() => publish.prepare(publication(), f.context), /dedicated research/);
    const research = await f.research.start(f.project, 'back');
    await until(() => f.runtime.snapshot(research.id).task.state === 'failed');
    assert.match(f.runtime.snapshot(research.id).runs.at(-1).error, /without saving/);
    assert.equal((await f.memory.index(f.project, f.context.signal)).repositories[0].context, undefined);
});

test('refresh merges durable facts, preserves unrelated topics, deduplicates and retains only the final snapshot', async t => {
    const f = await fixture(t); const evidence = await observed(f); const first = await f.memory.publish(f.project, publication(), evidence, f.context.signal);
    const next = publication(); next.topics = [next.topics[1]]; next.topics[0].facts.push({ text: 'The exported invoice entry point accepts its input as an argument.', evidence: [sourcePath] });
    const second = await f.memory.publish(f.project, next, evidence, f.context.signal);
    assert.notEqual(second.generation, first.generation);
    const saved = await f.memory.get(f.project, 'back', ['architecture', 'data'], f.context.signal);
    assert.equal(saved.topics.length, 2); assert.equal(saved.topics.find(topic => topic.id === 'data').facts.length, 2);
    const repeated = await f.memory.publish(f.project, next, evidence, f.context.signal); assert.equal(repeated.generation, second.generation); assert.equal(repeated.changed, false);
    const folder = path.join(f.project, 'context/memory/repositories/back'); const files = await fs.readdir(folder);
    assert.deepEqual(files.sort(), [second.generation + '.json']);
});

test('curated memory updates require the read generation, explicitly retire obsolete facts and reject task noise', async t => {
    const f = await fixture(t); const evidence = await observed(f); const first = await f.memory.publish(f.project, publication(), evidence, f.context.signal);
    const update = publication(); update.topics = [update.topics[1]]; const oldText = update.topics[0].facts[0].text; update.topics[0].facts = [{ text: 'Business persistence runs inside the invoice transaction boundary.', evidence: [sourcePath] }];
    await assert.rejects(() => f.memory.publish(f.project, update, evidence, f.context.signal, { expectedGeneration: 'stale', retire: [] }), /Memory changed/);
    await f.memory.publish(f.project, update, evidence, f.context.signal, { expectedGeneration: first.generation, retire: [{ topic: 'data', kind: 'fact', key: oldText }] });
    const saved = await f.memory.get(f.project, 'back', ['architecture', 'data'], f.context.signal);
    assert.equal(saved.topics[1].facts.length, 1); assert.equal(saved.topics[1].facts[0].text, update.topics[0].facts[0].text); assert.equal(saved.topics[0].id, 'architecture');
    const noise = publication(); noise.topics[0].facts[0].text = 'We ran the tests and observed no failures during this task.';
    assert.throws(() => f.memory.validate(noise, evidence), /belong in ChangeSets/);
});

test('a normal task reads current memory and source, proposes a reviewed update, then publishes only after approval', async t => {
    let f; let turn = 0; let generation;
    const update = publication(); update.topics = [update.topics[1]]; update.topics[0].facts = [{ text: 'The invoice operation is exported as createInvoice.', evidence: [sourcePath] }];
    f = await fixture(t, async () => {
        if (++turn === 1) return call('context_get', { repository: 'back', topics: ['data'] });
        if (turn === 2) return call('files_read', { paths: [sourcePath] });
        if (turn === 3) return call('context_update', { ...update, expectedGeneration: generation, retire: [], reason: 'The exported operation is a durable entry point for future invoice changes.' });
        return { text: 'The approved durable memory update is saved.', calls: [] };
    });
    f.tools.get('context_update').access.categories.find(category=>category.id==='project-context-update').defaultDecision='ask';
    generation = (await f.memory.publish(f.project, publication(), await observed(f), f.context.signal)).generation;
    const task = f.runtime.create(f.project); f.runtime.send(task.id, 'Update the architecture entry point context', randomUUID());
    await until(() => f.store.task(task.id).state === 'awaiting_approval');
    assert.equal((await f.memory.index(f.project, f.context.signal)).repositories[0].context.generation, generation);
    const action = f.runtime.snapshot(task.id).actions.find(action => action.tool === 'context_update');
    await until(() => { try { f.runtime.decide(action.id, true); return true; } catch { return false; } });
    await until(() => f.store.task(task.id).state === 'completed');
    const saved = await f.memory.get(f.project, 'back', ['data'], f.context.signal);
    assert.equal(saved.topics[0].facts.length, 2); assert.notEqual(saved.generation, generation);
});

test('an explicitly requested refresh saves the final map automatically, preserving unrelated knowledge without a second content approval', async t => {
    let generation; let turn = 0;
    const f = await fixture(t, async () => {
        if (++turn === 1) return call('context_get', { repository: 'back', topics: ['architecture','data'] });
        if (turn === 2) return call('files_read', { paths: [sourcePath] });
        if (turn === 3) return planCall();
        const value = publication();
        if (turn === 4) return stageCall(value);
        return finishCall(generation);
    });
    generation = (await f.memory.publish(f.project, publication(), await observed(f), f.context.signal)).generation;
    const job = await f.research.start(f.project, 'back');
    assert.deepEqual(f.runtime.list(f.project), []);
    await until(() => f.store.task(job.id).state === 'completed');
    assert.equal(f.runtime.snapshot(job.id).approvals.length, 0);
    assert.equal(f.runtime.snapshot(job.id).interactions.length, 0);
    assert.equal((await f.memory.get(f.project, 'back', ['architecture', 'data'], f.context.signal)).topics.length, 2);
});

async function connectFixtureRepository(f, id) {
    const repo = await fs.mkdtemp(path.join(f.root, 'checkout-'));
    execFileSync('git', ['init', '-q', repo]);
    await fs.writeFile(path.join(repo, 'main.ts'), code);
    await fs.writeFile(path.join(repo, 'README.md'), 'Synthetic invoice backend.');
    const link = path.join(f.project, 'repositories', id);
    await fs.unlink(link).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await fs.symlink(repo, link, 'dir');
    const file = path.join(f.project, 'project.theia-workspace');
    const workspace = JSON.parse(await fs.readFile(file, 'utf8'));
    await fs.writeFile(file, JSON.stringify({ ...workspace, governedRepositoryRevision: randomUUID(), governedRepositories: [...workspace.governedRepositories.filter(entry => entry.id !== id), { id, path: repo }] }));
    return repo;
}

test('adding and removing unrelated repositories preserves saved context and an in-flight publication', async t => {
    const f = await fixture(t);
    const evidence = await observed(f);
    const revision = (await repositoryIdentity('back', f.context)).revision;
    const first = await f.memory.publish(f.project, publication(), evidence, f.context.signal);
    await connectFixtureRepository(f, 'other');
    const index = await f.memory.index(f.project, f.context.signal);
    assert.equal(index.repositories.find(repo => repo.id === 'back').context.generation, first.generation);
    assert.equal(index.repositories.find(repo => repo.id === 'other').context, undefined);
    assert.equal((await f.memory.get(f.project, 'back', ['architecture'], f.context.signal)).topics.length, 1);
    assert.equal((await repositoryIdentity('back', f.context)).revision, revision);
    const saved = await f.memory.publish(f.project, publication(), evidence, f.context.signal, undefined, { revision });
    assert.equal(saved.generation, first.generation);
    const file = path.join(f.project, 'project.theia-workspace');
    const workspace = JSON.parse(await fs.readFile(file, 'utf8'));
    await fs.writeFile(file, JSON.stringify({ ...workspace, governedRepositoryRevision: randomUUID(), governedRepositories: workspace.governedRepositories.filter(repo => repo.id !== 'other') }));
    await fs.unlink(path.join(f.project, 'repositories', 'other'));
    assert.equal((await f.memory.index(f.project, f.context.signal)).repositories[0].context.generation, first.generation);
});

test('replacing the analyzed checkout invalidates only its context and rejects its old publication', async t => {
    const f = await fixture(t);
    const revision = (await repositoryIdentity('back', f.context)).revision;
    const first = await f.memory.publish(f.project, publication(), await observed(f), f.context.signal);
    await connectFixtureRepository(f, 'back');
    assert.equal((await f.memory.index(f.project, f.context.signal)).repositories[0].context, undefined);
    const evidence = await observed(f);
    await assert.rejects(() => f.memory.publish(f.project, publication(), evidence, f.context.signal, undefined, { revision }), /repository checkout changed/);
    const current = (await repositoryIdentity('back', f.context)).revision;
    assert.notEqual(current, revision);
    const fresh = await f.memory.publish(f.project, publication(), evidence, f.context.signal, undefined, { revision: current });
    assert.notEqual(fresh.generation, first.generation);
});

test('repository-relative publication evidence resolves to read files without weakening repository boundaries', async t => {
    const f = await fixture(t); const evidence = await observed(f); const relative = publication();
    for (const topic of relative.topics) { for (const fact of topic.facts) fact.evidence = ['main.ts']; for (const example of topic.examples) example.path = 'main.ts'; }
    assert.deepEqual(f.memory.validate(relative, evidence), f.memory.validate(publication(), evidence));
    for (const invalid of ['../main.ts', '/main.ts', 'repositories/another/main.ts', 'C:\\main.ts', 'missing.ts']) {
        const candidate = publication(); candidate.topics[0].facts[0].evidence = [invalid];
        assert.throws(() => f.memory.validate(candidate, evidence), /relative|another repository|successfully read/);
    }
});

test('stalled research pauses with a clear progress reason and explicitly resumes the same task without repeating successful reads', async t => {
    let turns = 0;
    const f = await fixture(t, async (_messages, _definitions, instructions) => {
        turns++;
        assert.match(instructions, /no fixed model-turn limit/);
        if (turns === 1) return call('files_read', { paths: [sourcePath] });
        if (turns >= 2 && turns <= 4) return planCall();
        const proposal = publication();
        for (const topic of proposal.topics) { for (const fact of topic.facts) fact.evidence = ['main.ts']; for (const example of topic.examples) example.path = 'main.ts'; }
        if (turns === 5) return stageCall(proposal);
        return finishCall();
    }, new ProgressRunPolicy(2));
    const job = await f.research.start(f.project, 'back');
    await until(() => f.store.task(job.id).state === 'interrupted');
    const first = f.store.runs(job.id)[0];
    assert.equal(turns, 4); assert.equal(first.steps, 4); assert.match(first.error, /2 consecutive model turns without new progress/); assert.doesNotMatch(first.error, /internal error/);
    assert.ok(f.store.events(job.id).some(event => event.type === 'run.progress_stalled'));
    const continued = await f.research.start(f.project, 'back'); assert.equal(continued.id, job.id);
    await until(() => f.store.task(job.id).state === 'completed');
    assert.equal(turns, 6); assert.equal(f.store.runs(job.id).length, 2);
    assert.equal(f.store.runs(job.id).flatMap(run => f.store.actions(run.id)).filter(action => action.tool === 'files_read').length, 1);
    assert.equal((await f.memory.get(f.project, 'back', ['architecture'], f.context.signal)).topics[0].facts[0].evidence[0], sourcePath);
});

test('research continuation never reuses a different provider or a changed repository registration', async t => {
    const f = await fixture(t, async () => call('repositories_list', {}), new ProgressRunPolicy(1));
    const original = await f.research.start(f.project, 'back'); await until(() => f.store.task(original.id).state === 'interrupted');
    f.models.register(scriptedProvider({ id: 'alternate', respond: async () => ({ text: 'Not completed.', calls: [] }) })); f.models.selectProject(f.project, 'alternate');
    const other = await f.research.start(f.project, 'back'); assert.notEqual(other.id, original.id); assert.equal(other.providerId, 'alternate');
    await until(() => f.store.task(other.id).state === 'failed');
    f.models.selectProject(f.project, 'fake');
    await connectFixtureRepository(f, 'back');
    const changed = await f.research.start(f.project, 'back'); assert.notEqual(changed.id, original.id);
    assert.equal(f.store.task(original.id).state, 'interrupted');
});

test('autonomous analysis passes 24 turns and publishes without manual continuation while observations advance', async t => {
    let turns = 0;
    const f = await fixture(t, async (_messages, _definitions, instructions) => {
        turns++; assert.match(instructions, /no fixed model-turn limit/);
        if (turns === 1) return call('files_read', { paths: [sourcePath] });
        if (turns <= 30) return call('progress_probe', { page: turns });
        if (turns === 31) return planCall();
        if (turns === 32) return stageCall();
        return finishCall();
    });
    f.tools.register({ definition: { name: 'progress_probe', description: 'Read the next synthetic observation.', parameters: { type: 'object', properties: { page: { type: 'integer' } }, required: ['page'], additionalProperties: false } }, access: { categories: [{ id: 'read', label: 'Read', defaultDecision: 'allow' }], classify: () => 'read' }, prepare: async () => ({}), execute: async args => JSON.stringify({ observation: args.page }) });
    const job = await f.research.start(f.project, 'back'); await until(() => f.store.task(job.id).state === 'completed');
    assert.equal(turns, 33); assert.equal(f.store.runs(job.id).length, 1);
    assert.ok(!f.store.events(job.id).some(event => event.type === 'run.progress_stalled'));
    assert.ok((await f.memory.index(f.project, f.context.signal)).repositories[0].context);
});

test('repeated identical research outputs stop a stalled loop with a specific explanation', async t => {
    let turns = 0; const f = await fixture(t, async () => { turns++; return call('repositories_list', {}); });
    const job = await f.research.start(f.project, 'back'); await until(() => f.store.task(job.id).state === 'interrupted');
    assert.equal(turns, 9); const run = f.store.runs(job.id)[0];
    assert.match(run.error, /8 consecutive model turns without new progress/);
    assert.doesNotMatch(run.error, /internal error/);
    assert.equal((await f.memory.index(f.project, f.context.signal)).repositories[0].context, undefined);
});

test('large research stages forty service cards and source files, publishes atomically, and retrieves only selected detail', async t => {
    let turn = 0; const count = 40;
    const areas = Array.from({ length: count }, (_, n) => ({ id: `services/service-${n}`, title: `Service ${n}`, kind: 'service', paths: [`service-${n}.ts`] }));
    const cards = areas.map((area, n) => ({ id: `${area.id}/architecture`, areas: [area.id], title: area.title, summary: `Service ${n} owns its request handler.`, whenToUse: `When extending service ${n}.`, facts: [{ text: `Service ${n} has a dedicated source entry point.`, evidence: [`service-${n}.ts`] }], examples: [], unknowns: [] }));
    const f = await fixture(t, async messages => {
        turn++;
        if (turn <= 2) return call('context_plan', { repository: 'back', mode: turn === 1 ? 'replace' : 'merge', areas: areas.slice((turn - 1) * 32, turn * 32) });
        if (turn <= 4) return call('files_read', { paths: areas.slice((turn - 3) * 20, (turn - 2) * 20).map(area => 'repositories/back/' + area.paths[0]) });
        if (turn <= 9) return call('context_stage', { repository: 'back', topics: cards.slice((turn - 5) * 8, (turn - 4) * 8) });
        assert.equal((await f.memory.index(f.project, f.context.signal)).repositories[0].context, undefined, 'drafts never enter architectural memory');
        if (turn === 10) return call('context_progress', { repository: 'back', offset: 0 });
        const progress = JSON.parse(messages.filter(message => message.role === 'tool').at(-1).text);
        assert.equal(progress.covered, 40); assert.equal(progress.pending, 0); assert.equal(progress.areas.length, 20); assert.equal(progress.nextOffset, 20);
        return finishCall();
    });
    for (let n = 0; n < count; n++) await fs.writeFile(path.join(f.repo, `service-${n}.ts`), `export const service${n} = ${n};\n`);
    const job = await f.research.start(f.project, 'back'); await until(() => ['completed', 'failed', 'interrupted'].includes(f.store.task(job.id).state));
    assert.equal(f.store.task(job.id).state, 'completed', JSON.stringify(f.runtime.snapshot(job.id).actions.map(action => action.error)));
    const index = await f.memory.index(f.project, f.context.signal); assert.equal(index.repositories[0].context.topics.length, 40); assert.equal(index.repositories[0].context.coverage.covered, 40);
    const selected = await f.memory.get(f.project, 'back', [cards[39].id], f.context.signal); assert.equal(selected.topics.length, 1); assert.equal(selected.sources.length, 1);
    const overview = await f.memory.overview(f.project, f.context.signal); assert.ok(overview.length < 5500); assert.ok(!overview.includes(cards[39].id));
    const executor = f.tools.get('context_index');
    const invoke = async args => JSON.parse(await executor.execute(args, await executor.prepare(args, f.context), f.context));
    const page = await invoke({ repository: 'back', offset: 0 }); assert.equal(page.topics.length, 10); assert.equal(page.nextOffset, 10); assert.equal(page.topicCount, 40); assert.ok(!JSON.stringify(page).includes('dedicated source entry'));
    const found = await invoke({ repository: 'back', offset: 0, query: 'service 39' }); assert.equal(found.topics.length, 1); assert.equal(found.topics[0].id, cards[39].id);
    const draftReader = f.tools.get('context_get'); const draftArgs = { repository: 'back', topics: [cards[39].id], source: 'draft' };
    const researchContext = { ...f.context, purpose: 'repository-analysis', taskId: job.id, repository: 'back' };
    const draftCard = JSON.parse(await draftReader.execute(draftArgs, await draftReader.prepare(draftArgs, researchContext), researchContext)); assert.equal(draftCard.topics.length, 1); assert.equal(draftCard.draft, true);
    await assert.rejects(draftReader.execute(draftArgs, {}, { ...researchContext, purpose: 'chat' }), /only/);
    const final = f.runtime.snapshot(job.id).actions.find(action => action.tool === 'context_publish'); assert.ok(JSON.stringify(final.args).length < 1000); assert.equal(final.args.topics, undefined);
    const second = new SqliteStore(path.join(f.root, 'runtime', 'tasks.sqlite'));
    try { const draft = require('../lib/node/harness/modules/research-draft').researchDraft(second, job.id, 'back'); assert.equal(draft.topics.length, 40); assert.equal(draft.areas.length, 40); } finally { second.close(); }
});

test('final publication rejects uncovered inventory areas and proceeds only after missing evidence is staged', async t => {
    let turn = 0;
    const f = await fixture(t, async messages => {
        turn++;
        if (turn === 1) return call('files_read', { paths: [sourcePath] });
        if (turn === 2) return call('context_plan', { repository: 'back', mode: 'replace', areas: [{ id: 'modules/invoices', title: 'Invoice operations', kind: 'module', paths: ['main.ts'] }, { id: 'operations/documentation', title: 'Documentation', kind: 'cross-cutting', paths: ['README.md'] }] });
        if (turn === 3) return stageCall();
        if (turn === 4 || turn === 8) return finishCall();
        if (turn === 5) { assert.match(messages.filter(message => message.role === 'tool').at(-1).text, /incomplete.*operations\/documentation/); return call('context_progress', { repository: 'back', offset: 0 }); }
        if (turn === 6) { const state = JSON.parse(messages.filter(message => message.role === 'tool').at(-1).text); assert.equal(state.pending, 1); assert.equal((await f.memory.index(f.project, f.context.signal)).repositories[0].context, undefined); return call('files_read', { paths: ['repositories/back/README.md'] }); }
        return call('context_stage', { repository: 'back', topics: [{ id: 'operations/documentation', areas: ['operations/documentation'], title: 'Documentation', summary: 'Repository introduction.', whenToUse: 'When locating the repository introduction.', facts: [{ text: 'The repository includes an introductory README.', evidence: ['README.md'] }], examples: [], unknowns: [] }] });
    });
    const job = await f.research.start(f.project, 'back'); await until(() => ['completed', 'interrupted'].includes(f.store.task(job.id).state)); assert.equal(f.store.task(job.id).state, 'completed');
    const attempts = f.runtime.snapshot(job.id).actions.filter(action => action.tool === 'context_publish'); assert.equal(attempts.length, 2); assert.equal(attempts[0].state, 'failed'); assert.equal(attempts[1].state, 'succeeded');
    assert.equal((await f.memory.index(f.project, f.context.signal)).repositories[0].context.coverage.pending, 0);
});

test('draft methods are task-scoped, path-safe, and distinguish unverified areas from actual coverage', async t => {
    const f = await fixture(t); const task = f.runtime.create(f.project); const context = { ...f.context, taskId: task.id, purpose: 'chat', repository: 'back' };
    await assert.rejects(f.tools.get('context_plan').prepare({ repository: 'back', mode: 'replace', areas: [{ id: 'module', title: 'Module', kind: 'module', paths: ['main.ts'] }] }, context), /only/);
    const { validateResearchAreas, contextCoverage } = require('../lib/node/harness/modules/research-draft');
    for (const root of ['../external', '/outside', 'repositories/another/file']) assert.throws(() => validateResearchAreas('back', [{ id: 'module', title: 'Module', kind: 'module', paths: [root] }]), /relative|another repository/);
    const areas = validateResearchAreas('back', [{ id: 'external', title: 'External behavior', kind: 'cross-cutting', paths: ['unverified.ts'] }]);
    const card = { ...publication().topics[0], id: 'capabilities/external', areas: ['external'], facts: [], examples: [], unknowns: ['The implementation has not been established.'] };
    const coverage = contextCoverage(areas, [card]); assert.equal(coverage.covered, 0); assert.equal(coverage.unverified, 1); assert.equal(coverage.pending, 0);
    const functional = contextCoverage(areas.map(area => ({ ...area, kind: 'module' })), [card]); assert.equal(functional.pending, 1); assert.equal(functional.covered, 0);
});

test('a detailed stored map beyond the former file-size limit reopens and serves an individual bounded card', async t => {
    const f = await fixture(t); const value = publication();
    value.topics = Array.from({ length: 128 }, (_, n) => ({ ...publication().topics[0], id: `modules/component-${n}`, title: `Component ${n}`, facts: Array.from({ length: 6 }, (_, fact) => ({ text: `Component ${n} responsibility ${fact}: ` + 'The application boundary owns orchestration and delegates storage through interfaces. '.repeat(2), evidence: [sourcePath] })) }));
    const result = await f.memory.publish(f.project, value, await observed(f), f.context.signal);
    const file = path.join(f.project, 'context', 'memory', 'repositories', 'back', result.generation + '.json'); assert.ok((await fs.stat(file)).size > 100000);
    const reopened = new ProjectMemory(); const card = await reopened.get(f.project, 'back', ['modules/component-127'], f.context.signal); assert.equal(card.topics.length, 1); assert.equal(card.topics[0].facts.length, 6);
    assert.equal((await reopened.index(f.project, f.context.signal)).repositories[0].context.topics.length, 128);
});

test('resync revalidates saved topics before new cards and explicitly retires obsolete knowledge in the final snapshot',async t=>{
 let f,generation,turn=0,rejected;
 f=await fixture(t,async messages=>{turn++;
  if(turn===1)return planCall();
  if(turn===2)return call('files_read',{paths:[sourcePath]});
  const old=publication().topics[0];old.areas=['modules/invoices'];const added={...old,id:'services/invoices',title:'Invoice service'};
  if(turn===3)return call('context_stage',{repository:'back',topics:[added]});
  if(turn===4){rejected=messages.filter(m=>m.role==='tool').at(-1).text;return call('context_get',{repository:'back',topics:['architecture','data']});}
  if(turn===5)return call('context_stage',{repository:'back',topics:[old],retiredTopics:[{id:'data',reason:'The previous storage topic is superseded by the revalidated architecture and service map.'}]});
  if(turn===6)return call('context_stage',{repository:'back',topics:[added]});
  assert.equal((await f.memory.index(f.project,f.context.signal)).repositories[0].context.generation,generation,'draft audit decisions must not change shared memory');
  return finishCall(generation);
 });
 generation=(await f.memory.publish(f.project,publication(),await observed(f),f.context.signal)).generation;
 const job=await f.research.start(f.project,'back');await until(()=>f.store.task(job.id).state==='completed');
 assert.match(rejected,/First revalidate saved topics/);const index=await f.memory.index(f.project,f.context.signal);assert.deepEqual(index.repositories[0].context.topics.map(t=>t.id).sort(),['architecture','services/invoices']);assert.notEqual(index.repositories[0].context.generation,generation);
});

test('project analysis starts only new repositories and cancels research only for a replaced checkout', async t => {
    const f = await fixture(t);
    await f.memory.publish(f.project, publication(), await observed(f), f.context.signal);
    const old = f.runtime.create(f.project);
    Object.assign(old, { kind: 'repository-analysis', repository: 'back', repositoryRevision: (await repositoryIdentity('back', f.context)).revision, state: 'waiting_input' });
    f.store.putTask(old);
    await connectFixtureRepository(f, 'other');
    assert.equal((await f.research.start(f.project, 'back')).id, old.id);
    const {TaskServiceImpl} = require('../lib/node/harness/task-service-impl');
    const service = Object.create(TaskServiceImpl.prototype);
    const started = [], cancelled = [];
    Object.assign(service, { memory: f.memory, store: f.store, research: f.research,
        project: async () => f.project, engine: () => ({ cancel: id => cancelled.push(id) }),
        analyzeRepository: async (_project, id) => { started.push(id); }
    });
    await service.analyzeProject(f.project);
    assert.deepEqual(started, ['other']);
    assert.deepEqual(cancelled, []);
    const other = f.runtime.create(f.project);
    Object.assign(other, { kind: 'repository-analysis', repository: 'other', repositoryRevision: (await repositoryIdentity('other', f.context)).revision, state: 'awaiting_approval' });
    f.store.putTask(other);
    await connectFixtureRepository(f, 'back');
    started.length = 0;
    await service.analyzeProject(f.project);
    assert.deepEqual(started, ['back']);
    assert.deepEqual(cancelled, [old.id]);
});

test('context updates default to Allow and retain topic/source and generation validation',async t=>{
 let generation,turn=0;const update=publication();update.topics=[update.topics[1]];update.topics[0].facts=[{text:'The invoice operation is exported as createInvoice.',evidence:[sourcePath]}];
 const f=await fixture(t,async()=>{if(++turn===1)return call('context_get',{repository:'back',topics:['data']});if(turn===2)return call('files_read',{paths:[sourcePath]});if(turn===3)return call('context_update',{...update,expectedGeneration:generation,retire:[],reason:'The exported operation is a durable entry point for future invoice changes.'});return{text:'Durable update saved under the Allow policy.',calls:[]};});
 const tool=f.tools.get('context_update');assert.equal(tool.access.categories.find(category=>category.id==='project-context-update').defaultDecision,'allow');assert.notEqual(tool.requiresApproval,true);
 generation=(await f.memory.publish(f.project,publication(),await observed(f),f.context.signal)).generation;
 const task=f.runtime.create(f.project);f.runtime.send(task.id,'Update architecture context',randomUUID());await until(()=>['completed','failed','awaiting_approval'].includes(f.store.task(task.id).state));assert.equal(f.store.task(task.id).state,'completed');const action=f.runtime.snapshot(task.id).actions.find(action=>action.tool==='context_update');assert.equal(action.state,'succeeded',action.error);assert.equal(f.runtime.snapshot(task.id).approvals.length,0);
 const saved=await f.memory.get(f.project,'back',['data'],f.context.signal);assert.equal(saved.topics[0].facts.length,2);
 const context={...f.context,taskId:task.id};await assert.rejects(()=>tool.prepare({...update,expectedGeneration:crypto.randomUUID(),retire:[],reason:'Preserve only code-backed facts with the exact current topic generation.'},context),/Read each existing affected topic/);
 const unobserved=publication();unobserved.topics=[{...unobserved.topics[1],id:'missing-source',facts:[{text:fact,evidence:['repositories/back/missing.ts']}],examples:[]}];await assert.rejects(()=>tool.prepare({...unobserved,expectedGeneration:saved.generation,retire:[],reason:'Record a durable source-backed architecture update for future tasks.'},context),/read|evidence|source/i);
});
