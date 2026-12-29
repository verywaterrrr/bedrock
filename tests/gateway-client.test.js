import {test} from 'node:test';
import assert from 'node:assert/strict';
import {GatewayClient} from '../src/gateway-client.js';

test('gateway client authenticates chat and stop calls without sending a Dify identity or API key',async()=>{
  const workspaceId='11111111-1111-4111-8111-111111111111';
  const requests=[],events=[
    'event: message\ndata: {"event":"message","answer":"Hi","conversation_id":"conversation-1","task_id":"task-1"}\n\n',
    'event: message_end\ndata: {"event":"message_end"}\n\n'
  ];
  const fetchImpl=async(url,options)=>{
    requests.push({url:String(url),options});
    if(String(url).endsWith('/stop'))return new Response('{}',{status:200});
    const stream=new ReadableStream({start(controller){for(const event of events)controller.enqueue(new TextEncoder().encode(event));controller.close();}});
    return new Response(stream,{status:200,headers:{'content-type':'text/event-stream'}});
  };
  const client=new GatewayClient({baseURL:'https://gateway.example/v1',getAccessToken:async()=> 'access-token',workspaceId,fetchImpl});
  const deltas=[],tasks=[];
  const result=await client.chat({query:'hello',onDelta:value=>deltas.push(value),onTask:value=>tasks.push(value)});
  await client.stop('task-1');
  assert.deepEqual(result,{text:'Hi',conversationId:'conversation-1'});
  assert.deepEqual(deltas,['Hi']);assert.deepEqual(tasks,['task-1']);
  assert.equal(requests[0].options.headers.authorization,'Bearer access-token');
  assert.equal(requests[0].options.headers.authorization.includes('dify'),false);
  assert.equal('user' in JSON.parse(requests[0].options.body),false);
  assert.equal(JSON.parse(requests[0].options.body).workspace_id,workspaceId);
  assert.equal(JSON.parse(requests[1].options.body).user,undefined);
  assert.equal(JSON.parse(requests[1].options.body).workspace_id,workspaceId);
  assert.equal(requests[1].options.headers.authorization,'Bearer access-token');
});

test('gateway client requires HTTPS and refuses to send requests when signed out',async()=>{
  const workspaceId='11111111-1111-4111-8111-111111111111';
  assert.throws(()=>new GatewayClient({baseURL:'http://gateway.example',getAccessToken:async()=> 'token'}),/HTTPS/i);
  let calls=0;
  const client=new GatewayClient({baseURL:'https://gateway.example',getAccessToken:async()=>null,workspaceId,fetchImpl:async()=>{calls++;}});
  await assert.rejects(client.chat({query:'hello'}),/sign in/i);
  assert.equal(calls,0);
});

test('gateway client checks that the server has configured its Dify app before reporting AI readiness',async()=>{
 const requests=[];
 const client=new GatewayClient({baseURL:'https://gateway.example/v1',getAccessToken:async()=>'account-token',workspaceId:'11111111-1111-4111-8111-111111111111',fetchImpl:async(url,options)=>{requests.push({url:String(url),options});return Response.json({configured:false});}});
 assert.equal(await client.ready(),false);
 assert.equal(requests[0].url,'https://gateway.example/v1/ai/status');
 assert.equal(requests[0].options.headers.authorization,'Bearer account-token');
});
