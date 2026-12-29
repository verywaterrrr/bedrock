import {cleanPageURL} from './workspace-pages.js';
import {api,esc,toast,modal,actions,openActionMenu} from './dom.js';
let links=[{id:'webwork',label:'WeBWorK',url:'https://webwork.math.ust.hk/webwork2',portal:'webwork'}],selected=localStorage.getItem('bedrock-portal')||'webwork',opened='',resizeObserver;const bridge=window.bedrockBrowser;let selectedPage=null,onSelect,getCourseMappings=()=>[];
export async function loadCourseLinks(refresh=false){const list=document.getElementById('canvasCourseList');try{const result=await api('portal-links');links=[...result.courses,result.webwork];list.innerHTML=(result.stale?`<p class="file-meta">Saved courses · sign in to refresh</p>`:'')+result.courses.map(c=>`<button class="course-link" data-portal="${esc(c.id)}" title="${esc(c.label)}">${esc(c.label)}</button>`).join('')+'<button class="course-refresh" data-refresh-courses>↻ Refresh courses</button>';}catch(e){list.innerHTML=`<p class="file-meta">${esc(e.message)}</p><button data-refresh-courses>Retry</button><button data-browser-signin>Canvas settings</button>`;links=[{id:'webwork',label:'WeBWorK',url:'https://webwork.math.ust.hk/webwork2',portal:'webwork'}];if(refresh)toast(e.message);}}
export function courseBrowserHTML(){const link=selectedPage||links.find(l=>l.id===selected);return `<div class="portal-toolbar"><button data-portal-nav="back" aria-label="Back">←</button><button data-portal-nav="forward" aria-label="Forward">→</button><button data-portal-nav="reload" aria-label="Reload">↻</button><strong>${esc(link?.label||'Course website')}</strong><span id="portalAddress" class="path">${esc(link?.url||'')}</span><span id="portalLoading"></span></div><div id="portalSurface">${bridge?'':`<p>Course websites open inside the Bedrock desktop app.</p><button data-browser-signin>Open Bedrock</button>`}</div>`;}
export function portalPage(){const link=selectedPage||links.find(l=>l.id===selected);return link?{kind:'portal',id:String(link.id),label:link.label,url:link.url}:null;}
export function setPortalPage(page){if(selectedPage?.url!==page.url)opened='';selectedPage=page;selected=page.id;localStorage.setItem('bedrock-portal',selected);}
async function openWebsite(link){
 const page={kind:'portal',id:String(link.id),label:link.label,url:link.url};
 if(onSelect)return onSelect(page);
 setPortalPage(page);
 location.hash='canvas';
}
export async function selectPortal(id,trigger){
 const link=links.find(item=>String(item.id)===String(id));
 if(!link)throw Error('Refresh courses to load this website');
 if(!trigger||link.id==='webwork')return openWebsite(link);
 const courseId=Number(link.courseId??String(link.id).replace(/^course-/,''));
 const mapping=getCourseMappings().find(course=>Number(course.id)===courseId);
 openActionMenu(trigger,link.label,[
  {label:'Open course website',icon:'↗',action:()=>openWebsite(link)},
  {label:'Open local Canvas folder',icon:'folder',action:async()=>{
   if(!mapping?.folder)throw Error('Choose this course in Workspace Settings to set up its local Canvas folder.');
   const entries=await api('tree?path='+encodeURIComponent(mapping.folder)).catch(error=>{
    if(/ENOENT/.test(error.message))throw Error('Sync this course in Workspace Settings to create its local Canvas folder.');
    throw error;
   });
   const canvas=entries.find(entry=>entry.folder&&entry.name.toLowerCase()==='canvas');
   if(!canvas)throw Error('Sync this course in Workspace Settings to create its local Canvas folder.');
   await onSelect({kind:'view',view:'files',folder:canvas.path});
  }},
 ]);
}
export function syncPortalBounds(){if(!bridge)return;const surface=document.getElementById('portalSurface');const hidden=!surface||document.getElementById('modal').open||document.body.classList.contains('bookmark-popup')||document.getElementById('workspaceActionMenu').matches(':popover-open');if(hidden){bridge.hide().catch(()=>{});return;}const r=surface.getBoundingClientRect();bridge.bounds({x:r.x,y:r.y,width:r.width,height:r.height}).catch(e=>toast(e.message));}
export async function mountPortal(){if(!bridge)return;const surface=document.getElementById('portalSurface');if(!surface){opened='';resizeObserver?.disconnect();bridge.hide().catch(()=>{});return;}resizeObserver?.disconnect();resizeObserver=new ResizeObserver(syncPortalBounds);resizeObserver.observe(surface);syncPortalBounds();const link=selectedPage||links.find(l=>l.id===selected);if(!link)return;if(opened!==selected){await bridge.open(portalPage());opened=selected;syncPortalBounds();}}
export function setupCourseBrowser(select,courseMappings){onSelect=select;getCourseMappings=courseMappings;document.getElementById('workspaceActionMenu').addEventListener('toggle',syncPortalBounds);bridge?.onAuth(request=>{let answered=false;const m=modal('Sign in to '+request.host,`<p class="subtitle">This course website requires its own account. Credentials are sent to the displayed website and are not saved by Bedrock.</p><form><label class="formlabel">Username<input name="username" autocomplete="username" required></label><label class="formlabel">Password<input type="password" name="password" autocomplete="current-password" required></label>${actions('Sign in')}</form>`,async f=>{answered=true;await bridge.authenticate({requestId:request.requestId,username:f.get('username'),password:f.get('password')});});m.addEventListener('close',()=>{if(!answered)bridge.authenticate({requestId:request.requestId,username:'',password:''}).catch(()=>{});},{once:true});});const menu=document.getElementById('canvasMenu');menu.open=localStorage.getItem('bedrock-canvas-expanded')==='true';menu.addEventListener('toggle',()=>{localStorage.setItem('bedrock-canvas-expanded',String(menu.open));if(menu.open)loadCourseLinks();});new MutationObserver(syncPortalBounds).observe(document.body,{attributes:true,attributeFilter:['class']});new MutationObserver(syncPortalBounds).observe(document.getElementById('modal'),{attributes:true,attributeFilter:['open']});window.addEventListener('resize',syncPortalBounds);bridge?.onStatus(status=>{if(selectedPage&&status.key==='portal:'+selectedPage.id&&status.url){try{selectedPage={...selectedPage,url:cleanPageURL(status.url)};}catch{}}window.dispatchEvent(new CustomEvent('bedrock:portal-state',{detail:status}));const a=document.getElementById('portalAddress'),l=document.getElementById('portalLoading');if(a&&status.url){try{const u=new URL(status.url);a.textContent=u.origin+u.pathname;}catch{}}if(l)l.textContent=status.error|| (status.loading?'Loading…':'');});document.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;try{if(b.dataset.portal)await selectPortal(b.dataset.portal,b);if(b.dataset.portalNav)await bridge?.navigate(b.dataset.portalNav);if(b.hasAttribute('data-refresh-courses'))await loadCourseLinks(true);if(b.hasAttribute('data-browser-signin'))document.getElementById('workspaceSettings').click();}catch(error){toast(error.message);}});}
