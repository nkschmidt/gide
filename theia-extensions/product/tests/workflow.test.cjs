const {registerCleanup}=require('./test-cleanup.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { WorkflowRepository } = require('../lib/node/harness/workflows/workflow-repository');
const { BuiltinWorkflowTemplates } = require('../lib/node/harness/workflows/workflow-templates');
const { CodeReviewWorkflow } = require('../lib/node/harness/workflows/code-review-workflow');
const { DevelopmentWorkflow } = require('../lib/node/harness/workflows/default-workflow');
const { workflowIssues, editableStep, canMoveWorkflowStep } = require('../lib/common/workflow-service');
const { registerWorkflowTools } = require('../lib/node/harness/workflows/workflow-tools');
const { ToolRegistry } = require('../lib/node/harness/core/contracts');
const { DefaultPolicy } = require('../lib/node/harness/modules/file-tools');
const copy = value => structuredClone(value);
async function fixture(t, templates = new BuiltinWorkflowTemplates()) { const root = await fs.mkdtemp(path.join(os.tmpdir(), 'governed-workflow-')); registerCleanup(t,() => fs.rm(root, { recursive: true, force: true })); await new WorkflowRepository(templates).initialize(root); return root; }
const draft = view => ({ expectedRevision: view.revision, steps: view.steps.map(editableStep) });
const custom = () => ({ id: 'project-api-review', title: 'Review API compatibility', instructions: 'Compare the public API with existing clients and record any compatibility changes.', definitionOfReady: [], definitionOfDone: ['Compatibility risks are documented.'], tools: [], approval: true, enabled: true });

test('Ready and Done criteria validate count and individual fields before saving', async t => {
    const root = await fixture(t); const repository = new WorkflowRepository(); const view = await repository.get(root); const changes = draft(view);
    changes.steps[0].definitionOfReady = [''];
    assert.ok(workflowIssues(changes.steps).some(issue => issue.field === 'definitionOfReady.0'));
    await assert.rejects(() => repository.save(root, changes), /criterion/);
    changes.steps[0].definitionOfReady = []; changes.steps[0].definitionOfDone = Array(21).fill('Criterion');
    await assert.rejects(() => repository.save(root, changes), /20 criteria/);
    assert.equal((await repository.get(root)).revision, view.revision);
});

test('catalog creates empty and copied workflows, persists their steps independently, and reopens them by ID', async t => {
    const root = await fixture(t); const repository = new WorkflowRepository();
    assert.deepEqual((await repository.list(root)).map(item => item.id), ['development', 'code-review']);
    const empty = await repository.create(root, { name: 'Исследование проекта', description: 'Архитектура и паттерны' });
    assert.deepEqual(empty.steps, []);
    await repository.save(root, { id: empty.id, expectedRevision: empty.revision, steps: [custom()] });
    const copied = await repository.create(root, { name: 'API review', description: '', sourceId: empty.id });
    assert.equal(copied.steps.length, 1);
    await repository.save(root, { id: copied.id, expectedRevision: copied.revision, steps: [] });
    const reopened = new WorkflowRepository();
    assert.equal((await reopened.get(root, empty.id)).steps.length, 1);
    assert.deepEqual((await reopened.get(root, copied.id)).steps, []);
    assert.equal((await reopened.get(root)).steps.length, DevelopmentWorkflow.steps.length);
    assert.equal((await reopened.list(root)).find(item => item.id === empty.id).stepCount, 1);
    const otherProject = await fixture(t); assert.equal((await reopened.list(otherProject)).length, 2);
});

test('workflow creation rejects duplicate names, missing sources and path escapes without making files', async t => {
    const root = await fixture(t); const repository = new WorkflowRepository(); await repository.list(root);
    const attempts = await Promise.allSettled([repository.create(root, { name: 'Review', description: '' }), repository.create(root, { name: 'review', description: '' })]);
    assert.equal(attempts.filter(item => item.status === 'fulfilled').length, 1);
    await assert.rejects(() => repository.create(root, { name: '', description: '' }), /workflow name/);
    await assert.rejects(() => repository.create(root, { name: 'Missing source', description: '', sourceId: 'missing' }), /not found/);
    await assert.rejects(() => repository.get(root, '../development'), /Invalid workflow ID/);
    await assert.rejects(() => repository.create(root, { name: 'Bad source', description: '', sourceId: '../development' }), /Invalid workflow ID/);
    assert.equal((await repository.list(root)).length, 3);
});


test('each project receives an independent full template copy and later template changes do not affect it', async t => {
    const root = await fixture(t); const repository = new WorkflowRepository(); let view = await repository.get(root);
    assert.equal(view.steps.length, DevelopmentWorkflow.steps.length);
    let stored = JSON.parse(await fs.readFile(path.join(root, 'workflows', 'development.json'), 'utf8'));
    assert.equal(stored.schemaVersion, 5); assert.equal(stored.steps.length, DevelopmentWorkflow.steps.length);
    assert.equal(stored.extends, undefined); assert.equal(stored.overrides, undefined);
    assert.ok(stored.steps.every(step => !('required' in step) && !('locked' in step)));
    const changes = draft(view); changes.steps[1].instructions += ' Check API compatibility.'; changes.steps.splice(3, 0, custom());
    view = await repository.save(root, changes);
    const next = copy(DevelopmentWorkflow); next.version = '2.0.0'; next.steps[1].instructions = 'Changed template instructions.';
    const updated = new WorkflowRepository(new BuiltinWorkflowTemplates([next, CodeReviewWorkflow])); const reloaded = await updated.get(root);
    assert.equal(reloaded.steps.length, DevelopmentWorkflow.steps.length + 1); assert.match(reloaded.steps[1].instructions, /Check API compatibility/);
    const other = await fixture(t, new BuiltinWorkflowTemplates([next, CodeReviewWorkflow])); const otherView = await updated.get(other);
    assert.equal(otherView.steps[1].instructions, 'Changed template instructions.');
    assert.ok(!DevelopmentWorkflow.steps[1].instructions.includes('Check API compatibility.'));
});

test('every copied step can be moved, disabled, changed or deleted, including the whole workflow', async t => {
    const root = await fixture(t); const repository = new WorkflowRepository(); const view = await repository.get(root);
    assert.equal(canMoveWorkflowStep(view.steps, 1, 1), true);
    assert.equal(canMoveWorkflowStep(view.steps, 0, -1), false);
    const changes = draft(view); const [moved] = changes.steps.splice(changes.steps.findIndex(step => step.id === 'complete'), 1); moved.definitionOfDone = ['Document the result.']; moved.enabled = false;moved.after=[];moved.dependsOn=[];moved.inputBindings={}; changes.steps.unshift(moved);
    const removed = changes.steps.find(step => step.id === 'verify');
    changes.steps = changes.steps.filter(step => step.id !== removed.id);
    for (const step of changes.steps) {
        if (step.dependsOn) step.dependsOn = [...new Set(step.dependsOn.flatMap(id => id === removed.id ? removed.dependsOn : [id]))];
        if(step.after)step.after=step.after.flatMap(id=>id===removed.id?removed.after:[id]);if(step.inputBindings){delete step.inputBindings[removed.id];}
        if (step.reworkTargets) step.reworkTargets = step.reworkTargets.filter(id => id !== removed.id);
    }
    const saved = await repository.save(root, changes);
    assert.equal(saved.steps[0].id, 'complete'); assert.equal(saved.steps[0].enabled, false); assert.deepEqual(saved.steps[0].definitionOfDone, ['Document the result.']);
    assert.ok(!saved.steps.some(step => step.id === 'verify'));
    const empty = await repository.save(root, { expectedRevision: saved.revision, steps: [] });
    assert.deepEqual(empty.steps, []); assert.deepEqual((await repository.get(root)).steps, []);
});

test('concurrent saves detect stale revisions instead of overwriting another draft', async t => {
    const root = await fixture(t); const repository = new WorkflowRepository(); const view = await repository.get(root); const first = draft(view); const second = draft(view);
    first.steps[0].title = 'Clarify the task'; second.steps[0].title = 'Understand requested behavior';
    const results = await Promise.allSettled([repository.save(root, first), repository.save(root, second)]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1); assert.match(results.find(result => result.status === 'rejected').reason.message, /another window/);
});

test('validation still rejects invalid fields without changing saved steps', async t => {
    const root = await fixture(t); const repository = new WorkflowRepository(); const view = await repository.get(root);
    const changes = draft(view); changes.steps[0].instructions = '';
    assert.ok(workflowIssues(changes.steps).some(issue => issue.stepId === 'understand' && issue.field === 'instructions'));
    await assert.rejects(() => repository.save(root, changes), /instructions/);
    changes.steps = [custom(), custom()]; await assert.rejects(() => repository.save(root, changes), /unique/);
    assert.equal((await repository.get(root)).revision, view.revision);
});

test('the agent reads the independent project workflow and its selected tools', async t => {
    const root = await fixture(t); const repository = new WorkflowRepository();
    const tools = new ToolRegistry(); registerWorkflowTools(tools, { get: project => repository.get(project) });
    const tool = tools.get('workflow_get'); const context = { projectPath: root, signal: new AbortController().signal, purpose: 'chat' }; const prepared = await tool.prepare({}, context);
    assert.equal(new DefaultPolicy().check({ tool: 'workflow_get', prepared }, tools.registration('workflow_get').access), 'allow');
    const result = JSON.parse(await tool.execute({}, prepared, context)); assert.ok(result.steps.find(step => step.id === 'verify').tools.length); assert.equal(result.automatedStageExecution, false);
    assert.equal(result.base, undefined); assert.ok(result.steps.every(step => !('required' in step)));
    assert.equal(tool.available({ ...context, purpose: 'repository-analysis' }), false);
});

test('completion actions persist, validate target workflows and initialize editable Code Review', async t => {
    const root = await fixture(t);
    const repository = new WorkflowRepository();
    await repository.initialize(root);
    assert.equal((await repository.get(root, 'code-review')).steps.length, 4);
    const development = await repository.get(root);
    assert.deepEqual(development.nextWorkflows, ['development', 'code-review']);
    const saved = await repository.save(root, { ...draft(development), nextWorkflows: [] });
    assert.deepEqual(saved.nextWorkflows, []);
    await assert.rejects(() => repository.save(root, { ...draft(saved), nextWorkflows: ['missing'] }), /not found/);
    await assert.rejects(() => repository.save(root, { ...draft(saved), nextWorkflows: ['../outside'] }), /completion actions/);
    await assert.rejects(() => repository.save(root, { ...draft(saved), nextWorkflows: null }), /completion actions/);
    const linked = await repository.save(root, { ...draft(saved), nextWorkflows: ['code-review'] });
    const copied = await repository.create(root, { name: 'Another process', description: '', sourceId: linked.id });
    assert.deepEqual(copied.nextWorkflows, ['code-review']);
    const reopened = new WorkflowRepository();
    assert.deepEqual((await reopened.get(root)).nextWorkflows, ['code-review']);
});

test('result dependencies, configured rework and review safeguards persist in independent workflow copies',async t=>{
 const root=await fixture(t);const repository=new WorkflowRepository();const view=await repository.get(root);const next=draft(view);const review=next.steps.find(step=>step.id==='review-implementation');assert.ok(review);assert.equal(review.approval,true);assert.deepEqual(review.dependsOn,['changeset','implement','verify']);assert.deepEqual(review.reviewEvidence,['repository-source']);
 review.reworkTargets=['implement'];await repository.save(root,next);const loaded=await repository.get(root);assert.deepEqual(loaded.steps.find(step=>step.id===review.id).reworkTargets,['implement']);const copied=await repository.create(root,{name:'Alternative process',description:'Independent graph.',sourceId:view.id});assert.deepEqual(copied.steps.find(step=>step.id===review.id).reviewEvidence,['repository-source']);
});

test('IDE templates are cloned only by explicit project initialization; reads never restore missing workflows', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gide-workflow-explicit-'));
    registerCleanup(t,() => fs.rm(root, { recursive: true, force: true }));
    const repository = new WorkflowRepository();
    await assert.rejects(() => repository.get(root), /not found/);
    await assert.rejects(() => fs.access(path.join(root, 'workflows')));
    const catalog = new BuiltinWorkflowTemplates();
    const copy = catalog.list(); copy[0].steps[0].title = 'Mutated external copy';
    assert.notEqual(catalog.list()[0].steps[0].title, 'Mutated external copy');
    await repository.initialize(root);
    assert.deepEqual(new Set((await repository.list(root)).map(item => item.id)), new Set(['development', 'code-review']));
    const review = await repository.get(root, 'code-review');
    const edited = structuredClone(review.steps); edited[0].instructions = 'Project-specific review scope.';
    await repository.save(root, { id: review.id, expectedRevision: review.revision, steps: edited });
    await repository.initialize(root);
    assert.equal((await repository.get(root, 'code-review')).steps[0].instructions, 'Project-specific review scope.');
    await fs.unlink(path.join(root, 'workflows/development.json'));
    await assert.rejects(() => repository.get(root), /not found/);
    assert.deepEqual((await repository.list(root)).map(item => item.id), ['code-review']);
    await assert.rejects(() => fs.access(path.join(root, 'workflows/development.json')));
});

test('a fresh project gets executable Git methods from IDE templates without the removed commit helper',async t=>{
 const root=await fixture(t),repository=new WorkflowRepository();
 const git=require('../lib/node/harness/modules/builtin-families').BuiltinFamilies.find(f=>f.id==='git');
 const methods=new Set(git.methods.map(method=>method.id));
 assert.equal(methods.has('commit_changeset'),false);
 for(const id of ['development','code-review']){
  const view=await repository.get(root,id);
  for(const step of view.steps)for(const reference of step.tools.filter(tool=>tool.startsWith('builtin.git#'))){
   assert.ok(methods.has(reference.split('#')[1]),`${id}/${step.id}: ${reference} must exist in the IDE Git family`);
  }
 }
 const workflow=await repository.get(root,'development'),commit=workflow.steps.find(step=>step.id==='commit');
 assert.ok(commit.tools.includes('builtin.git#command'));assert.ok(commit.tools.includes('builtin.git#diff'));
 assert.doesNotMatch(JSON.stringify(workflow),/git\.commit_changeset|task-owned edits/);
});

test('explicit result checks copy from IDE templates, remain editable and validate independently from tools',async t=>{
 const root=await fixture(t),repository=new WorkflowRepository();let view=await repository.get(root,'development');const plan=view.steps.find(step=>step.id==='changeset');
 assert.deepEqual(plan.resultChecks,['changeset-plan']);const changes=draft(view);changes.steps.find(step=>step.id==='changeset').resultChecks=[];await repository.save(root,changes);
 view=await repository.get(root,'development');assert.deepEqual(view.steps.find(step=>step.id==='changeset').resultChecks,[]);assert.deepEqual(DevelopmentWorkflow.steps.find(step=>step.id==='changeset').resultChecks,['changeset-plan']);
 const invalid=draft(view);invalid.steps[0].resultChecks=['duplicate','duplicate'];await assert.rejects(()=>repository.save(root,invalid),/result checks/);
});

test('Development verifies before user review and rework repeats dependent checks and approval',async t=>{
 const {materializeSteps,resultInputs,nextUnresolvedStep,reopenStep}=require('../lib/node/harness/core/workflow-machine');
 const root=await fixture(t),view=await new WorkflowRepository().get(root,'development');
 const ids=view.steps.map(step=>step.id);assert.ok(ids.indexOf('implement')<ids.indexOf('verify'));assert.ok(ids.indexOf('verify')<ids.indexOf('review-implementation'));assert.ok(ids.indexOf('review-implementation')<ids.indexOf('commit'));
 const steps=materializeSteps(view.steps),reviewIndex=steps.findIndex(step=>step.id==='review-implementation');
 assert.equal(steps[reviewIndex].title,'Review result');assert.deepEqual(steps[reviewIndex].dependsOn,['changeset','implement','verify']);assert.ok(steps[reviewIndex].reworkTargets.includes('implement'));assert.ok(steps[reviewIndex].reworkTargets.includes('verify'));assert.equal(steps[reviewIndex].approval,true);
 assert.deepEqual(steps.find(step=>step.id==='verify').dependsOn,['changeset','implement']);assert.deepEqual(steps.find(step=>step.id==='commit').dependsOn,['review-implementation']);
 const workflow={steps,index:0,phase:'active',revision:1,results:[],history:[],state:{}};let source='a'.repeat(64);
 const finish=approved=>{const step=steps[workflow.index];const result={stepId:step.id,revision:++workflow.revision,inputs:resultInputs(workflow),summary:'Recorded result',ready:[],done:[],artifacts:[],observations:{'repository-source':{fingerprint:source}},...(approved?{approvedAt:1}:{})};const previous=workflow.results.find(item=>item.stepId===step.id);if(previous)workflow.history.push({result:previous});workflow.results=workflow.results.filter(item=>item.stepId!==step.id);workflow.results.push(result);workflow.index++;return result;};
 while(workflow.index<reviewIndex)finish(true);
 workflow.phase='review';workflow.pending={stepId:steps[reviewIndex].id,revision:++workflow.revision,inputs:resultInputs(workflow),summary:'Verified result for approval',ready:[],done:[],artifacts:[]};
 const changed=reopenStep(workflow,'implement','Adjust the implementation.');assert.ok(changed.invalidated.includes('verify'));assert.ok(changed.invalidated.includes('review-implementation'));assert.ok(!workflow.results.some(result=>result.stepId==='implement'));assert.ok(workflow.results.some(result=>result.stepId==='verify'),'previous verification remains stored but unavailable until inputs are checked');source='b'.repeat(64);
 finish();assert.equal(steps[nextUnresolvedStep(workflow)].id,'verify');finish();assert.equal(steps[nextUnresolvedStep(workflow)].id,'review-implementation');const result=finish();assert.equal(steps[nextUnresolvedStep(workflow)].id,'review-implementation','approval remains required after new verification');result.approvedAt=1;assert.equal(steps[nextUnresolvedStep(workflow)].id,'commit');
});

test('new projects receive Development with explicit repeat and review continuations',async t=>{
 const root=await fixture(t),repository=new WorkflowRepository();const workflow=await repository.get(root,'development');
 assert.deepEqual(DevelopmentWorkflow.nextWorkflows,['development','code-review']);assert.deepEqual(workflow.nextWorkflows,['development','code-review']);
 const change=draft(workflow);change.nextWorkflows=['code-review'];await repository.save(root,change);assert.deepEqual((await repository.get(root,'development')).nextWorkflows,['code-review']);assert.deepEqual(DevelopmentWorkflow.nextWorkflows,['development','code-review']);
});

test('new projects receive batch progress methods only in execution steps and evidence-based guidance',async t=>{
 const root=await fixture(t);const repo=new WorkflowRepository();const development=await repo.get(root);
 for(const id of ['prepare-git','implement','verify','review-implementation','commit','pull-request'])assert.ok(development.steps.find(step=>step.id===id).tools.includes('builtin.changesets#progress'),id);
 for(const id of ['changeset','study','complete'])assert.ok(!development.steps.find(step=>step.id===id).tools.includes('builtin.changesets#progress'),id);
 assert.match(development.steps.find(s=>s.id==='implement').instructions,/implemented is not verified done/);
 assert.match(development.steps.find(s=>s.id==='verify').instructions,/Mark done only with actual evidence/);
 for(const id of ['verify','review-implementation']){const step=development.steps.find(s=>s.id===id);assert.match(step.instructions,/Judge each item by its own wording/);assert.match(step.instructions,/code\/docs review/);assert.match(step.instructions,/separate lab checks are blocked/);assert.match(step.instructions,/preserving the approved plan/);assert.ok(step.instructions.length<=2000);}
 assert.equal(development.steps.find(s=>s.id==='review-implementation').approval,true);
 const review=await repo.get(root,'code-review');assert.ok(review.steps.every(s=>!s.tools.includes('builtin.changesets#progress')));assert.match(review.steps.find(s=>s.id==='review').instructions,/Compare saved checklist statuses/);
});

test('new projects verify the agreed base before Study through editable workflow configuration',async t=>{
 const root=await fixture(t),repository=new WorkflowRepository(),view=await repository.get(root),ids=view.steps.map(s=>s.id),base=view.steps.find(s=>s.id==='verify-base'),study=view.steps.find(s=>s.id==='study');
 assert.ok(ids.indexOf('understand')<ids.indexOf('verify-base'));assert.ok(ids.indexOf('verify-base')<ids.indexOf('study'));assert.deepEqual(base.dependsOn,['understand']);assert.deepEqual(study.dependsOn,['understand','verify-base']);assert.equal(base.approval,false);assert.equal(view.steps[0].approval,true);assert.ok(base.tools.includes('builtin.git#command'));assert.ok(base.tools.includes('builtin.git#status'));assert.ok(!base.tools.includes('builtin.git#prepare_branch'));
 assert.match(base.instructions,/fetch only the agreed remote\/ref/);assert.match(base.instructions,/parent history does not establish its baseline/);assert.match(base.instructions,/preserve the immutable comparison base/);assert.match(base.instructions,/preserve the shared checkout/);assert.match(study.instructions,/return to verify-base/);assert.match(view.steps.find(s=>s.id==='prepare-git').instructions,/baseRef/);
 const draftView=draft(view);draftView.steps.find(s=>s.id==='verify-base').instructions='Use the project-specific repository verification process.';await repository.save(root,draftView);assert.equal((await repository.get(root)).steps.find(s=>s.id==='verify-base').instructions,'Use the project-specific repository verification process.');assert.notEqual(DevelopmentWorkflow.steps.find(s=>s.id==='verify-base').instructions,'Use the project-specific repository verification process.');
});
test('editing the project base verification does not rewrite a running workflow snapshot or its recorded baseline',async t=>{
 const {workflowEngine}=require('./workflow-fixture.cjs'),{ToolRegistry}=require('../lib/node/harness/core/contracts');const root=await fixture(t),repository=new WorkflowRepository(),view=await repository.get(root),engine=workflowEngine({},repository,new ToolRegistry());
 const active=engine.snapshot(view,'active');active.index=active.steps.findIndex(s=>s.id==='study');active.state={'repository-work':{back:{branch:'feature/existing',base:'main',head:'a'.repeat(40)}}};const original=JSON.stringify(active);
 const edits=draft(view);edits.steps.find(s=>s.id==='verify-base').instructions='Check the repository using this project definition.';await repository.save(root,edits);assert.equal(JSON.stringify(active),original);assert.equal(active.definitionRevision,view.revision);assert.equal((await repository.get(root)).revision,view.revision+1);
});
test('returning to base verification preserves task state and invalidates only configured dependent results',async t=>{
 const {materializeSteps,reopenStep,resultInputs}=require('../lib/node/harness/core/workflow-machine'),root=await fixture(t),view=await new WorkflowRepository().get(root),steps=materializeSteps(view.steps);const state={'repository-work':{back:{branch:'feature/continue',base:'main',head:'a'.repeat(40)}},unrelated:{preserve:true}},workflow={steps,index:steps.findIndex(s=>s.id==='verify'),phase:'active',revision:10,state,results:[]};
 for(let index=0;index<workflow.index;index++){workflow.index=index;workflow.results.push({stepId:steps[index].id,revision:index+1,inputs:resultInputs(workflow),summary:'Evidence',ready:[],done:[],artifacts:[],approvedAt:1});}workflow.index=steps.findIndex(s=>s.id==='verify');const result=reopenStep(workflow,'verify-base','Revalidate the source evidence while retaining the task anchor.');assert.deepEqual(workflow.state,state);assert.ok(result.invalidated.includes('study'));assert.ok(result.invalidated.includes('changeset'));assert.ok(workflow.results.some(r=>r.stepId==='understand'&&r.approvedAt));
});

test('Study and Verify include Shell in new project selections without changing its execution policy or middleware',async t=>{
 const root=await fixture(t),view=await new WorkflowRepository().get(root);for(const id of ['study','verify']){const step=view.steps.find(step=>step.id===id);assert.ok(step.tools.includes('builtin.shell#run'));assert.equal(step.approval,false);}assert.match(view.steps.find(step=>step.id==='study').instructions,/non-mutating environment discovery/);
 const {ShellTool}=require('../lib/node/harness/modules/shell-tools'),shell=new ShellTool();assert.equal(shell.access.categories.find(category=>category.id==='execute').defaultDecision,'allow');assert.ok(shell.middleware.some(item=>item.id==='local-model-review'));
});

test('new projects receive execution and discovery tools in the steps that need them while review gates remain configured',async t=>{
 const root=await fixture(t),repository=new WorkflowRepository(),view=await repository.get(root),expected={study:['builtin.git#command'],implement:['builtin.shell#run','builtin.tools#list','builtin.tools#get',...['connection','read','build','run','exec','remove'].map(method=>'builtin.docker#'+method)],commit:['builtin.tools#list','builtin.tools#get'],'pull-request':['builtin.git#command','builtin.tools#list','builtin.tools#get']};
 for(const [id,tools] of Object.entries(expected))for(const tool of tools)assert.ok(view.steps.find(step=>step.id===id).tools.includes(tool),id+': '+tool);
 for(const id of ['understand','changeset','review-implementation'])assert.equal(view.steps.find(step=>step.id===id).approval,true);
 const draftView=draft(view);draftView.steps.find(step=>step.id==='implement').tools=[];await repository.save(root,draftView);assert.deepEqual((await repository.get(root)).steps.find(step=>step.id==='implement').tools,[],'project selections stay independent of the IDE template');
});

test('editable workflow criteria reconcile explicit permissions before approval without changing execution policy or routing',async t=>{
 const guidance=require('../lib/node/harness/workflows/authorization-guidance'),root=await fixture(t),repository=new WorkflowRepository();
 const development=await repository.get(root),review=await repository.get(root,'code-review');
 for(const id of ['understand','changeset'])assert.ok(development.steps.find(step=>step.id===id).instructions.includes(guidance.WorkflowAuthorizationGuidance));
 assert.ok(development.steps.find(step=>step.id==='implement').instructions.includes(guidance.WorkflowAuthorizationReminder));
 for(const id of ['changeset','implement','review-implementation','verify'])assert.ok(development.steps.find(step=>step.id===id).definitionOfReady.includes(guidance.AuthorizationReady));
 assert.ok(development.steps.find(step=>step.id==='changeset').definitionOfDone.includes(guidance.AuthorizationPlanDone));assert.ok(development.steps.find(step=>step.id==='verify').definitionOfDone.includes(guidance.AuthorizationBlockerDone));
 assert.ok(review.steps.find(step=>step.id==='scope').instructions.includes(guidance.WorkflowAuthorizationGuidance));assert.ok(review.steps.find(step=>step.id==='report').definitionOfDone.includes(guidance.AuthorizationDone));assert.ok(review.steps.find(step=>step.id==='report').definitionOfDone.some(value=>value.startsWith('Every proposed fix has a concrete file scope')));
 assert.match(guidance.WorkflowAuthorizationGuidance,/not enforced policies/);assert.match(guidance.WorkflowAuthorizationGuidance,/Deny is not proof of a global ban/);assert.match(guidance.WorkflowAuthorizationGuidance,/before approval/);
 for(const workflow of [development,review])assert.deepEqual(require('../lib/common/workflow-service').workflowIssues(workflow.steps),[]);
 assert.equal(development.steps.find(step=>step.id==='changeset').approval,true);assert.equal(development.steps.find(step=>step.id==='review-implementation').approval,true);assert.equal(review.steps.find(step=>step.id==='report').approval,true);
 const edits=draft(development);edits.steps.find(step=>step.id==='changeset').instructions='Project-specific agreement process';await repository.save(root,edits);assert.equal((await repository.get(root)).steps.find(step=>step.id==='changeset').instructions,'Project-specific agreement process');assert.ok(DevelopmentWorkflow.steps.find(step=>step.id==='changeset').instructions.includes(guidance.WorkflowAuthorizationGuidance));
});
