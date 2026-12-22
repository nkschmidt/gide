const {registerCleanup}=require('./test-cleanup.cjs');
require('reflect-metadata');
const {test}=require('node:test');const assert=require('node:assert/strict');
const {ModelConnections}=require('../lib/node/model-connections');
const {ChatGptConnectionAdapter}=require('../lib/node/model-connections/chatgpt');
const {ModelConnectionError,modelProblem}=require('../lib/common/model-connection');
const {providerHttpError}=require('../lib/node/model-provider-errors');
const {ChatGptService}=require('../lib/node/chatgpt-service');
const {OpenAiProvider}=require('../lib/node/harness/modules/openai-provider');

test('provider HTTP errors preserve status and safe cause without leaking raw messages or credentials',async()=>{
 for(const [status,code,kind] of [[401,'invalid_api_key','authentication'],[403,'permission_denied','access'],[429,'rate_limit_exceeded','rate_limit'],[429,'insufficient_quota','quota'],[400,'context_length_exceeded','context_limit'],[400,'invalid_function_parameters','request'],[503,'server_error','unavailable'],[504,'gateway_timeout','network']]){
  const error=await providerHttpError('fixture',new Response(JSON.stringify({error:{code,message:'Bearer PRIVATE-TEST-TOKEN; body with private code'}}),{status}));assert.equal(error.problem.kind,kind);assert.equal(error.problem.httpStatus,status);assert.equal(error.problem.providerId,'fixture');assert.ok(!JSON.stringify(error.problem).includes('PRIVATE-TEST'));assert.ok(!error.message.includes('private code'));
 }
 assert.equal((await providerHttpError('fixture',new Response('invalid_grant',{status:400}),true)).problem.kind,'authentication');
});
test('expired credentials refresh failure is distinguished from network failure and provider errors survive the model adapter',async t=>{
 const original=global.fetch;registerCleanup(t,()=>global.fetch=original);const service=new ChatGptService();service.readCredentials=async()=>({clientId:'fixture',refreshToken:'fake-refresh',expiresAt:0,scopes:['chatgpt.tokens.use.direct']});
 global.fetch=async()=>new Response(JSON.stringify({error:'invalid_grant',error_description:'private diagnostic'}),{status:400});
 await assert.rejects(()=>service.accessToken(),error=>error instanceof ModelConnectionError&&error.problem.kind==='authentication'&&!error.message.includes('private'));
 const status=await service.status();assert.equal(status.problem.kind,'authentication');assert.equal(status.planEnabled,false);
 global.fetch=async()=>{throw new Error('network error exposing PRIVATE-TEST-TOKEN')};const network=new ChatGptService();network.readCredentials=service.readCredentials;assert.equal((await network.status()).problem.kind,'network');
 const provider=new OpenAiProvider({streamResponse:async()=>{throw new ModelConnectionError(modelProblem('openai-chatgpt','access',403))}});await assert.rejects(()=>provider.respond([],[],'',new AbortController().signal),error=>error.problem.kind==='access'&&error.problem.httpStatus===403);
});
test('HTTP request rejection, transport failure and cancellation stay distinct in ChatGPT requests',async t=>{
 const original=global.fetch;registerCleanup(t,()=>global.fetch=original);const service=new ChatGptService();service.accessToken=async()=>'FAKE-TOKEN';
 global.fetch=async()=>new Response('private response body',{status:401});await assert.rejects(()=>service.streamResponse([],''),e=>e.problem.kind==='authentication');
 let call=0;global.fetch=async()=>++call===1?new Response(JSON.stringify({models:[{slug:'fixture',visibility:'list'}]})):new Response(JSON.stringify({error:{code:'context_length_exceeded',message:'private source'}}),{status:400});await assert.rejects(()=>service.streamResponse([],''),e=>e.problem.kind==='context_limit');
 global.fetch=async()=>{throw new Error('private transport info')};await assert.rejects(()=>service.streamResponse([],''),e=>e.problem.kind==='network'&&!e.message.includes('private'));
 const controller=new AbortController();controller.abort();await assert.rejects(()=>new OpenAiProvider(service).respond([],[],'',controller.signal),e=>e.name==='AbortError');
});
test('recovery registry supports OAuth and instruction-only providers without provider-specific engine paths',async()=>{
 const connections=new ModelConnections();let logins=0,cancels=0;let state={signedIn:true,planEnabled:false,pending:false};const chat={status:async()=>state,startLogin:async()=>{logins++;state={...state,pending:true};return{authUrl:'https://example.invalid/sign-in'}},cancel:async()=>{cancels++;state={...state,pending:false}}};connections.register(new ChatGptConnectionAdapter(chat));
 assert.equal((await connections.status('openai-chatgpt','authentication')).actions[0].label,'Reconnect ChatGPT');assert.deepEqual((await connections.status('openai-chatgpt','network')).actions,[]);assert.match((await connections.status('openai-chatgpt','network')).instructions[0],/VPN/);
 assert.equal((await connections.recover('openai-chatgpt','sign-in')).kind,'browser');assert.equal(logins,1);assert.equal((await connections.status('openai-chatgpt')).state,'pending');await assert.rejects(()=>connections.recover('openai-chatgpt','sign-in'),/no longer available/);await connections.cancel('openai-chatgpt');assert.equal(cancels,1);
 connections.register({id:'another-provider',status:async()=>({providerId:'another-provider',name:'Another model',state:'error',actions:[{id:'settings',label:'Connection instructions'}],instructions:['Update the provider connection in settings.']}),recover:async()=>({kind:'instructions',instructions:['Open the provider settings and renew its connection.']}),cancel:async()=>{}});
 assert.equal((await connections.recover('another-provider','settings')).kind,'instructions');assert.deepEqual((await connections.status('not-installed')).actions,[]);await assert.rejects(()=>connections.recover('not-installed','sign-in'),/not installed/);assert.throws(()=>connections.register(new ChatGptConnectionAdapter(chat)),/duplicate/);
});

test('HTTP 200 streamed schema failures report the affected tool and safe cause instead of an authentication error',async()=>{
 const provider=new OpenAiProvider({streamResponse:async()=>new Response('data: '+JSON.stringify({type:'error',code:'invalid_function_parameters',type_detail:'invalid_request_error',param:'tools[0].parameters',message:'PRIVATE diagnostic including user source'})+'\n\n')});
 await assert.rejects(()=>provider.respond([],[{name:'files',description:'Files',parameters:{}}],'',new AbortController().signal),error=>error.problem.kind==='request'&&error.problem.code==='invalid_function_parameters'&&error.problem.tool==='files'&&!error.message.includes('PRIVATE')&&/reconnecting will not fix/.test(error.message));
 const nested=new OpenAiProvider({streamResponse:async()=>new Response('data: '+JSON.stringify({type:'response.failed',response:{error:{code:'context_length_exceeded',message:'PRIVATE'}}})+'\n\n')});
 await assert.rejects(()=>nested.respond([],[],'',new AbortController().signal),error=>error.problem.kind==='context_limit'&&!error.message.includes('PRIVATE'));
});
