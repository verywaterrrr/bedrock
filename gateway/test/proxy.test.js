import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {createGatewayServer} from '../server.js';

const WORKSPACE_A='11111111-1111-4111-8111-111111111111';
const WORKSPACE_B='22222222-2222-4222-8222-222222222222';
const WORKSPACE_C='33333333-3333-4333-8333-333333333333';

async function withGateway(fn, options={}) {
  const dataDir=await mkdtemp(path.join(tmpdir(),'bedrock-gateway-'));
  const app=createGatewayServer({dataDir,bootstrapToken:'bootstrap-token-for-test',jwtSecret:'0123456789abcdef0123456789abcdef',difyAPIKey:'test-dify-key',difyBaseURL:'https://dify.example/v1',difyAppId:'test-chatflow',...options});
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${app.address().port}`;
  try{await fn({base,dataDir});}
  finally{await new Promise((resolve,reject)=>app.close(error=>error?reject(error):resolve()));await rm(dataDir,{recursive:true,force:true});}
}

async function post(base,route,body,headers={}){
  return fetch(base+route,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});
}

async function createOwner(base){
  const response=await post(base,'/v1/auth/bootstrap',{email:'owner@example.com',password:'long-test-password-1'},{'x-bootstrap-token':'bootstrap-token-for-test'});
  return response.json();
}

test('chat proxy derives Dify identity from the authenticated account and keeps the service key server-side',async()=>{
  const forwarded=[];
  const streamText='event: message_end\ndata: {"event":"message_end","conversation_id":"conv-1"}\n\n';
  const fetchImpl=async(url,options)=>{
    forwarded.push({url:String(url),headers:options.headers,body:JSON.parse(options.body)});
    return new Response(new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode(streamText));controller.close();}}),{status:200,headers:{'content-type':'text/event-stream'}});
  };
  await withGateway(async({base})=>{
    const owner=await createOwner(base);
    const response=await post(base,'/v1/chat-messages',{query:'hello',user:'some-other-user',workspace_id:WORKSPACE_A},{authorization:`Bearer ${owner.accessToken}`});
    assert.equal(response.status,200);
    assert.equal(response.headers.get('content-type')?.startsWith('text/event-stream'),true);
    const result=await response.text();
    assert.equal(result,streamText);
    assert.equal(forwarded.length,1);
    assert.equal(forwarded[0].url,'https://dify.example/v1/chat-messages');
    assert.equal(forwarded[0].headers.authorization,'Bearer test-dify-key');
    assert.equal(forwarded[0].body.user,owner.user.id);
    assert.notEqual(forwarded[0].body.user,'some-other-user');
    assert.equal(forwarded[0].body.conversation_id,undefined);
    assert.equal(result.includes('test-dify-key'),false);
  },{fetchImpl});
});

test('Google OAuth token exchange uses PKCE and the server-side client secret',async()=>{
  const forwarded=[];
  const fetchImpl=async(url,options)=>{
    forwarded.push({url:String(url),body:new URLSearchParams(options.body),headers:options.headers});
    return new Response(JSON.stringify({access_token:'google-access-token',refresh_token:'google-refresh-token',expires_in:3600}),{status:200,headers:{'content-type':'application/json'}});
  };
  await withGateway(async({base})=>{
    const owner=await createOwner(base),headers={authorization:`Bearer ${owner.accessToken}`};
    const body={client_id:'google-client-id',grant_type:'authorization_code',code:'one-time-code',redirect_uri:'http://127.0.0.1:43123/',code_verifier:'a'.repeat(43)};
    assert.equal((await post(base,'/v1/oauth/google/token',body)).status,401);
    const response=await post(base,'/v1/oauth/google/token',body,headers);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.deepEqual(await response.json(),{access_token:'google-access-token',refresh_token:'google-refresh-token',expires_in:3600});
    assert.equal(forwarded.length,1);
    assert.equal(forwarded[0].url,'https://oauth2.googleapis.com/token');
    assert.equal(forwarded[0].body.get('client_id'),'google-client-id');
    assert.equal(forwarded[0].body.get('client_secret'),'server-only-secret');
    assert.equal(forwarded[0].body.get('code_verifier'),'a'.repeat(43));
    assert.equal(forwarded[0].headers.authorization,undefined);
    const invalid=await post(base,'/v1/oauth/google/token',{...body,redirect_uri:'http://127.0.0.1.evil:43123/'},headers);
    assert.equal(invalid.status,400);
    assert.equal(forwarded.length,1);
  },{googleOAuthClientId:'google-client-id',googleOAuthClientSecret:'server-only-secret',fetchImpl});
});

test('conversation IDs belong to one gateway account and cannot be replayed by another',async()=>{
  const forwarded=[];
  const fetchImpl=async(_url,options)=>{
    const body=JSON.parse(options.body);forwarded.push(body);
    const conversationId=`conv-${forwarded.length}`;
    return new Response(`event: message_end\ndata: ${JSON.stringify({event:'message_end',conversation_id:conversationId})}\n\n`,{status:200,headers:{'content-type':'text/event-stream'}});
  };
  await withGateway(async({base,dataDir})=>{
    const owner=await createOwner(base);
    const member=await post(base,'/v1/auth/register',{email:'member@example.com',password:'long-test-password-2'}).then(r=>r.json());

    const first=await post(base,'/v1/chat-messages',{query:'owner first turn',workspace_id:WORKSPACE_A},{authorization:`Bearer ${owner.accessToken}`});
    assert.equal(first.status,200);
    assert.match(await first.text(),/conv-1/);
    const db=new DatabaseSync(path.join(dataDir,'gateway.sqlite'));
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM workspaces').get().count,1);

    const forged=await post(base,'/v1/chat-messages',{query:'member forged turn',conversation_id:'conv-1',workspace_id:WORKSPACE_A},{authorization:`Bearer ${member.accessToken}`});
    assert.equal(forged.status,404);
    assert.equal(forwarded.length,1);

    const unknownConversation=await post(base,'/v1/chat-messages',{query:'member unknown conversation',conversation_id:'missing-conversation',workspace_id:WORKSPACE_B},{authorization:`Bearer ${member.accessToken}`});
    assert.equal(unknownConversation.status,404);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM workspaces').get().count,1);

    const workspaceClaim=await post(base,'/v1/chat-messages',{query:'member claims owner workspace',workspace_id:WORKSPACE_A},{authorization:`Bearer ${member.accessToken}`});
    assert.equal(workspaceClaim.status,404);
    assert.equal(forwarded.length,1);

    const foreignWorkspace=await post(base,'/v1/chat-messages',{query:'owner foreign workspace',conversation_id:'conv-1',workspace_id:WORKSPACE_B},{authorization:`Bearer ${owner.accessToken}`});
    assert.equal(foreignWorkspace.status,404);
    assert.equal(forwarded.length,1);

    const memberFirst=await post(base,'/v1/chat-messages',{query:'member first turn',workspace_id:WORKSPACE_C},{authorization:`Bearer ${member.accessToken}`});
    assert.equal(memberFirst.status,200);
    assert.match(await memberFirst.text(),/conv-2/);

    const ownerFollowup=await post(base,'/v1/chat-messages',{query:'owner followup',conversation_id:'conv-1',workspace_id:WORKSPACE_A},{authorization:`Bearer ${owner.accessToken}`});
    assert.equal(ownerFollowup.status,200);
    assert.equal(forwarded[2].user,owner.user.id);
    assert.equal(forwarded[2].conversation_id,'conv-1');
    db.close();
  },{fetchImpl});
});

test('only the account that owns a live Dify task can stop it',async()=>{
  let streamController,ownerId='';const stopCalls=[];
  const fetchImpl=async(url,options)=>{
    if(String(url).endsWith('/stop')){
      const body=JSON.parse(options.body);stopCalls.push(body);
      if(body.user===ownerId)streamController.close();
      return new Response('{}',{status:200,headers:{'content-type':'application/json'}});
    }
    ownerId=JSON.parse(options.body).user;
    const stream=new ReadableStream({start(controller){streamController=controller;controller.enqueue(new TextEncoder().encode('event: message\ndata: {"event":"message","task_id":"task-owner"}\n\n'));}});
    return new Response(stream,{status:200,headers:{'content-type':'text/event-stream'}});
  };
  await withGateway(async({base,dataDir})=>{
    const owner=await createOwner(base);
    const member=await post(base,'/v1/auth/register',{email:'member@example.com',password:'long-test-password-2'}).then(r=>r.json());
    const chat=await fetch(base+'/v1/chat-messages',{method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${owner.accessToken}`},body:JSON.stringify({query:'stream',workspace_id:WORKSPACE_A})});
    const reader=chat.body.getReader();
    const db=new DatabaseSync(path.join(dataDir,'gateway.sqlite'));
    try{
      assert.match(new TextDecoder().decode((await reader.read()).value),/task-owner/);
      assert.equal(db.prepare('SELECT COUNT(*) AS count FROM workspaces').get().count,1);
      const forged=await post(base,'/v1/chat-messages/task-owner/stop',{workspace_id:WORKSPACE_A}, {authorization:`Bearer ${member.accessToken}`});
      assert.equal(forged.status,404);
      assert.equal(stopCalls.length,0);
      const foreignWorkspace=await post(base,'/v1/chat-messages/task-owner/stop',{workspace_id:WORKSPACE_B}, {authorization:`Bearer ${owner.accessToken}`});
      assert.equal(foreignWorkspace.status,404);
      assert.equal(db.prepare('SELECT COUNT(*) AS count FROM workspaces').get().count,1);
      assert.equal(stopCalls.length,0);
      const allowed=await post(base,'/v1/chat-messages/task-owner/stop',{workspace_id:WORKSPACE_A}, {authorization:`Bearer ${owner.accessToken}`});
      assert.equal(allowed.status,200);
      assert.deepEqual(stopCalls,[{user:owner.user.id}]);
      assert.equal((await reader.read()).done,true);
    }finally{try{streamController?.close();}catch{}await reader.cancel().catch(()=>{});db.close();}
  },{fetchImpl});
});

test('gateway terminates an oversized unterminated Dify SSE event',async()=>{
  const fetchImpl=async()=>new Response(new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('data: '+('x'.repeat(2_000_001))));}}),{status:200,headers:{'content-type':'text/event-stream'}});
  await withGateway(async({base})=>{
    const owner=await createOwner(base);
    await assert.rejects(post(base,'/v1/chat-messages',{query:'bounded stream',workspace_id:WORKSPACE_A},{authorization:`Bearer ${owner.accessToken}`}));
  },{fetchImpl});
});

test('gateway accepts a transport chunk containing many individually bounded SSE events',async()=>{
  const events=(`:${'x'.repeat(1000)}\ndata: {}\n\n`).repeat(2100);
  const fetchImpl=async()=>new Response(new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode(events));controller.close();}}),{status:200,headers:{'content-type':'text/event-stream'}});
  await withGateway(async({base})=>{
    const owner=await createOwner(base);
    const response=await post(base,'/v1/chat-messages',{query:'chunked frames',workspace_id:WORKSPACE_A},{authorization:`Bearer ${owner.accessToken}`});
    assert.equal(response.status,200);
    assert.equal((await response.text()).length,events.length);
  },{fetchImpl});
});

test('conversation records are bound to the configured Dify app scope',async()=>{
  const dataDir=await mkdtemp(path.join(tmpdir(),'bedrock-gateway-app-scope-'));
  let app,upstreamCalls=0;
  const options={dataDir,bootstrapToken:'bootstrap-token-for-test',jwtSecret:'0123456789abcdef0123456789abcdef',difyAPIKey:'test-dify-key',difyBaseURL:'https://dify.example/v1',fetchImpl:async()=>{upstreamCalls++;return new Response('event: message_end\ndata: {"event":"message_end","conversation_id":"shared-id"}\n\n',{status:200,headers:{'content-type':'text/event-stream'}});}};
  const start=async(difyAppId)=>{app=createGatewayServer({...options,difyAppId});await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));return `http://127.0.0.1:${app.address().port}`;};
  const stop=async()=>{if(app?.listening)await new Promise((resolve,reject)=>app.close(error=>error?reject(error):resolve()));};
  try{
    let base=await start('chatflow-one');
    const owner=await createOwner(base);
    const first=await post(base,'/v1/chat-messages',{query:'create app one conversation',workspace_id:WORKSPACE_A},{authorization:`Bearer ${owner.accessToken}`});
    assert.equal(first.status,200);await first.text();
    await stop();

    base=await start('chatflow-two');
    const foreign=await post(base,'/v1/chat-messages',{query:'resume foreign app conversation',conversation_id:'shared-id',workspace_id:WORKSPACE_A},{authorization:`Bearer ${owner.accessToken}`});
    assert.equal(foreign.status,404);
    assert.equal(upstreamCalls,1);
  }finally{await stop();await rm(dataDir,{recursive:true,force:true});}
});

test('chat proxy rejects anonymous calls and enforces per-user monthly request limits',async()=>{
  let upstreamCalls=0;
  const fetchImpl=async()=>{upstreamCalls++;return new Response('event: message_end\ndata: {"event":"message_end"}\n\n',{status:200,headers:{'content-type':'text/event-stream'}});};
  await withGateway(async({base})=>{
    const owner=await createOwner(base);
    const anonymous=await post(base,'/v1/chat-messages',{query:'hello'});
    assert.equal(anonymous.status,401);
    assert.equal((await post(base,'/v1/chat-messages',{query:'missing workspace'},{authorization:`Bearer ${owner.accessToken}`})).status,400);
    const first=await post(base,'/v1/chat-messages',{query:'hello',workspace_id:WORKSPACE_A},{authorization:`Bearer ${owner.accessToken}`});
    assert.equal(first.status,200);
    const exhausted=await post(base,'/v1/chat-messages',{query:'again',workspace_id:WORKSPACE_A},{authorization:`Bearer ${owner.accessToken}`});
    assert.equal(exhausted.status,429);
    assert.equal((await exhausted.json()).error,'Monthly AI usage limit reached');
    assert.equal(upstreamCalls,1);
    const usage=await fetch(base+'/v1/usage',{headers:{authorization:`Bearer ${owner.accessToken}`}}).then(r=>r.json());
    assert.equal(usage.requests,1);
    assert.equal(usage.characters,5);
  },{fetchImpl,monthlyRequestLimit:1,monthlyCharacterLimit:100});
});

test('per-user chat rate limits survive a gateway restart',async()=>{
  const dataDir=await mkdtemp(path.join(tmpdir(),'bedrock-gateway-rate-limit-'));
  let upstreamCalls=0,app;
  const options={dataDir,bootstrapToken:'bootstrap-token-for-test',jwtSecret:'0123456789abcdef0123456789abcdef',difyAPIKey:'test-dify-key',difyBaseURL:'https://dify.example/v1',difyAppId:'test-chatflow',requestsPerMinute:1,fetchImpl:async()=>{upstreamCalls++;return new Response('event: message_end\ndata: {"event":"message_end"}\n\n',{status:200,headers:{'content-type':'text/event-stream'}});}};
  const start=async()=>{app=createGatewayServer(options);await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));return `http://127.0.0.1:${app.address().port}`;};
  const stop=async()=>{if(app?.listening)await new Promise((resolve,reject)=>app.close(error=>error?reject(error):resolve()));};
  try {
    let base=await start();
    const owner=await createOwner(base);
    assert.equal((await post(base,'/v1/chat-messages',{query:'first',workspace_id:WORKSPACE_A},{authorization:`Bearer ${owner.accessToken}`})).status,200);
    await stop();
    base=await start();
    const limited=await post(base,'/v1/chat-messages',{query:'second',workspace_id:WORKSPACE_A},{authorization:`Bearer ${owner.accessToken}`});
    assert.equal(limited.status,429);
    assert.equal((await limited.json()).error,'Request rate limit reached');
    assert.equal(upstreamCalls,1);
  } finally {await stop();await rm(dataDir,{recursive:true,force:true});}
});

test('chat proxy fails closed when the Dify app key is missing',async()=>{
  await withGateway(async({base})=>{
    const owner=await createOwner(base);
    const response=await post(base,'/v1/chat-messages',{query:'hello',workspace_id:WORKSPACE_A},{authorization:`Bearer ${owner.accessToken}`});
    assert.equal(response.status,503);
    assert.match((await response.json()).error,/not configured/i);
  },{difyAPIKey:''});
});

test('AI readiness requires an authenticated account and reports missing server configuration',async()=>{
  await withGateway(async({base})=>{
    const owner=await createOwner(base);
    const anonymous=await fetch(base+'/v1/ai/status');
    assert.equal(anonymous.status,401);
    const status=await fetch(base+'/v1/ai/status',{headers:{authorization:`Bearer ${owner.accessToken}`}});
    assert.equal(status.status,200);
    assert.deepEqual(await status.json(),{configured:false});
  },{difyAPIKey:''});
});

test('gateway rejects cleartext Dify endpoints, including loopback addresses',()=>{
  assert.throws(()=>createGatewayServer({jwtSecret:'0123456789abcdef0123456789abcdef',difyBaseURL:'http://127.0.0.1:5001/v1'}),/HTTPS/i);
});

test('gateway requires an explicit stable Dify app ID when an app key is configured',()=>{
  assert.throws(()=>createGatewayServer({jwtSecret:'0123456789abcdef0123456789abcdef',difyAPIKey:'test-dify-key',difyAppId:''}),/DIFY_APP_ID/i);
});
