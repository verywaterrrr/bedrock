import {hktDay,classSyncTargets,dueClassSyncs} from './class-sync.js';
import {addLocalDays,deviceTimeZone,localDateKey,localDateTimeToInstant,zonedParts} from './zoned-time.js';
export {hktDay} from './class-sync.js';
const SYNC_TIME='08:00';
export function dueForSync(date,lastDay,timeZone=deviceTimeZone()){
 const parts=zonedParts(date,timeZone),today=localDateKey(date,timeZone),previous=addLocalDays(today,-1),atOrAfter=parts.hour>8||parts.hour===8&&parts.minute>=0;
 return atOrAfter?lastDay!==today:Boolean(lastDay&&lastDay<previous);
}
export function nextSyncTime(date=new Date(),timeZone=deviceTimeZone()){
 const current=new Date(date),today=localDateKey(current,timeZone),todayAt=localDateTimeToInstant(`${today}T${SYNC_TIME}`,timeZone);
 return todayAt>+current?todayAt:localDateTimeToInstant(`${addLocalDays(today,1)}T${SYNC_TIME}`,timeZone);
}
export function morningDay(date=new Date(),timeZone=deviceTimeZone()){
 const current=new Date(date),today=localDateKey(current,timeZone),parts=zonedParts(current,timeZone);
 return parts.hour>8||parts.hour===8&&parts.minute>=0?today:addLocalDays(today,-1);
}
export function startScheduler(workspace,sync,mailSync,mathSync,{now=()=>new Date(),googleSync}={}){
 const busy=new Set();let stopped=false,alarm;
 const timezone=()=>workspace.get('settings','general')?.timezone||workspace.get('settings','canvas')?.timezone||deviceTimeZone();
 const lanes=[{name:'daily',settings:'canvas',run:date=>sync({mode:'morning',day:morningDay(date,timezone())})},...(mailSync?[{name:'mail',settings:'mail',run:mailSync}]:[]),...(mathSync?[{name:'webwork',settings:'webwork',run:mathSync}]:[]),...(googleSync?[{name:'google-calendar',settings:'googleCalendar',run:googleSync}]:[])];
 const run=(key,task,success)=>{busy.add(key);return Promise.resolve().then(task).then(success).catch(e=>workspace.put('scheduler','error:'+key,{message:e.message,time:now().toISOString()})).finally(()=>busy.delete(key));};
 const tick=()=>{
  if(stopped)return Promise.resolve();const date=now(),pending=[];
  for(const lane of lanes){const settings=workspace.get('settings',lane.settings),last=workspace.get('scheduler',lane.name),zone=timezone();if(busy.has(lane.name)||!settings?.enabled||!dueForSync(date,last?.day,zone))continue;
   pending.push(run(lane.name,()=>lane.run(date),()=>workspace.put('scheduler',lane.name,{day:lane.name==='daily'?morningDay(date,zone):localDateKey(date,zone),success:now().toISOString()})));
  }
  for(const target of dueClassSyncs(workspace,date)){if(busy.has(target.key))continue;pending.push(run(target.key,()=>sync({mode:'pre-class',...target}),result=>workspace.put('scheduler',target.key,{success:now().toISOString(),syncId:result?.id,course:target.course,start:target.start})));}
  return Promise.all(pending);
 };
 let scheduledTimezone;
 const schedule=()=>{if(stopped)return;clearTimeout(alarm);const date=now(),zone=timezone();scheduledTimezone=zone;const upcoming=workspace.get('settings','canvas')?.enabled?classSyncTargets(workspace,date).filter(t=>t.at>+date&&!workspace.get('scheduler',t.key)?.success):[];const next=Math.min(nextSyncTime(date,zone),...upcoming.map(t=>t.at));alarm=setTimeout(()=>{tick();schedule();},Math.max(1,next-+date));alarm.unref();};
 const changed=e=>{if(e.kind==='calendar'||e.kind==='settings'){schedule();tick();}};workspace.on?.('change',changed);
 schedule();const timer=setInterval(()=>{if(timezone()!==scheduledTimezone)schedule();tick();},60000);timer.unref();tick();
 const stop=()=>{stopped=true;clearTimeout(alarm);clearInterval(timer);workspace.off?.('change',changed);};stop.tick=tick;return stop;
}
