const {test}=require('node:test');const assert=require('node:assert/strict');
const {JournalTaskReferences}=require('../lib/node/harness/core/task-references');
const message=(id,more={})=>({id,taskId:'task',role:'user',text:'Original evidence',createdAt:1,...more});
test('journal references remain stable across append and recovery, distinguish kinds and deduplicate results',()=>{
 const records=[message('first'),message('hidden',{localOnly:true}),message('tool',{role:'tool',resultRef:'result:canonical'}),message('same-output',{role:'tool',resultRef:'result:canonical'})];
 const refs=new JournalTaskReferences(records);assert.equal(refs.project('first'),'@m1');assert.equal(refs.project('result:canonical'),'@r3');assert.equal(refs.project('same-output','message'),'@m4');
 assert.equal(refs.resolve('@r3','result'),'result:canonical');assert.equal(refs.resolve('@r3','message'),undefined);assert.equal(refs.resolve('@m1','result'),undefined);assert.equal(refs.resolve('@m2','message'),undefined);assert.throws(()=>refs.project('hidden'),/outside/);
 const recovered=new JournalTaskReferences(JSON.parse(JSON.stringify([...records,message('new')])));assert.equal(recovered.project('first'),'@m1');assert.equal(recovered.project('result:canonical'),'@r3');assert.equal(recovered.resolve('@m999','message'),undefined);
});
test('canonical IDs shaped like handles cannot collide with projected addresses',()=>{
 const refs=new JournalTaskReferences([message('first'),message('@m1')]);assert.equal(refs.project('first'),'@@m1');assert.equal(refs.project('@m1'),'@@m2');assert.equal(refs.resolve('@@m2','message'),'@m1');assert.equal(refs.resolve('@m1','message'),undefined);
});
