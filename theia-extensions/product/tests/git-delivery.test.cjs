const {registerCleanup}=require('./test-cleanup.cjs');
const { ModelProviderRegistry } = require('../lib/node/harness/core/model-providers');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtemp, mkdir, realpath, rm, symlink, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { ToolRegistry } = require('../lib/node/harness/core/contracts');
const { hashText } = require('../lib/node/harness/modules/changesets');
const { registerGitDelivery } = require('../lib/node/harness/modules/git-delivery');
const gitTools = require('../lib/node/harness/modules/git-tools');

test('ordinary Git stages explicit additions and deletions; PR publishes only the exact reviewed commit', async t => {
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'governed-git-delivery-')));
    registerCleanup(t,() => rm(directory, { recursive: true, force: true }));
    const repo = join(directory, 'repo');
    const project = join(directory, 'project');
    await mkdir(repo);
    await mkdir(join(project, 'repositories'), { recursive: true });
    const git = (...args) => execFileSync('git', args, { cwd: repo, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' }, stdio: 'pipe' }).toString().trim();
    git('init', '-b', 'main');
    git('config', 'user.name', 'Fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    git('remote', 'add', 'origin', 'https://bitbucket.org/workspace/repo.git');
    await writeFile(join(repo, 'app.txt'), 'old\n');
    await writeFile(join(repo, 'removed.txt'), Buffer.from([0,1,2,255]));
    git('add', '.');
    git('commit', '-m', 'Initial');
    const branch = { branch: 'feature/test', base: 'main', head: git('rev-parse', 'HEAD') };
    git('switch', '-c', branch.branch);
    await symlink(repo, join(project, 'repositories', 'back'), 'dir');
    await writeFile(join(project, 'project.theia-workspace'), JSON.stringify({ governedRepositories: [{ id: 'back', path: repo }] }));

    const registry = new ToolRegistry();
    registerGitDelivery(registry, { store: { task: () => ({workflow:{state:{'repository-work':{back:branch}}}}) } });
    assert.throws(()=>registry.get('git_commit_changeset'));
    const context = { projectPath: project, signal: new AbortController().signal, taskId: 'task' };
    const command = new (require('../lib/node/harness/modules/git-command').GitCommand)();
    const run = async argv => { const args={repository:'back',arguments:argv}; return JSON.parse(await command.execute(args,await command.prepare(args,context),context)); };
    await writeFile(join(repo, 'app.txt'), 'new\n');
    await writeFile(join(repo, 'added.txt'), 'added\n');
    await rm(join(repo, 'removed.txt'));
    await writeFile(join(repo, 'unrelated.txt'), 'preserve me');
    const args={repository:'back',arguments:['add','--','app.txt','added.txt','removed.txt']};
    const reviewedAdd=await command.prepare(args,context);
    await writeFile(join(repo,'app.txt'),'external edit\n');
    await assert.rejects(()=>command.execute(args,reviewedAdd,context),/changed after review/);
    await writeFile(join(repo,'app.txt'),'new\n');
    const {sourceIdentity}=require('../lib/node/harness/modules/git-snapshot');const beforeCommit=await sourceIdentity('back',context,{includeRevision:false});
    assert.equal((await run(args.arguments)).exitCode,0);
    assert.equal((await run(['commit','-m','Apply the approved change'])).exitCode,0);
    const result={commit:git('rev-parse','HEAD')};
    assert.equal(await sourceIdentity('back',context,{includeRevision:false}),beforeCommit,'committing additions/deletions does not invalidate source-only review evidence');
    assert.equal(git('status','--porcelain'),'?? unrelated.txt');
    assert.deepEqual(git('diff-tree','--no-commit-id','--name-only','-r','HEAD').split('\n'),['added.txt','app.txt','removed.txt']);

    const publish = registry.get('git_pull_request');
    assert.equal(publish.requiresApproval, true);
    const request = { repository: 'back', title: 'Approved change', description: 'Verification passed.' };
    const {ToolMiddlewareRegistry,ToolMiddlewarePipeline}=require('../lib/node/harness/core/tool-middleware');
    const pipeline=new ToolMiddlewarePipeline(new ToolMiddlewareRegistry());
    const {prepared:reviewed,review:card}=await pipeline.prepare(publish,request,context);
    card.environment={id:'production',name:'Production',revision:'fixed',variables:['KUBECONFIG'],hasSecrets:false};
    assert.equal(reviewed.review.environment,undefined,'environment presentation never changes exact PR preparation');
    assert.equal(reviewed.review.destination, 'https://bitbucket.org/workspace/repo');
    assert.equal(reviewed.review.commit, result.commit);
    const pushes = [];
    const realGit = gitTools.git;
    t.mock.method(gitTools, 'git', async (root, argv, ...rest) => {
        if (!argv.includes('push')) return realGit(root, argv, ...rest);
        pushes.push(argv);
        return argv.includes('merge_request.create') ? 'remote: https://gitlab.com/team/subgroup/repo/-/merge_requests/42' : '';
    });
    assert.equal(pushes.length, 0);
    const published = JSON.parse(await publish.execute(request, reviewed, context));
    assert.equal(published.status, 'published');
    assert.equal(published.formUrl, 'https://bitbucket.org/workspace/repo/pull-requests/new?source=feature%2Ftest&dest=main');
    assert.deepEqual(pushes[0].slice(-2), ['https://bitbucket.org/workspace/repo.git', `${result.commit}:refs/heads/${branch.branch}`]);

    git('remote', 'set-url', 'origin', 'git@gitlab.com:team/subgroup/repo.git');
    await assert.rejects(() => publish.execute(request, reviewed, context), /destination changed/);
    const gitlab = JSON.parse(await publish.execute(request, await publish.prepare(request, context), context));
    assert.equal(gitlab.status, 'created');
    assert.equal(gitlab.url, 'https://gitlab.com/team/subgroup/repo/-/merge_requests/42');
    assert.ok(pushes[1].includes('merge_request.target=main'));

    git('remote', 'set-url', 'origin', 'git@github.com:team/repo.git');
    const github = registry.get('github_pull_request');
    const native = require('../lib/node/harness/modules/native-process');
    const executable = t.mock.method(native, 'nativeExecutable', async () => ({ path: '/fixture/gh' }));
    t.mock.method(native, 'runNative', async ({ arguments: argv, onStdout }) => {
        if (argv[0] === 'auth') return { state: 'passed' };
        if (argv[1] === 'list') { onStdout(Buffer.from('[]')); return { state: 'passed', output: '[]' }; }
        assert.equal(argv[1], 'create');
        assert.equal(argv[argv.indexOf('--head') + 1], branch.branch);
        onStdout(Buffer.from('https://github.com/team/repo/pull/42')); return { state: 'passed', output: 'https://github.com/team/repo/pull/42' };
    });
    const resultGh = JSON.parse(await github.execute(request, await github.prepare(request, context), context));
    assert.equal(resultGh.status, 'created');
    assert.equal(resultGh.url, 'https://github.com/team/repo/pull/42');
    executable.mock.mockImplementation(async () => { throw new Error('gh is missing'); });
    const fallback = JSON.parse(await github.execute(request, await github.prepare(request, context), context));
    assert.equal(fallback.status, 'published');
    assert.equal(fallback.url, undefined);
    assert.equal(fallback.diagnostics[0].code, 'cli_unavailable');
    assert.match(fallback.formUrl, /github\.com\/team\/repo\/compare\/main\.\.\.feature%2Ftest/);
    const injected = new ToolRegistry(); let consultations = 0;
    registerGitDelivery(injected, { store: { task: () => ({workflow:{state:{'repository-work':{back:branch}}}}) } }, [{provider:'github',ensure:async()=>{consultations++;return {status:'existing',url:'https://github.com/team/repo/pull/177',headVerified:true,observedHead:result.commit,diagnostics:[]};}}]);
    const adapter=injected.get('github_pull_request');
    const existing=JSON.parse(await adapter.execute(request,await adapter.prepare(request,context),context));
    assert.equal(consultations,1);assert.equal(existing.status,'existing');assert.equal(existing.linkKind,'pull-request');assert.equal(existing.url,'https://github.com/team/repo/pull/177');assert.equal(existing.commit,result.commit);assert.equal(existing.formUrl,undefined);assert.equal(adapter.requiresApproval,true);
    const handoff=adapter.results.handoff({args:request,result:JSON.stringify(existing),tool:'github'});
    assert.equal(handoff.url,existing.url);assert.equal(handoff.headVerified,true);
    assert.equal(git('rev-parse','HEAD'),result.commit);

});

test('a required approval still blocks execution under an Allow project policy', async t => {
    const { TaskRuntime } = require('../lib/node/harness/core/runtime');
    const { SqliteStore } = require('../lib/node/harness/storage/sqlite-store');
    const { OutputSizeLimit } = require('../lib/node/harness/modules/file-tools');
    const { scriptedProvider } = require('./scripted-provider.cjs');
    const registry = new ToolRegistry();
    let executions = 0;
    registry.register({
        definition: { name: 'publish_fixture', description: 'Publish test data', parameters: { type: 'object' } },
        requiresApproval: true,
        prepare: async () => ({ review: { kind: 'pull-request' } }),
        execute: async () => { executions++; return 'published'; }
    });
    const provider = scriptedProvider({ id: 'fixture', respond: async messages => messages.some(message => message.role === 'tool')
        ? { text: 'Done.', calls: [] }
        : { text: '', calls: [{ id: 'publish', tool: 'publish_fixture', args: {} }] } });
    const directory = await mkdtemp(join(tmpdir(), 'governed-pr-approval-'));
    const store = new SqliteStore(join(directory, 'tasks.sqlite'));
    const runtime = new TaskRuntime(store, new ModelProviderRegistry([provider]), registry, {
        evaluate: async () => ({ decision: 'allow', revision: 'fixture', category: 'publish' })
    }, new OutputSizeLimit());
    registerCleanup(t,async () => { runtime.shutdown(); store.close(); await rm(directory, { recursive: true, force: true }); });
    const task = runtime.create(tmpdir());
    runtime.send(task.id, 'Publish', 'send');
    for (let i = 0; i < 100 && store.task(task.id).state !== 'awaiting_approval'; i++) {
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    const request = runtime.snapshot(task.id).interactions.find(item => item.kind === 'action_approval');
    assert.ok(request);
    assert.equal(executions, 0);
    await runtime.respondInteraction(request.id, { approved: false });
    for (let i = 0; i < 100 && store.task(task.id).state === 'running'; i++) {
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(store.interaction(request.id).response.approved, false);
    assert.equal(executions, 0);
});
