import {button,esc,hkt,heading} from './dom.js';

export function trashHTML(items=[]){
 const rows=items.map(item=>{
  const name=item.path.split('/').pop();
  const type=item.folder?'Folder':name.includes('.')?name.split('.').pop().toUpperCase():'File';
  return `<article class="inbox-item"><span class="file-icon">${esc(type)}</span><div class="info"><strong>${esc(name)}</strong><div class="file-meta">${esc(item.path)}</div><div class="actions">${button('Restore',`data-restore-trash="${esc(item.id)}"`)}</div></div><div><p class="time">Moved to Trash</p><p class="time">${esc(hkt(item.deleted))}</p></div></article>`;
 }).join('');
 return heading('Trash','Recover deleted files to their original workspace paths.',button('↻ Refresh','id="refreshTrash"'))+(rows||'<p class="folder-empty">Trash is empty.</p>');
}
