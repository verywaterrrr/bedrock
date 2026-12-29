import {test} from 'node:test';
import assert from 'node:assert/strict';
let m;try{m=await import('../src/inbox-sync.js');}catch{}
test('latest sync boxes contain only unreviewed items from that batch, including partial downloads',()=>{
 assert.equal(typeof m?.latestSyncGroups,'function');
 const current={path:'STUDIES/ACCT2010/Canvas/ch7.pdf',syncId:'new',status:'New'};
 const items=[current,{...current,path:'STUDIES/ACCT2010/Canvas/ch7 update.pdf',status:'Updated'},{...current,path:'STUDIES/MATH1013/ch1.pdf',syncId:'old'},{...current,path:'STUDIES/ACCT2010/ch8.pdf',reviewed:true}];
 const groups=m.latestSyncGroups(items,{id:'new',status:'partial'});
 assert.equal(groups.length,1);assert.equal(groups[0].course,'ACCT2010');assert.equal(groups[0].lessons.length,1);assert.equal(groups[0].lessons[0].label,'Chapter 7');assert.equal(groups[0].count,2);
 assert.deepEqual(m.latestSyncGroups(items,{id:'empty',status:'succeeded'}),[]);
});
test('older sync records use their exact completed time window and never include another identified batch',()=>{
 assert.equal(typeof m?.latestSyncGroups,'function');
 const sync={started:'2026-10-13T02:00:00Z',completed:'2026-10-13T02:05:00Z'};
 const items=['01:59:59','02:02:00','02:05:01'].map((time,i)=>({path:'STUDIES/ECON2103/ch3-'+i+'.pdf',added:'2026-10-13T'+time+'Z'}));
 const groups=m.latestSyncGroups([...items,{...items[1],syncId:'other'}],sync);
 assert.equal(groups.length,1);assert.deepEqual(groups[0].lessons[0].items,[items[1]]);
 assert.deepEqual(m.latestSyncGroups(items,null),[]);
});
test('newly synced files keep the real Canvas lesson-module title when available',()=>{
 assert.equal(typeof m?.latestSyncGroups,'function');
 const groups=m.latestSyncGroups([{path:'STUDIES/LANG1406/Canvas/syllabus.pdf',canvasModule:'Welcome to LANG 1406: Academic English',syncId:'batch'},{path:'STUDIES/LANG1406/Canvas/policy.docx',canvasModule:'Welcome to LANG 1406: Academic English',syncId:'batch'}],{id:'batch'});
 assert.equal(groups[0].lessons[0].label,'Welcome to LANG 1406: Academic English');assert.equal(groups[0].lessons[0].items.length,2);
});
