import {randomUUID} from 'node:crypto';
import {normalizePage} from '../web/workspace-pages.js';
export function applyBookmarkChange(items,change){
 if(!Array.isArray(items))throw Error('Invalid bookmarks');const result=structuredClone(items);const item=result.find(i=>i.id===change.id);
 if(change.op==='remove'){if(!item)throw Error('Bookmark not found');const removed=new Set([item.id]);let previous;do{previous=removed.size;for(const i of result)if(removed.has(i.parentId))removed.add(i.id);}while(previous!==removed.size);return result.filter(i=>!removed.has(i.id));}
 let target;
 if(change.op==='add'){const a=change.item||{},id=a.id||randomUUID();if(result.some(i=>i.id===id))throw Error('Bookmark already exists');if(!['folder','bookmark'].includes(a.type))throw Error('Invalid bookmark type');target={id,type:a.type,title:a.title,parentId:a.parentId||null,...(a.type==='bookmark'?{page:normalizePage(a.page)}:{})};result.push(target);}
 else if(change.op==='edit'||change.op==='move'){if(!item)throw Error('Bookmark not found');target=item;if(change.title!==undefined)target.title=change.title;if(change.parentId!==undefined)target.parentId=change.parentId||null;if(change.page!==undefined&&target.type==='bookmark')target.page=normalizePage(change.page);}
 else throw Error('Unknown bookmark action');
 target.title=String(target.title||'').trim().slice(0,200);if(!target.title)throw Error('Enter a bookmark name');
 if(target.parentId){const parent=result.find(i=>i.id===target.parentId);if(!parent||parent.type!=='folder')throw Error('Choose a bookmark folder');let ancestor=parent;const visited=new Set([target.id]);while(ancestor){if(visited.has(ancestor.id))throw Error('A folder cannot contain itself or its descendants');visited.add(ancestor.id);ancestor=result.find(i=>i.id===ancestor.parentId);}}
 if(change.beforeId!==undefined){const index=result.indexOf(target);result.splice(index,1);const before=result.findIndex(i=>i.id===change.beforeId&&i.parentId===target.parentId);result.splice(before<0?result.length:before,0,target);}
 return result;
}
