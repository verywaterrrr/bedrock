const test=require('node:test');
const assert=require('node:assert/strict');
let withServicePaused;
try{({withServicePaused}=require('../src/desktop-maintenance.cjs'));}catch{}

test('maintenance work always resumes the desktop service after it pauses',async()=>{
 assert.equal(typeof withServicePaused,'function');
 const calls=[];
 const result=await withServicePaused({pause:async()=>{calls.push('pause');},resume:async()=>{calls.push('resume');},work:async()=>{calls.push('work');return 'complete';}});
 assert.equal(result,'complete');assert.deepEqual(calls,['pause','work','resume']);
});

test('maintenance resumes the desktop service even when backup or restore fails',async()=>{
 const calls=[];
 await assert.rejects(withServicePaused({pause:async()=>{calls.push('pause');},resume:async()=>{calls.push('resume');},work:async()=>{calls.push('work');throw Error('disk full');}}),/disk full/);
 assert.deepEqual(calls,['pause','work','resume']);
});
