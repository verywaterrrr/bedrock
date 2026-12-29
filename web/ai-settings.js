import {api,esc,modal,toast} from './dom.js';

export async function configureAI(){
 const [current]=await api('models');
 if(!current.editable || !window.bedrockAI){
  modal('AI connection',`<p>Current connection · ${esc(current.displayName)}</p><p>Use the desktop app to save an API key, or set the server environment variables described in docs/SETUP.md and restart.</p><button data-close>Close</button>`);
  return;
 }
 modal('AI connection',`
 <form id="aiConnection" autocomplete="off">
 <label class="formlabel">Provider<select name="provider">
 <option value="off">Local workspace only</option>
 <option value="codex">Codex CLI</option>
 <option value="deepseek">DeepSeek</option>
 <option value="openai">OpenAI</option>
 <option value="compatible">OpenAI-compatible / local server</option>
 <option value="dify">Dify Chatflow</option>
 </select></label>
 <p class="subtitle" id="providerHint"></p>
 <label class="formlabel">API base URL<input type="url" name="url" placeholder="http://127.0.0.1:11434/v1"></label>
 <label class="formlabel">Model ID<input name="model" placeholder="Model ID from your provider"></label>
 <label class="formlabel">API key<input type="password" name="key" autocomplete="new-password"></label>
 <p class="subtitle">Only use an endpoint you trust. Bedrock stores this connection using your operating system’s secure storage. Saving replaces the previous connection and restarts the local service. Finish active jobs first.</p>
 <p class="subtitle" id="checkHint"></p>
 <p role="status" id="checkResult" aria-live="polite"></p>
 <div class="modal-actions"><button type="button" id="checkProvider">Test connection</button><button type="button" data-close>Cancel</button><button type="submit" class="primary">Save connection</button></div></form>`,async form=>{
    await window.bedrockAI.configure(Object.fromEntries(form));
    await refreshProvider();
    toast('Connection saved. Review AI sharing in Workspace settings before sending.');
 });
 const form=document.getElementById('aiConnection');
 const {provider,url,model,key}=form.elements;
 const check=form.querySelector('#checkProvider');
 const result=form.querySelector('#checkResult');
 const save=form.querySelector('[type=submit]');
 let revision=0;
 form.addEventListener('input',()=>{revision++;result.textContent='';});
 check.onclick=async()=>{
   if(!form.reportValidity())return;
   const version=revision;
   check.disabled=save.disabled=true;
   result.textContent='Checking…';
   try{
     const message=await window.bedrockAI.check(Object.fromEntries(new FormData(form)));
     if(version===revision)result.textContent=message;
   }catch(error){
     if(version===revision)result.textContent=error.message.replace(/^Error invoking remote method .*?: Error: /,'');
   }finally{check.disabled=save.disabled=false;}
 };
 provider.value=current.provider;
 function render(){
   const id=provider.value;
   check.hidden=id==='off';
   check.textContent=id==='codex'?'Check Codex login':'Test connection';
   form.querySelector('#checkHint').textContent=id==='off'?'':id==='codex'?'Checks the local CLI login without sending a prompt.':'Testing sends only “Reply with OK.” as a new prompt. Your provider may charge for it. No workspace content is included.';
   const hints={
    off:'Remove saved credentials and keep working with local files.',
    codex:'Install Codex CLI and run codex login first. Leave the model blank for the CLI default.',
    deepseek:'Requests go directly to api.deepseek.com.',
    openai:'Use a model that supports Chat Completions at api.openai.com.',
    compatible:'Enter the base URL including /v1 if required. Bedrock appends /chat/completions. A key is optional on loopback.',
    dify:'Use a published Chatflow app key and its API base URL.'
   };
   document.getElementById('providerHint').textContent=hints[id];
   for(const [input,enabled] of [[url,['compatible','dify'].includes(id)],[model,!['off','dify'].includes(id)],[key,!['off','codex'].includes(id)]]){
     input.closest('label').hidden=!enabled;
     input.disabled=!enabled;
   }
   url.value=id===current.provider?current.url:id==='dify'?'https://api.dify.ai/v1':'';
   model.value=id===current.provider?current.model:id==='deepseek'?'deepseek-flash':'';
   key.value='';
 }
 provider.onchange=render;
 url.oninput=()=>{key.value='';};
 render();
}
export async function refreshProvider(){
 const [ai]=await api('models');
 const model=document.getElementById('model');
 model.replaceChildren(new Option(ai.displayName, ai.model));
 model.disabled=true;
 document.getElementById('effort').hidden=true;
 const button=document.getElementById('aiAccount');
 if(ai.provider!=='gateway'){
   button.disabled=false;
   button.textContent=ai.provider==='off'?'SET UP AI':'PROVIDER';
   button.title=ai.displayName;
   button.onclick=()=>configureAI().catch(e=>toast(e.message));
 }
 return ai;
}
