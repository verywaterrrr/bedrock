import {mkdtempPortable} from './temp-dir.js';
import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,readFile} from 'node:fs/promises';import {Workspace} from '../src/workspace.js';
let m;try{m=await import('../src/recordings.js');}catch{}
test('recordings preserve chunks, deduplicate uploads and group Others safely',async()=>{assert.equal(typeof m?.Recordings,'function');const d=await mkdtempPortable('bedrock-record-');await mkdir(d+'/root');const w=new Workspace({root:d+'/root',data:d+'/data'});try{const r=new m.Recordings(w),s=await r.create({customLabel:'An event / name',mimeType:'audio/webm'});await r.append(s.id,0,Buffer.from('first'));await r.append(s.id,0,Buffer.from('first'));await r.append(s.id,1,Buffer.from('second'));const [done,duplicate]=await Promise.all([r.finish(s.id,{chunks:2,duration:10}),r.finish(s.id,{chunks:2,duration:10})]);assert.equal(done.audioPath,duplicate.audioPath);assert.equal((await readFile(await w.resolve(done.audioPath))).toString(),'firstsecond');assert.match(done.folder,/recordings\/others\//);assert.equal(done.customLabel,'An event / name');assert.equal((await r.finish(s.id,{chunks:2})).audioPath,done.audioPath);await assert.rejects(r.append(s.id,2,Buffer.from('late')),/finished/);}finally{w.close();}});

test('recording recovery discovers saved chunks and resumes a saved transcript without overwriting it',async()=>{
 const {writeFile}=await import('node:fs/promises');const d=await mkdtempPortable('bedrock-record-recovery-');await mkdir(d+'/root');const w=new Workspace({root:d+'/root',data:d+'/data'});
 try{const recordings=new m.Recordings(w),r=await recordings.create({customLabel:'Recovery'});await recordings.append(r.id,0,Buffer.from('audio'));await recordings.finish(r.id,{duration:5});
 const transcript=r.folder+'/transcript.md';await writeFile(await w.resolve(transcript),'[00:00] Saved transcript.');let calls=0;
 const summary=r.folder+'/summary.md';await writeFile(await w.resolve(summary),'## Main points\nA saved fact.');
 await recordings.process(r.id,{transcribe:async()=>{calls++;return {text:'Unexpected replacement'};},summarize:async()=>summary});
 assert.equal(calls,0);assert.equal(recordings.get(r.id).status,'ready');assert.equal(await readFile(await w.resolve(transcript),'utf8'),'[00:00] Saved transcript.');
 }finally{w.close();}
});
test('recordings reject mismatched lessons, missing chunks and empty summaries',async()=>{
 const {writeFile}=await import('node:fs/promises');const d=await mkdtempPortable('bedrock-record-validation-');await mkdir(d+'/root/STUDIES/ACCT2010',{recursive:true});const w=new Workspace({root:d+'/root',data:d+'/data'});
 try{const recordings=new m.Recordings(w);await assert.rejects(recordings.create({course:'STUDIES/ACCT2010',lesson:'STUDIES/ECON2103/lessons/other.html'}),/selected class/);
 const r=await recordings.create({customLabel:'Missing chunk'});await recordings.append(r.id,1,Buffer.from('audio'));await assert.rejects(recordings.finish(r.id,{}),/Missing audio chunk/);await recordings.append(r.id,0,Buffer.from('start'));await recordings.finish(r.id,{});
 const summary=r.folder+'/summary.md';await writeFile(await w.resolve(summary),'');await recordings.process(r.id,{transcribe:async()=>({text:'A transcript',segments:[]}),summarize:async()=>summary});assert.equal(recordings.get(r.id).status,'failed');assert.match(recordings.get(r.id).error,/empty/);
 }finally{w.close();}
});
