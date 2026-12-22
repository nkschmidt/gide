const {test}=require('node:test');const assert=require('node:assert/strict');const {registerCleanup}=require('./test-cleanup.cjs');
test('nested fixtures release databases before outer directories and still finish cleanup on failure',async()=>{
 let finish;const context={after:callback=>{assert.equal(finish,undefined);finish=callback;}};const seen=[];
 registerCleanup(context,()=>seen.push('directory'));registerCleanup(context,()=>{seen.push('database');throw Error('close failed');});registerCleanup(context,async()=>seen.push('runtime'));
 await assert.rejects(finish,/Fixture cleanup failed/);assert.deepEqual(seen,['runtime','database','directory']);
});
