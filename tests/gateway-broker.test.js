import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createGatewayBroker} from '../src/gateway-broker.js';

test('gateway broker returns access tokens only through the parent-child IPC channel',async()=>{
  const channel=new EventEmitter(),sent=[];
  channel.send=message=>{sent.push(message);setImmediate(()=>channel.emit('message',{type:'bedrock:gateway-token-result',id:message.id,token:'short-lived-access'}));};
  const broker=createGatewayBroker(channel,{timeoutMs:100});
  try{
    assert.equal(await broker.getAccessToken(),'short-lived-access');
    assert.equal(sent.length,1);
    assert.equal(sent[0].type,'bedrock:gateway-token');
  }finally{broker.close();}
});

test('gateway broker fails quickly when the service is not a managed Electron child',async()=>{
  const broker=createGatewayBroker(new EventEmitter(),{timeoutMs:25});
  try{await assert.rejects(broker.getAccessToken(),/sign in.*desktop app/i);}
  finally{broker.close();}
});
