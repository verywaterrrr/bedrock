import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';

async function acceptTestAIConsent(base){
 const response=await fetch(base+'/api/ai-consent',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({accepted:true})});
 assert.equal(response.status,200);
}

test('the local chat API uses Dify and persists the returned reply without exposing its key',async()=>{
 let received;
 const fake=createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;received=JSON.parse(raw);res.writeHead(200,{'content-type':'text/event-stream'});res.end('data: {"event":"message","answer":"Dify reply","conversation_id":"conv"}\n\ndata: {"event":"message_end","conversation_id":"conv"}\n\n');});
 await new Promise(r=>fake.listen(0,'127.0.0.1',r));
 const folder=await mkdtemp(path.join(tmpdir(),'bedrock-dify-http-'));await mkdir(path.join(folder,'root'));
 const port=25000+Math.floor(Math.random()*1000),base='http://127.0.0.1:'+port;
 const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,BEDROCK_ROOT:path.join(folder,'root'),BEDROCK_DATA:path.join(folder,'data'),BEDROCK_PORT:String(port),BEDROCK_DIFY_URL:`http://127.0.0.1:${fake.address().port}/v1`,BEDROCK_DIFY_KEY:'fixture-secret',BEDROCK_DIFY_ALLOW_INSECURE_LOCALHOST:'1'},stdio:'ignore'});
 try{
  let ready=false;for(let i=0;i<80;i++){try{ready=(await fetch(base+'/api/health')).ok;}catch{}if(ready)break;await new Promise(r=>setTimeout(r,50));}assert.equal(ready,true);await acceptTestAIConsent(base);
  const response=await fetch(base+'/api/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text:'Hello',files:[]})});assert.equal(response.status,200);
  let messages=[];for(let i=0;i<80;i++){messages=await(await fetch(base+'/api/messages')).json();if(messages.some(m=>m.text==='Dify reply'))break;await new Promise(r=>setTimeout(r,30));}
  assert.match(received.query,/Hello/);assert.match(received.query,/workspace\.search/);assert.match(received.query,/workspace\.read/);assert.match(received.query,/workspace\.open/);assert.match(received.query,/workspace\.create/);assert.match(received.query,/workspace\.replace/);assert.match(received.query,/workspace\.trash/);assert.match(received.query,/recoverable trash/i);assert.match(received.query,/previously approved same-path read/i);assert.match(received.query,/Create previews show the complete content/i);assert.match(received.query,/Never request shell command, URL or account action/i);assert.ok(messages.some(m=>m.text==='Dify reply'));assert.doesNotMatch(JSON.stringify(messages),/fixture-secret/);
 }finally{if(child.exitCode===null){child.kill();await new Promise(r=>child.on('close',r));}await new Promise(r=>fake.close(r));}
});

test('the local chat API waits for explicit approval before sharing a file with Dify',async()=>{
 const proposal=JSON.stringify({kind:'tool_request',tool:'workspace.read',reason:'The requested definition is in this course note.',arguments:{path:'STUDIES/ECON/notes.md'}});
 const answer=JSON.stringify({kind:'answer',text:'Demand means willingness and ability to buy.'}),queries=[];let calls=0;
 const fake=createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);queries.push(body.query);const response=calls++===0?proposal:answer;res.writeHead(200,{'content-type':'text/event-stream'});res.end(`data: ${JSON.stringify({event:'message',answer:response,conversation_id:'approval-conversation'})}\n\ndata: ${JSON.stringify({event:'message_end',conversation_id:'approval-conversation'})}\n\n`);});
 await new Promise(r=>fake.listen(0,'127.0.0.1',r));
 const folder=await mkdtemp(path.join(tmpdir(),'bedrock-dify-approval-')),root=path.join(folder,'root');await mkdir(path.join(root,'STUDIES/ECON'),{recursive:true});await writeFile(path.join(root,'STUDIES/ECON/notes.md'),'Demand means willingness and ability to buy.');
 const port=27000+Math.floor(Math.random()*1000),base='http://127.0.0.1:'+port;
 const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,BEDROCK_ROOT:root,BEDROCK_DATA:path.join(folder,'data'),BEDROCK_PORT:String(port),BEDROCK_DIFY_URL:`http://127.0.0.1:${fake.address().port}/v1`,BEDROCK_DIFY_KEY:'fixture-secret',BEDROCK_DIFY_ALLOW_INSECURE_LOCALHOST:'1'},stdio:'ignore'});
 let stream;
 try{
  let ready=false;for(let i=0;i<80;i++){try{ready=(await fetch(base+'/api/health')).ok;}catch{}if(ready)break;await new Promise(r=>setTimeout(r,50));}assert.equal(ready,true);await acceptTestAIConsent(base);
  stream=await fetch(base+'/api/stream');const reader=stream.body.getReader(),decoder=new TextDecoder();let buffered='';
  const readUntil=async pattern=>{for(let i=0;i<30;i++){if(pattern.test(buffered))return buffered;const {value,done}=await reader.read();if(done)break;buffered+=decoder.decode(value,{stream:true});}throw new Error('Timed out waiting for '+pattern);};
  await fetch(base+'/api/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text:'What is the definition in my note?',files:[]})});
  const event=await readUntil(/event: tool-proposal\ndata: (.+)\n/),data=event.match(/event: tool-proposal\ndata: (.+)\n/)[1],request=JSON.parse(data);
  assert.equal(request.tool,'workspace.read');assert.equal(request.arguments.path,'STUDIES/ECON/notes.md');assert.equal(queries.length,1);
  const decision=await fetch(base+'/api/tool-decision',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:request.requestId,allow:true})});assert.deepEqual(await decision.json(),{accepted:true});
  await readUntil(/event: completed\ndata:/);assert.equal(calls,2);assert.match(queries[1],/Demand means willingness and ability to buy/);
  const messages=await(await fetch(base+'/api/messages')).json();assert.ok(messages.some(m=>m.text==='Demand means willingness and ability to buy.'));
 }finally{await stream?.body?.cancel().catch(()=>{});if(child.exitCode===null){child.kill();await new Promise(r=>child.on('close',r));}await new Promise(r=>fake.close(r));}
});

test('the local chat API does not create a file until the exact preview is approved',async()=>{
 const content='# Study summary\nDemand is willingness and ability to buy.';
 const proposal=JSON.stringify({kind:'tool_request',tool:'workspace.create',reason:'Save the requested summary.',arguments:{path:'STUDIES/ECON/summary.md',content}});
 const answer=JSON.stringify({kind:'answer',text:'Created STUDIES/ECON/summary.md.'}),queries=[];let calls=0;
 const fake=createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;queries.push(JSON.parse(raw).query);const response=calls++===0?proposal:answer;res.writeHead(200,{'content-type':'text/event-stream'});res.end(`data: ${JSON.stringify({event:'message',answer:response,conversation_id:'create-conversation'})}\n\ndata: ${JSON.stringify({event:'message_end',conversation_id:'create-conversation'})}\n\n`);});
 await new Promise(r=>fake.listen(0,'127.0.0.1',r));
 const folder=await mkdtemp(path.join(tmpdir(),'bedrock-dify-create-')),root=path.join(folder,'root');await mkdir(path.join(root,'STUDIES/ECON'),{recursive:true});
 const port=28000+Math.floor(Math.random()*1000),base='http://127.0.0.1:'+port;
 const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,BEDROCK_ROOT:root,BEDROCK_DATA:path.join(folder,'data'),BEDROCK_PORT:String(port),BEDROCK_DIFY_URL:`http://127.0.0.1:${fake.address().port}/v1`,BEDROCK_DIFY_KEY:'fixture-secret',BEDROCK_DIFY_ALLOW_INSECURE_LOCALHOST:'1'},stdio:'ignore'});
 let stream;
 try{
  let ready=false;for(let i=0;i<80;i++){try{ready=(await fetch(base+'/api/health')).ok;}catch{}if(ready)break;await new Promise(r=>setTimeout(r,50));}assert.equal(ready,true);await acceptTestAIConsent(base);
  stream=await fetch(base+'/api/stream');const reader=stream.body.getReader(),decoder=new TextDecoder();let buffered='';
  const readUntil=async pattern=>{for(let i=0;i<30;i++){if(pattern.test(buffered))return buffered;const {value,done}=await reader.read();if(done)break;buffered+=decoder.decode(value,{stream:true});}throw new Error('Timed out waiting for '+pattern);};
  await fetch(base+'/api/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text:'Create my summary file',files:[]})});
  const event=await readUntil(/event: tool-proposal\ndata: (.+)\n/),request=JSON.parse(event.match(/event: tool-proposal\ndata: (.+)\n/)[1]);
  assert.equal(request.tool,'workspace.create');assert.equal(request.arguments.path,'STUDIES/ECON/summary.md');assert.equal(request.arguments.content,content);assert.equal(queries.length,1);await assert.rejects(import('node:fs/promises').then(fs=>fs.access(path.join(root,request.arguments.path))));
  const decision=await fetch(base+'/api/tool-decision',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:request.requestId,allow:true})});assert.deepEqual(await decision.json(),{accepted:true});
  await readUntil(/event: completed\ndata:/);assert.equal(calls,2);assert.match(queries[1],/approved or declined the proposed workspace operation/i);assert.match(queries[1],/STUDIES\/ECON\/summary\.md/);assert.match(queries[1],/"created":true/);assert.doesNotMatch(queries[1],/Demand is willingness and ability to buy/);assert.equal(await (await import('node:fs/promises')).readFile(path.join(root,request.arguments.path),'utf8'),content);
 }finally{await stream?.body?.cancel().catch(()=>{});if(child.exitCode===null){child.kill();await new Promise(r=>child.on('close',r));}await new Promise(r=>fake.close(r));}
});

test('the local chat API previews and version-checks a replacement before writing',async()=>{
 const current='# Existing notes',proposed='# Corrected notes',revision=createHash('sha256').update(current).digest('hex');
 const readProposal=JSON.stringify({kind:'tool_request',tool:'workspace.read',reason:'Read the note before editing it.',arguments:{path:'STUDIES/ECON/notes.md'}});
 const replaceProposal=JSON.stringify({kind:'tool_request',tool:'workspace.replace',reason:'Apply the requested correction.',arguments:{path:'STUDIES/ECON/notes.md',revision,content:proposed}});
 const answer=JSON.stringify({kind:'answer',text:'I updated the note.'}),queries=[];let calls=0;
 const fake=createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;queries.push(JSON.parse(raw).query);const response=[readProposal,replaceProposal,answer][calls++]||answer;res.writeHead(200,{'content-type':'text/event-stream'});res.end(`data: ${JSON.stringify({event:'message',answer:response,conversation_id:'replace-conversation'})}\n\ndata: ${JSON.stringify({event:'message_end',conversation_id:'replace-conversation'})}\n\n`);});
 await new Promise(r=>fake.listen(0,'127.0.0.1',r));
 const folder=await mkdtemp(path.join(tmpdir(),'bedrock-dify-replace-')),root=path.join(folder,'root');await mkdir(path.join(root,'STUDIES/ECON'),{recursive:true});await writeFile(path.join(root,'STUDIES/ECON/notes.md'),current);
 const port=29000+Math.floor(Math.random()*1000),base='http://127.0.0.1:'+port;
 const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,BEDROCK_ROOT:root,BEDROCK_DATA:path.join(folder,'data'),BEDROCK_PORT:String(port),BEDROCK_DIFY_URL:`http://127.0.0.1:${fake.address().port}/v1`,BEDROCK_DIFY_KEY:'fixture-secret',BEDROCK_DIFY_ALLOW_INSECURE_LOCALHOST:'1'},stdio:'ignore'});
 let stream;
 try{
  let ready=false;for(let i=0;i<80;i++){try{ready=(await fetch(base+'/api/health')).ok;}catch{}if(ready)break;await new Promise(r=>setTimeout(r,50));}assert.equal(ready,true);await acceptTestAIConsent(base);
  stream=await fetch(base+'/api/stream');const reader=stream.body.getReader(),decoder=new TextDecoder();let buffered='';
  const readUntil=async pattern=>{for(let i=0;i<40;i++){if(pattern.test(buffered))return buffered;const {value,done}=await reader.read();if(done)break;buffered+=decoder.decode(value,{stream:true});}throw new Error('Timed out waiting for '+pattern);};
  await fetch(base+'/api/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text:'Update the note',files:[]})});
  const approval=async()=>{const event=await readUntil(/event: tool-proposal\ndata: (.+)\n/),request=JSON.parse(event.match(/event: tool-proposal\ndata: (.+)\n/)[1]),end=event.indexOf('\n\n',event.indexOf('event: tool-proposal'));buffered=event.slice(end+2);return request;};
  const read=await approval();assert.equal(read.tool,'workspace.read');await fetch(base+'/api/tool-decision',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:read.requestId,allow:true})});
  const edit=await approval();assert.equal(edit.tool,'workspace.replace');assert.equal(edit.preview.currentContent,current);assert.equal(edit.preview.proposedContent,proposed);assert.equal(await (await import('node:fs/promises')).readFile(path.join(root,'STUDIES/ECON/notes.md'),'utf8'),current);
  await fetch(base+'/api/tool-decision',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:edit.requestId,allow:true})});await readUntil(/event: completed\ndata:/);
  assert.equal(await (await import('node:fs/promises')).readFile(path.join(root,'STUDIES/ECON/notes.md'),'utf8'),proposed);assert.equal(calls,3);assert.match(queries[2],/"updated":true/);assert.doesNotMatch(queries[2],/Existing notes|Corrected notes/);
 }finally{await stream?.body?.cancel().catch(()=>{});if(child.exitCode===null){child.kill();await new Promise(r=>child.on('close',r));}await new Promise(r=>fake.close(r));}
});

test('the local chat API moves a reviewed file to recoverable Trash only after approval',async()=>{
 const content='# Old notes\nKeep these for reference.',revision=createHash('sha256').update(content).digest('hex');
 const readProposal=JSON.stringify({kind:'tool_request',tool:'workspace.read',reason:'Review the note first.',arguments:{path:'STUDIES/ECON/old.md'}});
 const trashProposal=JSON.stringify({kind:'tool_request',tool:'workspace.trash',reason:'Move the reviewed note to Trash.',arguments:{path:'STUDIES/ECON/old.md',revision}});
 const answer=JSON.stringify({kind:'answer',text:'The note is in recoverable Trash.'}),queries=[];let calls=0;
 const fake=createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;queries.push(JSON.parse(raw).query);const response=[readProposal,trashProposal,answer][calls++]||answer;res.writeHead(200,{'content-type':'text/event-stream'});res.end(`data: ${JSON.stringify({event:'message',answer:response,conversation_id:'trash-conversation'})}\n\ndata: ${JSON.stringify({event:'message_end',conversation_id:'trash-conversation'})}\n\n`);});
 await new Promise(r=>fake.listen(0,'127.0.0.1',r));
 const folder=await mkdtemp(path.join(tmpdir(),'bedrock-dify-trash-')),root=path.join(folder,'root'),data=path.join(folder,'data');await mkdir(path.join(root,'STUDIES/ECON'),{recursive:true});await writeFile(path.join(root,'STUDIES/ECON/old.md'),content);
 const port=30000+Math.floor(Math.random()*1000),base='http://127.0.0.1:'+port;
 const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,BEDROCK_ROOT:root,BEDROCK_DATA:data,BEDROCK_PORT:String(port),BEDROCK_DIFY_URL:`http://127.0.0.1:${fake.address().port}/v1`,BEDROCK_DIFY_KEY:'fixture-secret',BEDROCK_DIFY_ALLOW_INSECURE_LOCALHOST:'1'},stdio:'ignore'});
 let stream;
 try{
  let ready=false;for(let i=0;i<80;i++){try{ready=(await fetch(base+'/api/health')).ok;}catch{}if(ready)break;await new Promise(r=>setTimeout(r,50));}assert.equal(ready,true);await acceptTestAIConsent(base);
  stream=await fetch(base+'/api/stream');const reader=stream.body.getReader(),decoder=new TextDecoder();let buffered='';
  const readUntil=async pattern=>{for(let i=0;i<40;i++){if(pattern.test(buffered))return buffered;const {value,done}=await reader.read();if(done)break;buffered+=decoder.decode(value,{stream:true});}throw new Error('Timed out waiting for '+pattern);};
  const approval=async()=>{const event=await readUntil(/event: tool-proposal\ndata: (.+)\n/),request=JSON.parse(event.match(/event: tool-proposal\ndata: (.+)\n/)[1]),end=event.indexOf('\n\n',event.indexOf('event: tool-proposal'));buffered=event.slice(end+2);return request;};
  await fetch(base+'/api/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text:'Move old.md to Trash',files:[]})});
  const read=await approval();assert.equal(read.tool,'workspace.read');await fetch(base+'/api/tool-decision',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:read.requestId,allow:true})});
  const trash=await approval();assert.equal(trash.tool,'workspace.trash');assert.equal(trash.preview.path,'STUDIES/ECON/old.md');assert.equal(trash.preview.characters,content.length);assert.equal(await(await import('node:fs/promises')).readFile(path.join(root,'STUDIES/ECON/old.md'),'utf8'),content);assert.deepEqual(await(await fetch(base+'/api/trash')).json(),[]);
  await fetch(base+'/api/tool-decision',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:trash.requestId,allow:true})});await readUntil(/event: completed\ndata:/);
  await assert.rejects((await import('node:fs/promises')).access(path.join(root,'STUDIES/ECON/old.md')));const entries=await(await fetch(base+'/api/trash')).json();assert.equal(entries.length,1);assert.equal(entries[0].path,'STUDIES/ECON/old.md');assert.equal(await(await import('node:fs/promises')).readFile(path.join(data,'trash',entries[0].id,'content'),'utf8'),content);
  assert.equal(calls,3);assert.match(queries[2],/"trashed":true/);assert.doesNotMatch(queries[2],/Old notes|Keep these for reference/);
 }finally{await stream?.body?.cancel().catch(()=>{});if(child.exitCode===null){child.kill();await new Promise(r=>child.on('close',r));}await new Promise(r=>fake.close(r));}
});

test('the local chat API opens one workspace page only after approval and UI acknowledgement',async()=>{
 const content='# Course notes';const proposal=JSON.stringify({kind:'tool_request',tool:'workspace.open',reason:'Open the note you requested.',arguments:{path:'STUDIES/ECON/notes.md'}}),answer=JSON.stringify({kind:'answer',text:'Opened the note in Bedrock.'}),queries=[];let calls=0;
 const fake=createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;queries.push(JSON.parse(raw).query);const response=[proposal,answer][calls++]||answer;res.writeHead(200,{'content-type':'text/event-stream'});res.end(`data: ${JSON.stringify({event:'message',answer:response,conversation_id:'open-conversation'})}\n\ndata: ${JSON.stringify({event:'message_end',conversation_id:'open-conversation'})}\n\n`);});
 await new Promise(r=>fake.listen(0,'127.0.0.1',r));const folder=await mkdtemp(path.join(tmpdir(),'bedrock-dify-open-')),root=path.join(folder,'root');await mkdir(path.join(root,'STUDIES/ECON'),{recursive:true});await writeFile(path.join(root,'STUDIES/ECON/notes.md'),content);
 const port=31000+Math.floor(Math.random()*1000),base='http://127.0.0.1:'+port,clientId='ui-fixture';
 const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,BEDROCK_ROOT:root,BEDROCK_DATA:path.join(folder,'data'),BEDROCK_PORT:String(port),BEDROCK_DIFY_URL:`http://127.0.0.1:${fake.address().port}/v1`,BEDROCK_DIFY_KEY:'fixture-secret',BEDROCK_DIFY_ALLOW_INSECURE_LOCALHOST:'1'},stdio:'ignore'});let stream;
 try{
  let ready=false;for(let i=0;i<80;i++){try{ready=(await fetch(base+'/api/health')).ok;}catch{}if(ready)break;await new Promise(r=>setTimeout(r,50));}assert.equal(ready,true);await acceptTestAIConsent(base);
  stream=await fetch(base+'/api/stream?'+new URLSearchParams({clientId}));const reader=stream.body.getReader(),decoder=new TextDecoder();let buffered='';
  const readUntil=async pattern=>{for(let i=0;i<40;i++){if(pattern.test(buffered))return buffered;const {value,done}=await reader.read();if(done)break;buffered+=decoder.decode(value,{stream:true});}throw new Error('Timed out waiting for '+pattern);};
  const readEvent=async name=>{const pattern=new RegExp('event: '+name+'\ndata: (.+)\n'),event=await readUntil(pattern),request=JSON.parse(event.match(pattern)[1]),end=event.indexOf('\n\n',event.indexOf('event: '+name));buffered=event.slice(end+2);return request;};
  await fetch(base+'/api/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({clientId,text:'Open my ECON note',files:[]})});
  const approval=await readEvent('tool-proposal');assert.equal(approval.tool,'workspace.open');assert.equal(approval.preview.path,'STUDIES/ECON/notes.md');assert.equal(calls,1);
  await fetch(base+'/api/tool-decision',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:approval.requestId,allow:true})});
  const request=await readEvent('open-pages');assert.equal(request.clientId,clientId);assert.equal(request.pages.length,1);assert.equal(request.pages[0].path,'STUDIES/ECON/notes.md');
  const ack=await fetch(base+'/api/page-opening-ack',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:request.id,clientId,keys:[request.pages[0].key]})});assert.deepEqual(await ack.json(),{accepted:true,opened:1});
  await readUntil(/event: completed\ndata:/);assert.equal(calls,2);assert.match(queries[1],/"opened":true/);assert.doesNotMatch(queries[1],/Course notes/);
 }finally{await stream?.body?.cancel().catch(()=>{});if(child.exitCode===null){child.kill();await new Promise(r=>child.on('close',r));}await new Promise(r=>fake.close(r));}
});

test('a new workspace starts without personal class schedules or automatic Google sync',async()=>{
 const folder=await mkdtemp(path.join(tmpdir(),'bedrock-clean-http-'));await mkdir(path.join(folder,'root'));
 const port=26000+Math.floor(Math.random()*1000),base='http://127.0.0.1:'+port;
 const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,BEDROCK_ROOT:path.join(folder,'root'),BEDROCK_DATA:path.join(folder,'data'),BEDROCK_PORT:String(port)},stdio:'ignore'});
 try{
  let ready=false;for(let i=0;i<80;i++){try{ready=(await fetch(base+'/api/health')).ok;}catch{}if(ready)break;await new Promise(r=>setTimeout(r,50));}assert.equal(ready,true);await acceptTestAIConsent(base);
  const schedule=await(await fetch(base+'/api/class-schedule')).json();assert.deepEqual(schedule.classes,[]);
  const {DatabaseSync}=await import('node:sqlite');const db=new DatabaseSync(path.join(folder,'data','bedrock.sqlite'));
  const setting=JSON.parse(db.prepare("SELECT value FROM records WHERE kind='settings' AND id='googleCalendar'").get().value);db.close();assert.equal(setting.enabled,false);
 }finally{if(child.exitCode===null){child.kill();await new Promise(r=>child.on('close',r));}}
});

test('welcome interface has a neutral workspace identity',async()=>{
 const html=await (await import('node:fs/promises')).readFile(new URL('../web/index.html',import.meta.url),'utf8');
 assert.doesNotMatch(html,/Arvin.s workspace|Local files · Mac/i);
 assert.match(html,/Your workspace/);
});
