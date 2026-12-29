import {mergedCells} from './spreadsheet-grid.js';
import {api,esc} from './dom.js';
const path=new URLSearchParams(location.search).get('path'),select=document.getElementById('sheets'),status=document.getElementById('status');
async function load(sheet=''){
 status.textContent='Loading workbook…';
 try{
  const data=await api('spreadsheet?'+new URLSearchParams({path,sheet}));
  const merges=mergedCells(data.merged||[],data.rows.length,data.columns.length);
  select.innerHTML=data.sheets.map(name=>`<option ${name===data.sheet?'selected':''}>${esc(name)}</option>`).join('');
  document.getElementById('sheet').innerHTML=`<table><thead><tr><th></th>${data.columns.map(c=>`<th style="width:${c.width}px">${esc(c.name)}</th>`).join('')}</tr></thead><tbody>${data.rows.map((row,i)=>`<tr><th>${i+1}</th>${row.map((c,j)=>{if(merges.covered.has(`${i}:${j}`))return '';const span=merges.anchors.get(`${i}:${j}`);return `<td ${span?`rowspan="${span.rowspan}" colspan="${span.colspan}"`:''} title="${esc(c.formula||c.format||'')}" class="${c.background?'colored':''}" style="${c.bold?'font-weight:600;':''}${c.background?'background:'+c.background+';':''}${c.align?'text-align:'+c.align+';':''}">${esc(c.text)}</td>`;}).join('')}</tr>`).join('')}</tbody></table>`;
  status.textContent=data.truncated?'Preview is limited to the first 1,000 rows and 100 columns. Open in the default app to view the whole workbook.':'';
 }catch(e){try{const data=await api('read?'+new URLSearchParams({path})),content=data.details?.text;if(!content)throw Error(data.details?.error||e.message);const pre=document.createElement('pre');pre.className='office-text-preview';pre.textContent=content;document.querySelector('header').hidden=true;document.getElementById('sheet').replaceChildren(pre);status.textContent='Text preview · workbook cell formatting is not shown.';}catch(fallback){status.textContent=fallback.message+' · Use Open in default app.';}}
}
select.onchange=()=>load(select.value);await load();
