import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createProviderBroker} from '../src/provider-broker.js';

test('provider broker keeps OAuth actions and short-lived tokens on the Electron IPC channel',async()=>{
  const channel=new EventEmitter(),sent=[];
  channel.send=message=>{sent.push(message);setImmediate(()=>channel.emit('message',{type:message.type+'-result',id:message.id,result:message.operation==='token'?'provider-access':message.operation==='status'?{google:true,outlook:false}:{connected:true}}));};
  const broker=createProviderBroker(channel,{timeoutMs:100});
  try{
    assert.equal(await broker.getAccessToken('google'),'provider-access');
    assert.deepEqual(await broker.status(),{google:true,outlook:false});
    assert.deepEqual(await broker.connect('outlook'),{connected:true});
    assert.equal(sent.every(message=>message.type==='bedrock:provider-request'),true);
    assert.deepEqual(sent.map(message=>[message.operation,message.provider]),[['token','google'],['status',null],['connect','outlook']]);
  }finally{broker.close();}
});

test('provider broker rejects access requests outside a managed Electron service',async()=>{
  const broker=createProviderBroker(new EventEmitter(),{timeoutMs:20});
  try{await assert.rejects(broker.getAccessToken('google'),/desktop app/i);}
  finally{broker.close();}
});
