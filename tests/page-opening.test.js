import {mkdtempPortable} from './temp-dir.js';
import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';import {Workspace} from '../src/workspace.js';
let m;try{m=await import('../src/page-opening.js');}catch{}
test('opening a course chapter resolves real matching files and reports UI acknowledgement',async()=>{
 assert.equal(typeof m?.PageOpening,'function');const dir=await mkdtempPortable('bedrock-open-pages-');await mkdir(dir+'/root/STUDIES/ACCT2010',{recursive:true});for(const f of ['Chapter 7.md','ch07 practice.md','Chapter 17.md'])await writeFile(dir+'/root/STUDIES/ACCT2010/'+f,'Accounts');const w=new Workspace({root:dir+'/root',data:dir+'/data'});
 try{await w.scan();const opening=new m.PageOpening(w),sent=[];const client=opening.connect('fixture',request=>{sent.push(request);queueMicrotask(()=>opening.acknowledge({id:request.id,clientId:'fixture',paths:request.pages.map(p=>p.path)}));});const result=await opening.open({course:'acct',chapter:7,clientId:'fixture'});assert.equal(result.opened,true);assert.equal(result.pages.length,2);assert.ok(result.pages.every(p=>!p.path.includes('17')));assert.equal(sent.length,1);await assert.rejects(opening.open({paths:['../secret'],clientId:'fixture'}),/outside|Invalid|file/i);client();await assert.rejects(opening.open({paths:[result.pages[0].path]}),/Bedrock.*open|window/i);}finally{w.close();}
});
test('unacknowledged or partially opened pages never become a successful open result',async()=>{
 assert.equal(typeof m?.PageOpening,'function');const w={list:()=>[{path:'notes.md',course:'Personal'}],search:()=>[],resolve:async()=>'/tmp'};const o=new m.PageOpening(w,{timeout:20});o.connect('client',()=>{});await assert.rejects(o.open({pages:[{kind:'view',view:'library'}],clientId:'client'}),/confirm|timed/i);
});
