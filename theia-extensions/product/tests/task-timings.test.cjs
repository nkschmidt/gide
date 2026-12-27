const {test}=require('node:test');const assert=require('node:assert/strict');const React=require('react');const {renderToStaticMarkup}=require('react-dom/server');
const {TaskTimings}=require('../lib/browser/task-timings');
test('Timing shows compaction benefits, input estimates and provider usage as separate observations',()=>{
 const html=renderToStaticMarkup(React.createElement(TaskTimings,{timings:[{stage:'context.wait',count:1,totalMs:2,maxMs:2}],usage:{calls:2,inputTokens:20000,cachedInputTokens:5000,outputTokens:1000},contextUsage:{preparations:8,reused:7,compactions:1,savedTokens:9000,last:{decision:'reused',reason:'below_trigger',afterTokens:20000,capacityTokens:48000,fixedTokens:8000,headroomTokens:28000,triggerTokens:38000,targetTokens:28000,checkpointVersion:4},lastCompaction:{reason:'headroom',beforeTokens:29000,afterTokens:20000,savedTokens:9000}}}));
 for(const value of ['7 reused of 8','1 summaries','9,000 estimated tokens','20,000 / 48,000','28,000','29,000','Full history is retained','Provider usage','5,000 cached','Context coordination wait'])assert.ok(html.includes(value),value);
 assert.ok(!html.includes('below_trigger'));assert.ok(!html.includes('context.wait'));
});

test('Timing exposes input components, incremental transport and batch/background metrics without raw input',()=>{
 const html=renderToStaticMarkup(React.createElement(TaskTimings,{timings:[{stage:'provider.catalog',count:1,totalMs:30,maxMs:30},{stage:'context.background_summarize',count:1,totalMs:100,maxMs:100}],contextUsage:{preparations:2,reused:2,compactions:1,savedTokens:9000,components:{stableTokens:1200,currentTokens:300,toolTokens:900},transport:{mode:'websocket',inputItems:20,sentItems:2,continuation:'reused'},batches:{responses:5,multiCallResponses:3,calls:9},background:{committed:1,discarded:0}}}));
 for(const value of ['Model catalog lookup','Background history summarization','stable instructions 1,200','current state 300','tool schemas 900','2 / 20 input items','3 of 5 responses','1 committed'])assert.ok(html.includes(value),value);
});
