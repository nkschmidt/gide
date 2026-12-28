require('reflect-metadata');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {GitHubPullRequests}=require('../lib/node/harness/modules/git-forge');
const native=require('../lib/node/harness/modules/native-process');
const remote={provider:'github',host:'github.com',path:'team/repo',web:'https://github.com/team/repo'};
const head='a'.repeat(40),old='b'.repeat(40),url=remote.web+'/pull/177';
const target={root:'/fixture',branch:'feature/test',base:'main',head};
function fixture(t,respond){
 const calls=[];t.mock.method(native,'nativeExecutable',async()=>({path:'/fixture/gh'}));
 t.mock.method(native,'runNative',async request=>{
  const argv=request.arguments;calls.push(argv);
  const value=argv[0]==='auth'?{stdout:''}:await respond(argv,calls);
  if(value.throw)throw new Error(value.throw);
  if(value.stdout!==undefined)request.onStdout(Buffer.from(value.stdout));
  return {state:'passed',exitCode:0,signal:null,truncated:false,output:value.stdout||'',...value};
 });
 const context={signal:new AbortController().signal};
 return {calls,run:()=>new GitHubPullRequests().ensure(remote,target,'Title','Description',context)};
}
test('GitHub returns the existing PR and exact head without creating a duplicate',async t=>{
 const f=fixture(t,async()=>({stdout:JSON.stringify([{url,headRefOid:head}]),output:'warning on stderr, not JSON'}));
 const r=await f.run();assert.deepEqual(r,{status:'existing',url,headVerified:true,observedHead:head,diagnostics:[]});
 assert.equal(f.calls.length,2);assert.equal(f.calls.filter(a=>a[1]==='create').length,0);
});
test('GitHub retries a lagging head once and keeps the existing URL when still unconfirmed',async t=>{
 let reads=0;const f=fixture(t,async()=>{reads++;return {stdout:JSON.stringify([{url,headRefOid:old}])};});
 const r=await f.run();assert.equal(reads,2);assert.equal(r.status,'existing');assert.equal(r.url,url);assert.equal(r.headVerified,false);assert.equal(r.observedHead,old);assert.equal(r.diagnostics[0].code,'head_unconfirmed');
 assert.equal(f.calls.filter(a=>a[1]==='create').length,0);
});
test('GitHub confirms an eventually consistent PR head on its bounded second lookup',async t=>{
 let reads=0;const f=fixture(t,async()=>({stdout:JSON.stringify([{url,headRefOid:++reads===1?old:head}])}));
 assert.equal((await f.run()).headVerified,true);assert.equal(reads,2);
});
test('GitHub command failures retain stage and exit metadata without exposing credential output',async t=>{
 const f=fixture(t,async()=>({state:'failed',exitCode:1,stdout:'secret=never-publish-this',output:'token=never-publish-this'}));
 const r=await f.run();assert.equal(r.status,'unconfirmed');assert.equal(r.diagnostics[0].stage,'lookup');assert.equal(r.diagnostics[0].code,'command_failed');assert.equal(r.diagnostics[0].exitCode,1);assert.doesNotMatch(JSON.stringify(r),/never-publish/);assert.equal(f.calls.length,2);
});
test('GitHub malformed, truncated and hostile lookup responses never authorize creation',async t=>{
 for(const value of [{stdout:'invalid json'},{stdout:'[]',truncated:true},{stdout:JSON.stringify([{url:'https://attacker.invalid/pull/177',headRefOid:head}])},{stdout:JSON.stringify([{url,headRefOid:null}])}]){
  await t.test(JSON.stringify(value),async t=>{const f=fixture(t,async()=>value);const r=await f.run();assert.equal(r.status,'unconfirmed');assert.equal(r.diagnostics[0].code,'invalid_response');assert.equal(f.calls.filter(a=>a[1]==='create').length,0);});
 }
});
test('GitHub can create a PR and distinguishes URL confirmation from head verification',async t=>{
 const f=fixture(t,async argv=>({stdout:argv[1]==='list'?'[]':url+'\n'}));const r=await f.run();assert.equal(r.status,'created');assert.equal(r.url,url);assert.equal(r.headVerified,false);assert.equal(f.calls.filter(a=>a[1]==='create').length,1);
});
test('GitHub reconciles a timed-out creation by lookup without repeating a mutation',async t=>{
 let lists=0;const f=fixture(t,async argv=>argv[1]==='create'?{state:'timed_out',exitCode:null,signal:'SIGTERM'}:{stdout:++lists===1?'[]':JSON.stringify([{url,headRefOid:head}])});
 const r=await f.run();assert.equal(r.status,'existing');assert.equal(r.url,url);assert.equal(r.headVerified,true);assert.equal(r.diagnostics[0].stage,'creation');assert.equal(r.diagnostics[0].code,'timed_out');assert.equal(f.calls.filter(a=>a[1]==='create').length,1);
});
test('GitHub discovery and authentication failures are explicit and cancellation is never swallowed',async t=>{
 const f=fixture(t,async()=>({stdout:'[]'}));
 t.mock.method(native,'nativeExecutable',async()=>{throw new Error('missing');});let r=await f.run();assert.equal(r.diagnostics[0].code,'cli_unavailable');assert.equal(f.calls.length,0);
 t.mock.method(native,'nativeExecutable',async()=>({path:'/fixture/gh'}));
 t.mock.method(native,'runNative',async()=>({state:'failed',exitCode:4,signal:null,output:'private-auth-data',truncated:false}));r=await f.run();assert.equal(r.diagnostics[0].code,'authentication_required');assert.equal(r.diagnostics[0].stage,'authentication');assert.doesNotMatch(JSON.stringify(r),/private-auth-data/);
 const controller=new AbortController();controller.abort();await assert.rejects(()=>new GitHubPullRequests().ensure(remote,target,'Title','Description',{signal:controller.signal}),{name:'AbortError'});
});
test('GitHub reports failed refresh while retaining the last verified existing PR identity',async t=>{
 let reads=0;const f=fixture(t,async()=>++reads===1?{stdout:JSON.stringify([{url,headRefOid:old}])}:{state:'failed',exitCode:1,output:'HTTP 403 forbidden private-data'});
 const r=await f.run();assert.equal(r.url,url);assert.equal(r.headVerified,false);assert.deepEqual(r.diagnostics.map(d=>d.code),['permission_denied','head_unconfirmed']);assert.doesNotMatch(JSON.stringify(r),/private-data/);
});
test('GitHub ambiguous PR identities never trigger creation or select a PR automatically',async t=>{
 const f=fixture(t,async()=>({stdout:JSON.stringify([{url,headRefOid:head},{url:remote.web+'/pull/178',headRefOid:head}])}));
 const r=await f.run();assert.equal(r.status,'unconfirmed');assert.equal(r.diagnostics[0].code,'ambiguous_pull_requests');assert.equal(r.url,undefined);assert.equal(f.calls.filter(a=>a[1]==='create').length,0);
});
test('GitHub transport failures retain actionable diagnostics and preserve cancellation during lookup',async t=>{
 const f=fixture(t,async()=>({throw:'private transport error'}));let r=await f.run();assert.equal(r.diagnostics[0].code,'transport_error');assert.equal(r.diagnostics[0].stage,'lookup');assert.doesNotMatch(JSON.stringify(r),/private transport/);
 const controller=new AbortController();t.mock.method(native,'runNative',async()=>{controller.abort();throw new Error('aborted');});
 await assert.rejects(()=>new GitHubPullRequests().ensure(remote,target,'Title','Description',{signal:controller.signal}),{name:'AbortError'});
});
