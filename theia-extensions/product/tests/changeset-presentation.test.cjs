const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {ChangeSetStore,hashText}=require('../lib/node/harness/modules/changesets');
const {ChangeSetArtifacts}=require('../lib/node/harness/modules/changeset-artifacts');
const {ChangeSetPresentation,changeSetResultContent}=require('../lib/node/harness/modules/changeset-presentation');
const {ProjectDocuments}=require('../lib/node/project-documents');
const {MarkdownChecklistProgress}=require('../lib/node/harness/modules/checklist-progress');
const {presentConversation}=require('../lib/common/conversation-document');
const {telegramEntry}=require('../lib/node/telegram/render');
const {checklistStatusLabels}=require('../lib/common/checklist');
async function fixture(t){const project=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gide-checklist-view-')));t.after(()=>fs.rm(project,{recursive:true,force:true}));await fs.writeFile(path.join(project,'project.theia-workspace'),'{}');const store=new ChangeSetStore(),service=new ProjectDocuments([new ChangeSetPresentation(store)]);await store.write(project,'work.md','# Plan\n\n- [ ] Write docs\n- [ ] Validate runtime\n- [ ] Open PR\n\n## Notes\nKeep this explanation.\n',[{repository:'back',paths:['app.ts']}],null);return{project,store,service};}
test('read-only ChangeSet presentation preserves file bytes and approved identity while distinguishing saved statuses',async t=>{
 const f=await fixture(t);let before=await f.store.read(f.project,'work.md');const artifact=await new ChangeSetArtifacts().read(f.project,before.path);
 await f.store.progress(f.project,'work.md',[{id:'item-1',status:'done',evidence:'Documentation inspected'},{id:'item-2',status:'blocked',evidence:'Needs isolated test machine'}],before.digest,before.planDigest);before=await f.store.read(f.project,'work.md');const raw=await fs.readFile(path.join(f.project,before.path),'utf8');
 const document=await f.service.read(f.project,before.path),items=document.blocks.filter(b=>b.kind==='checklist').flatMap(b=>b.items);
 assert.deepEqual(items.map(i=>i.status),['done','blocked','pending']);assert.match(JSON.stringify(document.blocks),/Needs isolated test machine/);assert.match(JSON.stringify(document.blocks),/Keep this explanation/);
 assert.doesNotMatch(JSON.stringify(document.blocks),/governed-scope|governed-changeset-progress|planDigest/);assert.equal(document.revision,hashText(raw));assert.equal(await fs.readFile(path.join(f.project,before.path),'utf8'),raw);assert.deepEqual(await new ChangeSetArtifacts().read(f.project,before.path),artifact);
 const current=await f.store.read(f.project,'work.md');await f.store.progress(f.project,'work.md',[{id:'item-2',status:'implemented',evidence:'Code exists; runtime confirmation missing'}],current.digest,current.planDigest);
 const next=await f.service.read(f.project,before.path);assert.notEqual(next.revision,document.revision);assert.equal(next.blocks.flatMap(b=>b.kind==='checklist'?b.items:[])[1].status,'implemented');assert.deepEqual(await new ChangeSetArtifacts().read(f.project,before.path),artifact);
});
test('presentation separates structural checklist entries from fenced examples and preserves surrounding Markdown',()=>{
 const codec=new MarkdownChecklistProgress(),plan='# Plan\n\n- [ ] Parent\n  continued\n  - [x] Child\n\nParagraph after list.\n\n```md\n- [ ] Example\n```\n';
 const items=codec.items(plan);items[0].status='implemented';items[0].evidence='Source read';const blocks=codec.sections(plan,items),actual=blocks.filter(b=>b.kind==='checklist').flatMap(b=>b.items);
 assert.deepEqual(actual.map(i=>i.status),['implemented','done']);assert.equal(actual[0].text,'Parent\ncontinued');const markdown=blocks.filter(b=>b.kind==='markdown').map(b=>b.text).join('');assert.match(markdown,/Paragraph after list/);assert.match(markdown,/- \[ \] Example/);assert.doesNotMatch(markdown,/\[ \] Parent|\[x\] Child/);assert.equal(plan.includes('- [ ] Parent'),true);
});
test('stale progress is explicitly marked instead of presenting earlier assessments as current',async t=>{
 const f=await fixture(t);let doc=await f.store.read(f.project,'work.md');await f.store.progress(f.project,'work.md',[{id:'item-1',status:'implemented',evidence:'Old implementation'}],doc.digest,doc.planDigest);
 const file=path.join(f.project,'changesets/work.md');await fs.writeFile(file,(await fs.readFile(file,'utf8')).replace('Write docs','Write different docs'));
 const document=await f.service.read(f.project,'changesets/work.md');const block=document.blocks.find(b=>b.kind==='checklist');assert.equal(block.stale,true);assert.equal(block.items[0].status,'pending');
});
test('registered document providers remain scoped and do not provide an arbitrary filesystem reader',async t=>{
 const f=await fixture(t);assert.equal(await f.service.canOpen(f.project,'changesets/work.md'),true);
 for(const name of ['../work.md','/etc/passwd','changesets/../work.md','changesets\\work.md','repositories/back/app.ts','context/index.json']){assert.equal(await f.service.canOpen(f.project,name),false);await assert.rejects(()=>f.service.read(f.project,name),/No presentation/);}
 await assert.rejects(()=>f.service.read(os.tmpdir(),'changesets/work.md'));
 const external=path.join(f.project,'outside.md');await fs.writeFile(external,'outside');await fs.symlink(external,path.join(f.project,'changesets/link.md'));await assert.rejects(()=>f.service.read(f.project,'changesets/link.md'));
 const custom=new ProjectDocuments([{id:'fixture',supports:name=>name==='reports/readme.txt',read:async(_project,name)=>({path:name,title:'Fixture',revision:'1',blocks:[{kind:'text',text:'Interface implementation'}]})}]);assert.equal((await custom.read(f.project,'reports/readme.txt')).title,'Fixture');assert.throws(()=>new ProjectDocuments([{id:'same',supports:()=>false},{id:'same',supports:()=>false}]),/Duplicate/);
});
test('IDE and Telegram show all statuses and evidence read-only, with unsafe text escaped and no raw JSON',()=>{
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{ConversationBlocks}=require('../lib/browser/conversation-entry');
 const items=Object.keys(checklistStatusLabels).map((status,n)=>({id:'item-'+n,text:status==='blocked'?'<script>unsafe</script>':'Task '+n,status,evidence:status==='blocked'?'Missing <b>server</b>':'Source evidence'}));
 const block={kind:'checklist',items,stale:true},html=renderToStaticMarkup(React.createElement(ConversationBlocks,{values:[block],onLink:()=>{}}));
 for(const label of Object.values(checklistStatusLabels))assert.ok(html.includes(label),label);assert.match(html,/Blocker/);assert.match(html,/Evidence/);assert.match(html,/earlier plan/);assert.doesNotMatch(html,/<input|<button|<script>|<b>server/);
 const entry={id:'a',createdAt:1,role:'system',kind:'tool',title:'Checklist',blocks:[block],actions:[]},telegram=telegramEntry(entry).join('\n');for(const label of Object.values(checklistStatusLabels))assert.ok(telegram.includes(label),label);assert.match(telegram,/blockquote expandable/);assert.doesNotMatch(telegram,/<script>|<b>server/);assert.match(telegram,/&lt;script&gt;/);
});
test('tool result semantics carry the same saved assessments without changing decisions or approval controls',()=>{
 const items=[{id:'item-1',text:'Docs',status:'done',evidence:'Read documentation'},{id:'item-2',text:'Runtime',status:'blocked',evidence:'No test machine'}],action={id:'progress',tool:'changesets',method:'progress',state:'succeeded',createdAt:1,args:{},result:JSON.stringify({path:'changesets/work.md',items})};
 action.content=changeSetResultContent(action);const snapshot={task:{id:'t',projectPath:'/p',executionId:'e',title:'Task',state:'completed',createdAt:1,updatedAt:2},messages:[],actions:[action],interactions:[],runs:[]};const document=presentConversation(snapshot);assert.deepEqual(document.entries[0].blocks[1].blocks[0].items,items);assert.equal(document.entries[0].actions.length,0);assert.equal(items[1].status,'blocked');
 assert.deepEqual(changeSetResultContent({...action,result:'invalid JSON'}),[]);assert.deepEqual(changeSetResultContent({...action,result:JSON.stringify({path:'../private.md',items})}),[]);
});
