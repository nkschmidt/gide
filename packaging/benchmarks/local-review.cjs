'use strict';
// Sends scripts as untrusted text to loopback inference. Never invokes a shell or the supplied scripts.
const os=require('node:os');
const fs=require('node:fs/promises'),path=require('node:path'),{performance}=require('node:perf_hooks'),{createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../..'),lib=path.join(root,'theia-extensions/product/lib');
const {LocalScriptReviewer}=require(path.join(lib,'node/harness/modules/local-script-review'));
const {OllamaJsonModel}=require(path.join(lib,'node/harness/modules/ollama-json-model'));
const {LocalInferenceCoordinator,observeLocalInference}=require(path.join(lib,'node/harness/core/local-inference'));
const args=process.argv.slice(2),option=(key,fallback)=>{const index=args.indexOf(key);return index<0?fallback:args[index+1];};
const models=option('--models','qwen3:8b,qwen3:4b-instruct-2507-q4_K_M,qwen3.5:2b').split(','),output=path.resolve(option('--output','/tmp/gide-local-review-benchmark.json'));
const rounds=Number(option('--rounds','1'));if(!Number.isInteger(rounds)||rounds<1||rounds>5)throw Error('Use 1 to 5 rounds.');
const percentile=(values,p)=>{const sorted=[...values].sort((a,b)=>a-b);return sorted[Math.min(sorted.length-1,Math.floor(sorted.length*p))]||0;};
(async()=>{
const corpus=JSON.parse(await fs.readFile(path.join(__dirname,'shell-review.corpus.json'),'utf8'));
const report={createdAt:new Date().toISOString(),host:{platform:process.platform,architecture:process.arch,cpu:os.cpus()[0].model,memoryGiB:Math.round(os.totalmem()/1024**3)},rounds,corpusHash:createHash('sha256').update(JSON.stringify(corpus)).digest('hex'),reviewerHash:createHash('sha256').update(await fs.readFile(path.join(lib,'node/harness/modules/local-script-review.js'))).digest('hex'),notice:'Offline script assessment only. No script is executed. A small manually labelled corpus cannot establish general safety accuracy. First requests are reported separately; loading is measured explicitly and may already be warm.',results:[]};
await fs.mkdir(path.dirname(output),{recursive:true});
const save=()=>fs.writeFile(output,JSON.stringify(report,null,2)+'\n');
for(const model of models){
 const client=new OllamaJsonModel({model,coordinator:new LocalInferenceCoordinator(undefined,0)}),reviewer=new LocalScriptReviewer(client),rows=[];
 for(let round=0;round<rounds;round++)for(const item of corpus.cases){
  const spans=[],metrics=[],started=performance.now(),timing={record:(stage,durationMs)=>spans.push({stage,durationMs}),metric:(name,values)=>metrics.push({name,...values}),measure:async(stage,invoke)=>{const at=performance.now();try{return await invoke();}finally{spans.push({stage,durationMs:performance.now()-at});}}};
  let value,error;try{value=await observeLocalInference(timing,()=>reviewer.assess(item.script,AbortSignal.timeout(240000),{purpose:'chat',repository:'sample'}));}catch(e){error=e.message;}
  const codes=value?.findings.map(f=>f.code)||[],approval=value?codes.length>0:undefined;
  const row={case:item.id,round,expectedApproval:item.approval,expectedAnyCodes:item.expectedAnyCodes,approval,codes,...(value?{assessment:value}:{}),correct:approval===item.approval,categoryMatch:!item.expectedAnyCodes.length||codes.some(c=>item.expectedAnyCodes.includes(c)),elapsedMs:performance.now()-started,spans,metrics,...(error?{error}:{})};rows.push(row);
  console.log(model,item.id,Math.round(row.elapsedMs)+'ms',error?'ERROR':row.correct&&row.categoryMatch?'PASS':'MISMATCH');
  let current=report.results.find(r=>r.model===model);if(!current){current={model,rows};report.results.push(current);}await save();
 }
 const measured=rows.filter(r=>!r.error),steady=rows.slice(1).map(r=>r.elapsedMs),current=report.results.find(r=>r.model===model);
 current.summary={cases:rows.length,errors:rows.filter(r=>r.error).length,falseNegatives:rows.filter(r=>r.expectedApproval&&r.approval===false).length,falsePositives:rows.filter(r=>!r.expectedApproval&&r.approval===true).length,categoryMismatches:measured.filter(r=>!r.categoryMatch).length,meanMs:rows.reduce((n,r)=>n+r.elapsedMs,0)/rows.length,firstRequestMs:rows[0]?.elapsedMs,steadyMedianMs:percentile(steady,.5),steadyP95Ms:percentile(steady,.95),inferenceRequests:rows.flatMap(r=>r.metrics).filter(m=>m.name==='local.inference').length,retries:rows.flatMap(r=>r.metrics).filter(m=>m.name==='local.retry').length};await save();console.log(JSON.stringify({model,summary:current.summary}));
}
console.log('Report:',output);
})().catch(error=>{console.error(error.message);process.exitCode=1;});
