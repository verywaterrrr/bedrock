export const VIEW_LABELS={files:'Files',library:'Library',trash:'Trash',inbox:'Inbox',calendar:'Calendar',lessons:'Lessons',recordings:'Recordings','study-plan':'My Study Plan',suggestions:'Calendar suggestions','study-habits':'Study habits and goals'};
export function cleanPageURL(value){const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password)throw Error('Use an HTTPS page without credentials');for(const k of [...u.searchParams.keys()])if(/^(access_token|token|ticket|code|state|samlresponse|samlrequest|session|sessionid|id_token|auth)$/i.test(k))u.searchParams.delete(k);return u.href;}
export function normalizePage(value){
 if(!value||typeof value!=='object')throw Error('Invalid page');
 if(value.kind==='file'){const path=String(value.path||'');if(!path||path.startsWith('/')||/[\\\x00-\x1f]/.test(path)||path.split('/').some(p=>p==='..'||p==='.'||!p))throw Error('File must be inside the library');return {kind:'file',path,key:'file:'+path,label:path.split('/').pop()};}
 if(value.kind==='view'){if(!VIEW_LABELS[value.view])throw Error('Unknown workspace page');const folder=value.view==='files'?String(value.folder||''):'';if(folder)normalizePage({kind:'file',path:folder});return {kind:'view',view:value.view,...(folder?{folder}:{}),key:'view:'+value.view+(folder?':'+folder:''),label:folder?folder.split('/').pop():VIEW_LABELS[value.view]};}
 if(value.kind==='portal'){const url=cleanPageURL(value.url),id=String(value.id||url).slice(0,2048);return {kind:'portal',id,url,label:String(value.label||new URL(url).hostname).slice(0,200),key:'portal:'+id};}
 throw Error('Unknown page type');
}
const homePage={kind:'view',view:'files'};

export class PageHistory {
 constructor(raw={}){
  this.pages=[];
  for(const page of Array.isArray(raw?.pages)?raw.pages:[]){
   try{this.pages.push(normalizePage(page));}catch{}
  }
  this.index=this.pages.length?Math.max(0,Math.min(Number.isInteger(raw?.index)?raw.index:0,this.pages.length-1)):-1;
 }
 get current(){return this.pages[this.index];}
 visit(value){
  const page=normalizePage(value);
  if(this.current?.key===page.key){this.pages[this.index]=page;return page;}
  this.pages.splice(this.index+1,Infinity,page);
  this.index++;
  return page;
 }
 peek(offset){return this.pages[this.index+offset];}
 step(offset){if(!this.peek(offset))return;this.index+=offset;return this.current;}
 snapshot(){return {pages:this.pages,index:this.index};}
}

export class TabSession {
 constructor(raw={}){
  this.tabs=[];
  this.active=null;
  if(Array.isArray(raw?.tabs)){
   for(const saved of raw.tabs){
    const history=new PageHistory(saved?.history);
    if(typeof saved?.id==='string'&&history.current&&!this.tabs.some(tab=>tab.id===saved.id))this.tabs.push({id:saved.id,history});
   }
   this.active=this.tabs.find(tab=>tab.id===raw.active)?.id||this.tabs[0]?.id;
  }else{
   const pages=Array.isArray(raw)?raw:raw?.pages;
   let selected;
   for(const value of Array.isArray(pages)?pages:[]){
    try{
     const tab=this.add(typeof value==='string'?{kind:'file',path:value}:value);
     if(tab.history.current.key===raw?.active)selected=tab.id;
    }catch{}
   }
   if(selected)this.active=selected;
   else if(raw?.landing?.kind==='view'){try{this.add(raw.landing);}catch{}}
  }
  if(!this.tabs.length)this.add(homePage);
 }
 get activeTab(){return this.tabs.find(tab=>tab.id===this.active);}
 get current(){return this.activeTab.history.current;}
 add(value){
  const history=new PageHistory();
  history.visit(value);
  const tab={id:crypto.randomUUID(),history};
  this.tabs.push(tab);
  this.active=tab.id;
  return tab;
 }
 visit(value){return this.activeTab.history.visit(value);}
 activate(id){
  const tab=this.tabs.find(tab=>tab.id===id);
  if(!tab)throw Error('Tab no longer exists');
  this.active=id;
  return tab.history.current;
 }
 close(id){
  const index=this.tabs.findIndex(tab=>tab.id===id);
  if(index<0)return;
  this.tabs.splice(index,1);
  if(!this.tabs.length)this.add(homePage);
  else if(this.active===id)this.active=this.tabs[Math.min(index,this.tabs.length-1)].id;
 }
 move(id,beforeId){
  if(id===beforeId)return;
  const tab=this.tabs.find(item=>item.id===id);
  if(!tab)return;
  this.tabs=this.tabs.filter(item=>item.id!==id);
  const before=this.tabs.findIndex(item=>item.id===beforeId);
  this.tabs.splice(before<0?this.tabs.length:before,0,tab);
 }
 clear(){this.tabs=[];this.add(homePage);}
 snapshot(){return {tabs:this.tabs.map(tab=>({id:tab.id,history:tab.history.snapshot()})),active:this.active};}
}

export function recentPages(saved,value){
 const pages=[],seen=new Set();
 for(const item of [value,...(Array.isArray(saved)?saved:[])]){
  if(!item)continue;
  let page;
  try{page=normalizePage(item);}catch{continue;}
  if(seen.has(page.key))continue;
  seen.add(page.key);
  pages.push(page);
  if(pages.length===12)break;
 }
 return pages;
}
