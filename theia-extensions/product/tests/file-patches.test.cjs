const {test}=require('node:test'),assert=require('node:assert/strict');
const {UnifiedFilePatch}=require('../lib/node/harness/modules/file-patches');
const patcher=new UnifiedFilePatch(),apply=(source,patch,path='src/example.ts')=>patcher.apply(path,source,patch);

test('unified hunks change only exact source positions and support insertions, deletions and multiple hunks',()=>{
 const source='one\ntwo\nthree\nfour\nfive\n';
 assert.equal(apply(source,'@@ -1,2 +1,3 @@\n one\n-two\n+second\n+extra\n@@ -4,2 +5 @@\n four\n-five\n'),'one\nsecond\nextra\nthree\nfour\n');
 assert.equal(apply(source,'@@ -0,0 +1 @@\n+first\n'),'first\n'+source);
 assert.equal(apply(source,'@@ -5,0 +6 @@\n+last\n'),source+'last\n');
 assert.throws(()=>apply(source,'@@ -2 +2 @@\n-one\n+changed\n'),/do not match current/);
});
test('single-file headers bind the declared target and Git index headers are informational only',()=>{
 const source='old\n',patch='diff --git a/src/example.ts b/src/example.ts\nindex abcdef0..abcdef1 100755\n--- a/src/example.ts\n+++ b/src/example.ts\n@@ -1 +1 @@ optional heading\n-old\n+new\n';
 assert.equal(apply(source,patch),'new\n');
 assert.equal(apply(source,'--- src/example.ts\told timestamp\n+++ src/example.ts\tnew timestamp\n@@ -1 +1 @@\n-old\n+new\n'),'new\n');
 assert.equal(apply(source,'--- "a/folder/a b.ts"\n+++ "b/folder/a b.ts"\n@@ -1 +1 @@\n-old\n+new\n','folder/a b.ts'),'new\n');
 for(const name of ['../outside','/tmp/outside','.git/config','other.ts'])assert.throws(()=>apply(source,patch.replace('+++ b/src/example.ts','+++ '+name)),/Header paths/);
 assert.throws(()=>apply(source,patch.replace('diff --git a/src/example.ts','diff --git a/other.ts')),/diff target/);
});
test('explicit /dev/null headers create or delete, without selecting another file',()=>{
 const create='--- /dev/null\n+++ b/src/example.ts\n@@ -0,0 +1,2 @@\n+first\n+second\n';
 assert.equal(apply(undefined,create),'first\nsecond\n');
 assert.equal(apply('first\nsecond\n','--- a/src/example.ts\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-first\n-second\n'),null);
 assert.throws(()=>apply('exists\n',create),/current file operation/);
 assert.throws(()=>apply(undefined,'@@ -0,0 +1 @@\n+new\n'),/explicit file headers/);
 assert.throws(()=>apply('first\nsecond\n','--- a/src/example.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-first\n'),/complete file/);
});
test('UTF-8 BOM, CRLF and untouched mixed endings survive; new lines follow local endings',()=>{
 assert.equal(apply('\uFEFFone\r\ntwo\r\n','@@ -1,2 +1,2 @@\n one\n-two\n+два 🦊\n'),'\uFEFFone\r\nдва 🦊\r\n');
 assert.equal(apply('\uFEFFone\r\n','@@ -1 +1 @@\r\n-\uFEFFone\r\n+\uFEFFtwo\r\n'),'\uFEFFtwo\r\n');
 assert.equal(apply('one\ntwo\r\nthree\n','@@ -2 +2 @@\n-two\n+second\n'),'one\nsecond\r\nthree\n');
});
test('final-newline markers must describe both the exact original and resulting file',()=>{
 assert.equal(apply('old','@@ -1 +1 @@\n-old\n\\ No newline at end of file\n+new\n\\ No newline at end of file'),'new');
 assert.equal(apply('old','@@ -1 +1 @@\n-old\n\\ No newline at end of file\n+new\n'),'new\n');
 assert.equal(apply('old\n','@@ -1 +1 @@\n-old\n+new\n\\ No newline at end of file\n'),'new');
 assert.throws(()=>apply('old','@@ -1 +1 @@\n-old\n+new\n'),/final newline/);
 assert.throws(()=>apply('old\ntail\n','@@ -1 +1 @@\n-old\n+new\n\\ No newline at end of file\n'),/end of the resulting/);
});
test('malformed, overlapping, multi-file, binary and mode-changing diffs are rejected as a whole',()=>{
 for(const patch of [
  '',null,'not a diff','@@ -1,2 +1 @@\n-old\n+new\n','@@ -1 +2 @@\n-old\n+new\n',
  '@@ -1 +1 @@\n-old\n+new\n@@ -1 +1 @@\n-old\n+again\n',
  '@@ -1 +1 @@\n-old\n+new\n--- a/other.ts\n+++ b/other.ts\n@@ -1 +1 @@\n-old\n+bad\n',
  'GIT binary patch\nliteral 10\nabc','old mode 100644\nnew mode 100755\n',
  '@@ -0 +1 @@\n-old\n+new\n','@@ -9999999999999999999 +1 @@\n-old\n+new\n',
  '@@ -1 +1 @@\n old\n','@@ -1 +1 @@\n\\ No newline at end of file\n-old\n+new\n',
  '@@ -1 +1 @@\n-old\n+\0\n'
 ])assert.throws(()=>apply('old\n',patch),/Invalid file patch/);
});
test('bounded source/result handling does not overflow calls or accept oversized output',()=>{
 const source='\n'.repeat(131071);assert.equal(apply(source,'@@ -131071 +131071 @@\n-\n+x\n').length,131072);
 assert.throws(()=>apply(source,'@@ -131071 +131071 @@\n-\n+xx\n'),/128 KiB/);
 assert.throws(()=>apply('old\n','x'.repeat(131073)),/128 KiB/);
});
test('real unified diffs reconstruct varied Unicode files, including several distant edits and newline changes',async t=>{
 const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-unified-diff-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 for(let variant=0;variant<24;variant++){
  const before=Array.from({length:32},(_,n)=>`line ${n}: текст 🦊 ${n%3?'':'--- @@ +'}`),after=[...before];
  after.splice(2,variant%3,`added ${variant}`);after[15]='changed middle\tvalue';after.splice(26,2);after.push('last line');
  const source=before.join('\n')+(variant%2?'':'\n'),expected=after.join('\n')+(variant%3?'\n':'');
  await fs.writeFile(path.join(root,'before'),source);await fs.writeFile(path.join(root,'after'),expected);
  const diff=spawnSync('git',['diff','--no-index','--no-ext-diff','--no-textconv','--no-color','--text','--','before','after'],{cwd:root,encoding:'utf8'});assert.equal(diff.status,1,diff.stderr);
  const patch=diff.stdout.replace(/^diff --git .*$/m,'diff --git a/src/example.ts b/src/example.ts').replace(/^--- .*$/m,'--- a/src/example.ts').replace(/^\+\+\+ .*$/m,'+++ b/src/example.ts');
  assert.equal(apply(source,patch),expected,`variant ${variant}`);
 }
});
