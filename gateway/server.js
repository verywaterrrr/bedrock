import {createHash, createHmac, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {DatabaseSync} from 'node:sqlite';
import {createServer} from 'node:http';
import {chmodSync, mkdirSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Readable, Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {StringDecoder} from 'node:string_decoder';

const scrypt = promisify(scryptCallback);
const ACCESS_SECONDS = 15 * 60;
const REFRESH_SECONDS = 30 * 24 * 60 * 60;
const MAX_BODY_BYTES = 1_200_000;
const MAX_SSE_EVENT_BYTES = 2_000_000;
const GATEWAY_SCHEMA_VERSION = 1;

export function migrateGatewayDatabase(db) {
  const current=db.prepare('PRAGMA user_version').get().user_version;
  if(current>GATEWAY_SCHEMA_VERSION)throw new Error(`Gateway database schema ${current} is newer than this Bedrock build supports (${GATEWAY_SCHEMA_VERSION})`);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE,salt TEXT NOT NULL,password_hash TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('admin','member')),disabled INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS only_one_gateway_admin ON users(role) WHERE role='admin';
      CREATE TABLE IF NOT EXISTS refresh_tokens(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),session_id TEXT,expires_at INTEGER NOT NULL,revoked_at INTEGER);
      CREATE TABLE IF NOT EXISTS workspaces(workspace_id TEXT NOT NULL,app_scope TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id),created_at INTEGER NOT NULL,PRIMARY KEY(workspace_id,app_scope));
      CREATE TABLE IF NOT EXISTS conversations(conversation_id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),workspace_id TEXT,app_scope TEXT,created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS invites(code_hash TEXT PRIMARY KEY,created_by TEXT NOT NULL REFERENCES users(id),expires_at INTEGER NOT NULL,used_at INTEGER);
      CREATE TABLE IF NOT EXISTS usage(user_id TEXT NOT NULL REFERENCES users(id),period TEXT NOT NULL,requests INTEGER NOT NULL DEFAULT 0,characters INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(user_id,period));
      CREATE TABLE IF NOT EXISTS rate_limits(bucket_key TEXT PRIMARY KEY,window_started_at INTEGER NOT NULL,request_count INTEGER NOT NULL);`);
    if(!db.prepare('PRAGMA table_info(refresh_tokens)').all().some(column=>column.name==='session_id'))db.exec('ALTER TABLE refresh_tokens ADD COLUMN session_id TEXT');
    db.exec('CREATE INDEX IF NOT EXISTS refresh_session_lookup ON refresh_tokens(session_id,user_id,expires_at,revoked_at)');
    const conversationColumns=db.prepare('PRAGMA table_info(conversations)').all().map(column=>column.name);
    if(!conversationColumns.includes('workspace_id'))db.exec('ALTER TABLE conversations ADD COLUMN workspace_id TEXT');
    if(!conversationColumns.includes('app_scope'))db.exec('ALTER TABLE conversations ADD COLUMN app_scope TEXT');
    db.exec(`CREATE INDEX IF NOT EXISTS conversation_owner_lookup ON conversations(conversation_id,user_id,workspace_id,app_scope); PRAGMA user_version=${GATEWAY_SCHEMA_VERSION}; COMMIT;`);
  } catch(error) {
    db.exec('ROLLBACK;');
    throw error;
  }
}

function safeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const a = Buffer.from(left), b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function json(res, status, value, requestId) {
  res.writeHead(status, {'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-request-id':requestId});
  res.end(JSON.stringify(value));
}

async function readJSON(req) {
  if (!req.headers['content-type']?.toLowerCase().startsWith('application/json')) throw Object.assign(new Error('JSON content type required'), {status:415});
  const chunks=[]; let length=0;
  for await (const chunk of req) {
    length+=chunk.length;
    if (length>MAX_BODY_BYTES) throw Object.assign(new Error('Request body is too large'), {status:413});
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('Invalid JSON body'), {status:400}); }
}

function normalizeEmail(value) {
  if (typeof value!=='string') return '';
  const email=value.trim().toLowerCase();
  return email.length<=254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '';
}

function validatePassword(value) {
  if (typeof value!=='string' || value.length<12 || value.length>128) throw Object.assign(new Error('Password must contain 12 to 128 characters'), {status:400});
}

function createJWT(userId, role, sessionId, secret, now=Date.now()) {
  const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  const head=encode({alg:'HS256',typ:'JWT'}), payload=encode({sub:userId,role,sid:sessionId,iss:'bedrock-gateway',iat:Math.floor(now/1000),exp:Math.floor(now/1000)+ACCESS_SECONDS});
  const content=head+'.'+payload;
  return content+'.'+createHmac('sha256',secret).update(content).digest('base64url');
}

function verifyJWT(token, secret, now=Date.now()) {
  if (typeof token!=='string' || token.length>4096) return null;
  const parts=token.split('.');
  if (parts.length!==3) return null;
  const content=parts[0]+'.'+parts[1], expected=createHmac('sha256',secret).update(content).digest('base64url');
  if (!safeEqual(parts[2],expected)) return null;
  try {
    const header=JSON.parse(Buffer.from(parts[0],'base64url').toString()), payload=JSON.parse(Buffer.from(parts[1],'base64url').toString());
    if (header.alg!=='HS256' || payload.iss!=='bedrock-gateway' || typeof payload.sub!=='string' || !Number.isInteger(payload.exp) || payload.exp<=Math.floor(now/1000)) return null;
    return payload;
  } catch { return null; }
}

function digest(value) { return createHash('sha256').update(value).digest('hex'); }

function inspectDifyEvents({onConversation,onTask}) {
  const decoder=new StringDecoder('utf8');let buffer='';
  const inspect=block=>{
    const data=block.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n');
    if(!data||data==='[DONE]')return;
    let event;try{event=JSON.parse(data);}catch{return;}
    if(typeof event.conversation_id==='string'&&event.conversation_id)onConversation(event.conversation_id);
    if(typeof event.task_id==='string'&&event.task_id)onTask(event.task_id);
  };
  return new Transform({
    transform(chunk,_encoding,callback){
      try{
        for(let offset=0;offset<chunk.length;offset+=64*1024){
          buffer+=decoder.write(chunk.subarray(offset,Math.min(offset+64*1024,chunk.length)));
          let match;while((match=/\r?\n\r?\n/.exec(buffer))){
            const eventBlock=buffer.slice(0,match.index);
            if(Buffer.byteLength(eventBlock,'utf8')>MAX_SSE_EVENT_BYTES)throw new Error('Dify SSE event is too large');
            inspect(eventBlock);buffer=buffer.slice(match.index+match[0].length);
          }
          if(Buffer.byteLength(buffer,'utf8')>MAX_SSE_EVENT_BYTES)throw new Error('Dify SSE event is too large');
        }
        callback(null,chunk);
      }catch(error){callback(error);}
    },
    flush(callback){
      buffer+=decoder.end();
      try{
        if(Buffer.byteLength(buffer,'utf8')>MAX_SSE_EVENT_BYTES)throw new Error('Dify SSE event is too large');
        if(buffer.trim())inspect(buffer);callback();
      }catch(error){callback(error);}
    }
  });
}

export function createGatewayServer({
  dataDir=process.env.BEDROCK_GATEWAY_DATA||path.join(path.dirname(fileURLToPath(import.meta.url)),'data'),
  registrationEnabled=true,
  bootstrapToken=process.env.BEDROCK_GATEWAY_BOOTSTRAP_TOKEN||'',
  jwtSecret=process.env.BEDROCK_GATEWAY_JWT_SECRET||'',
  difyAPIKey=process.env.BEDROCK_DIFY_KEY||'',
  difyBaseURL=process.env.BEDROCK_DIFY_URL||'https://api.dify.ai/v1',
  difyAppId=process.env.BEDROCK_DIFY_APP_ID||'',
  googleOAuthClientId=process.env.BEDROCK_GOOGLE_CLIENT_ID||'',
  googleOAuthClientSecret=process.env.BEDROCK_GOOGLE_CLIENT_SECRET||'',
  monthlyRequestLimit=Number(process.env.BEDROCK_GATEWAY_MONTHLY_REQUEST_LIMIT||100),
  monthlyCharacterLimit=Number(process.env.BEDROCK_GATEWAY_MONTHLY_CHARACTER_LIMIT||1000000),
  requestsPerMinute=Number(process.env.BEDROCK_GATEWAY_REQUESTS_PER_MINUTE||10),
  loginRequestsPer15Minutes=Number(process.env.BEDROCK_GATEWAY_LOGIN_REQUESTS_PER_15_MINUTES||300),
  fetchImpl=fetch,
  logger=console
}={}) {
  if (typeof jwtSecret!=='string' || Buffer.byteLength(jwtSecret)<32) throw new Error('BEDROCK_GATEWAY_JWT_SECRET must contain at least 32 bytes');
  if (!Number.isSafeInteger(monthlyRequestLimit)||monthlyRequestLimit<1||!Number.isSafeInteger(monthlyCharacterLimit)||monthlyCharacterLimit<1||!Number.isSafeInteger(requestsPerMinute)||requestsPerMinute<1||!Number.isSafeInteger(loginRequestsPer15Minutes)||loginRequestsPer15Minutes<1) throw new Error('Gateway limits must be positive integers');
  const difyURL=new URL(difyBaseURL);
  if (difyURL.protocol!=='https:') throw new Error('Dify gateway requires HTTPS');
  if (difyURL.username||difyURL.password||difyURL.search||difyURL.hash) throw new Error('Invalid Dify base URL');
  if(typeof difyAppId!=='string'||difyAppId.length>200||(difyAPIKey&&!difyAppId.trim()))throw new Error('BEDROCK_DIFY_APP_ID must be set when a Dify key is configured');
  const appScope=digest(difyAppId.trim()||'unconfigured');

  mkdirSync(dataDir,{recursive:true,mode:0o700});
  chmodSync(dataDir,0o700);
  const db=new DatabaseSync(path.join(dataDir,'gateway.sqlite'));
  try{migrateGatewayDatabase(db);}catch(error){db.close();throw error;}

  db.prepare('DELETE FROM rate_limits WHERE window_started_at<?').run(Date.now()-24*60*60*1000);
  const activeRequests=new Set();
  const deletingUsers=new Set();
  const activeTasks=new Map();
  function issueSession(user) {
    const sessionId=randomUUID();
    const refreshToken=randomBytes(48).toString('base64url');
    db.prepare('INSERT INTO refresh_tokens(token_hash,user_id,session_id,expires_at) VALUES(?,?,?,?)').run(digest(refreshToken),user.id,sessionId,Date.now()+REFRESH_SECONDS*1000);
    return {accessToken:createJWT(user.id,user.role,sessionId,jwtSecret),refreshToken,user:{id:user.id,email:user.email,role:user.role}};
  }
  async function createUser(email,password,role='member') {
    validatePassword(password);
    const salt=randomBytes(16).toString('hex');
    const hash=Buffer.from(await scrypt(password,salt,64)).toString('hex');
    const user={id:randomUUID(),email,role};
    db.prepare('INSERT INTO users(id,email,salt,password_hash,role,created_at) VALUES(?,?,?,?,?,?)').run(user.id,email,salt,hash,role,new Date().toISOString());
    return user;
  }
  function authenticated(req) {
    const match=/^Bearer ([A-Za-z0-9._-]+)$/.exec(req.headers.authorization||'');
    const claims=match&&verifyJWT(match[1],jwtSecret);
    if (!claims||typeof claims.sid!=='string') throw Object.assign(new Error('Authentication required'),{status:401});
    const user=db.prepare('SELECT id,email,role FROM users WHERE id=? AND disabled=0').get(claims.sub);
    if (!user) throw Object.assign(new Error('Authentication required'),{status:401});
    const session=db.prepare('SELECT 1 FROM refresh_tokens WHERE session_id=? AND user_id=? AND revoked_at IS NULL AND expires_at>?').get(claims.sid,user.id,Date.now());
    if(!session)throw Object.assign(new Error('Authentication required'),{status:401});
    return user;
  }
  function consumeRateLimit(bucketKey,limit,windowMs,message) {
    const now=Date.now();
    db.exec('BEGIN IMMEDIATE');
    try {
      const prior=db.prepare('SELECT window_started_at,request_count FROM rate_limits WHERE bucket_key=?').get(bucketKey);
      const expired=!prior||now-prior.window_started_at>=windowMs;
      const count=expired?0:prior.request_count;
      if(count>=limit)throw Object.assign(new Error(message),{status:429});
      db.prepare(`INSERT INTO rate_limits(bucket_key,window_started_at,request_count) VALUES(?,?,?)
        ON CONFLICT(bucket_key) DO UPDATE SET window_started_at=excluded.window_started_at,request_count=excluded.request_count`).run(bucketKey,expired?now:prior.window_started_at,count+1);
      db.exec('COMMIT');
    } catch(error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function allowLogin(key) {
    consumeRateLimit('login:global',loginRequestsPer15Minutes,15*60*1000,'Gateway login rate limit reached');
    consumeRateLimit('login:'+key,10,15*60*1000,'Too many authentication attempts');
  }
  function allowRequest(userId) {
    consumeRateLimit('chat:'+userId,requestsPerMinute,60_000,'Request rate limit reached');
  }
  function requireConversationOwner(conversationId,userId,workspaceId) {
    const row=db.prepare('SELECT user_id,workspace_id,app_scope FROM conversations WHERE conversation_id=?').get(conversationId);
    if(!row||row.user_id!==userId||row.workspace_id!==workspaceId||row.app_scope!==appScope)throw Object.assign(new Error('Conversation not found'),{status:404});
  }
  function workspaceOwner(workspaceId,userId) {
    const row=db.prepare('SELECT user_id FROM workspaces WHERE workspace_id=? AND app_scope=?').get(workspaceId,appScope);
    if(!row||row.user_id!==userId)throw Object.assign(new Error('Workspace not found'),{status:404});
    return true;
  }
  function bindWorkspace(workspaceId,userId) {
    db.prepare('INSERT OR IGNORE INTO workspaces(workspace_id,app_scope,user_id,created_at) VALUES(?,?,?,?)').run(workspaceId,appScope,userId,Date.now());
    workspaceOwner(workspaceId,userId);
  }
  function recordConversation(conversationId,userId,workspaceId) {
    if(conversationId.length>200)throw new Error('Dify returned an invalid conversation ID');
    db.prepare('INSERT OR IGNORE INTO conversations(conversation_id,user_id,workspace_id,app_scope,created_at) VALUES(?,?,?,?,?)').run(conversationId,userId,workspaceId,appScope,Date.now());
    requireConversationOwner(conversationId,userId,workspaceId);
  }
  function recordTask(taskId,userId,workspaceId,taskIds) {
    if(taskId.length>200)throw new Error('Dify returned an invalid task ID');
    const owner=activeTasks.get(taskId);
    if(owner&&(owner.userId!==userId||owner.workspaceId!==workspaceId||owner.appScope!==appScope))throw new Error('Dify returned a conflicting task ID');
    activeTasks.set(taskId,{userId,workspaceId,appScope});taskIds.add(taskId);
  }
  function periodKey() { return new Date().toISOString().slice(0,7); }

  const server=createServer(async(req,res)=>{
    const requestId=randomUUID();
    try {
      const url=new URL(req.url,'http://gateway.local');
      if (req.method==='GET'&&url.pathname==='/health') return json(res,200,{service:'bedrock-ai-gateway',apiVersion:1},requestId);
      if (req.method==='POST'&&url.pathname==='/v1/auth/bootstrap') {
        if (db.prepare("SELECT 1 FROM users WHERE role='admin' LIMIT 1").get()) return json(res,409,{error:'Initial account already exists'},requestId);
        if (!bootstrapToken || !safeEqual(req.headers['x-bootstrap-token'],bootstrapToken)) return json(res,403,{error:'Bootstrap token required'},requestId);
        const body=await readJSON(req),email=normalizeEmail(body.email);
        if (!email) return json(res,400,{error:'A valid email is required'},requestId);
        const user=await createUser(email,body.password,'admin');
        return json(res,201,issueSession(user),requestId);
      }
      if (req.method==='POST'&&url.pathname==='/v1/auth/register') {
        if(!registrationEnabled)return json(res,403,{error:'Registration is disabled on this gateway'},requestId);
        const body=await readJSON(req),email=normalizeEmail(body.email);
        if(!email)return json(res,400,{error:'A valid email is required'},requestId);
        validatePassword(body.password);
        consumeRateLimit('register:global',loginRequestsPer15Minutes,15*60*1000,'Gateway registration rate limit reached');
        let user;
        try{user=await createUser(email,body.password);}
        catch(error){if(error.errcode===2067)return json(res,409,{error:'An account already exists for this email'},requestId);throw error;}
        return json(res,201,issueSession(user),requestId);
      }
      if (req.method==='POST'&&url.pathname==='/v1/auth/login') {
        const body=await readJSON(req);validatePassword(body.password);
        const email=normalizeEmail(body.email)||'invalid',key=digest(email);allowLogin(key);
        const user=db.prepare('SELECT id,email,salt,password_hash,role,disabled FROM users WHERE email=?').get(email);
        const salt=user?.salt||'bedrock-gateway-dummy-salt';
        const hash=Buffer.from(await scrypt(body.password,salt,64)).toString('hex');
        if (!user||user.disabled||!safeEqual(hash,user.password_hash)) return json(res,401,{error:'Email or password is incorrect'},requestId);
        return json(res,200,issueSession(user),requestId);
      }
      if(req.method==='POST'&&url.pathname==='/v1/oauth/google/token'){
        const user=authenticated(req);
        consumeRateLimit('google-oauth:'+user.id,12,60_000,'Google sign-in rate limit reached');
        if(!googleOAuthClientId)return json(res,503,{error:'Google account linking is not configured'},requestId);
        const body=await readJSON(req);if(!body||typeof body!=='object'||Array.isArray(body))return json(res,400,{error:'Invalid Google OAuth request'},requestId);
        const grantType=body.grant_type;
        if(body.client_id!==googleOAuthClientId)return json(res,400,{error:'Google OAuth client does not match this app'},requestId);
        const allowed=['authorization_code','refresh_token'];
        if(!allowed.includes(grantType))return json(res,400,{error:'Unsupported Google OAuth grant'},requestId);
        const form=new URLSearchParams({client_id:googleOAuthClientId,grant_type:grantType});
        if(googleOAuthClientSecret)form.set('client_secret',googleOAuthClientSecret);
        if(grantType==='authorization_code'){
          const {code,redirect_uri:redirectURI,code_verifier:verifier}=body;
          let redirect;
          try{redirect=new URL(redirectURI);}catch{return json(res,400,{error:'Invalid Google OAuth redirect URI'},requestId);}
          if(typeof code!=='string'||!code.length||code.length>4096||typeof verifier!=='string'||!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)||redirect.protocol!=='http:'||redirect.hostname!=='127.0.0.1'||!redirect.port||redirect.pathname!=='/'||redirect.search||redirect.hash||redirect.username||redirect.password)return json(res,400,{error:'Invalid Google authorization request'},requestId);
          form.set('code',code);form.set('redirect_uri',redirect.href);form.set('code_verifier',verifier);
        }else{
          const refreshToken=body.refresh_token;
          if(typeof refreshToken!=='string'||refreshToken.length<1||refreshToken.length>8192)return json(res,400,{error:'Invalid Google refresh request'},requestId);
          form.set('refresh_token',refreshToken);
        }
        let upstream;
        try{upstream=await fetchImpl('https://oauth2.googleapis.com/token',{method:'POST',redirect:'error',signal:AbortSignal.timeout(15_000),headers:{accept:'application/json','content-type':'application/x-www-form-urlencoded'},body:form});}
        catch{return json(res,502,{error:'Could not reach Google sign-in'},requestId);}
        let result={};try{result=await upstream.json();}catch{}
        if(!upstream.ok||typeof result.access_token!=='string'){
          const safeErrors=new Set(['invalid_grant','invalid_client','invalid_request','unauthorized_client','unsupported_grant_type']);
          return json(res,upstream.status>=500?502:400,{error:safeErrors.has(result.error)?result.error:'Google sign-in failed'},requestId);
        }
        return json(res,200,result,requestId);
      }
      if (req.method==='POST'&&url.pathname==='/v1/auth/refresh') {
        const body=await readJSON(req),token=typeof body.refreshToken==='string'?body.refreshToken:'';
        const row=db.prepare('SELECT token_hash,user_id,expires_at,revoked_at FROM refresh_tokens WHERE token_hash=?').get(digest(token));
        if (!row||row.revoked_at||row.expires_at<=Date.now()) return json(res,401,{error:'Refresh token is invalid or expired'},requestId);
        const user=db.prepare('SELECT id,email,role FROM users WHERE id=? AND disabled=0').get(row.user_id);
        if (!user) return json(res,401,{error:'Refresh token is invalid or expired'},requestId);
        db.prepare('UPDATE refresh_tokens SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL').run(Date.now(),row.token_hash);
        return json(res,200,issueSession(user),requestId);
      }
      if (req.method==='POST'&&url.pathname==='/v1/auth/logout') {
        const body=await readJSON(req),token=typeof body.refreshToken==='string'?body.refreshToken:'';
        db.prepare('UPDATE refresh_tokens SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL').run(Date.now(),digest(token));
        return json(res,200,{ok:true},requestId);
      }
      if(req.method==='DELETE'&&url.pathname==='/v1/account'){
        const user=authenticated(req),body=await readJSON(req);validatePassword(body.password);
        const credential=db.prepare('SELECT salt,password_hash FROM users WHERE id=?').get(user.id);
        const hash=Buffer.from(await scrypt(body.password,credential.salt,64)).toString('hex');
        if(!safeEqual(hash,credential.password_hash))return json(res,401,{error:'Password confirmation failed'},requestId);
        if(!difyAPIKey)return json(res,503,{error:'Cloud data cleanup is unavailable; account was not removed'},requestId);
        if(user.role==='admin'&&db.prepare("SELECT COUNT(*) AS count FROM users WHERE role='admin' AND disabled=0").get().count<=1)return json(res,409,{error:'Transfer administrator ownership before deleting this account'},requestId);
        if(activeRequests.has(user.id)||deletingUsers.has(user.id))return json(res,409,{error:'Finish the active AI request before deleting this account'},requestId);
        deletingUsers.add(user.id);
        try{
          const conversations=[];let lastId='',pages=0,hasMore=true;
          while(hasMore){
            if(++pages>1000)throw new Error('Conversation list exceeded the safe deletion limit');
            const params=new URLSearchParams({user:user.id,limit:'100'});if(lastId)params.set('last_id',lastId);
            const listed=await fetchImpl(difyURL.href.replace(/\/$/,'')+'/conversations?'+params,{method:'GET',redirect:'error',signal:AbortSignal.timeout(30_000),headers:{authorization:'Bearer '+difyAPIKey}});
            if(!listed.ok)throw new Error('Dify conversation listing failed');
            const page=await listed.json();
            if(!Array.isArray(page.data)||typeof page.has_more!=='boolean')throw new Error('Dify conversation list was invalid');
            for(const item of page.data){if(typeof item?.id!=='string'||!item.id||item.id.length>200)throw new Error('Dify returned an invalid conversation id');conversations.push(item.id);}
            hasMore=page.has_more;
            const next=page.data.at(-1)?.id;
            if(hasMore&&(!next||next===lastId))throw new Error('Dify conversation pagination did not advance');
            if(next)lastId=next;
          }
          for(const conversationId of conversations){
            const removed=await fetchImpl(difyURL.href.replace(/\/$/,'')+'/conversations/'+encodeURIComponent(conversationId),{method:'DELETE',redirect:'error',signal:AbortSignal.timeout(30_000),headers:{'content-type':'application/json','authorization':'Bearer '+difyAPIKey},body:JSON.stringify({user:user.id})});
            if(!removed.ok&&removed.status!==404)throw new Error('Dify conversation deletion failed');
          }
          db.exec('BEGIN IMMEDIATE;');
          try{
            db.prepare('DELETE FROM invites WHERE created_by=?').run(user.id);
            db.prepare('DELETE FROM refresh_tokens WHERE user_id=?').run(user.id);
            db.prepare('DELETE FROM conversations WHERE user_id=?').run(user.id);
            db.prepare('DELETE FROM workspaces WHERE user_id=?').run(user.id);
            db.prepare('DELETE FROM usage WHERE user_id=?').run(user.id);
            db.prepare('DELETE FROM rate_limits WHERE bucket_key IN (?,?)').run('chat:'+user.id,'login:'+digest(user.email));
            db.prepare('DELETE FROM users WHERE id=?').run(user.id);
            db.exec('COMMIT;');
          }catch(error){db.exec('ROLLBACK;');throw error;}
          return json(res,200,{deleted:true,cloudConversations:conversations.length},requestId);
        }catch(error){
          logger.error?.({event:'account_deletion_incomplete',requestId,error:error.message});
          return json(res,502,{error:'Cloud cleanup could not be confirmed. The account remains; retry or contact the administrator.'},requestId);
        }finally{deletingUsers.delete(user.id);}
      }

      if (req.method==='GET'&&url.pathname==='/v1/usage') {
        const user=authenticated(req),period=periodKey(),row=db.prepare('SELECT requests,characters FROM usage WHERE user_id=? AND period=?').get(user.id,period)||{requests:0,characters:0};
        return json(res,200,{period,...row,requestLimit:monthlyRequestLimit,characterLimit:monthlyCharacterLimit},requestId);
      }
      if (req.method==='GET'&&url.pathname==='/v1/ai/status') {
        authenticated(req);
        return json(res,200,{configured:Boolean(difyAPIKey)},requestId);
      }
      if (req.method==='POST'&&url.pathname==='/v1/chat-messages') {
        const user=authenticated(req);
        if(deletingUsers.has(user.id))return json(res,409,{error:'Account deletion is in progress'},requestId);
        if(!difyAPIKey)return json(res,503,{error:'AI service is not configured'},requestId);
        if(activeRequests.has(user.id))return json(res,409,{error:'An AI request is already running'},requestId);
        const body=await readJSON(req),query=typeof body.query==='string'?body.query:'';
        if(!query.trim()||query.length>100000)return json(res,400,{error:'Message is empty or exceeds the size limit'},requestId);
        const workspaceId=body.workspace_id;
        if(typeof workspaceId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(workspaceId))return json(res,400,{error:'Workspace identity is required'},requestId);
        const workspaceRegistered=db.prepare('SELECT user_id FROM workspaces WHERE workspace_id=? AND app_scope=?').get(workspaceId,appScope);
        if(workspaceRegistered&&workspaceRegistered.user_id!==user.id)throw Object.assign(new Error('Workspace not found'),{status:404});
        const conversationId=body.conversation_id===undefined||body.conversation_id===null||body.conversation_id===''?null:body.conversation_id;
        if(conversationId!==null&&(typeof conversationId!=='string'||conversationId.length>200))return json(res,400,{error:'Invalid conversation ID'},requestId);
        if(conversationId)requireConversationOwner(conversationId,user.id,workspaceId);
        allowRequest(user.id);
        const period=periodKey(),usage=db.prepare('SELECT requests,characters FROM usage WHERE user_id=? AND period=?').get(user.id,period)||{requests:0,characters:0};
        if(usage.requests>=monthlyRequestLimit||usage.characters+query.length>monthlyCharacterLimit)return json(res,429,{error:'Monthly AI usage limit reached'},requestId);
        if(!workspaceRegistered)bindWorkspace(workspaceId,user.id);
        db.prepare(`INSERT INTO usage(user_id,period,requests,characters) VALUES(?,?,1,?) ON CONFLICT(user_id,period) DO UPDATE SET requests=requests+1,characters=characters+excluded.characters`).run(user.id,period,query.length);
        activeRequests.add(user.id);const taskIds=new Set();
        const controller=new AbortController();
        req.on('aborted',()=>controller.abort());
        res.on('close',()=>{if(!res.writableEnded)controller.abort();});
        const difyBody={inputs:{},query,response_mode:'streaming',user:user.id};
        if(conversationId)difyBody.conversation_id=conversationId;
        try {
          const upstream=await fetchImpl(difyURL.href.replace(/\/$/,'')+'/chat-messages',{method:'POST',redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10*60*1000)]),headers:{'content-type':'application/json','authorization':'Bearer '+difyAPIKey},body:JSON.stringify(difyBody)});
          if(!upstream.ok){logger.error?.({event:'dify_request_failed',requestId,status:upstream.status});return json(res,upstream.status===429?429:502,{error:upstream.status===429?'AI service is busy':'AI service request failed',requestId},requestId);}
          if(!upstream.body||!upstream.headers.get('content-type')?.toLowerCase().includes('text/event-stream'))return json(res,502,{error:'AI service returned an invalid response',requestId},requestId);
          res.writeHead(200,{'content-type':'text/event-stream; charset=utf-8','cache-control':'no-cache, no-transform','connection':'keep-alive','x-accel-buffering':'no','x-request-id':requestId});
          const capture=inspectDifyEvents({onConversation:id=>recordConversation(id,user.id,workspaceId),onTask:id=>recordTask(id,user.id,workspaceId,taskIds)});
          await pipeline(Readable.fromWeb(upstream.body),capture,res,{signal:controller.signal});
        } finally {
          activeRequests.delete(user.id);
          for(const taskId of taskIds)if(activeTasks.get(taskId)?.userId===user.id)activeTasks.delete(taskId);
        }
        return;
      }
      const stopMatch=/^\/v1\/chat-messages\/([^/]+)\/stop$/.exec(url.pathname);
      if(req.method==='POST'&&stopMatch){
        const user=authenticated(req);
        if(!difyAPIKey)return json(res,503,{error:'AI service is not configured'},requestId);
        let taskId;try{taskId=decodeURIComponent(stopMatch[1]);}catch{return json(res,400,{error:'Invalid task id'},requestId);}
        if(!taskId||taskId.length>200)return json(res,400,{error:'Invalid task id'},requestId);
        const body=await readJSON(req),workspaceId=body.workspace_id;
        if(typeof workspaceId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(workspaceId))return json(res,400,{error:'Workspace identity is required'},requestId);
        workspaceOwner(workspaceId,user.id);
        const owner=activeTasks.get(taskId);
        if(!owner||owner.userId!==user.id||owner.workspaceId!==workspaceId||owner.appScope!==appScope)return json(res,404,{error:'Task not found'},requestId);
        const upstream=await fetchImpl(difyURL.href.replace(/\/$/,'')+'/chat-messages/'+encodeURIComponent(taskId)+'/stop',{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{'content-type':'application/json','authorization':'Bearer '+difyAPIKey},body:JSON.stringify({user:user.id})});
        if(!upstream.ok)return json(res,502,{error:'AI cancellation request failed',requestId},requestId);
        return json(res,200,{ok:true},requestId);
      }
      return json(res,404,{error:'Not found'},requestId);
    } catch(error) {
      if(res.headersSent){res.destroy();return;}
      const status=Number.isInteger(error.status)?error.status:500;
      if(status>=500)logger.error?.({event:'gateway_request_failed',requestId,error:error.name||'Error'});
      json(res,status,{error:status>=500?'Gateway request failed':error.message,requestId},requestId);
    }
  });
  server.on('close',()=>db.close());
  return server;
}

if (process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const app=createGatewayServer({registrationEnabled:process.env.BEDROCK_GATEWAY_REGISTRATION==='1'});
  const port=Number(process.env.PORT||3000);
  app.listen(port,process.env.BEDROCK_GATEWAY_HOST||'127.0.0.1',()=>console.log(`Bedrock AI gateway listening on ${port}`));
}
