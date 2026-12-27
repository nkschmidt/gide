const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {ChangeSetStore,hashText}=require('../lib/node/harness/modules/changesets');
const {MarkdownChecklistProgress}=require('../lib/node/harness/modules/checklist-progress');
const {ChangeSetArtifacts}=require('../lib/node/harness/modules/changeset-artifacts');
const {registerCleanup}=require('./test-cleanup.cjs');
async function fixture(t,body='- [ ] Implement\n- [ ] Verify\n- [X] Existing checked item\n'){
 const project=await fs.mkdtemp(path.join(os.tmpdir(),'gide-progress-'));
 registerCleanup(t,()=>fs.rm(project,{recursive:true,force:true}));
 const store=new ChangeSetStore();await store.write(project,'work.md',body,[{repository:'back',paths:['app.ts']}],null);
 return{store,project,read:()=>store.read(project,'work.md'),update:async(updates,read)=>{const doc=read||await store.read(project,'work.md');return store.progress(project,'work.md',updates,doc.digest,doc.planDigest);}};
}
const update=(id,status,evidence='')=>({id,status,evidence});

test('structural checklist parsing excludes code, inline examples, escaped markers and later paragraphs',()=>{
 const codec=new MarkdownChecklistProgress();
 const plan='- [ ] Parent\n  continued\n  - [x] Child\n> 1. [ ] Quoted\n\n- Ordinary paragraph\n\n  [ ] Not a task\n\n- \\[ ] Escaped\n\n`- [ ] Inline`\n\n```md\n- [ ] Fenced\n```\n\n    - [ ] Indented code\n';
 const items=codec.items(plan);assert.deepEqual(items.map(i=>[i.id,i.status]),[['item-1','pending'],['item-2','done'],['item-3','pending']]);
 const next=codec.update(plan,undefined,hashText(plan),[update('item-3','done','Reviewed quote')]);
 assert.match(next.plan,/> 1\. \[x\] Quoted/);assert.match(next.plan,/- \[ \] Fenced/);assert.equal(codec.approvalContent(next.plan,next.progress),plan);
});

test('progress batches update actual Markdown while preserving the original approved digest, notes and checked-case baseline',async t=>{
 const f=await fixture(t);let before=await f.read();const artifact=await new ChangeSetArtifacts().read(f.project,before.path);
 await f.store.notes(f.project,'work.md','Existing verification history.',before.digest);before=await f.read();
 const changed=await f.update([update('item-1','implemented','app.ts updated; tests pending'),update('item-2','done','npm test: 16 passed'),update('item-3','pending','Recheck after edits')],before);
 const after=await f.read();assert.notEqual(after.digest,before.digest);assert.equal(changed.planDigest,before.planDigest);assert.equal(after.planDigest,before.planDigest);assert.equal(after.progressStale,false);
 assert.match(after.plan,/- \[ \] Implement\n- \[x\] Verify\n- \[ \] Existing/);assert.match(after.executionNotes,/Existing verification history/);
 assert.equal(after.items[0].status,'implemented');assert.equal(after.items[1].evidence,'npm test: 16 passed');assert.deepEqual(await new ChangeSetArtifacts().read(f.project,before.path),artifact);
 const reopened=new ChangeSetStore();assert.deepEqual((await reopened.read(f.project,'work.md')).items,after.items);
 await f.store.notes(f.project,'work.md','Updated notes.',after.digest);const noted=await f.read();assert.equal(noted.planDigest,before.planDigest);assert.deepEqual(noted.items,after.items);
 await f.update([update('item-2','blocked','Tests failed after rework')]);const rework=await f.read();assert.match(rework.plan,/- \[ \] Verify/);assert.equal(rework.items[1].status,'blocked');assert.equal(rework.planDigest,before.planDigest);
});

test('existing documents keep byte-exact artifact identity before the first progress update, including CRLF and non-ASCII text',async t=>{
 const f=await fixture(t,'# План\r\n\r\n- [X] Готово\r\n- [ ] Проверка\r\n');const before=await f.read();assert.equal(before.planDigest,hashText(before.body));
 await f.update([update('item-1','pending','Повторная проверка'),update('item-2','done','Проверено')],before);const after=await f.read();assert.equal(after.planDigest,before.planDigest);assert.match(after.plan,/- \[ \] Готово\r\n- \[x\] Проверка\r\n/);
});

for(const [label,edit] of [
 ['text',s=>s.replace('Implement','Change the scope')],
 ['scope',s=>s.replace('app.ts','other.ts')],
 ['reorder',s=>s.replace('- [x] Implement\n- [ ] Verify','- [ ] Verify\n- [x] Implement')],
 ['new item',s=>s.replace('- [ ] Verify','- [ ] New work\n- [ ] Verify')],
 ['deleted item',s=>s.replace('- [ ] Verify\n','')]
])test(`real ${label} changes invalidate the artifact and cannot reuse old progress`,async t=>{
 const f=await fixture(t);const original=await f.read();await f.update([update('item-1','done','Source inspected')]);
 const file=path.join(f.project,'changesets/work.md');await fs.writeFile(file,edit(await fs.readFile(file,'utf8')));
 const after=await f.read();assert.notEqual(after.planDigest,original.planDigest);assert.equal(after.progressStale,true);
 await assert.rejects(()=>f.update([update('item-1','done','Cannot reuse approval')],after),/changed/);
});

test('stale full/plan digests and concurrent writers cannot lose progress or notes',async t=>{
 const f=await fixture(t);const before=await f.read();const results=await Promise.allSettled([f.update([update('item-1','in_progress')],before),f.update([update('item-2','blocked','Unavailable check')],before)]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.match(results.find(r=>r.status==='rejected').reason.message,/changed/);
 await assert.rejects(()=>f.store.notes(f.project,'work.md','Stale notes',before.digest),/changed/);
 const current=await f.read();await assert.rejects(()=>f.store.progress(f.project,'work.md',[update('item-2','pending')],current.digest,'0'.repeat(64)),/changed/);
});

test('invalid updates are atomic and cannot add items, change text or assert done without evidence',async t=>{
 const f=await fixture(t);const before=await f.read();
 for(const updates of [[],[update('missing','done','Evidence')],[update('item-1','done')],[update('item-1','unknown')],[update('item-1','pending'),update('item-1','done','Evidence')],[{...update('item-1','done','Evidence'),text:'Altered requirement'}],[update('item-1','done','a'.repeat(1001))]]){
  await assert.rejects(()=>f.update(updates,before));assert.equal((await f.read()).body,before.body);
 }
});

test('evidence cannot inject document sections and ordinary plan revisions retain notes',async t=>{
 const f=await fixture(t);let current=await f.read();await f.store.notes(f.project,'work.md','Keep original observations.',current.digest);
 await f.update([update('item-1','done','Observed -->\n<!-- governed-execution-notes -->\n<script>')]);current=await f.read();assert.match(current.items[0].evidence,/<script>/);assert.equal(current.progressStale,false);
 await f.store.write(f.project,'work.md','- [ ] New approved approach',current.scope,current.digest);const revised=await f.read();assert.notEqual(revised.planDigest,current.planDigest);assert.match(revised.executionNotes,/Keep original observations/);assert.deepEqual(revised.items.map(i=>i.status),['pending']);
 for(const marker of ['<!-- governed-changeset-progress','<!-- governed-execution-notes','<!-- governed-scope:'])await assert.rejects(()=>f.store.notes(f.project,'work.md',marker,revised.digest),/notes/);
});
