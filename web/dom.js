export const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export async function api(route,body){const r=await fetch('/api/'+route,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await r.json();if(r.status===428)window.dispatchEvent(new Event('bedrock-ai-consent-required'));if(!r.ok){const e=new Error(data.error||'Request failed');e.status=r.status;e.code=data.code;throw e;}return data;}
export const docURL=p=>'/documents/'+p.split('/').map(encodeURIComponent).join('/');
let timer;export function toast(message){const t=document.getElementById('toast');(document.querySelector('dialog:modal')||document.body).append(t);t.textContent=message;t.style.display='block';clearTimeout(timer);timer=setTimeout(()=>t.style.display='none',6000);}
export function modal(title,content,submit){const m=document.getElementById('modal');document.getElementById('dialogTitle').textContent=title;const body=document.getElementById('modalBody');body.innerHTML=content;body.scrollTop=0;m.setAttribute('aria-labelledby','dialogTitle');if(!m.open)m.showModal();if(submit){const form=m.querySelector('form');form?.addEventListener('submit',async e=>{e.preventDefault();const button=form.querySelector('[type=submit]');if(button)button.disabled=true;try{const result=await submit(new FormData(form),e.submitter);if(result!==false&&m.open)m.close();}catch(error){toast(error.message);}finally{if(button)button.disabled=false;}});}return m;}
export const field=(name,label,value='',type='text')=>`<label class="formlabel">${esc(label)}<input name="${name}" type="${type}" value="${esc(value)}" required></label>`;
export const button=(text,attributes='',primary=false)=>`<button ${attributes} class="${primary?'primary':''}">${esc(text)}</button>`;
export const actions=text=>`<div class="modal-actions"><button type="button" data-close>Cancel</button><button type="submit" class="primary">${esc(text)}</button></div>`;
let displayTimeZone=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
export function setDisplayTimeZone(value){try{new Intl.DateTimeFormat('en',{timeZone:value});displayTimeZone=value;}catch{}}
export function hkt(d,timeZone=displayTimeZone){return new Intl.DateTimeFormat('en-GB',{timeZone,day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(d));}
export function heading(title,subtitle='',action=''){return `<div class="heading"><div><h1>${esc(title)}</h1><p class="subtitle">${esc(subtitle)}</p></div>${action}</div>`;}

export function openActionMenu(trigger,label,items){
 const menu=document.getElementById('workspaceActionMenu');
 if(menu.matches(':popover-open')){
  const same=menu.trigger===trigger;
  menu.hidePopover();
  if(same)return;
 }
 menu.trigger=trigger;
 menu.setAttribute('aria-label',label);
 menu.replaceChildren(...items.map(({label,icon,action,disabled})=>{
  const button=document.createElement('button');
  button.type='button';
  button.disabled=!!disabled;
  if(icon){
   const mark=document.createElement('span');
   mark.className=icon==='folder'?'folder-row-icon':'action-menu-icon';
   mark.setAttribute('aria-hidden','true');
   if(icon!=='folder')mark.textContent=icon;
   button.append(mark);
  }
  button.append(label);
  button.onclick=async()=>{
   menu.hidePopover();
   try{await action();}catch(error){toast(error.message);}
  };
  return button;
 }));
 menu.style.visibility='hidden';
 menu.showPopover({source:trigger});
 const anchor=trigger.getBoundingClientRect(),bounds=menu.getBoundingClientRect();
 const left=Math.min(innerWidth-bounds.width-8,anchor.right-bounds.width);
 const top=anchor.bottom+bounds.height+12>innerHeight?anchor.top-bounds.height-4:anchor.bottom+4;
 menu.style.left=Math.max(8,left)+'px';
 menu.style.top=Math.max(8,top)+'px';
 menu.style.visibility='';
 menu.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
}
