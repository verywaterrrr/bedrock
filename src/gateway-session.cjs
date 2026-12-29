const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');

function normalizeBaseURL(value){
 let url;
 try{url=new URL(value);}catch{throw Error('Enter a valid gateway URL');}
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('Gateway URL must use HTTPS and contain no credentials or query');
 return url.href.replace(/\/$/,'');
}

function createGatewaySession({safeStorage,filePath,fetchImpl=fetch,now=Date.now}){
 if(!safeStorage||typeof filePath!=='string'||!filePath)throw Error('Secure storage and a credential file path are required');
 let refreshToken='',accessToken='',expiresAt=0,user=null,loaded=false;

 async function storageMode(){
  if(typeof safeStorage.isAsyncEncryptionAvailable==='function'&&await safeStorage.isAsyncEncryptionAvailable())return 'async';
  if(typeof safeStorage.isEncryptionAvailable==='function'&&safeStorage.isEncryptionAvailable())return 'sync';
  throw Error('OS secure storage is unavailable');
 }
 async function encrypt(value){
  const mode=await storageMode();
  if(mode==='async'){
   try{return await safeStorage.encryptStringAsync(value);}
   catch(error){if(typeof safeStorage.isEncryptionAvailable!=='function'||!safeStorage.isEncryptionAvailable())throw error;}
  }
  return safeStorage.encryptString(value);
 }
 async function decrypt(value){
  const mode=await storageMode();
  if(mode==='async'){
   try{const result=await safeStorage.decryptStringAsync(value);return {value:result.result,shouldReEncrypt:!!result.shouldReEncrypt};}
   catch(error){if(typeof safeStorage.isEncryptionAvailable!=='function'||!safeStorage.isEncryptionAvailable())throw error;}
  }
  if(typeof safeStorage.isEncryptionAvailable==='function'&&safeStorage.isEncryptionAvailable())return {value:safeStorage.decryptString(value),shouldReEncrypt:false};
  throw Error('OS secure storage is unavailable');
 }
 async function save(){
  if(!refreshToken){await fs.rm(filePath,{force:true});return;}
  await fs.mkdir(path.dirname(filePath),{recursive:true,mode:0o700});
  if(process.platform!=='win32')await fs.chmod(path.dirname(filePath),0o700);
  const encrypted=await encrypt(refreshToken),temporary=filePath+'.'+randomUUID()+'.tmp';
  const record={version:1,refreshToken:encrypted.toString('base64'),user};
  await fs.writeFile(temporary,JSON.stringify(record),{mode:0o600});
  if(process.platform!=='win32')await fs.chmod(temporary,0o600);
  await fs.rename(temporary,filePath);
  if(process.platform!=='win32')await fs.chmod(filePath,0o600);
 }
 async function load(){
  if(loaded)return;
  let record;
  try{record=JSON.parse(await fs.readFile(filePath,'utf8'));}catch(error){if(error.code==='ENOENT'){loaded=true;return;}throw Error('Saved gateway credentials cannot be read');}
  if(record?.version!==1||typeof record.refreshToken!=='string')throw Error('Saved gateway credentials have an unsupported format');
  const result=await decrypt(Buffer.from(record.refreshToken,'base64'));
  refreshToken=result.value;user=record.user||null;
  if(result.shouldReEncrypt)await save();
  loaded=true;
 }
 async function post(baseURL,route,body){
  const endpoint=normalizeBaseURL(baseURL)+route;
  let response;
  try{response=await fetchImpl(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'content-type':'application/json'},body:JSON.stringify(body)});}
  catch{throw Error('Could not reach the Bedrock account service');}
  let result={};try{result=await response.json();}catch{}
  if(!response.ok)throw Object.assign(Error(response.status===401?'Email or password is incorrect':result.error||'Bedrock account request failed'),{status:response.status});
  return result;
 }
 function accept(result){
  if(typeof result.accessToken!=='string'||typeof result.refreshToken!=='string'||!result.user?.id)throw Error('Bedrock account service returned an invalid session');
  accessToken=result.accessToken;refreshToken=result.refreshToken;user=result.user;
  const lifetime=Number.isInteger(result.expiresIn)?result.expiresIn:900;
  expiresAt=now()+Math.max(60,lifetime)*1000;
 }

 return {
  async login({baseURL,email,password}){
   await storageMode();
   const result=await post(baseURL,'/v1/auth/login',{email,password});
   loaded=true;accept(result);await save();return user;
  },
  async register({baseURL,email,password}){
   await storageMode();
   const result=await post(baseURL,'/v1/auth/register',{email,password});
   loaded=true;accept(result);await save();return user;
  },
  async status(){await load();return user?{signedIn:true,user:{id:user.id,email:user.email,role:user.role}}:{signedIn:false,user:null};},
  async getAccessToken(baseURL){
   await load();
   if(accessToken&&expiresAt>now()+60_000)return accessToken;
   if(!refreshToken)throw Error('Sign in to your Bedrock account');
   let result;
   try{result=await post(baseURL,'/v1/auth/refresh',{refreshToken});}
   catch(error){if(error.status===401){await this.clear();throw Error('Your Bedrock session expired. Sign in again.');}throw error;}
   accept(result);await save();return accessToken;
  },
  async logout(baseURL){
   await load();
   const token=refreshToken;
   try{if(token)await post(baseURL,'/v1/auth/logout',{refreshToken:token});}
   finally{await this.clear();}
  },
  async deleteAccount({baseURL,password}){
   if(typeof password!=='string'||password.length<12||password.length>128)throw Error('Enter your current password');
   const token=await this.getAccessToken(baseURL),endpoint=normalizeBaseURL(baseURL)+'/v1/account';
   let response;
   try{response=await fetchImpl(endpoint,{method:'DELETE',redirect:'error',signal:AbortSignal.timeout(30_000),headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({password})});}
   catch{throw Error('Could not confirm account deletion with the Bedrock account service');}
   let result={};try{result=await response.json();}catch{}
   if(!response.ok)throw Object.assign(Error(result.error||'Bedrock account deletion failed'),{status:response.status});
   if(result.deleted!==true)throw Error('Bedrock account service did not confirm deletion');
   await this.clear();return result;
  },
  async clear(){refreshToken='';accessToken='';expiresAt=0;user=null;loaded=true;await fs.rm(filePath,{force:true});},
  async dispose(){accessToken='';expiresAt=0;}
 };
}

module.exports={createGatewaySession,normalizeBaseURL};
