import {mkdtempPortable} from './temp-dir.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {Workspace} from '../src/workspace.js';
let module;
try { module=await import('../src/revision-planning.js'); } catch {}
const answers={frequency:'weekly',methods:['reading'],goals:['daily-habit','long-term-recall'],days:[1,2,3,4,5,6,0],startTime:'19:00',endTime:'20:00',sessionMinutes:20,courses:['ECON2103'],files:['STUDIES/ECON2103/notes.md']};
async function fixture(fn){const dir=await mkdtempPortable('bedrock-revision-');await mkdir(dir+'/root/STUDIES/ECON2103',{recursive:true});await writeFile(dir+'/root/STUDIES/ECON2103/notes.md','Opportunity cost is the next-best alternative forgone.');const w=new Workspace({root:dir+'/root',data:dir+'/data'});try{await w.scan();await fn(w);}finally{w.close();}}
function planner(w){assert.equal(typeof module?.RevisionPlanner,'function');const bridge={ask:async prompt=>({text:JSON.stringify(prompt.startsWith('Select revision sources')?{paths:answers.files,reason:'Relevant economics concepts.'}:{summary:'Short recall sessions over time.',sessions:[{dayOffset:0,course:'ECON2103',path:answers.files[0],title:'Review opportunity cost',activity:'Explain opportunity cost without notes, then check.',reason:'Practise recall.'}]})})};return new module.RevisionPlanner(w,bridge,()=>new Date('2026-10-09T10:00:00Z'));}
test('survey needs no manual sources and AI selects indexed course materials',async()=>fixture(async w=>{
 const p=planner(w);const {files,...survey}=answers;p.saveSurvey(survey);
 assert.equal(p.state().survey.files,undefined);const draft=await p.generate({startDate:'2026-10-09'});
 assert.equal(draft.sources[0].path,'STUDIES/ECON2103/notes.md');assert.equal(draft.sessions[0].path,draft.sources[0].path);
}));
test('AI source selection cannot access another course and missing material gives an actionable error',async()=>fixture(async w=>{
 const p=planner(w);const {files,...survey}=answers;p.saveSurvey(survey);
 p.bridge.ask=async()=>({text:JSON.stringify({paths:['STUDIES/ACCT2010/private.md'],reason:'x'})});
 await assert.rejects(p.generate({startDate:'2026-10-09'}),/source/i);assert.deepEqual(w.events(),[]);
 p.saveSurvey({...survey,courses:['MATH1013']});await assert.rejects(p.generate({startDate:'2026-10-09'}),/materials.*MATH1013/i);
}));
test('existing surveys ignore old manual source choices when generating a fresh plan',async()=>fixture(async w=>{
 const p=planner(w);w.put('revisionSurvey','main',{...answers,files:['STUDIES/ACCT2010/private.md'],version:1});
 const draft=await p.generate({startDate:'2026-10-09'});assert.deepEqual(draft.sources,[{path:'STUDIES/ECON2103/notes.md',course:'ECON2103'}]);
}));
test('survey saves locally and invalid answers preserve the previous version',async()=>fixture(async w=>{const p=planner(w);await p.saveSurvey(answers);assert.equal(p.state().survey.frequency,'weekly');assert.throws(()=>p.saveSurvey({...answers,days:[],sessionMinutes:0}),/Choose|minutes/);assert.equal(p.state().survey.version,1);}));
test('AI preview avoids class conflicts and applies once without changing other events',async()=>fixture(async w=>{const p=planner(w);p.saveSurvey(answers);w.saveEvent({id:'manual',title:'Dinner',start:'2026-10-09T19:00',end:'2026-10-09T19:20'});const draft=await p.generate({startDate:'2026-10-09'});assert.equal(w.events().length,1);assert.equal(draft.sessions[0].start,'2026-10-09T19:20');p.apply(draft.id);assert.equal(w.events().length,2);p.apply(draft.id);assert.equal(w.events().length,2);assert.equal(w.get('event','manual').title,'Dinner');}));
test('retake invalidates previews; replacing and undoing plans restores previous sessions',async()=>fixture(async w=>{const p=planner(w);p.saveSurvey(answers);const first=await p.generate({startDate:'2026-10-09'});p.apply(first.id);p.saveSurvey({...answers,sessionMinutes:30});const second=await p.generate({startDate:'2026-10-09'});p.apply(second.id);assert.equal(w.events().length,1);assert.equal(w.events()[0].end,'2026-10-09T19:30');p.undo();assert.equal(w.events().length,1);assert.equal(w.events()[0].end,'2026-10-09T19:20');const draft=await p.generate({startDate:'2026-10-09'});p.saveSurvey(answers);assert.throws(()=>p.apply(draft.id),/survey|preview/i);}));
test('calendar edits invalidate previews and undo never overwrites an edited session',async()=>fixture(async w=>{const p=planner(w);p.saveSurvey(answers);let draft=await p.generate({startDate:'2026-10-09'});w.saveEvent({title:'New meeting',start:'2026-10-09T19:00',end:'2026-10-09T19:30'});assert.throws(()=>p.apply(draft.id),/calendar|preview/i);draft=await p.generate({startDate:'2026-10-09'});p.apply(draft.id);const event=w.events().find(e=>e.sourceType==='revision-plan');w.saveEvent({...event,title:'My edited session'});assert.throws(()=>p.undo(),/edited|changed/i);assert.equal(w.get('event',event.id).title,'My edited session');}));
test('unselected sources, impossible dates and malformed AI plans never change the calendar',async()=>fixture(async w=>{const p=planner(w);p.saveSurvey(answers);await assert.rejects(p.generate({startDate:'2026-02-31'}),/date/i);p.bridge.ask=async()=>({text:JSON.stringify({summary:'x',sessions:[{dayOffset:0,course:'ECON2103',path:'private.md',title:'x',activity:'x',reason:'x'}]})});await assert.rejects(p.generate({startDate:'2026-10-09'}),/source/i);assert.equal(w.events().length,0);}));
test('regular classes block revision slots and manually edited plan sessions are preserved on retake',async()=>fixture(async w=>{
 const p=planner(w);p.saveSurvey(answers);
 w.put('calendar','classes',{classes:[{id:'class',title:'Evening class',weekdays:[5],termStart:'2026-10-01',termEnd:'2026-11-30',startTime:'19:00',endTime:'20:00'}]});
 let draft=await p.generate({startDate:'2026-10-09'});assert.equal(draft.sessions[0].start,'2026-10-10T19:00');p.apply(draft.id);
 const original=w.events()[0];w.saveEvent({...original,title:'My own task'});p.saveSurvey({...answers,sessionMinutes:30});
 draft=await p.generate({startDate:'2026-10-09'});assert.equal(draft.sessions[0].start,'2026-10-10T19:20');p.apply(draft.id);
 assert.equal(w.events().length,2);assert.equal(w.get('event',original.id).title,'My own task');
}));
test('applying a plan rolls back all events when saving a session fails',async()=>fixture(async w=>{
 const p=planner(w);p.saveSurvey(answers);const first=await p.generate({startDate:'2026-10-09'});p.apply(first.id);const prior=w.events();
 p.saveSurvey({...answers,sessionMinutes:30});const next=await p.generate({startDate:'2026-10-09'});const save=w.saveEvent;
 w.saveEvent=()=>{throw Error('Storage failure');};assert.throws(()=>p.apply(next.id),/Storage failure/);w.saveEvent=save;
 assert.deepEqual(w.events(),prior);assert.equal(p.state().draft.id,next.id);
}));
test('survey accepts course folder names from Canvas',async()=>fixture(async w=>{const p=planner(w);p.saveSurvey({...answers,courses:['CHEM1012 (L3) (72219)']});assert.deepEqual(p.state().survey.courses,['CHEM1012 (L3) (72219)']);}));
