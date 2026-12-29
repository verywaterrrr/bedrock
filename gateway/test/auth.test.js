import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chmod, mkdtemp, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import process from 'node:process';
import {DatabaseSync} from 'node:sqlite';

const gatewayModule = await import('../server.js').catch(() => null);

async function withGateway(fn, options={}) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'bedrock-gateway-'));
  await chmod(dataDir,0o777);
  const app = gatewayModule?.createGatewayServer({
    dataDir,
    bootstrapToken: 'bootstrap-token-for-test',
    jwtSecret: '0123456789abcdef0123456789abcdef',
    difyAPIKey: 'test-dify-key',
    difyAppId: 'test-chatflow',
    ...options
  });
  if (!app) {
    await rm(dataDir, {recursive:true, force:true});
    throw new Error('Gateway server module is unavailable');
  }
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.address().port}`;
  try { await fn({base, app, dataDir}); }
  finally {
    await new Promise((resolve, reject) => app.close(error => error ? reject(error) : resolve()));
    await rm(dataDir, {recursive:true, force:true});
  }
}

async function post(base, route, body, headers={}) {
  return fetch(base + route, {
    method:'POST',
    headers:{'content-type':'application/json', ...headers},
    body:JSON.stringify(body)
  });
}

test('bootstrap creates one administrator and later accounts can register without an invite', async () => withGateway(async ({base}) => {
  const noSecret = await post(base, '/v1/auth/bootstrap', {email:'owner@example.com',password:'long-test-password-1'});
  assert.equal(noSecret.status, 403);

  const ownerResponse = await post(base, '/v1/auth/bootstrap', {email:'owner@example.com',password:'long-test-password-1'}, {'x-bootstrap-token':'bootstrap-token-for-test'});
  assert.equal(ownerResponse.status, 201);
  const owner = await ownerResponse.json();
  assert.equal(owner.user.role, 'admin');
  assert.equal(typeof owner.accessToken, 'string');
  assert.equal(JSON.stringify(owner).includes('test-dify-key'), false);

  const repeatedBootstrap = await post(base, '/v1/auth/bootstrap', {email:'other@example.com',password:'long-test-password-2'}, {'x-bootstrap-token':'bootstrap-token-for-test'});
  assert.equal(repeatedBootstrap.status, 409);

  const memberResponse = await post(base, '/v1/auth/register', {email:'member@example.com',password:'long-test-password-3'});
  assert.equal(memberResponse.status, 201);
  const member = await memberResponse.json();
  assert.equal(member.user.role, 'member');

  const duplicate = await post(base, '/v1/auth/register', {email:'MEMBER@example.com',password:'long-test-password-4'});
  assert.equal(duplicate.status, 409);
}));

test('login rejects incorrect passwords without revealing whether an account exists', async () => withGateway(async ({base}) => {
  await post(base, '/v1/auth/bootstrap', {email:'owner@example.com',password:'long-test-password-1'}, {'x-bootstrap-token':'bootstrap-token-for-test'});
  const wrongPassword = await post(base, '/v1/auth/login', {email:'owner@example.com',password:'incorrect-password'});
  const unknownAccount = await post(base, '/v1/auth/login', {email:'unknown@example.com',password:'incorrect-password'});
  assert.equal(wrongPassword.status, 401);
  assert.equal(unknownAccount.status, 401);
  assert.deepEqual(await wrongPassword.json(), await unknownAccount.json());
}));

test('login rejects overlong passwords before hashing', async () => withGateway(async ({base}) => {
  const response=await post(base,'/v1/auth/login',{email:'owner@example.com',password:'x'.repeat(129)});
  assert.equal(response.status,400);
  assert.match((await response.json()).error,/12 to 128/);
}));

test('login applies a gateway-wide cap across varying email addresses', async () => withGateway(async ({base}) => {
  await post(base,'/v1/auth/bootstrap',{email:'owner@example.com',password:'long-test-password-1'},{'x-bootstrap-token':'bootstrap-token-for-test'});
  assert.equal((await post(base,'/v1/auth/login',{email:'first@example.com',password:'wrong-test-password'})).status,401);
  assert.equal((await post(base,'/v1/auth/login',{email:'second@example.com',password:'wrong-test-password'})).status,401);
  const limited=await post(base,'/v1/auth/login',{email:'third@example.com',password:'wrong-test-password'});
  assert.equal(limited.status,429);
  assert.match((await limited.json()).error,/rate limit/i);
},{loginRequestsPer15Minutes:2}));

test('refresh tokens rotate once and cannot be replayed', async () => withGateway(async ({base}) => {
  const initial=await post(base,'/v1/auth/bootstrap',{email:'owner@example.com',password:'long-test-password-1'},{'x-bootstrap-token':'bootstrap-token-for-test'});
  const session=await initial.json();
  const refreshed=await post(base,'/v1/auth/refresh',{refreshToken:session.refreshToken});
  assert.equal(refreshed.status,200);
  const rotated=await refreshed.json();
  assert.notEqual(rotated.refreshToken,session.refreshToken);
  const replay=await post(base,'/v1/auth/refresh',{refreshToken:session.refreshToken});
  assert.equal(replay.status,401);
}));

test('logout revokes the active access token and refresh token immediately', async () => withGateway(async ({base}) => {
  const response=await post(base,'/v1/auth/bootstrap',{email:'owner@example.com',password:'long-test-password-1'},{'x-bootstrap-token':'bootstrap-token-for-test'});
  const session=await response.json(),headers={authorization:`Bearer ${session.accessToken}`};
  assert.equal((await fetch(base+'/v1/usage',{headers})).status,200);
  assert.equal((await post(base,'/v1/auth/logout',{refreshToken:session.refreshToken})).status,200);
  assert.equal((await fetch(base+'/v1/usage',{headers})).status,401);
  assert.equal((await post(base,'/v1/auth/refresh',{refreshToken:session.refreshToken})).status,401);
}));

test('gateway tightens the account data directory permissions before storing credentials', {skip:process.platform==='win32'}, async () => withGateway(async ({dataDir}) => {
  const mode=(await stat(dataDir)).mode&0o777;
  assert.equal(mode,0o700);
}));

test('failed-login rate limits survive a gateway restart', async () => {
  const dataDir=await mkdtemp(path.join(tmpdir(),'bedrock-gateway-rate-limit-'));
  const options={dataDir,bootstrapToken:'bootstrap-token-for-test',jwtSecret:'0123456789abcdef0123456789abcdef',difyAPIKey:'test-dify-key',difyAppId:'test-chatflow'};
  let app;
  const start=async()=>{
    app=gatewayModule.createGatewayServer(options);
    await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
    return `http://127.0.0.1:${app.address().port}`;
  };
  const stop=async()=>{if(app?.listening)await new Promise((resolve,reject)=>app.close(error=>error?reject(error):resolve()));};
  try {
    let base=await start();
    await post(base,'/v1/auth/bootstrap',{email:'owner@example.com',password:'long-test-password-1'},{'x-bootstrap-token':'bootstrap-token-for-test'});
    for(let i=0;i<10;i++) assert.equal((await post(base,'/v1/auth/login',{email:'owner@example.com',password:'wrong-test-password'})).status,401);
    await stop();
    base=await start();
    assert.equal((await post(base,'/v1/auth/login',{email:'owner@example.com',password:'wrong-test-password'})).status,429);
  } finally {await stop();await rm(dataDir,{recursive:true,force:true});}
});

test('account deletion reauthenticates, deletes every Dify conversation, then removes local account data',async()=>{
 const requests=[];
 const fetchImpl=async(url,options)=>{
  const parsed=new URL(url);requests.push({url:parsed,options});
  if(options.method==='GET')return new Response(JSON.stringify(parsed.searchParams.has('last_id')?{data:[{id:'conversation-2'}],has_more:false}:{data:[{id:'conversation-1'}],has_more:true}),{status:200,headers:{'content-type':'application/json'}});
  return new Response(null,{status:204});
 };
 await withGateway(async({base,dataDir})=>{
  const owner=await post(base,'/v1/auth/bootstrap',{email:'owner@example.com',password:'long-test-password-1'},{'x-bootstrap-token':'bootstrap-token-for-test'}).then(r=>r.json());
  const member=await post(base,'/v1/auth/register',{email:'member@example.com',password:'long-test-password-2'}).then(r=>r.json());
  const db=new DatabaseSync(path.join(dataDir,'gateway.sqlite'));
  db.exec(`INSERT INTO workspaces VALUES('workspace-1','scope','${member.user.id}',1);
    INSERT INTO conversations VALUES('conversation-1','${member.user.id}','workspace-1','scope',1);
    INSERT INTO usage VALUES('${member.user.id}','2026-11',1,5);
    INSERT INTO invites(code_hash,created_by,expires_at) VALUES('member-invite-hash','${member.user.id}',9999999999);
    INSERT INTO rate_limits VALUES('chat:${member.user.id}',1,1);`);

  const endpoint=base+'/v1/account',headers={authorization:`Bearer ${member.accessToken}`,'content-type':'application/json'};
  assert.equal((await fetch(endpoint,{method:'DELETE',headers,body:JSON.stringify({password:'wrong-password-1'})})).status,401);
  assert.equal(requests.length,0);
  const response=await fetch(endpoint,{method:'DELETE',headers,body:JSON.stringify({password:'long-test-password-2'})});
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{deleted:true,cloudConversations:2});
  assert.equal(requests.filter(r=>r.options.method==='GET').length,2);
  assert.deepEqual(requests.filter(r=>r.options.method==='DELETE').map(r=>r.url.pathname.split('/').at(-1)),['conversation-1','conversation-2']);
  for(const request of requests.filter(r=>r.options.method==='DELETE'))assert.equal(JSON.parse(request.options.body).user,member.user.id);
  for(const table of ['users','refresh_tokens','workspaces','conversations','usage','invites'])assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE ${table==='users'?'id':table==='refresh_tokens'||table==='workspaces'||table==='conversations'||table==='usage'?'user_id':'created_by'}=?`).get(member.user.id).count,0);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM rate_limits WHERE bucket_key=?').get('chat:'+member.user.id).count,0);
  assert.equal((await fetch(base+'/v1/usage',{headers:{authorization:`Bearer ${member.accessToken}`}})).status,401);
  db.close();
 },{fetchImpl,logger:{error(){}}});
});

test('the last gateway administrator cannot delete the only recovery account',async()=>{
 let cloudCalls=0;
 await withGateway(async({base})=>{
  const owner=await post(base,'/v1/auth/bootstrap',{email:'owner@example.com',password:'long-test-password-1'},{'x-bootstrap-token':'bootstrap-token-for-test'}).then(r=>r.json());
  const response=await fetch(base+'/v1/account',{method:'DELETE',headers:{authorization:`Bearer ${owner.accessToken}`,'content-type':'application/json'},body:JSON.stringify({password:'long-test-password-1'})});
  assert.equal(response.status,409);
  assert.match((await response.json()).error,/administrator ownership/i);
  assert.equal(cloudCalls,0);
 },{fetchImpl:async()=>{cloudCalls++;return new Response('{}',{status:200});}});
});

test('account deletion retains local account when Dify cleanup fails',async()=>{
 const fetchImpl=async(_url,options)=>options.method==='GET'?new Response(JSON.stringify({data:[{id:'conversation-1'}],has_more:false}),{status:200}):new Response('upstream unavailable',{status:503});
 await withGateway(async({base,dataDir})=>{
  const owner=await post(base,'/v1/auth/bootstrap',{email:'owner@example.com',password:'long-test-password-1'},{'x-bootstrap-token':'bootstrap-token-for-test'}).then(r=>r.json());
  const member=await post(base,'/v1/auth/register',{email:'member@example.com',password:'long-test-password-2'}).then(r=>r.json());
  const response=await fetch(base+'/v1/account',{method:'DELETE',headers:{authorization:`Bearer ${member.accessToken}`,'content-type':'application/json'},body:JSON.stringify({password:'long-test-password-2'})});
  assert.equal(response.status,502);
  assert.match((await response.json()).error,/account remains/i);
  const db=new DatabaseSync(path.join(dataDir,'gateway.sqlite'));
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM users WHERE id=?').get(member.user.id).count,1);
  db.close();
 });
});
