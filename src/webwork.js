import {deviceTimeZone,localDateTimeKey,localDateTimeToInstant} from './zoned-time.js';
export const WEBWORK_SCHEDULE='https://webwork.math.ust.hk/due_dates.html';

function validLocal(value){return /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)&&Number.isFinite(Date.parse(value+'+08:00'))&&new Date(Date.parse(value+'+08:00')+8*3600000).toISOString().slice(0,16)===value;}
export function parseWebworkSchedule(html,now=new Date()){
 const plain=String(html).replace(/<br\s*\/?\s*>/gi,'\n').replace(/<[^>]*>/g,'').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&');
 const stamp=plain.match(/As of\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})/);
 if(!plain.includes('WeBWorK Assignment Due Date Schedule')||!stamp||!validLocal(stamp[1]+'T'+stamp[2]))throw Error('WeBWorK returned an unrecognised schedule');
 const checked=stamp[1]+'T'+stamp[2],age=+now-Date.parse(checked+'+08:00');if(age>7*86400000||age< -86400000)throw Error('WeBWorK schedule is stale; previous deadlines are retained');
 const items=[];for(const line of plain.split(/\r?\n/)){const m=line.trim().match(/^(\d{4}_(?:FALL|SPRING|SUMMER|WINTER)_MATH\d{4})\s+(\S+)\s+now open, due\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})$/);if(!m)continue;const start=m[3]+'T'+m[4];if(!validLocal(start))throw Error('Invalid WeBWorK due date');items.push({courseKey:m[1],course:m[1].split('_').at(-1),set:m[2],start});}
 return {checked,items};
}
export async function syncWebwork(w,{fetcher=fetch,now=new Date(),signal,courses=[]}={}){
 const started=now.toISOString();try{
 const response=await fetcher(WEBWORK_SCHEDULE,{signal:signal?AbortSignal.any([signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000),redirect:'error'});if(!response.ok)throw Error('WeBWorK schedule request failed: '+response.status);
 const {checked,items}=parseWebworkSchedule(await response.text(),now),timezone=w.get('settings','canvas')?.timezone||deviceTimeZone(),selected=items.filter(i=>courses.includes(i.courseKey)&&Date.parse(i.start+'+08:00')>=+now);const ids=new Set(selected.map(i=>'webwork:'+i.courseKey+':'+i.set));
 w.db.exec('BEGIN IMMEDIATE');try{
 for(const item of selected){const id='webwork:'+item.courseKey+':'+item.set,old=w.get('event',id),start=localDateTimeKey(localDateTimeToInstant(item.start,'Asia/Hong_Kong'),timezone);w.saveEvent({id,title:item.course+' · '+item.set,start,course:item.course,kind:'deadline',sourceType:'webwork',source:'https://webwork.math.ust.hk/webwork2/'+item.courseKey,sourceSchedule:WEBWORK_SCHEDULE,dateType:'due',checked:started,scheduleUpdated:checked,history:old?.start&&old.start!==start?[...(old.history||[]),old.start]:old?.history||[]});}
 for(const event of w.events())if(event.sourceType==='webwork'&&courses.some(c=>event.id.startsWith('webwork:'+c+':'))&&localDateTimeToInstant(event.start,timezone)>=+now&&!ids.has(event.id))w.remove('event',event.id);
 const completed=new Date().toISOString(),result=w.put('sync','webwork',{status:'succeeded',started,completed,lastSucceeded:completed,scheduleUpdated:checked,count:selected.length});w.db.exec('COMMIT');return result;
 }catch(e){w.db.exec('ROLLBACK');throw e;}
 }catch(e){w.put('sync','webwork',{...w.get('sync','webwork'),status:'failed',error:e.message,attempted:started});throw e;}
}
