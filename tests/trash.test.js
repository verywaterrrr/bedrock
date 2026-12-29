import {mkdtempPortable} from './temp-dir.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {Workspace} from '../src/workspace.js';
async function fixture(t){const dir=await mkdtempPortable('bedrock-trash-');const root=path.join(dir,'root');await fs.mkdir(root);const w=new Workspace({root,data:path.join(dir,'data')});t.after(()=>w.close());return{w,root,dir};}
test('trash removes a file from the library and restores its contents and properties',async t=>{
 const {w,root}=await fixture(t);await fs.writeFile(path.join(root,'summary.md'),'Lecture summary');await w.scan();w.setProperties('summary.md',{status:'Review'});const added=w.list()[0].added;
 const removed=await w.trash({path:'summary.md'});assert.equal(removed.path,'summary.md');assert.equal(removed.recoverable,true);assert.equal(w.search({q:'Lecture summary'}).length,0);await assert.rejects(fs.stat(path.join(root,'summary.md')));
 assert.equal(w.records('trash').length,1);await w.restore({id:removed.id});assert.equal(await fs.readFile(path.join(root,'summary.md'),'utf8'),'Lecture summary');assert.deepEqual(w.list()[0].properties,{status:'Review'});assert.equal(w.list()[0].added,added);assert.equal(w.records('trash').length,0);
});
test('restore refuses to replace a newer file at the same path',async t=>{
 const {w,root}=await fixture(t);await fs.writeFile(path.join(root,'note.md'),'original');const removed=await w.trash({path:'note.md'});await fs.writeFile(path.join(root,'note.md'),'newer');await assert.rejects(w.restore({id:removed.id}),/already exists/i);assert.equal(await fs.readFile(path.join(root,'note.md'),'utf8'),'newer');assert.equal(w.records('trash').length,1);
});
test('revision-checked trash keeps a file in place when it changes before approval is executed',async t=>{
 const {w,root}=await fixture(t);const file=path.join(root,'notes.md');await fs.writeFile(file,'original');const before=await w.read('notes.md');await fs.writeFile(file,'edited outside Bedrock');await assert.rejects(w.trash({path:'notes.md',revision:before.revision}),/changed/i);assert.equal(await fs.readFile(file,'utf8'),'edited outside Bedrock');assert.equal(w.records('trash').length,0);
});
test('same-path trash waits for an in-flight save and rejects its stale revision',async t=>{
 let entered,release;const reached=new Promise(resolve=>entered=resolve),blocked=new Promise(resolve=>release=resolve);let commits=0;
 const dir=await mkdtempPortable('bedrock-trash-lock-'),root=path.join(dir,'root');await fs.mkdir(root);const w=new Workspace({root,data:path.join(dir,'data'),beforeWriteCommit:async({operation})=>{commits++;if(operation!=='trash'){entered();await blocked;}}});t.after(()=>w.close());
 const file=path.join(root,'note.md');await fs.writeFile(file,'original');const source=await w.read('note.md');const saving=w.save({path:'note.md',text:'saved first',revision:source.revision});await reached;
 const trashing=assert.rejects(w.trash({path:'note.md',revision:source.revision}),/changed/i);await new Promise(resolve=>setTimeout(resolve,40));assert.equal(commits,1);release();await saving;await trashing;assert.equal(await fs.readFile(file,'utf8'),'saved first');assert.equal(w.records('trash').length,0);
});
test('trash supports folders but rejects the library root and outside paths',async t=>{
 const {w,root,dir}=await fixture(t);await fs.mkdir(path.join(root,'notes'));await fs.writeFile(path.join(root,'notes/a.md'),'keep');await fs.mkdir(path.join(dir,'outside'));await fs.writeFile(path.join(dir,'outside','outside.md'),'outside');await fs.symlink(path.join(dir,'outside'),path.join(root,'escape'),process.platform==='win32'?'junction':'dir');
 for(const p of ['', '.', '..', '../outside.md','escape'])await assert.rejects(w.trash({path:p}));assert.equal(await fs.readFile(path.join(dir,'outside','outside.md'),'utf8'),'outside');
 const removed=await w.trash({path:'notes'});await assert.rejects(fs.stat(path.join(root,'notes')));await w.restore({id:removed.id});assert.equal(await fs.readFile(path.join(root,'notes/a.md'),'utf8'),'keep');
});
