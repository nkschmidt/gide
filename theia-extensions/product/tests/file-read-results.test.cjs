const {test}=require('node:test');const assert=require('node:assert/strict');
const {ReadFilesExecutor}=require('../lib/node/harness/modules/file-tools');
const {observedActionSources}=require('../lib/node/harness/modules/observed-sources');
const {fileReadResults}=require('../lib/common/file-read-result');
const file='repositories/back/app.ts';
const action={id:'read',tool:'files',handlerTool:'files_read',args:{paths:[file]},state:'succeeded',prepared:{files:[{inputPath:file,repository:'back',digest:'verified-digest'}]},result:JSON.stringify({files:[{path:file,content:'source',digest:'verified-digest'}]})};
test('read outcome semantics ignore contradictory UI fields and retain per-file errors',()=>{
 const tool=new ReadFilesExecutor();
 assert.equal(tool.results.outcome({...action,readFiles:[{path:file,status:'failed'}]}).status,'succeeded');
 const failed={...action,result:JSON.stringify({files:[{path:file,error:'Access denied'}]}),readFiles:[{path:file,status:'read'}]};
 assert.equal(tool.results.outcome(failed).status,'failed');assert.equal(tool.results.project(failed).readFiles[0].status,'failed');
 assert.equal(tool.results.outcome({...action,result:'malformed'}).status,'failed');
 assert.equal(tool.results.project({...action,state:'failed',result:undefined,error:'Changed after review'}).readFiles[0].error,'Changed after review');
 assert.equal(fileReadResults('{"files":[{"path":"missing-outcome"}]}'),undefined);
});
test('source evidence requires actual saved reads in the requested repository, not UI success or arguments',()=>{
 assert.equal(observedActionSources(action,'back').length,1);
 assert.equal(observedActionSources({...action,tool:'renamed_user_tool'},'back').length,1);
 for(const invalid of [{...action,state:'failed'},{...action,result:undefined,readFiles:[{path:file,status:'read'}]},{...action,prepared:{files:[]}},{...action,args:{repository:'back'},handlerTool:'other'},{...action,result:JSON.stringify({files:[{path:file,error:'Not read'}]})}])assert.deepEqual(observedActionSources(invalid,'back'),[]);
 assert.deepEqual(observedActionSources(action,'other'),[]);
});
