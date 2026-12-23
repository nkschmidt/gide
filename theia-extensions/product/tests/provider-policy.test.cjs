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
    const {methodsExecutor}=require('../lib/node/harness/implementations/methods');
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
