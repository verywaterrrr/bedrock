const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');

let createGatewaySession;
try{({createGatewaySession}=require('../src/gateway-session.cjs'));}catch{}

function encryptedStorage(){
 return {
  isAsyncEncryptionAvailable:async()=>true,
  encryptStringAsync:async value=>Buffer.from('cipher:'+Buffer.from(value).toString('base64')),
  decryptStringAsync:async value=>({result:Buffer.from(value.toString().slice(7),'base64').toString(),shouldReEncrypt:false})
 };
}

test('sign-in uses OS-backed synchronous encryption when async encryption fails',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'bedrock-auth-fallback-')),filePath=path.join(dir,'session');
 const storage={...encryptedStorage(),encryptStringAsync:async()=>{throw Error('async encryption failed');},decryptStringAsync:async()=>{throw Error('async decryption failed');},isEncryptionAvailable:()=>true,encryptString:value=>Buffer.from('sync:'+value),decryptString:value=>{const text=value.toString();if(!text.startsWith('sync:'))throw Error('wrong format');return text.slice(5);}};
 const fetchImpl=async()=>Response.json({accessToken:'access',refreshToken:'secret-refresh',user:{id:'u',email:'u@example.com',role:'member'}});
 try{
  const session=createGatewaySession({safeStorage:storage,filePath,fetchImpl});
  await session.login({baseURL:'https://gateway.example',email:'u@example.com',password:'long-password'});
  assert.equal((await fs.readFile(filePath,'utf8')).includes('secret-refresh'),false);
  const restarted=createGatewaySession({safeStorage:storage,filePath,fetchImpl});
  assert.equal((await restarted.status()).signedIn,true);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('gateway session stores only encrypted refresh tokens and rotates them after restart',async()=>{
 assert.equal(typeof createGatewaySession,'function');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'bedrock-auth-')),filePath=path.join(dir,'gateway-session.bin');
 let now=Date.now(),refreshes=[],logouts=[];
 const fetchImpl=async(url,options)=>{
  const route=new URL(url).pathname,body=JSON.parse(options.body);
  if(route.endsWith('/auth/login'))return Response.json({accessToken:'access-one',refreshToken:'refresh-one',expiresIn:900,user:{id:'user-one',email:'owner@example.com',role:'admin'}});
  if(route.endsWith('/auth/refresh')){refreshes.push(body.refreshToken);const n=refreshes.length;return Response.json({accessToken:'access-'+(n+1),refreshToken:'refresh-'+(n+1),expiresIn:900,user:{id:'user-one',email:'owner@example.com',role:'admin'}});}
  if(route.endsWith('/auth/logout')){logouts.push(body.refreshToken);return Response.json({ok:true});}
  throw Error('Unexpected gateway endpoint');
 };
 const session=createGatewaySession({safeStorage:encryptedStorage(),filePath,fetchImpl,now:()=>now});
 try{
  const user=await session.login({baseURL:'https://gateway.example',email:'owner@example.com',password:'long-password'});
  assert.equal(user.email,'owner@example.com');
  assert.equal(await session.getAccessToken('https://gateway.example'),'access-one');
  const encrypted=await fs.readFile(filePath,'utf8');
  assert.equal(encrypted.includes('refresh-one'),false);
  now+=16*60*1000;
  assert.equal(await session.getAccessToken('https://gateway.example'),'access-2');
  assert.deepEqual(refreshes,['refresh-one']);

  const restarted=createGatewaySession({safeStorage:encryptedStorage(),filePath,fetchImpl,now:()=>now});
  assert.equal(await restarted.getAccessToken('https://gateway.example'),'access-3');
  assert.deepEqual(refreshes,['refresh-one','refresh-2']);
  await restarted.logout('https://gateway.example');
  assert.deepEqual(logouts,['refresh-3']);
  await assert.rejects(fs.access(filePath));
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('gateway session refuses insecure server URLs and unavailable OS encryption',async()=>{
 assert.equal(typeof createGatewaySession,'function');
 const session=createGatewaySession({safeStorage:encryptedStorage(),filePath:'/tmp/unused-gateway-session',fetchImpl:async()=>Response.json({})});
 await assert.rejects(session.login({baseURL:'http://gateway.example',email:'x@example.com',password:'long-password'}),/HTTPS/i);
 const unavailable=createGatewaySession({safeStorage:{isAsyncEncryptionAvailable:async()=>false},filePath:'/tmp/unused-gateway-session'});
 await assert.rejects(unavailable.login({baseURL:'https://gateway.example',email:'x@example.com',password:'long-password'}),/secure storage/i);
});

test('public account registration saves an encrypted refresh token and returns no secrets',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'bedrock-auth-')),filePath=path.join(dir,'gateway-session.bin');
 let sentBody;
 const session=createGatewaySession({safeStorage:encryptedStorage(),filePath,fetchImpl:async(url,options)=>{sentBody=JSON.parse(options.body);return Response.json({accessToken:'member-access',refreshToken:'member-refresh',user:{id:'member-one',email:'member@example.com',role:'member'}});}});
 try{
  const user=await session.register({baseURL:'https://gateway.example',email:'member@example.com',password:'long-password'});
  assert.equal(user.role,'member');assert.equal(user.refreshToken,undefined);
  assert.deepEqual(sentBody,{email:'member@example.com',password:'long-password'});
  assert.equal(await session.getAccessToken('https://gateway.example'),'member-access');
  assert.equal((await fs.readFile(filePath,'utf8')).includes('member-refresh'),false);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('account deletion clears local gateway credentials only after server confirmation',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'bedrock-auth-delete-')),filePath=path.join(dir,'gateway-session.bin');let request;
 const session=createGatewaySession({safeStorage:encryptedStorage(),filePath,fetchImpl:async(url,options)=>{if(new URL(url).pathname.endsWith('/auth/login'))return Response.json({accessToken:'access-one',refreshToken:'refresh-one',user:{id:'user-one',email:'owner@example.com',role:'admin'}});request={url,options};return Response.json({deleted:true,cloudConversations:3});}});
 try{
  await session.login({baseURL:'https://gateway.example',email:'owner@example.com',password:'long-password'});
  const result=await session.deleteAccount({baseURL:'https://gateway.example',password:'long-password'});
  assert.deepEqual(result,{deleted:true,cloudConversations:3});assert.equal(request.url,'https://gateway.example/v1/account');assert.equal(request.options.method,'DELETE');assert.equal(request.options.redirect,'error');assert.equal(request.options.headers.authorization,'Bearer access-one');assert.deepEqual(JSON.parse(request.options.body),{password:'long-password'});
  assert.deepEqual(await session.status(),{signedIn:false,user:null});await assert.rejects(fs.access(filePath));
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('account deletion retains credentials when the server does not confirm cleanup',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'bedrock-auth-delete-failure-')),filePath=path.join(dir,'gateway-session.bin');
 const session=createGatewaySession({safeStorage:encryptedStorage(),filePath,fetchImpl:async(url)=>new URL(url).pathname.endsWith('/auth/login')?Response.json({accessToken:'access-one',refreshToken:'refresh-one',user:{id:'user-one',email:'owner@example.com',role:'admin'}}):Response.json({error:'Cloud cleanup could not be confirmed'}, {status:502})});
 try{
  await session.login({baseURL:'https://gateway.example',email:'owner@example.com',password:'long-password'});
  await assert.rejects(session.deleteAccount({baseURL:'https://gateway.example',password:'long-password'}),/Cloud cleanup could not be confirmed/);
  assert.equal((await session.status()).signedIn,true);assert.equal((await fs.readFile(filePath,'utf8')).includes('refresh-one'),false);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('gateway session retries decrypting saved credentials when OS storage becomes available',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'bedrock-auth-recovery-')),filePath=path.join(dir,'gateway-session.bin');
 try{
  const first=createGatewaySession({safeStorage:encryptedStorage(),filePath,fetchImpl:async()=>Response.json({accessToken:'a',refreshToken:'r',user:{id:'u',email:'u@example.com',role:'member'}})});
  await first.login({baseURL:'https://gateway.example',email:'u@example.com',password:'long-password'});
  let available=false;
  const recovering={...encryptedStorage(),isAsyncEncryptionAvailable:async()=>available};
  const restarted=createGatewaySession({safeStorage:recovering,filePath});
  await assert.rejects(restarted.status(),/secure storage/i);
  available=true;
  assert.deepEqual(await restarted.status(),{signedIn:true,user:{id:'u',email:'u@example.com',role:'member'}});
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
