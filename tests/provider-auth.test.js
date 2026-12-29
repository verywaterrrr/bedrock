import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createProviderAuth} from '../src/provider-auth.cjs';

function secureStorage(){return {isEncryptionAvailable:()=>true,encryptString:value=>Buffer.from('enc:'+value),decryptString:value=>{const text=value.toString();if(!text.startsWith('enc:'))throw Error('not encrypted');return text.slice(4);}};}

test('desktop provider sign-in uses state and PKCE, encrypts tokens, refreshes and disconnects',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'bedrock-provider-auth-'));
  let now=1_000_000,authURL,exchanges=0;
  const fetchImpl=async(url,options={})=>{
    const body=new URLSearchParams(options.body);
    if(String(url)==='https://gateway.example/v1/oauth/google/token'){
      exchanges++;
      assert.equal(options.headers.Authorization,'Bearer gateway-session-token');
      const request=JSON.parse(options.body);
      assert.equal(request.client_id,'public-client-id');
      assert.equal(request.client_secret,undefined);
      if(request.grant_type==='authorization_code')assert.equal(request.code_verifier.length,43);
      return new Response(JSON.stringify({access_token:'access-'+exchanges,refresh_token:request.grant_type==='authorization_code'?'refresh-1':undefined,expires_in:exchanges===1?1:3600}),{status:200,headers:{'content-type':'application/json'}});
    }
    throw Error('unexpected provider request');
  };
  const auth=createProviderAuth({safeStorage:secureStorage(),dataDir:dir,clientIds:{google:'public-client-id'},fetchImpl,now:()=>now,gatewayURL:'https://gateway.example',getGatewayAccessToken:async()=>'gateway-session-token',openExternal:async value=>{
    authURL=new URL(value);const redirect=new URL(authURL.searchParams.get('redirect_uri'));
    const response=await fetch(redirect.href+'?state='+encodeURIComponent(authURL.searchParams.get('state'))+'&code=authorization-code');
    assert.equal(response.status,200);
  }});
  try{
    assert.deepEqual(await auth.connect('google'),{provider:'google',connected:true});
    assert.equal(authURL.searchParams.get('code_challenge_method'),'S256');
    assert.ok(authURL.searchParams.get('code_challenge'));
    assert.equal(authURL.searchParams.get('access_type'),'offline');
    assert.equal(new URL(authURL.searchParams.get('redirect_uri')).hostname,'127.0.0.1');
    assert.deepEqual(await auth.status(),{google:true,outlook:false});
    const saved=await readFile(path.join(dir,'provider-google.bin'),'utf8');
    assert.equal(saved.includes('refresh-1'),false);
    now+=2000;
    assert.equal(await auth.getAccessToken('google'),'access-2');
    assert.equal(exchanges,2);
    await auth.disconnect('google');
    assert.deepEqual(await auth.status(),{google:false,outlook:false});
  }finally{auth.close();await rm(dir,{recursive:true,force:true});}
});

test('provider authentication requires an approved public client ID and rejects callback state mismatch',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'bedrock-provider-auth-'));
  const auth=createProviderAuth({safeStorage:secureStorage(),dataDir:dir,clientIds:{google:'public-client-id'},fetchImpl:async()=>{throw Error('must not request token');},openExternal:async value=>{
    const url=new URL(value),redirect=new URL(url.searchParams.get('redirect_uri'));
    await fetch(redirect.href+'?state=wrong&code=never');
  },timeoutMs:150});
  try{
    await assert.rejects(auth.connect('google'),/cancelled|did not match/i);
    await assert.rejects(auth.connect('outlook'),/not set up/i);
  }finally{auth.close();await rm(dir,{recursive:true,force:true});}
});

test('Outlook uses the system-browser PKCE flow and disconnects its saved session',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'bedrock-outlook-auth-'));
  let exchange;
  const auth=createProviderAuth({safeStorage:secureStorage(),dataDir:dir,clientIds:{outlook:'outlook-client'},fetchImpl:async(url,options)=>{
    assert.equal(url,'https://login.microsoftonline.com/common/oauth2/v2.0/token');
    exchange=new URLSearchParams(options.body);
    return Response.json({access_token:'outlook-access',refresh_token:'outlook-refresh',expires_in:3600});
  },openExternal:async value=>{
    const url=new URL(value),redirect=new URL(url.searchParams.get('redirect_uri'));
    assert.equal(redirect.hostname,'localhost');assert.equal(url.searchParams.get('code_challenge_method'),'S256');
    await fetch('http://127.0.0.1:'+redirect.port+'/?state='+encodeURIComponent(url.searchParams.get('state'))+'&code=outlook-code');
  }});
  try{
    assert.deepEqual(await auth.connect('outlook'),{provider:'outlook',connected:true});
    assert.equal(exchange.get('client_id'),'outlook-client');assert.equal(exchange.get('code_verifier').length,43);
    assert.equal(await auth.getAccessToken('outlook'),'outlook-access');
    await auth.disconnect('outlook');assert.equal((await auth.status()).outlook,false);
  }finally{auth.close();await rm(dir,{recursive:true,force:true});}
});
