require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ChatGptService } = require('../lib/node/chatgpt-service');

test('workflow policy reaches the actual Responses request; ordinary chat retains auto tool choice', async t => {
    const bodies = []; const service = new ChatGptService(); service.accessToken = async () => 'synthetic-test-token';
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        if (String(url).endsWith('/models')) return new Response(JSON.stringify({ models: [{ slug: 'synthetic-model', visibility: 'list' }] }));
        bodies.push(JSON.parse(options.body)); return new Response('synthetic-stream');
    });
    const tools = [{ type: 'function', name: 'ask_user', description: 'Ask', parameters: {} }];
    await service.streamResponse([], 'Workflow', tools, new AbortController().signal, 'required');
    await service.streamResponse([], 'Chat', tools, new AbortController().signal);
    assert.equal(bodies[0].tool_choice, 'required'); assert.equal(bodies[0].parallel_tool_calls, true);
    assert.equal(bodies[1].tool_choice, 'auto');
    await service.streamResponse([], 'Summary', tools, new AbortController().signal, 'required', 1);
    assert.equal(bodies[2].parallel_tool_calls, false);
});

test('provider schema adaptation preserves optional arguments and open dictionaries, including Files search inside grouped methods', async()=>{
    const {openAiTools}=require('../lib/node/harness/modules/openai-tool-schema');
    const {ToolRegistry}=require('../lib/node/harness/core/contracts');
    const {registerRepositoryTools}=require('../lib/node/harness/modules/repository-tools');
    const {methodsExecutor}=require('../lib/node/harness/core/tool-methods');
    const registry=new ToolRegistry();registerRepositoryTools(registry);
    const search=registry.registration('repository_search');const grouped=methodsExecutor('files','File tools',{search});
    const before=JSON.stringify(grouped.definition);let sent;
    const {OpenAiProvider}=require('../lib/node/harness/modules/openai-provider');
    const provider=new OpenAiProvider({streamResponse:async(...args)=>{sent=args[2];return new Response('data: '+JSON.stringify({type:'response.completed',response:{status:'completed',output:[{type:'function_call',name:'files',call_id:'test',arguments:JSON.stringify({call:{method:'search',arguments:{queries:[{id:'one',repository:'back',path:'.',offset:0,query:'test',mode:'content'}]}}})}]}})+'\n\n')}});
    const reply=await provider.respond([], [grouped.definition], '', new AbortController().signal);
    assert.equal(sent[0].strict,false);assert.equal(JSON.stringify(grouped.definition),before);assert.equal(reply.calls[0].args.call.arguments.fileOffset,undefined);assert.deepEqual(sent[0].parameters,grouped.definition.parameters);
    const closed={name:'closed',description:'Closed object',parameters:{type:'object',properties:{value:{type:'string'}},required:['value'],additionalProperties:false}};
    const open={name:'open',description:'Dictionary',parameters:{type:'object',properties:{},required:[],additionalProperties:{type:'string'}}};
    assert.deepEqual(openAiTools([closed,open]).map(tool=>tool.strict),[true,false]);
});
test('OpenAI preserves multiple independent calls in one response',async()=>{
 const {OpenAiProvider}=require('../lib/node/harness/modules/openai-provider');
 const output=[0,1].map(n=>({type:'function_call',name:'files',call_id:'call-'+n,arguments:JSON.stringify({call:{method:'search',arguments:{queries:[{id:'q'+n,repository:'back',path:'.',offset:0,query:'marker',mode:'content'}]}}})}));
 let policy;const provider=new OpenAiProvider({streamResponse:async(...args)=>{policy=args[5];return new Response('data: '+JSON.stringify({type:'response.completed',response:{status:'completed',output}})+'\n\n');}});
 const reply=await provider.respond([],[],'',new AbortController().signal,{allowMessage:true,maxToolCalls:8});assert.equal(policy,8);assert.deepEqual(reply.calls.map(call=>call.id),['call-0','call-1']);assert.equal(reply.continuation.length,2);
});
test('strict compatibility rejects unsupported compositions and untyped schemas instead of approving them',()=>{
 const {supportsStrictSchema}=require('../lib/node/harness/modules/openai-tool-schema');
 const scalar={type:'string',enum:['once']};
 assert.equal(supportsStrictSchema({const:'once'}),false);
 assert.equal(supportsStrictSchema({oneOf:[scalar]}),false);
 assert.equal(supportsStrictSchema({allOf:[scalar]}),false);
 assert.equal(supportsStrictSchema({type:'object',properties:{x:scalar,y:scalar},required:['x','x'],additionalProperties:false}),false);
 assert.equal(supportsStrictSchema({type:'array'}),false);
 assert.equal(supportsStrictSchema({anyOf:[scalar,{type:'null'}]}),true);
});
test('all Schedules methods use provider-compatible strict schemas while retaining exact trigger validation',()=>{
 const {ToolRegistry}=require('../lib/node/harness/core/contracts');const {registerScheduleTools}=require('../lib/node/harness/scheduling/tools');const {BuiltinFamilies}=require('../lib/node/harness/modules/builtin-families');const {methodsExecutor}=require('../lib/node/harness/core/tool-methods');const {openAiTools,supportsStrictSchema}=require('../lib/node/harness/modules/openai-tool-schema');
 const registry=new ToolRegistry();registerScheduleTools(registry,()=>{throw Error('Schema test must not execute a tool');});const family=BuiltinFamilies.find(f=>f.id==='schedules');const grouped=methodsExecutor('schedules',family.description,Object.fromEntries(family.methods.map(m=>[m.id,registry.registration(m.source)])));
 assert.equal(supportsStrictSchema(grouped.definition.parameters),true);assert.equal(openAiTools([grouped.definition])[0].strict,true);
 const Ajv=require('ajv');const validate=new Ajv({strict:false}).compile(grouped.definition.parameters);
 const input={title:'Check logs',prompt:'Read logs and send a summary.',workflowId:null,approvals:{tools:'allow',mcp:'allow'},enabled:true,misfire:'run-once'};
 for(const trigger of [{kind:'once',at:1900000000000},{kind:'interval',everyMs:3600000,anchor:1900000000000},{kind:'after-completion',everyMs:3600000},{kind:'calendar',hour:9,minute:0,timeZone:'Europe/Berlin',weekdays:[1,2,3,4,5]}])assert.ok(validate({call:{method:'create',arguments:{input:{...input,trigger}}}}),JSON.stringify(validate.errors));
 for(const trigger of [{kind:'once',at:1900000000000,everyMs:1000},{kind:'calendar',at:1900000000000},{kind:42,at:1900000000000},{kind:'unknown',at:1900000000000}])assert.equal(validate({call:{method:'create',arguments:{input:{...input,trigger}}}}),false);
});
