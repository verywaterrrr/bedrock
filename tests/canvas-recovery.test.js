import {test} from 'node:test';import assert from 'node:assert/strict';
let m;try{m=await import('../src/canvas-recovery.js');}catch{}
const workspace=()=>{const values=new Map();return {get:(k,id)=>values.get(k+id),put:(k,id,v)=>{values.set(k+id,v);return v;}};};
test('expired Canvas sessions open sign-in once and resume sync after verified connection',async()=>{
 assert.equal(typeof m?.CanvasRecovery,'function');const w=workspace();let opened=0;const r=new m.CanvasRecovery(w,async()=>{opened++;});await assert.rejects(r.run(async()=>{throw Error('Canvas needs sign-in');}),/sign-in/);assert.equal(opened,1);await assert.rejects(r.run(async()=>{throw Error('Canvas needs sign-in');}),/sign-in/);assert.equal(opened,1);assert.equal(w.get('canvasConnection','main').status,'needs-sign-in');let resumed=0;await r.connected(async()=>{resumed++;});assert.equal(resumed,1);assert.equal(w.get('canvasConnection','main').status,'connected');
});
test('network failures retry once and never open authentication for resource restrictions',async()=>{
 assert.equal(typeof m?.CanvasRecovery,'function');let opened=0,calls=0;const r=new m.CanvasRecovery(workspace(),async()=>{opened++;},{sleep:async()=>{}});await r.run(async()=>{if(++calls===1)throw Error('fetch failed');return {status:'succeeded'};});assert.equal(calls,2);assert.equal(opened,0);await assert.rejects(r.run(async()=>{throw Error('Canvas access is restricted for this resource.');}),/restricted/i);assert.equal(opened,0);
});
test('a silent session reconnect during launch cannot leave recovery stuck waiting for login',async()=>{const w=workspace();let resumed=0,r;r=new m.CanvasRecovery(w,async()=>{await r.connected(async()=>{resumed++;});});await r.request();assert.equal(resumed,1);assert.equal(w.get('canvasConnection','main').status,'connected');});

test('auto sign-in toggle prevents automatic prompts but preserves manual sign-in',async()=>{const w=workspace();w.put('settings','canvas',{autoLogin:false});let opened=0;const r=new m.CanvasRecovery(w,async()=>{opened++;});await assert.rejects(r.run(async()=>{throw Error('Canvas needs sign-in');}),/sign-in/);assert.equal(opened,0);assert.equal(w.get('canvasConnection','main').waiting,false);await r.request('User requested',true);assert.equal(opened,1);});
