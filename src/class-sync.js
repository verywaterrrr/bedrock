import {expandClassSeries} from './calendar.js';
import {addLocalDays,deviceTimeZone,localDateKey,localDateTimeToInstant} from './zoned-time.js';
export function hktDay(date=new Date(),timeZone=deviceTimeZone()){return localDateKey(date,timeZone);}

export function classSyncTargets(w,now=new Date()){
 const timeZone=w.get('settings','canvas')?.timezone||deviceTimeZone(),day=hktDay(now,timeZone),tomorrow=addLocalDays(day,1);
 const classes=[...expandClassSeries(w.get('calendar','classes')?.classes||[],day,tomorrow),...w.events().filter(e=>e.kind==='class'&&!e.allDay)];
 const mappings=w.get('settings','canvas')?.courses||[];
 return classes.flatMap(event=>{
  const code=String(event.course||event.title||'').match(/\b[A-Z]{4}\d{4}[A-Z]?\b/)?.[0];
  const course=mappings.find(c=>c.folder?.split('/').at(-1)===code);
  let start=NaN;try{if(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(event.start||''))start=localDateTimeToInstant(event.start,timeZone);}catch{}
  if(!course||!Number.isFinite(start)||start<=+now)return [];
  return [{key:'pre-class:'+event.id+':'+event.start,courseId:course.id,course:code,start:event.start,at:start-5*60000,title:event.title}];
 }).sort((a,b)=>a.at-b.at);
}
export function dueClassSyncs(w,now=new Date()){
 if(!w.get('settings','canvas')?.enabled)return [];
 return classSyncTargets(w,now).filter(target=>target.at<=+now&&!w.get('scheduler',target.key)?.success);
}
