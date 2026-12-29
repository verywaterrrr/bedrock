import {refreshProvider} from './ai-settings.js';
import {uiClientId} from './ui-client.js';
import {api,esc,toast} from './dom.js';import {markdown} from './editor.js';
import {clearResolvedToolProposal} from './tool-proposal-state.js';
let attached=JSON.parse(localStorage.getItem('bedrock-context')||'[]'),messages=[],working=false,pendingToolProposal=null;let activeText='',activeID='';
function render(){const proposal=pendingToolProposal?`<section class="tool-proposal" aria-live="polite"><strong>${pendingToolProposal.tool==='workspace.create'?'Create this file in your workspace?':pendingToolProposal.tool==='workspace.open'?'Open this page in Bedrock?':pendingToolProposal.tool==='workspace.replace'?'Replace this file after reviewing the changes?':pendingToolProposal.tool==='workspace.trash'?'Move this file to recoverable Trash?':'Allow the assistant to access workspace material?'}</strong><p>${esc(pendingToolProposal.reason)}</p><p class="file-meta">${pendingToolProposal.tool==='workspace.search'?'Search: '+esc(pendingToolProposal.arguments.query):pendingToolProposal.tool==='workspace.create'?'Create: '+esc(pendingToolProposal.arguments.path):pendingToolProposal.tool==='workspace.open'?'Open page: '+esc(pendingToolProposal.arguments.path):pendingToolProposal.tool==='workspace.replace'?'Edit: '+esc(pendingToolProposal.arguments.path):pendingToolProposal.tool==='workspace.trash'?'Move to Trash: '+esc(pendingToolProposal.arguments.path):'Read: '+esc(pendingToolProposal.arguments.path)}</p>${pendingToolProposal.tool==='workspace.create'?`<details open><summary>Review complete content (${pendingToolProposal.arguments.content.length} characters)</summary><pre>${esc(pendingToolProposal.arguments.content)}</pre></details>`:''}${pendingToolProposal.tool==='workspace.replace'?`<div class="change-preview"><section><strong>Current file</strong><pre>${esc(pendingToolProposal.preview.currentContent)}</pre></section><section><strong>Proposed file</strong><pre>${esc(pendingToolProposal.preview.proposedContent)}</pre></section></div>`:''}${pendingToolProposal.tool==='workspace.open'?'<p>Bedrock will open this file in the current window. No file contents are sent for this action.</p>':''}${pendingToolProposal.tool==='workspace.trash'?'<p>This file will remain recoverable in Trash. You can restore it from the Trash view.</p>':''}<div><button data-tool-decision="deny">Decline</button><button data-tool-decision="allow">${pendingToolProposal.tool==='workspace.create'?'Create file':pendingToolProposal.tool==='workspace.open'?'Open page':pendingToolProposal.tool==='workspace.replace'?'Apply edit':pendingToolProposal.tool==='workspace.trash'?'Move to Trash':'Allow sharing'}</button></div></section>`:'';document.getElementById('messages').innerHTML=messages.map(m=>`<div class="chat-message ${m.role==='user'?'userbubble':'assistant'}">${m.role==='user'?esc(m.text):markdown(m.text)}${m.status&&m.status!=='completed'?`<p class="error">${esc(m.error||('Task '+m.status))}</p>`:''}${(m.outputs||[]).map(o=>o.op==='saveEvent'?`<p><a href="#calendar">▣ ${esc(o.title||'Saved study event')}</a></p>`:o.path?`<p><button class="file-click" data-open="${esc(o.path)}">▤ ${esc(o.path)}</button></p>`:'').join('')}${m.files?.length?`<p class="file-meta">${m.files.map(esc).join(', ')}</p>`:''}</div>`).join('')+proposal+(working?`<div class="assistant" id="streaming">${markdown(activeText||'Working…')}</div>`:'');const area=document.getElementById('messages');if(!messages.length&&!working&&!proposal){
 area.innerHTML='<div class="chat-empty"><strong>Study with your notes</strong><p>Use + to attach a file, then try a question.</p><button data-example>Quiz me on the key ideas</button><button data-example>Explain this in simpler terms</button><button data-example>Make a revision checklist</button></div>';
 for(const button of area.querySelectorAll('[data-example]'))button.onclick=()=>{const input=document.getElementById('prompt');input.value=button.textContent;input.focus();};
}area.scrollTop=area.scrollHeight;document.getElementById('send').disabled=working;document.getElementById('stop').disabled=!working;}
export function renderContext(){document.getElementById('context').innerHTML=attached.map(p=>`<button data-remove-context="${esc(p)}" title="${esc(p)}">▧ ${esc(p.split('/').pop())} ×</button>`).join('');localStorage.setItem('bedrock-context',JSON.stringify(attached));}
export function attach(paths){attached=[...new Set([...attached,...paths])];renderContext();toast('Up to 40,000 characters per selected file will be sent to the configured AI service');}
export function removeContext(p){attached=attached.filter(x=>x!==p);renderContext();}
export async function loadMessages(){messages=await api('messages');render();}
async function setupAIAccount(models){
 const button=document.getElementById('aiAccount'),dialog=document.getElementById('aiAccountDialog'),form=document.getElementById('aiAccountForm'),state=document.getElementById('aiAccountState'),error=document.getElementById('aiAccountError'),email=document.getElementById('aiEmail'),password=document.getElementById('aiPassword'),modeButton=document.getElementById('aiAccountMode'),submit=document.getElementById('aiAccountSubmit'),signOut=document.getElementById('aiSignOut'),deleteAccount=document.getElementById('aiDeleteAccount'),deleteDialog=document.getElementById('aiDeleteDialog'),deleteForm=document.getElementById('aiDeleteForm'),deletePassword=document.getElementById('aiDeletePassword'),deletePhrase=document.getElementById('aiDeletePhrase'),deleteError=document.getElementById('aiDeleteError'),deleteSubmit=document.getElementById('aiDeleteSubmit');
 let registering=false;
 if(!window.bedrockAI){button.textContent=models[0]?.available?'AI READY':'AI NOT CONFIGURED';button.disabled=true;return;}
 const refresh=async()=>{
  try{
   const status=await window.bedrockAI.status();
   button.disabled=!status.gatewayConfigured;
   button.textContent=!status.gatewayConfigured?'NOT CONFIGURED':status.signedIn?'SIGNED IN':'SIGN IN';
   button.title=status.signedIn?`Bedrock account: ${status.user.email}`:'Sign in to use the Bedrock AI service';
   return status;
  }catch(e){button.disabled=true;button.textContent='ACCOUNT ERROR';button.title=e.message;return {gatewayConfigured:false,signedIn:false};}
 };
 button.addEventListener('click',async()=>{
  const status=await refresh();
  state.textContent=!status.gatewayConfigured?'The Bedrock account service is not configured for this build.':status.signedIn?`Signed in as ${status.user.email}.`:'Sign in or create a Bedrock account.';
  const showLogin=!!status.gatewayConfigured&&!status.signedIn;
  email.closest('label').hidden=!showLogin;password.closest('label').hidden=!showLogin;submit.hidden=!showLogin;signOut.hidden=!status.signedIn;deleteAccount.hidden=!status.signedIn;modeButton.hidden=!showLogin;registering=false;password.autocomplete='current-password';modeButton.textContent='Create an account';submit.textContent='Sign in';error.hidden=true;error.textContent='';
  if(showLogin){form.reset();email.focus();}
  dialog.showModal();
 });
 document.getElementById('aiAccountCancel').addEventListener('click',()=>dialog.close());
 modeButton.addEventListener('click',()=>{registering=!registering;password.autocomplete=registering?'new-password':'current-password';submit.textContent=registering?'Create account':'Sign in';modeButton.textContent=registering?'Use an existing account':'Create an account';error.hidden=true;});
 form.addEventListener('submit',async event=>{
  event.preventDefault();error.hidden=true;submit.disabled=true;
  try{const credentials={email:email.value,password:password.value};if(registering)await window.bedrockAI.register(credentials);else await window.bedrockAI.login(credentials);password.value='';dialog.close();await refresh();await api('models');}
  catch(e){error.textContent=e.message;error.hidden=false;}
  finally{submit.disabled=false;}
 });
 signOut.addEventListener('click',async()=>{
  signOut.disabled=true;
  try{await window.bedrockAI.logout();dialog.close();await refresh();await api('models');}
  catch(e){error.textContent=e.message;error.hidden=false;}
  finally{signOut.disabled=false;}
 });
 deleteAccount.addEventListener('click',()=>{deleteForm.reset();deleteError.hidden=true;deleteDialog.showModal();});
 document.getElementById('aiDeleteCancel').addEventListener('click',()=>deleteDialog.close());
 deleteDialog.addEventListener('close',()=>{deletePassword.value='';deletePhrase.value='';if(button.isConnected&&dialog.open)deleteAccount.focus();});
 deleteForm.addEventListener('submit',async event=>{
  event.preventDefault();if(deletePhrase.value!=='DELETE'){deleteError.textContent='Type DELETE exactly to confirm.';deleteError.hidden=false;return;}
  deleteError.hidden=true;deleteSubmit.disabled=true;
  try{
   const result=await window.bedrockAI.deleteAccount({password:deletePassword.value});deletePassword.value='';
   let resetWarning='';try{await api('dify-reset-conversation',{});}catch(e){resetWarning=' The saved local Dify conversation reference could not be cleared; contact support before signing in again.';}
   deleteDialog.close();dialog.close();await refresh();await api('models');toast(`Bedrock account deleted. ${result.cloudConversations} Dify conversation(s) were removed. Local files and chat history were kept.${resetWarning}`);
  }catch(e){deleteError.textContent=e.message;deleteError.hidden=false;}
  finally{deleteSubmit.disabled=false;}
 });
 await refresh();
}
export async function setupChat(stream){
 renderContext();await loadMessages();let models=[];
 try{models=[await refreshProvider()];}
 catch(e){toast(e.message);}
 if(models[0]?.provider==='gateway')await setupAIAccount(models);

document.getElementById('messages').addEventListener('click',async event=>{const button=event.target.closest('[data-tool-decision]');if(!button||!pendingToolProposal)return;const proposal=pendingToolProposal;button.disabled=true;try{const response=await api('tool-decision',{requestId:proposal.requestId,allow:button.dataset.toolDecision==='allow'});if(!response.accepted)toast('This workspace request has expired');pendingToolProposal=clearResolvedToolProposal(pendingToolProposal,proposal.requestId);render();}catch(error){button.disabled=false;toast(error.message);}});
stream.addEventListener('delta',e=>{const d=JSON.parse(e.data);if(activeID!==d.id){activeText='';activeID=d.id;}working=true;activeText+=d.text;render();});stream.addEventListener('activity',()=>{working=true;render();});stream.addEventListener('tool-proposal',e=>{pendingToolProposal=JSON.parse(e.data);working=true;render();});stream.addEventListener('completed',async()=>{working=false;pendingToolProposal=null;activeText='';await loadMessages();});stream.addEventListener('task-error',e=>{working=false;pendingToolProposal=null;const error=JSON.parse(e.data).error;if(error.includes('AI data sharing consent is required'))window.dispatchEvent(new Event('bedrock-ai-consent-required'));messages.push({role:'assistant',text:error,status:'failed',error});render();toast(error);});}
export async function send(){const prompt=document.getElementById('prompt');if(!prompt.value.trim()||working)return;const connection=await refreshProvider();if(connection.provider==='off'){document.getElementById('aiAccount').click();return;}if(connection.provider==='gateway'&&window.bedrockAI){const status=await window.bedrockAI.status().catch(()=>null);if(!status?.signedIn){document.getElementById('aiAccount').click();return;}}working=true;activeText='';render();try{await api('chat',{clientId:uiClientId,text:prompt.value,files:attached,model:document.getElementById('model').value||undefined,effort:document.getElementById('effort').value});messages.push({role:'user',text:prompt.value,files:attached});prompt.value='';render();}catch(e){working=false;render();throw e;}}
export async function stop(purpose='chat'){await api('stop',{purpose});toast('Stopping current task…');}
