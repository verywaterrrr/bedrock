import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,writeFile,rm,readFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import config from '../src/ai-provider.cjs';
import storage from '../src/ai-storage.cjs';
import {DirectAI,codexReply} from '../src/direct-ai.js';
import {DifyBridge} from '../src/dify-bridge.js';
import {saveAIConsent} from '../src/ai-consent.js';
import {scheduleEntries,configureClasses,expandClassSeries} from '../src/calendar.js';

test('local startup, provider defaults and public descriptor',()=>{
 assert.deepEqual(config.fromEnv({}),{provider:'off'});
 const ai=config.fromEnv({BEDROCK_AI_PROVIDER:'deepseek',BEDROCK_AI_KEY:'example'});
 assert.equal(ai.url,'https://api.deepseek.com');
 assert.equal(ai.model,'deepseek-flash');
 assert.equal(JSON.stringify(config.describe(ai)).includes('example'),false);
 for(const url of ['http://outside.example','https://u:p@host','https://example.com?x=1'])
  assert.throws(()=>config.validate({provider:'compatible',model:'test',url,key:'fake'}));
 assert.throws(()=>config.validate({provider:'compatible',model:'test',url:'https://example.org'}),/key/);
 assert.throws(()=>config.validate({provider:'custom'}));
});

test('secure provider storage persists, clears, and refuses plaintext fallback',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'provider-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const mock={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s.split('').reverse().join('')),decryptString:b=>b.toString().split('').reverse().join('')};
 const store=storage.providerStore(dir,mock);
 await store.save({provider:'deepseek',key:'example'});
 assert.equal((await store.load()).key,'example');
 assert.ok(!(await readFile(path.join(dir,'ai-provider.bin'),'utf8')).includes('example'));
 await store.save({provider:'off'});
 assert.equal((await store.load()).provider,'off');
 mock.getSelectedStorageBackend=()=>'basic_text';
 await assert.rejects(store.save({provider:'codex'}),/Secure storage/);
});

test('compatible endpoint enforces consent, supports tool follow-ups and resets context',async t=>{
 const received=[];
 const server=createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;
  received.push({path:req.url,auth:req.headers.authorization,...JSON.parse(raw)});
  const content=received.length===1?JSON.stringify({kind:'tool_request',tool:'workspace.read',reason:'Find definition',arguments:{path:'study.md'}}):JSON.stringify({kind:'answer',text:'A reply'});
  res.end(JSON.stringify({choices:[{message:{content}}]}));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(()=>server.close());
 const direct=config.validate({provider:'compatible',model:'fixture',url:'http://127.0.0.1:'+server.address().port+'/v1/',key:'fixture'});
 const records=new Map();
 const w={get:(k,i)=>records.get(k+i),put:(k,i,v)=>records.set(k+i,v)};
 const bridge=new DifyBridge(w,{direct,toolExecutor:async()=>({path:'study.md',text:'approved contents'})});
 await assert.rejects(bridge.ask('Explain'),/consent/);
 assert.equal(received.length,0);
 saveAIConsent(w,true);
 bridge.on('tool-proposal',p=>bridge.approveToolRequest(p.requestId,true));
 assert.equal((await bridge.ask('Explain')).text,'A reply');
 assert.equal(received[0].path,'/v1/chat/completions');
 assert.equal(received[0].auth,'Bearer fixture');
 assert.equal(received[1].messages.length,3);
 assert.match(received[1].messages[2].content,/approved contents/);
 bridge.direct.reset();
 await bridge.ask('New question');
 assert.equal(received[2].messages.length,1);
 const ai=new DirectAI(direct);
 await ai.chat({query:'one'});await ai.chat({query:'two'});
 assert.equal(received[4].messages.length,1);
});

test('Codex uses stdin and a temporary working folder with restricted flags',{skip:process.platform==='win32'},async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'fake-codex-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const bin=path.join(dir,'codex');
 await writeFile(bin,`#!/usr/bin/env node
const fs=require('fs'),args=process.argv.slice(2);
const prompt=fs.readFileSync(0,'utf8');
fs.writeFileSync(args[args.indexOf('--output-last-message')+1],JSON.stringify({args,prompt,cwd:process.cwd()}));`,{mode:0o700});
 const reply=JSON.parse(await codexReply([{role:'user',content:'sample text'}],'',new AbortController().signal,bin));
 assert.ok(reply.args.includes('--ephemeral')&&reply.args.includes('read-only')&&reply.args.includes('shell_tool'));
 assert.ok(!reply.args.join(' ').includes('sample text'));
 assert.match(reply.prompt,/sample text/);
 await assert.rejects(readFile(reply.cwd),{code:'ENOENT'});
});

test('a fresh calendar can add, edit and remove weekly classes',()=>{
 const course={title:'Lab',course:'BIO',location:'A',weekdays:[1],startTime:'09:00',endTime:'10:00'};
 const term={termStart:'2027-01-01',termEnd:'2027-01-14'};
 const rows=configureClasses({...term,patterns:scheduleEntries([course],[])});
 assert.equal(expandClassSeries(rows,term.termStart,term.termEnd).length,2);
 assert.equal(scheduleEntries([{...course,id:rows[0].id,title:'New'}],rows)[0].title,'New');
 assert.deepEqual(scheduleEntries([],rows),[]);
 assert.throws(()=>scheduleEntries([{...course,weekdays:[]}],[]));
 assert.throws(()=>scheduleEntries([{...course,endTime:'07:00'}],[]));
});

test('provider check sends a standalone prompt and keeps remote error content private',async t=>{
 const {checkProvider}=await import('../src/check-provider.js');
 let received;
 const server=createServer(async(req,res)=>{
   let body='';for await(const chunk of req)body+=chunk;
   received=JSON.parse(body);
   if(received.model==='denied'){res.writeHead(401);res.end('private provider detail');return;}
   res.end(JSON.stringify({choices:[{message:{content:'OK'}}]}));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(()=>server.close());
 const input={provider:'compatible',model:'fixture',url:'http://127.0.0.1:'+server.address().port+'/v1'};
 assert.match(await checkProvider(input),/Received a reply/);
 assert.deepEqual(received.messages,[{role:'user',content:'Reply with OK.'}]);
 await assert.rejects(checkProvider({...input,model:'denied'}),e=>e.message.startsWith('Access denied')&&!e.message.includes('private'));
});
