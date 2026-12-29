import {mkdtempPortable} from './temp-dir.js';import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';import {spawn} from 'node:child_process';
test('study habits API persists valid surveys and rejects unsafe or stale plan actions',async()=>{
 const d=await mkdtempPortable('bedrock-habits-http-');await mkdir(d+'/root');const port=23000+Math.floor(Math.random()*1000),base='http://127.0.0.1:'+port;
 const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,BEDROCK_ROOT:d+'/root',BEDROCK_DATA:d+'/data',BEDROCK_PORT:String(port)},stdio:'ignore'});
 try{
  for(let i=0;i<50;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,50));}
  const post=(route,a,headers={})=>fetch(base+'/api/'+route,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(a)});
  const answers={frequency:'weekly',methods:['recall'],goals:['daily-habit'],days:[1,3,5],startTime:'19:00',endTime:'20:00',sessionMinutes:20,courses:['ECON2103']};
  assert.equal((await post('study-habits',answers)).status,200);
  assert.equal((await post('study-habits',{...answers,days:[]})).status,400);
  assert.equal((await post('study-habits',answers,{Origin:'https://example.com'})).status,403);
  const saved=await(await fetch(base+'/api/study-habits')).json();assert.equal(saved.survey.version,1);assert.deepEqual(saved.survey.days,[1,3,5]);
  for(const route of ['revision-plan-generate','revision-plan-apply','revision-plan-undo'])assert.equal((await fetch(base+'/api/'+route)).status,405);
  assert.equal((await post('revision-plan-apply',{id:'unknown'})).status,400);
  assert.deepEqual(await(await fetch(base+'/api/events')).json(),[]);
 }finally{if(child.exitCode===null){child.kill();await new Promise(r=>child.on('close',r));}}
});
test('local server serves UI and rejects unsafe mutations and cross-origin requests',async()=>{const d=await mkdtempPortable('bedrock-http-');await mkdir(d+'/root');const port=19000+Math.floor(Math.random()*1000),base='http://127.0.0.1:'+port;const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,BEDROCK_ROOT:d+'/root',BEDROCK_DATA:d+'/data',BEDROCK_PORT:String(port)},stdio:'ignore'});try{let ready=false;for(let i=0;i<50;i++){try{ready=(await fetch(base+'/api/bootstrap')).ok;}catch{}if(ready)break;await new Promise(r=>setTimeout(r,50));}assert.equal(ready,true);await writeFile(d+'/root/audio.wav','0123456789');const range=await fetch(base+'/documents/audio.wav',{headers:{Range:'bytes=2-4'}});assert.equal(range.status,206);assert.equal(await range.text(),'234');const suffix=await fetch(base+'/documents/audio.wav',{headers:{Range:'bytes=-2'}});assert.equal(await suffix.text(),'89');const page=await fetch(base);assert.equal(page.status,200);assert.match(await page.text(),/<title>Bedrock<\/title>/);assert.equal((await fetch(base+'/api/create')).status,405);assert.equal((await fetch(base+'/api/create',{method:'POST',headers:{Origin:'https://example.com','Content-Type':'application/json'},body:'{}'})).status,403);const r=await fetch(base+'/api/read?path='+encodeURIComponent('../private'));assert.equal(r.status,400);assert.equal((await fetch(base+'/documents/missing.css')).status,400);assert.equal((await fetch(base+'/api/health')).status,200);const controller=new AbortController();const stream=await fetch(base+'/api/stream',{signal:controller.signal});const reader=stream.body.getReader();await reader.read();await fetch(base+'/api/save-view',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'fixture',filter:{}})});const event=await Promise.race([reader.read(),new Promise((_,reject)=>setTimeout(()=>reject(Error('No change event')),2000))]);assert.match(new TextDecoder().decode(event.value),/event: change/);controller.abort();}finally{if(child.exitCode===null){child.kill();await new Promise(r=>child.on('close',r));}}});

test('bookmarks persist through the local API and invalid edits leave saved data intact',async()=>{
 const d=await mkdtempPortable('bedrock-bookmarks-http-');await mkdir(d+'/root');const port=21000+Math.floor(Math.random()*1000),base='http://127.0.0.1:'+port;
 const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,BEDROCK_ROOT:d+'/root',BEDROCK_DATA:d+'/data',BEDROCK_PORT:String(port)},stdio:'ignore'});
 try{for(let i=0;i<50;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,50));}
 const change=a=>fetch(base+'/api/bookmarks',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(a)});
 assert.equal((await change({op:'add',item:{type:'folder',title:'Courses',id:'courses'}})).status,200);
 const saved=await change({op:'add',item:{type:'bookmark',title:'My calendar',id:'calendar',parentId:'courses',page:{kind:'view',view:'calendar'}}});assert.equal(saved.status,200);
 assert.equal((await change({op:'move',id:'courses',parentId:'calendar'})).status,400);
 const items=await(await fetch(base+'/api/bookmarks')).json();assert.equal(items.length,2);assert.equal(items[1].parentId,'courses');assert.equal(items[1].page.view,'calendar');
 const cross=await fetch(base+'/api/bookmarks',{method:'POST',headers:{Origin:'https://example.com','Content-Type':'application/json'},body:'{}'});assert.equal(cross.status,403);
 await writeFile(d+'/root/summary.md','original summary');
 const mutate=(route,a,headers={})=>fetch(base+'/api/'+route,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(a)});
 assert.equal((await mutate('trash',{path:'summary.md'},{Origin:'https://example.com'})).status,403);
 assert.equal((await mutate('trash',{path:'../private'})).status,400);
 const removed=await(await mutate('trash',{path:'summary.md'})).json();assert.equal(removed.recoverable,true);
 assert.equal((await fetch(base+'/documents/summary.md')).status,400);
 const trash=await(await fetch(base+'/api/trash')).json();assert.equal(trash.length,1);assert.equal(trash[0].id,removed.id);
 assert.equal((await fetch(base+'/api/restore')).status,405);
 assert.equal((await mutate('restore',{id:removed.id})).status,200);
 assert.equal(await(await fetch(base+'/documents/summary.md')).text(),'original summary');
 }finally{if(child.exitCode===null){child.kill();await new Promise(r=>child.on('close',r));}}
});

test('Canvas settings validate and persist the sync time zone with the institution origin',async()=>{
 const d=await mkdtempPortable('bedrock-canvas-origin-http-');await mkdir(d+'/root');const port=24000+Math.floor(Math.random()*1000),base='http://127.0.0.1:'+port;
 const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,BEDROCK_ROOT:d+'/root',BEDROCK_DATA:d+'/data',BEDROCK_PORT:String(port)},stdio:'ignore'});
 try{for(let i=0;i<50;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,50));}
  const bootstrap=async()=>await(await fetch(base+'/api/bootstrap')).json();
  const change=value=>fetch(base+'/api/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});
  assert.equal((await bootstrap()).canvas.base,'');
  assert.equal((await change({base:'https://canvas.example.edu/',token:'fixture-token',timezone:'America/New_York'})).status,200);
  assert.equal((await bootstrap()).canvas.base,'https://canvas.example.edu');
  assert.equal((await bootstrap()).canvas.timezone,'America/New_York');
  assert.equal((await bootstrap()).canvas.tokenConfigured,true);
  assert.equal((await change({base:'https://canvas.other.edu'})).status,200);
  assert.equal((await bootstrap()).canvas.tokenConfigured,false);
  assert.equal((await change({base:'http://canvas.example.edu'})).status,400);
  assert.equal((await change({timezone:'Mars/Olympus_Mons'})).status,400);
  assert.equal((await bootstrap()).canvas.base,'https://canvas.other.edu');
  assert.equal((await bootstrap()).canvas.timezone,'America/New_York');
 }finally{if(child.exitCode===null){child.kill();await new Promise(r=>child.on('close',r));}}
});

test('AI consent is explicit, revocable, versioned and enforced before Dify routes',async()=>{
 const d=await mkdtempPortable('bedrock-ai-consent-http-');await mkdir(d+'/root');const port=25000+Math.floor(Math.random()*1000),base='http://127.0.0.1:'+port;
 const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,BEDROCK_ROOT:d+'/root',BEDROCK_DATA:d+'/data',BEDROCK_PORT:String(port)},stdio:'ignore'});
 try{
  for(let i=0;i<50;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,50));}
  const consent=async()=>await(await fetch(base+'/api/ai-consent')).json();
  const choose=accepted=>fetch(base+'/api/ai-consent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({accepted})});
  assert.equal((await consent()).accepted,false);
  const denied=await fetch(base+'/api/generate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sources:[]})});
  assert.equal(denied.status,428);
  assert.equal((await choose('yes')).status,400);
  assert.equal((await choose(true)).status,200);
  assert.equal((await consent()).accepted,true);
  assert.equal((await choose(false)).status,200);
  assert.equal((await consent()).accepted,false);
  const crossOrigin=await fetch(base+'/api/ai-consent',{method:'POST',headers:{Origin:'https://example.com','Content-Type':'application/json'},body:JSON.stringify({accepted:true})});
  assert.equal(crossOrigin.status,403);
 }finally{if(child.exitCode===null){child.kill();await new Promise(r=>child.on('close',r));}}
});

test('Dify account reset clears only the saved remote conversation pointer',async()=>{
 const d=await mkdtempPortable('bedrock-dify-reset-http-');await mkdir(d+'/root');const port=26000+Math.floor(Math.random()*1000),base='http://127.0.0.1:'+port,data=d+'/data';
 const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,BEDROCK_ROOT:d+'/root',BEDROCK_DATA:data,BEDROCK_PORT:String(port)},stdio:'ignore'});
 try{
  for(let i=0;i<50;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,50));}
  const db=new DatabaseSync(data+'/bedrock.sqlite');db.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?)').run('dify','conversation:chat',JSON.stringify({id:'remote-conversation'}));db.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?)').run('message','chat-one',JSON.stringify({text:'keep my local history'}));db.close();
  assert.equal((await fetch(base+'/api/dify-reset-conversation')).status,405);
  assert.equal((await fetch(base+'/api/dify-reset-conversation',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://example.com'},body:'{}'})).status,403);
  assert.equal((await fetch(base+'/api/dify-reset-conversation',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,200);
  const check=new DatabaseSync(data+'/bedrock.sqlite');assert.equal(check.prepare("SELECT value FROM records WHERE kind='dify' AND id='conversation:chat'").get(),undefined);assert.equal(JSON.parse(check.prepare("SELECT value FROM records WHERE kind='message' AND id='chat-one'").get().value).text,'keep my local history');check.close();
 }finally{if(child.exitCode===null){child.kill();await new Promise(r=>child.on('close',r));}}
});
