import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';

export async function codexReply(messages,model,signal,executable=process.env.BEDROCK_CODEX_BIN||'codex') {
  const dir=await mkdtemp(path.join(tmpdir(),'bedrock-request-'));
  const output=path.join(dir,'reply.txt');
  const args=['exec','--ephemeral','--ignore-user-config','--skip-git-repo-check',
    '--sandbox','read-only','--disable','shell_tool','-c','web_search="disabled"',
    '--output-last-message',output,...(model?['--model',model]:[]),'-'];
  try {
    await new Promise((resolve,reject)=>{
      const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>!name.startsWith('BEDROCK_')&&name!=='ELECTRON_RUN_AS_NODE'));
      const child=execFile(executable,args,{cwd:dir,env,signal,windowsHide:true,maxBuffer:4000000},error=>{
        if (!error) return resolve();
        reject(signal.aborted?signal.reason:Error(error.code==='ENOENT'?
          'Install the Codex CLI or set BEDROCK_CODEX_BIN to its executable.':
          'Codex could not finish. Check codex login status, the CLI version and model.'));
      });
      child.stdin?.on('error',()=>{});
      child.stdin?.end('Answer the last user message in this conversation. Do not use external tools.\n'+JSON.stringify(messages));
    });
    return await readFile(output,'utf8');
  } finally { await rm(dir,{recursive:true,force:true}); }
}

async function completion(config,messages,signal) {
  const headers={'content-type':'application/json'};
  if(config.key) headers.authorization='Bearer '+config.key;
  const response=await fetch(config.url+'/chat/completions',{
    method:'POST',headers,signal,redirect:'error',
    body:JSON.stringify({model:config.model,messages,stream:false})
  });
  if(!response.ok) throw Error('AI request failed (HTTP '+response.status+'). Check your endpoint, API key, model and quota.');
  const result=await response.json().catch(()=>null);
  const choice=result?.choices?.[0];
  if(choice?.finish_reason==='length')throw Error('The provider truncated its answer. Try a shorter request.');
  return choice?.message?.content;
}

// Keep tool follow-ups in the same request. Only chat reuses recent messages.
export class DirectAI {
  constructor(config){this.config=config;this.history=[];}
  async chat({query,conversationId,onDelta=()=>{},signal}){
    const id=conversationId===this.id && this.id || randomUUID();
    const messages=[...(this.id===id?this.history:[]),{role:'user',content:query}];
    const timeout=AbortSignal.timeout(240000);
    const cancel=signal?AbortSignal.any([signal,timeout]):timeout;
    const text=this.config.provider==='codex'?
      await codexReply(messages,this.config.model,cancel):
      await completion(this.config,messages,cancel);
    cancel.throwIfAborted();
    if(typeof text!=='string'||!text.trim()) throw Error('The provider returned no text. Check Chat Completions support.');
    messages.push({role:'assistant',content:text});
    while(messages.length>12 || (messages.length>2 && JSON.stringify(messages).length>100000))messages.splice(0,2);
    this.id=id;
    this.history=messages;
    onDelta(text);
    return {text,conversationId:id};
  }
  reset(){this.history=[];this.id=undefined;}
}
