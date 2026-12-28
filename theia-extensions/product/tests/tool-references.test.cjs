require('reflect-metadata');
const {test}=require('node:test');const assert=require('node:assert/strict');
const {capabilityReferences}=require('../lib/node/harness/core/tool-references');
const {WorkflowToolAccess}=require('../lib/node/harness/core/workflow-tool-access');
const {ToolRegistry}=require('../lib/node/harness/core/contracts');
const context={projectPath:'/project',taskId:'task',signal:new AbortController().signal};
const child=(name,enabled=true)=>({module:'fixture',version:'1',enabled,executor:{definition:{name,description:name,parameters:{type:'object'}},prepare:async()=>({}),execute:async()=>''}});
function entries(){const command=child('git'),read=child('git_status'),denied=child('git_delete',false);return [{...child('git'),manifestId:'builtin.git',executor:{...command.executor,methods:{command,status:read,delete:denied}}},{...child('renamed'),manifestId:'user.shared'}, {...child('hidden'),executor:{...child('hidden').executor,available:()=>false}}];}
test('capability references expose canonical method identities independent of step selection',()=>{
 assert.deepEqual(capabilityReferences(entries(),context),[{function:'git',id:'builtin.git',references:['builtin.git#command','builtin.git#status']},{function:'renamed',id:'user.shared',references:['user.shared']}]);
});
test('invalid composed identities suggest exact installed references without aliases or granting access',()=>{
 const task={workflow:{phase:'active',steps:[{title:'Verify',tools:[]}],index:0}};const registry=new ToolRegistry();registry.catalog=()=>entries();let writes=0;const store={task:()=>task,putTask:()=>writes++};const access=new WorkflowToolAccess(store,registry);
 assert.throws(()=>access.propose({tools:['builtin.git.command#command'],reason:'Inspect'},context),e=>/Exact installed references: builtin.git#command, builtin.git#status/.test(e.message)&&!/builtin.git#delete/.test(e.message));assert.deepEqual(task.workflow.steps[0].tools,[]);assert.equal(writes,0);
 const proposal=access.propose({tools:['builtin.git#command'],reason:'Inspect'},context);assert.equal(proposal.kind,'workflow_tools');assert.equal(proposal.toolAccess.tools[0].id,'builtin.git#command');assert.deepEqual(task.workflow.steps[0].tools,[]);assert.equal(writes,0);
 assert.throws(()=>access.propose({tools:['builtin.git#delete'],reason:'Delete'},context),/denied by policy/);
});
