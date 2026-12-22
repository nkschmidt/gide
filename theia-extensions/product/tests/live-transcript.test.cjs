const {test}=require('node:test');const assert=require('node:assert/strict');
const {LiveTranscript}=require('../lib/browser/speech/live-transcript');
test('shorter revisions replace tentative words immediately without duplicating a replayed prefix',()=>{
 const t=new LiveTranscript();t.accept('Проверяем архитектурный подход',false);
 t.stream('Проверь');assert.equal(t.text,'Проверь архитектурный подход');
 t.accept('Проверь проект',false);assert.equal(t.text,'Проверь проект');
 t.accept('Проверь проект и тесты',false);assert.equal(t.stable,'Проверь проект');assert.equal(t.tentative,'и тесты');
 t.accept('Проверь проект и запусти тесты',true);assert.equal(t.text,'Проверь проект и запусти тесты');assert.equal(t.tentative,'');
});
test('confidence stabilizes older words but leaves the audio edge tentative',()=>{
 const t=new LiveTranscript();t.accept('Проверь проект',false,[{text:'Проверь',end:500,confidence:0.99},{text:'проект',end:950,confidence:0.99}],1000);
 assert.equal(t.stable,'Проверь');assert.equal(t.tentative,'проект');
});
