const {registerCleanup}=require('./test-cleanup.cjs');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { DevelopmentWorkflow } = require('../lib/node/harness/workflows/default-workflow');
const { CodeReviewWorkflow } = require('../lib/node/harness/workflows/code-review-workflow');
const { ContextBuilder } = require('../lib/node/harness/core/context');
const {developmentInstructions}=require('../lib/node/harness/modules/development-guidance');
const { ToolRegistry } = require('../lib/node/harness/core/contracts');
const { WorkflowToolScope } = require('../lib/node/harness/core/workflow-tool-scope');
const {BuiltinFamilies}=require('../lib/node/harness/modules/builtin-families');
const { ProjectTools } = require('../lib/node/harness/project-tool-service');
const { ToolPolicies } = require('../lib/node/harness/storage/tool-policies');
const { registerMemoryTools } = require('../lib/node/harness/modules/memory-tools');

test('all template steps expose searchable published context through effective grouped schemas; policies and custom selections remain authoritative', async t => {
    assert.ok(!DevelopmentWorkflow.steps.some(step => step.id === 'memory'), 'memory maintenance belongs to the kernel, not an editable template step');
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gide-workflow-context-')));
    await fs.writeFile(path.join(root, 'project.theia-workspace'), '{}');
    const registry = new ToolRegistry();
    const tools = new ProjectTools(registry, new ToolPolicies(registry), path.join(root, 'executions.sqlite'));
    registerCleanup(t,async () => { await tools.onStop(); tools.close(); await fs.rm(root, { recursive: true, force: true }); });
    registry.registerModule({ id: 'builtin.context', version: '1.0.0', register: r => registerMemoryTools(r, {
        memory: {}, store: {}, index: async () => ({ repositories: [] }), analyze: async () => { throw new Error('Not used'); }
    }) });
    registry.registerFamily(BuiltinFamilies.find(f => f.id === 'context'));
    await tools.list(root); await registry.refreshProject(root);
    const scope = new WorkflowToolScope(registry);
    const context = { projectPath: root, taskId: 'fixture-task', purpose: 'chat', signal: new AbortController().signal };
    for (const workflow of [DevelopmentWorkflow, CodeReviewWorkflow]) for (const step of workflow.steps) {
        const task = { workflow: { phase: 'active', index: 0, steps: [step] } };
        const entry = scope.entries(task, context).find(e => e.executor.definition.name === 'context');
        assert.ok(entry, `${workflow.id}/${step.id}: Context missing`);
        assert.deepEqual(Object.keys(entry.executor.methods).sort(), ['get', 'index']);
        const branches = entry.executor.definition.parameters.properties.call.anyOf;
        const index = branches.find(b => b.properties.method.enum[0] === 'index');
        assert.ok(index.properties.arguments.properties.query);
        const get = branches.find(b => b.properties.method.enum[0] === 'get');
        assert.equal(get.properties.arguments.properties.topics.maxItems, 2);
    }
    const saved = await tools.get(root, 'builtin.context');
    await tools.save(root, { ...saved.tool, policy: { ...saved.tool.policy, 'get--project-context': 'deny' } }, saved.revision);
    const task = { workflow: { phase: 'active', index: 0, steps: [DevelopmentWorkflow.steps[0]] } };
    assert.throws(() => scope.assert('context', task, context, 'get'), /not enabled/);
    scope.assert('context', task, context, 'index');
    task.workflow.steps = [{ ...DevelopmentWorkflow.steps[0], tools: [] }];
    assert.equal(scope.entries(task, context).length, 0);
});

test('model instructions require relevant context discovery and card loading, with bounded reuse and missing-context fallback', async () => {
    const instructions = await new ContextBuilder({ overview: async () => 'Compact saved architecture overview.' },undefined,developmentInstructions).instructions('/project', new AbortController().signal);
    assert.match(instructions, /Before planning, editing, verifying or reviewing repository code/);
    assert.match(instructions, /context\.index with repository and query/);
    assert.match(instructions, /context\.get \(one or two topics per call\)/);
    assert.match(instructions, /Index metadata alone is not a substitute/);
    assert.match(instructions, /Reuse already loaded relevant cards/);
    assert.match(instructions, /no relevant topics.*research current source/);
    assert.match(instructions, /workflow\.request_tools/);
    assert.match(instructions, /Compact saved architecture overview/);
});
