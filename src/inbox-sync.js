import {lessonIdentity} from './lesson-groups.js';

export function ensureInboxSync(w){
 const existing=w.get('sync','inbox');if(existing)return existing;
 const previous=w.get('sync','latest');if(!previous)return null;
 return w.put('sync','inbox',{id:previous.id||previous.started,batchIds:previous.id?[previous.id]:[],windows:!previous.id&&previous.completed?[{started:previous.started,completed:previous.completed}]:[],started:previous.started,completed:previous.completed,morningSynced:previous.completed});
}
export function commitInboxSync(w,result,{mode='manual'}={}){
 const previous=ensureInboxSync(w);
 if(mode==='morning'&&result.status==='succeeded')return w.put('sync','inbox',{id:result.id,batchIds:[result.id],windows:[],started:result.started,completed:result.completed,morningSynced:result.completed});
 return w.put('sync','inbox',{...(previous||{id:result.id,started:result.started,windows:[]}),batchIds:[...new Set([...(previous?.batchIds||[]),result.id])],lastAdded:result.completed});
}

export function latestSyncGroups(items,sync){
 if(!sync)return [];
 const start=Date.parse(sync.started),end=sync.completed?Date.parse(sync.completed):sync.status==='running'?Infinity:NaN;
 const courses=new Map();
 for(const item of items){
  if(item.reviewed)continue;
  const added=Date.parse(item.added);
  const current=Array.isArray(sync.batchIds)?sync.batchIds.includes(item.syncId)||!item.syncId&&(sync.windows||[]).some(window=>added>=Date.parse(window.started)&&added<=Date.parse(window.completed)):sync.id?item.syncId===sync.id:!item.syncId&&Number.isFinite(start)&&added>=start&&added<=end;
  if(!current)continue;
  const identity=lessonIdentity(item),label=item.canvasModule||identity.label;
  if(!courses.has(identity.course))courses.set(identity.course,new Map());
  const lessons=courses.get(identity.course);
  if(!lessons.has(label))lessons.set(label,[]);
  lessons.get(label).push(item);
 }
 const compare=(a,b)=>a.localeCompare(b,undefined,{numeric:true});
 return [...courses].sort(([a],[b])=>compare(a,b)).map(([course,lessons])=>({course,count:[...lessons.values()].reduce((n,items)=>n+items.length,0),lessons:[...lessons].sort(([a],[b])=>compare(a,b)).map(([label,items])=>({label,items}))}));
}
