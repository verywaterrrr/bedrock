import {mkdtempPortable} from './temp-dir.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,stat} from 'node:fs/promises';
test('refresh exports only verified, current Bedrock Canvas cookies with private permissions',async()=>{
 const {refreshCanvasSession}=await import('../src/canvas-session.cjs');
 const dir=await mkdtempPortable('bedrock-session-'); let valid=true;
 let requested,host;const session={fetch:async(url)=>{requested=String(url);return new Response(valid?'while(1);{"id":42}':'<html>Login</html>');},cookies:{get:async({url})=>{host=url;return [{name:'valid',value:'fixture'},{name:'old',value:'expired',expirationDate:1}];},flushStore:async()=>{}}};
 assert.equal(await refreshCanvasSession(session,dir,'https://canvas.example.edu'),true);
 assert.equal(requested,'https://canvas.example.edu/api/v1/users/self/profile');assert.equal(host,'https://canvas.example.edu/');
 const file=dir+'/canvas-credentials.json'; const before=await readFile(file,'utf8');
 assert.equal(JSON.parse(before).cookie,'valid=fixture');assert.equal(JSON.parse(before).base,'https://canvas.example.edu');if(process.platform!=='win32')assert.equal((await stat(file)).mode&0o777,0o600);
 valid=false; assert.equal(await refreshCanvasSession(session,dir,'https://canvas.example.edu'),false);assert.equal(await readFile(file,'utf8'),before);
});
