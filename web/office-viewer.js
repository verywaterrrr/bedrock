import * as pdfjs from '/vendor/pdfjs/pdf.mjs';
pdfjs.GlobalWorkerOptions.workerSrc='/vendor/pdfjs/pdf.worker.mjs';
let pdf,page=1,zoom=1,renderTask,layer,request=0,searchRequest=0,lastQuery='',matchPages=[],matchIndex=-1;
const status=document.getElementById('status'),pages=document.getElementById('pages'),input=document.getElementById('pageNumber'),query=document.getElementById('query');
const texts=new Map();
async function pageText(number){if(!texts.has(number))texts.set(number,(await(await pdf.getPage(number)).getTextContent()));return texts.get(number);}
async function draw(){
 if(!pdf)return;const ticket=++request;renderTask?.cancel();layer?.cancel();
 try{
  const p=await pdf.getPage(page);if(ticket!==request)return;
  const natural=p.getViewport({scale:1}),scale=Math.max(.2,(document.documentElement.clientWidth-28)/natural.width)*zoom,viewport=p.getViewport({scale});
  const ratio=Math.min(devicePixelRatio||1,2),container=document.createElement('div'),canvas=document.createElement('canvas'),text=document.createElement('div');
  container.className='pdf-page';container.style.width=viewport.width+'px';container.style.height=viewport.height+'px';container.style.setProperty('--total-scale-factor',scale);
  canvas.width=Math.ceil(viewport.width*ratio);canvas.height=Math.ceil(viewport.height*ratio);canvas.style.width=viewport.width+'px';canvas.style.height=viewport.height+'px';text.className='textLayer';container.append(canvas,text);pages.replaceChildren(container);
  renderTask=p.render({canvasContext:canvas.getContext('2d'),viewport,transform:ratio===1?null:[ratio,0,0,ratio,0,0]});await renderTask.promise;if(ticket!==request)return;
  layer=new pdfjs.TextLayer({textContentSource:await pageText(page),container:text,viewport});await layer.render();if(ticket!==request)return;
  const needle=query.value.trim().toLowerCase();if(needle)for(const span of text.querySelectorAll('span'))if(span.textContent.toLowerCase().includes(needle))span.classList.add('search-hit');
  input.value=page;input.max=pdf.numPages;document.getElementById('count').textContent='/ '+pdf.numPages;
  document.getElementById('previous').disabled=page===1;document.getElementById('next').disabled=page===pdf.numPages;
  if(!lastQuery)status.textContent='';
 }catch(e){if(e.name!=='RenderingCancelledException'&&ticket===request)status.textContent=e.message;}
}
for(const [id,action] of [['previous',()=>page=Math.max(1,page-1)],['next',()=>page=Math.min(pdf.numPages,page+1)],['smaller',()=>zoom=Math.max(.3,zoom-.2)],['larger',()=>zoom=Math.min(4,zoom+.2)],['fit',()=>zoom=1]])document.getElementById(id).onclick=()=>{if(pdf){action();draw();}};
input.onchange=()=>{if(pdf){page=Math.min(pdf.numPages,Math.max(1,Number(input.value)||1));draw();}};
async function find(){
 if(!pdf)return;const needle=query.value.trim().toLowerCase();if(!needle){lastQuery='';status.textContent='';await draw();return;}
 const ticket=++searchRequest;
 if(needle!==lastQuery){status.textContent='Searching…';matchPages=[];matchIndex=-1;
  for(let n=1;n<=pdf.numPages;n++){if(ticket!==searchRequest)return;const text=(await pageText(n)).items.map(i=>i.str||'').join(' ').toLowerCase();if(text.includes(needle))matchPages.push(n);}
  lastQuery=needle;
 }
 if(ticket!==searchRequest)return;
 if(!matchPages.length){status.textContent='No matching text. Scanned images may have no text layer.';return;}
 matchIndex=(matchIndex+1)%matchPages.length;page=matchPages[matchIndex];await draw();status.textContent=`Matching page ${matchIndex+1} of ${matchPages.length}`;
}
document.getElementById('find').onclick=find;query.onkeydown=e=>{if(e.key==='Enter')find();};let resize;window.onresize=()=>{clearTimeout(resize);resize=setTimeout(draw,150);};
try{const path=new URLSearchParams(location.search).get('path');pdf=await pdfjs.getDocument({url:'/api/preview-file?'+new URLSearchParams({path})}).promise;await draw();}catch(e){try{const path=new URLSearchParams(location.search).get('path'),response=await fetch('/api/read?'+new URLSearchParams({path})),data=await response.json(),content=data.details?.text;if(!response.ok||!content)throw Error(data.error||data.details?.error||'No readable text was found');const pre=document.createElement('pre');pre.className='office-text-preview';pre.textContent=content;document.querySelector('header').hidden=true;pages.replaceChildren(pre);status.textContent='Text preview · original page layout and images are not shown.';}catch(fallback){status.textContent='Preview unavailable: '+fallback.message+'. Use Open in default app.';}}
