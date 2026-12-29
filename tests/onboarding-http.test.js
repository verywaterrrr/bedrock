import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {mkdtempPortable} from './temp-dir.js';

test('onboarding persists a valid zone without accepting AI consent or changing existing connector settings',async()=>{
  const dir=await mkdtempPortable('bedrock-onboarding-http-');await mkdir(dir+'/root');const port=33000+Math.floor(Math.random()*1000),base='http://127.0.0.1:'+port;
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,BEDROCK_ROOT:dir+'/root',BEDROCK_DATA:dir+'/data',BEDROCK_PORT:String(port)},stdio:'ignore'});
  try{
    let ready=false;for(let i=0;i<100;i++){try{ready=(await fetch(base+'/api/health')).ok;}catch{}if(ready)break;await new Promise(resolve=>setTimeout(resolve,50));}assert.equal(ready,true);
    const bootstrap=async()=>await(await fetch(base+'/api/bootstrap')).json(),post=(route,value,headers={})=>fetch(base+'/api/'+route,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(value)});
    assert.equal((await bootstrap()).onboarding.complete,false);
    assert.equal((await fetch(base+'/api/onboarding')).status,405);
    assert.equal((await post('onboarding',{timezone:'Europe/London'},{Origin:'https://example.com'})).status,403);
    assert.equal((await post('onboarding',{timezone:'Mars/Olympus'})).status,400);
    assert.equal((await bootstrap()).onboarding.complete,false);
    await post('settings',{base:'https://canvas.example.edu',timezone:'America/New_York',courses:[],enabled:false});
    assert.equal((await post('onboarding',{timezone:'Europe/London'})).status,200);
    const state=await bootstrap();assert.deepEqual(state.onboarding,{version:1,complete:true,timezone:'Europe/London'});assert.equal(state.canvas.base,'https://canvas.example.edu');assert.equal(state.canvas.timezone,'Europe/London');
    assert.equal((await(await fetch(base+'/api/ai-consent')).json()).accepted,false);
    assert.equal((await post('generate',{sources:[]})).status,428);
    assert.equal((await post('onboarding',{timezone:'Asia/Tokyo'})).status,200);
    assert.equal((await bootstrap()).onboarding.timezone,'Asia/Tokyo');
  }finally{if(child.exitCode===null){child.kill();await new Promise(resolve=>child.on('close',resolve));}}
});
