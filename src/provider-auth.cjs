const fs=require('node:fs/promises');
const path=require('node:path');
const http=require('node:http');
const crypto=require('node:crypto');

const PROVIDERS={
 google:{clientKey:'google',authorize:'https://accounts.google.com/o/oauth2/v2/auth',token:'https://oauth2.googleapis.com/token',scopes:['openid','email','https://www.googleapis.com/auth/gmail.readonly','https://www.googleapis.com/auth/calendar.readonly'],extra:{access_type:'offline',prompt:'consent'}},
 outlook:{clientKey:'outlook',authorize:'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',token:'https://login.microsoftonline.com/common/oauth2/v2.0/token',scopes:['offline_access','User.Read','Mail.Read','Calendars.Read'],extra:{response_mode:'query'}}
};
const randomText=bytes=>crypto.randomBytes(bytes).toString('base64url');
const safeMessage='Sign-in was cancelled or the callback did not match this request';

function createProviderAuth({safeStorage,dataDir,clientIds={},fetchImpl=fetch,openExternal,getGatewayAccessToken,gatewayURL='',now=Date.now,timeoutMs=180000}={}){
 if(!safeStorage||typeof dataDir!=='string'||!dataDir)throw Error('Secure storage and a credentials directory are required');
 if(typeof openExternal!=='function')throw Error('A system-browser opener is required');
 const servers=new Set(),connecting=new Map();
 function config(provider){const value=PROVIDERS[provider];if(!value)throw Error('Unsupported account provider');const clientId=clientIds[value.clientKey];if(typeof clientId!=='string'||!clientId.trim())throw Error((provider==='google'?'Gmail':'Outlook')+' linking is not set up in this prototype. It needs a '+(provider==='google'?'Google':'Microsoft')+' OAuth client ID in the desktop build.');return {...value,clientId:clientId.trim()};}
 function file(provider){return path.join(dataDir,'provider-'+provider+'.bin');}
 function assertSecureStorage(){if(typeof safeStorage.isEncryptionAvailable!=='function'||!safeStorage.isEncryptionAvailable())throw Error('OS secure storage is unavailable');}
 async function read(provider){
  assertSecureStorage();let record;
  try{record=JSON.parse(await fs.readFile(file(provider),'utf8'));}catch(error){if(error.code==='ENOENT')return null;throw Error('Saved provider credentials cannot be read');}
  if(record?.version!==1||typeof record.value!=='string')throw Error('Saved provider credentials have an unsupported format');
  let value;try{value=JSON.parse(safeStorage.decryptString(Buffer.from(record.value,'base64')));}catch{throw Error('Saved provider credentials cannot be decrypted on this computer');}
  if(!value||typeof value.refreshToken!=='string'||typeof value.expiresAt!=='number')throw Error('Saved provider credentials have an unsupported format');
  return value;
 }
 async function write(provider,value){
  assertSecureStorage();await fs.mkdir(dataDir,{recursive:true,mode:0o700});
  if(process.platform!=='win32')await fs.chmod(dataDir,0o700);
  const encrypted=safeStorage.encryptString(JSON.stringify(value)),temporary=file(provider)+'.'+crypto.randomUUID()+'.tmp';
  await fs.writeFile(temporary,JSON.stringify({version:1,value:encrypted.toString('base64')}),{mode:0o600});
  if(process.platform!=='win32')await fs.chmod(temporary,0o600);
  await fs.rename(temporary,file(provider));
  if(process.platform!=='win32')await fs.chmod(file(provider),0o600);
 }
 async function tokenRequest(url,body,provider){
  let response;
  try{
   if(provider==='google'){
    if(typeof getGatewayAccessToken!=='function'||!gatewayURL)throw Error('Bedrock account service is not configured for Google sign-in');
    const base=new URL(gatewayURL);if(base.protocol!=='https:')throw Error('Bedrock account service must use HTTPS');
    const token=await getGatewayAccessToken();
    response=await fetchImpl(new URL('/v1/oauth/google/token',base),{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{Accept:'application/json','Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)});
   }else response=await fetchImpl(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{Accept:'application/json','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(body)});
  }catch(error){if(error.message?.includes('not configured')||error.message?.includes('must use HTTPS'))throw error;throw Error('Could not reach the account provider');}
  let result={};try{result=await response.json();}catch{}
  if(!response.ok||typeof result.access_token!=='string')throw Error(response.ok?'Account provider returned an invalid token response':result.error_description||result.error||'Account provider sign-in failed');
  return result;
 }
 async function connect(provider){
  const cfg=config(provider);if(connecting.has(provider))return connecting.get(provider);
  const task=(async()=>{
   assertSecureStorage();const verifier=randomText(32),challenge=crypto.createHash('sha256').update(verifier).digest('base64url'),state=randomText(32);
   let finish;const callback=new Promise((resolve,reject)=>{finish={resolve,reject};});callback.catch(()=>{});
   const server=http.createServer((req,res)=>{
    const requestURL=new URL(req.url,'http://localhost');
    if(requestURL.pathname!=='/'){res.writeHead(404);res.end('Not found');return;}
    if(requestURL.searchParams.get('state')!==state){res.writeHead(400,{'Content-Type':'text/plain'});res.end(safeMessage);finish.reject(Error(safeMessage));return;}
    if(requestURL.searchParams.has('error')){res.writeHead(200,{'Content-Type':'text/plain'});res.end('Sign-in was cancelled. You can close this page.');finish.reject(Error('Account sign-in was cancelled'));return;}
    const code=requestURL.searchParams.get('code');if(!code||code.length>4096){res.writeHead(400);res.end('Missing sign-in code');finish.reject(Error('Account provider returned an invalid sign-in code'));return;}
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'"});res.end('<!doctype html><title>Bedrock</title><p>Sign-in received. Return to Bedrock to finish connecting your account.</p>');finish.resolve(code);
   });
   server.on('error',error=>finish.reject(error));servers.add(server);
   await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
   const address=server.address(),redirectHost=provider==='outlook'?'localhost':'127.0.0.1',redirectURI='http://'+redirectHost+':'+address.port;
   const authURL=new URL(cfg.authorize);for(const [key,value] of Object.entries({client_id:cfg.clientId,response_type:'code',redirect_uri:redirectURI,scope:cfg.scopes.join(' '),state,code_challenge:challenge,code_challenge_method:'S256',...cfg.extra}))authURL.searchParams.set(key,value);
   let timeout;try{
    await openExternal(authURL.href);
    const code=await Promise.race([callback,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Account sign-in timed out')),timeoutMs);})]);
    const previous=await read(provider).catch(()=>null);
    const result=await tokenRequest(cfg.token,{client_id:cfg.clientId,grant_type:'authorization_code',code,redirect_uri:redirectURI,code_verifier:verifier,...(provider==='outlook'?{scope:cfg.scopes.join(' ')}:{})},provider);
    const refreshToken=result.refresh_token||previous?.refreshToken;if(!refreshToken)throw Error('Account provider did not return an offline session; reconnect and approve persistent access');
    await write(provider,{accessToken:result.access_token,refreshToken,expiresAt:now()+Math.max(60,Number(result.expires_in)||3600)*1000});
    return {provider,connected:true};
   }finally{clearTimeout(timeout);servers.delete(server);await new Promise(resolve=>server.close(()=>resolve()));}
  })();connecting.set(provider,task);try{return await task;}finally{connecting.delete(provider);}
 }
 return {
  connect,
  async status(){const result={};for(const provider of Object.keys(PROVIDERS))result[provider]=!!(await fs.access(file(provider)).then(()=>true).catch(()=>false));return result;},
  async getAccessToken(provider){
   const cfg=config(provider),saved=await read(provider);if(!saved)throw Error(provider==='outlook'?'Connect Outlook before scanning email':'Connect Gmail before scanning email');
   if(typeof saved.accessToken==='string'&&saved.expiresAt>now()+60_000)return saved.accessToken;
   let result;try{result=await tokenRequest(cfg.token,{client_id:cfg.clientId,grant_type:'refresh_token',refresh_token:saved.refreshToken,...(provider==='outlook'?{scope:cfg.scopes.join(' ')}:{})},provider);}catch(error){if(/invalid_grant|revoked|expired/i.test(error.message)){await fs.rm(file(provider),{force:true});throw Error('The connected account session expired. Connect it again.');}throw error;}
   const refreshToken=result.refresh_token||saved.refreshToken;await write(provider,{accessToken:result.access_token,refreshToken,expiresAt:now()+Math.max(60,Number(result.expires_in)||3600)*1000});return result.access_token;
  },
  async disconnect(provider){if(!PROVIDERS[provider])throw Error('Unsupported account provider');await fs.rm(file(provider),{force:true});return {provider,connected:false};},
  close(){for(const server of servers)server.close();servers.clear();}
 };
}

module.exports={createProviderAuth};
