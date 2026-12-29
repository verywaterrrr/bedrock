import {test} from 'node:test';import assert from 'node:assert/strict';
import {dueClassSyncs,classSyncTargets} from '../src/class-sync.js';
import {latestSyncGroups} from '../src/inbox-sync.js';
import {startScheduler,morningDay} from '../src/scheduler.js';
const workspace=()=>{const rows=new Map();return {get:(k,id)=>rows.get(k+':'+id),put:(k,id,v)=>{rows.set(k+':'+id,v);return v;},events:()=>[]};};
test('pre-class sync uses HKT start minus five minutes for lectures and tutorials, not other courses',()=>{
 const w=workspace();w.put('settings','canvas',{enabled:true,timezone:'Asia/Hong_Kong',courses:[{id:1,folder:'STUDIES/ACCT2010'},{id:2,folder:'STUDIES/MATH1013'}]});
 w.put('calendar','classes',{classes:[{id:'lecture',title:'Accounting lecture',course:'ACCT2010',weekdays:[2],termStart:'2026-10-01',termEnd:'2026-11-30',startTime:'10:30',endTime:'11:50'},{id:'tutorial',title:'Math tutorial',course:'MATH1013',weekdays:[2],termStart:'2026-10-01',termEnd:'2026-11-30',startTime:'13:00',endTime:'13:50'}]});
 assert.equal(dueClassSyncs(w,new Date('2026-10-13T02:24:59Z')).length,0);
 const due=dueClassSyncs(w,new Date('2026-10-13T02:25:00Z'));assert.equal(due.length,1);assert.equal(due[0].courseId,1);
 w.put('scheduler',due[0].key,{success:'done'});assert.equal(dueClassSyncs(w,new Date('2026-10-13T02:26:00Z')).length,0);
 assert.equal(dueClassSyncs(w,new Date('2026-10-13T04:55:00Z'))[0].courseId,2);
 assert.equal(dueClassSyncs(w,new Date('2026-10-13T05:00:00Z')).length,0);
 const series=w.get('calendar','classes').classes;series[1].exceptions=['2026-10-13'];assert.equal(dueClassSyncs(w,new Date('2026-10-13T04:55:00Z')).length,0);
 series[0].overrides={'2026-10-13':{start:'2026-10-13T14:00',end:'2026-10-13T15:00'}};assert.equal(classSyncTargets(w,new Date('2026-10-13T05:00:00Z'))[0].at,Date.parse('2026-10-13T13:55+08:00'));
});
test('scheduler dispatches a scoped class sync once and remembers it across restart',async()=>{
 const w=workspace();w.put('settings','canvas',{enabled:true,timezone:'Asia/Hong_Kong',courses:[{id:7,folder:'STUDIES/MATH1013'}]});w.put('scheduler','daily',{day:'2026-10-13'});
 w.events=()=>[{id:'tutorial',course:'MATH1013',kind:'class',start:'2026-10-13T13:00'}];let date=new Date('2026-10-13T04:55:00Z');const calls=[];
 const sync=async input=>{calls.push(input);return {id:'download'};};let stop=startScheduler(w,sync,null,null,{now:()=>date});
 try{await new Promise(r=>setImmediate(r));await stop.tick();assert.equal(calls.length,1);assert.equal(calls[0].mode,'pre-class');assert.equal(calls[0].courseId,7);}finally{stop();}
 stop=startScheduler(w,sync,null,null,{now:()=>date});try{await new Promise(r=>setImmediate(r));await stop.tick();assert.equal(calls.length,1);}finally{stop();}
 assert.equal(morningDay(new Date('2026-10-13T23:00:00Z'),'Asia/Hong_Kong'),'2026-10-13');assert.equal(morningDay(new Date('2026-10-14T00:00:00Z'),'Asia/Hong_Kong'),'2026-10-14');
});
test('daily arrivals append pre-class, manual and failed morning batches and reset only after morning success',async()=>{
 const {commitInboxSync}=await import('../src/inbox-sync.js');const w=workspace();
 const result=(id,status='succeeded')=>({id,status,started:'2026-10-13T00:00:00Z',completed:'2026-10-13T00:01:00Z'});
 commitInboxSync(w,result('morning'),{mode:'morning'});
 commitInboxSync(w,result('lecture'),{mode:'pre-class'});commitInboxSync(w,result('manual'),{mode:'manual'});
 commitInboxSync(w,result('bad','partial'),{mode:'morning'});
 assert.deepEqual(w.get('sync','inbox').batchIds,['morning','lecture','manual','bad']);
 const items=['morning','lecture','manual','bad','old'].map(syncId=>({syncId,path:'STUDIES/ACCT2010/ch7-'+syncId+'.pdf'}));
 assert.equal(latestSyncGroups(items,w.get('sync','inbox'))[0].count,4);
 const old=w.get('sync','inbox').id;commitInboxSync(w,result('tomorrow'),{mode:'morning'});
 assert.notEqual(w.get('sync','inbox').id,old);assert.deepEqual(w.get('sync','inbox').batchIds,['tomorrow']);
 assert.deepEqual(latestSyncGroups(items,w.get('sync','inbox')),[]);
});
