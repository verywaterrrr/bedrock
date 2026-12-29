import {TabSession,normalizePage,recentPages,VIEW_LABELS} from './workspace-pages.js';
import {esc,modal,toast} from './dom.js';

const read=(storage,key)=>{try{return JSON.parse(storage.getItem(key)||'null');}catch{return null;}};

export function createNavigation({openPage,canLeave}){
 const params=new URLSearchParams(location.search),secondary=params.has('window');
 const storageKey='bedrock-window-tabs:'+(params.get('window')||'main');
 const saved=read(sessionStorage,storageKey)||(!secondary&&(read(localStorage,'bedrock-page-tabs')||read(localStorage,'bedrock-tabs')));
 const session=new TabSession(saved||{});
 let initial=location.hash||!saved?null:session.current;
 if(!saved&&params.has('page')){try{initial=session.visit(JSON.parse(params.get('page')));}catch(e){toast(e.message);}}
 const bar=document.getElementById('tabs');
 const recentKey='bedrock-recent-pages';
 let lastActive,lastWidth,lastRecent;
 let displayedRecent=[];

 function persist(){
  const data=JSON.stringify(session.snapshot());
  sessionStorage.setItem(storageKey,data);
  if(!secondary)localStorage.setItem('bedrock-page-tabs',data);
 }

 async function activate(value){
  const page=normalizePage(value);
  if(session.current.key===page.key&&document.getElementById('editor'))return true;
  if(!canLeave(page))return false;
  await openPage(session.visit(page));
  return true;
 }

 async function switchTab(id){
  const tab=session.tabs.find(item=>item.id===id);
  if(!tab||id===session.active||!canLeave(null))return;
  await openPage(session.activate(id));
 }

 async function moveHistory(offset){
  const history=session.activeTab.history,page=history.peek(offset);
  if(page&&canLeave(page))await openPage(history.step(offset));
 }

 async function openTabs(pages){
  const targets=pages.map(normalizePage);
  if(targets.length===1)return activate(targets[0]);
  if(!targets.length||!canLeave(null))return false;
  const tabs=targets.map(page=>session.add(page));
  await openPage(session.activate(tabs[0].id));
  return true;
 }

 function paint(current){
  lastWidth=bar.clientWidth;
  if(current){
   const page=session.visit(current);
   if(page.key!==lastRecent){
    const saved=read(localStorage,recentKey);
    const previous=session.activeTab.history.pages.slice(0,session.activeTab.history.index).toReversed();
    localStorage.setItem(recentKey,JSON.stringify(recentPages(saved||previous,page)));
    lastRecent=page.key;
   }
  }
  persist();
  const history=session.activeTab.history;
  const scroll=bar.querySelector('.tab-strip')?.scrollLeft||0;
  bar.innerHTML=`<div class="workspace-history"><button data-history="-1" aria-label="Go back" title="Go back" ${history.peek(-1)?'':'disabled'}>←</button><button data-history="1" aria-label="Go forward" title="Go forward" ${history.peek(1)?'':'disabled'}>→</button></div><button class="tab-scroll" data-scroll="-1" aria-label="Scroll tabs left" hidden>‹</button><div class="tab-strip" role="tablist" aria-label="Open pages">${session.tabs.map(({id,history})=>{
   const page=history.current,active=id===session.active;
   return `<div class="workspace-tab ${active?'active':''}" data-tab-key="${esc(id)}" draggable="true"><button class="tab-activate" role="tab" aria-selected="${active}" data-activate-tab="${esc(id)}" title="${esc(page.kind==='file'?page.path:page.label)}">${page.kind==='portal'?'◉':page.kind==='file'?'▤':'▦'} <span>${esc(page.label)}</span></button><button class="tab-close" data-close-page="${esc(id)}" aria-label="Close ${esc(page.label)}">×</button></div>`;
  }).join('')}<button class="tab-new" data-new-tab title="New tab" aria-label="New tab">＋</button></div><button class="tab-scroll" data-scroll="1" aria-label="Scroll tabs right" hidden>›</button><button data-clear-tabs title="Close all tabs" aria-label="Close all tabs">××</button><button data-detach-current title="Move current tab to a new window" aria-label="Move current tab to a new window">↗</button><button class="chat-toggle" id="toggleChat">${document.body.classList.contains('no-chat')?'Show chat':'Chat'}</button>`;
  const strip=bar.querySelector('.tab-strip'),left=bar.querySelector('[data-scroll="-1"]'),right=bar.querySelector('[data-scroll="1"]');
  const update=()=>{
   left.disabled=strip.scrollLeft<=1;
   right.disabled=strip.scrollLeft+strip.clientWidth>=strip.scrollWidth-2;
  };
  left.hidden=right.hidden=strip.scrollWidth<=strip.clientWidth+1;
  strip.scrollLeft=scroll;
  if(lastActive!==session.active){
   strip.querySelector('.active')?.scrollIntoView({block:'nearest',inline:'nearest'});
   lastActive=session.active;
  }
  strip.addEventListener('wheel',event=>{
   if(strip.scrollWidth<=strip.clientWidth)return;
   event.preventDefault();
   strip.scrollLeft+=Math.abs(event.deltaX)>Math.abs(event.deltaY)?event.deltaX:event.deltaY;
  },{passive:false});
  strip.onscroll=update;
  update();
 }

 function releasePortals(tabs){
  const remaining=new Set(session.tabs.flatMap(tab=>tab.history.pages.map(page=>page.key)));
  const removed=new Set(tabs.flatMap(tab=>tab.history.pages.filter(page=>page.kind==='portal').map(page=>page.key)));
  for(const key of removed)if(!remaining.has(key))window.bedrockBrowser?.closeTab(key).catch(()=>{});
 }

 async function close(id){
  const tab=session.tabs.find(item=>item.id===id);
  if(!tab)return;
  const active=session.active===id;
  if(active&&!canLeave(null))return;
  session.close(id);
  releasePortals([tab]);
  if(active)await openPage(session.current);else paint();
 }

 async function detach(tab=session.activeTab,position){
  if(!tab)return;
  if(session.active===tab.id&&!canLeave(null))return;
  const page=tab.history.current;
  let opened;
  if(window.bedrockWindow)opened=await window.bedrockWindow.detach({page,position});
  else{
   const url=new URL(location.origin);
   url.searchParams.set('window',crypto.randomUUID());
   url.searchParams.set('page',JSON.stringify(page));
   const created=window.open(url.href,'_blank');
   opened={opened:!!created};
   if(created)created.opener=null;
  }
  if(!opened?.opened)throw Error('The new window could not open');
  await close(tab.id);
 }

 bar.addEventListener('click',async event=>{
  const button=event.target.closest('button');
  if(!button)return;
  const data=button.dataset;
  try{
   if(data.history)await moveHistory(Number(data.history));
   else if(data.activateTab)await switchTab(data.activateTab);
   else if(data.closePage)await close(data.closePage);
   else if(data.scroll){
    const strip=bar.querySelector('.tab-strip');
    strip.scrollBy({left:Number(data.scroll)*Math.max(150,strip.clientWidth*.6),behavior:'smooth'});
   }else if(button.hasAttribute('data-detach-current'))await detach();
   else if(button.hasAttribute('data-clear-tabs')){
    if(!canLeave(null))return;
    const removed=session.tabs;
    session.clear();
    releasePortals(removed);
    await openPage(session.current);
   }else if(button.hasAttribute('data-new-tab')){
    displayedRecent=recentPages(read(localStorage,recentKey));
    const shortcuts=Object.entries(VIEW_LABELS).map(([view,label])=>`<button type="button" data-pick-view="${esc(view)}">${esc(label)}</button>`).join('');
    const recent=displayedRecent.map((page,index)=>{
     const detail=page.kind==='file'?page.path.split('/').slice(0,-1).join('/')||'Workspace':page.kind==='portal'?new URL(page.url).hostname:page.folder||'';
     return `<button type="button" data-pick-recent="${index}"><span>${esc(page.label)}</span>${detail?`<small>${esc(detail)}</small>`:''}</button>`;
    }).join('');
    modal('Open a page',`<div class="new-tab-shortcuts" aria-label="Workspace pages">${shortcuts}</div><section class="new-tab-recents"><h2>Recently opened</h2>${recent||'<p class="subtitle">Pages you open will appear here.</p>'}</section>`);
   }
  }catch(error){toast(error.message);}
 });

 document.addEventListener('click',async event=>{
  const button=event.target.closest('[data-pick-view],[data-pick-recent],[data-view]');
  if(!button)return;
  event.preventDefault();
  try{
   const recent=button.dataset.pickRecent;
   const page=recent===undefined?{kind:'view',view:button.dataset.pickView||button.dataset.view}:displayedRecent[Number(recent)];
   if(!page)return;
   if(!button.dataset.pickView&&recent===undefined){await activate(page);return;}
   if(!canLeave(page))return;
   document.getElementById('modal').close();
   await openPage(session.add(page).history.current);
  }catch(error){toast(error.message);}
 });

 bar.addEventListener('contextmenu',event=>{
  const target=event.target.closest('[data-tab-key]');
  if(!target)return;
  event.preventDefault();
  const tab=session.tabs.find(item=>item.id===target.dataset.tabKey),page=tab.history.current;
  modal(page.label,`<div class="page-picker"><button id="tabDetach">Move to new window ↗</button><button id="tabBookmark">Bookmark this page ☆</button><button id="tabClose">Close tab</button></div>`);
  document.getElementById('tabDetach').onclick=()=>{document.getElementById('modal').close();detach(tab).catch(error=>toast(error.message));};
  document.getElementById('tabBookmark').onclick=()=>window.dispatchEvent(new CustomEvent('bedrock:bookmark-page',{detail:page}));
  document.getElementById('tabClose').onclick=()=>{document.getElementById('modal').close();close(tab.id).catch(error=>toast(error.message));};
 });

 let nativeDrag;
 bar.addEventListener('dragstart',event=>{
  const tab=event.target.closest('[data-tab-key]');
  if(!tab||event.target.closest('[data-close-page]')){event.preventDefault();return;}
  nativeDrag={id:tab.dataset.tabKey,cancelled:false};
  event.dataTransfer.effectAllowed='move';
  event.dataTransfer.setData('application/x-bedrock-tab',nativeDrag.id);
  bar.classList.add('tab-dragging');
 });
 bar.addEventListener('dragover',event=>{
  if(!nativeDrag)return;
  event.preventDefault();
  event.dataTransfer.dropEffect='move';
  const strip=bar.querySelector('.tab-strip'),bounds=strip.getBoundingClientRect();
  if(event.clientX<bounds.left+30)strip.scrollLeft-=18;
  if(event.clientX>bounds.right-30)strip.scrollLeft+=18;
 });
 bar.addEventListener('drop',event=>{
  if(!nativeDrag)return;
  event.preventDefault();
  session.move(nativeDrag.id,event.target.closest('[data-tab-key]')?.dataset.tabKey);
  nativeDrag=null;
  bar.classList.remove('tab-dragging');
  paint();
 });
 bar.addEventListener('dragend',event=>{
  const drag=nativeDrag;
  nativeDrag=null;
  bar.classList.remove('tab-dragging');
  if(!drag||drag.cancelled)return;
  const bounds=bar.getBoundingClientRect();
  if((event.screenX||event.screenY)&&(event.clientY>bounds.bottom+35||event.clientY<bounds.top-20||event.clientX<0||event.clientX>innerWidth)){
   detach(session.tabs.find(tab=>tab.id===drag.id),{x:event.screenX,y:event.screenY}).catch(error=>toast(error.message));
  }
 });
 document.addEventListener('keydown',event=>{if(nativeDrag&&event.key==='Escape')nativeDrag.cancelled=true;});
 window.addEventListener('bedrock:portal-state',event=>{
  const status=event.detail,page=session.current;
  if(page.key!==status.key||!status.url)return;
  try{
   session.visit({...page,url:status.url});
   persist();
   window.dispatchEvent(new Event('bedrock:page-changed'));
  }catch{}
 });
 new ResizeObserver(()=>{if(bar.clientWidth!==lastWidth)paint();}).observe(bar);
 return {session,initial,paint,activate,openTabs};
}
