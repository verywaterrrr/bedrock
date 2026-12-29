import {randomUUID} from 'node:crypto';
export function scheduleEntries(entries,previous){
 if(!Array.isArray(entries)||entries.length>100)throw Error('Enter at most 100 classes');
 const ids=new Set();
 return entries.map(row=>{
   const id=row.id||randomUUID();
   if(ids.has(id)||(row.id&&!previous.some(c=>c.id===id)))throw Error('Invalid class ID');
   ids.add(id);
   const {weekdays,startTime,endTime}=row;
   if(!Array.isArray(weekdays)||!weekdays.length||weekdays.some(day=>!Number.isInteger(day)||day<0||day>6))throw Error('Select at least one weekday per class');
   if(!validTime(startTime)||!validTime(endTime)||startTime>=endTime)throw Error('Class end must follow start');
   const text=(key,max)=>{const value=row[key];if(typeof value!=='string'||value.length>max||(key!=='location'&&!value.trim()))throw Error('Invalid class '+key);return value.trim();};
   const old=previous.find(c=>c.id===id);
   return {id,kind:'class',course:text('course',80),title:text('title',120),location:text('location',160),weekdays:[...new Set(weekdays)],startTime,endTime,exceptions:old?.exceptions||[],overrides:old?.overrides||{}};
 });
}
export function expandClassSeries(series,rangeStart,rangeEnd){const out=[];for(const s of series){if(!s.termStart||!s.termEnd||!s.startTime||!s.endTime)continue;const first=s.termStart>rangeStart?s.termStart:rangeStart,last=s.termEnd<rangeEnd?s.termEnd:rangeEnd;for(let d=new Date(first+'T00:00:00Z');d.toISOString().slice(0,10)<=last;d.setUTCDate(d.getUTCDate()+1)){const day=d.toISOString().slice(0,10);if(s.weekdays.includes(d.getUTCDay())&&!(s.exceptions||[]).includes(day))out.push({...s,seriesId:s.id,id:`series:${s.id}:${day}`,start:day+'T'+s.startTime,end:day+'T'+s.endTime,...s.overrides?.[day]});}}return out.sort((a,b)=>a.start.localeCompare(b.start));}
function validDate(value){return /^\d{4}-\d{2}-\d{2}$/.test(value||'')&&Number.isFinite(Date.parse(value))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;}
function validTime(value){return /^([01]\d|2[0-3]):[0-5]\d$/.test(value||'');}
export function configureClasses({termStart,termEnd,tutorials={},previous=[],patterns=previous}){
 if(!validDate(termStart)||!validDate(termEnd)||termEnd<termStart||Date.parse(termEnd)-Date.parse(termStart)>732*86400000)throw Error('Valid semester start/end dates required');
 return patterns.map(p=>{
  const old=previous.find(c=>c.id===p.id)||{},times=tutorials[p.id]||old;
  const startTime=times.startTime||p.startTime,endTime=times.endTime||p.endTime;
  if((startTime||endTime)&&(!validTime(startTime)||!validTime(endTime)||endTime<=startTime))throw Error('Class end must follow start');
  return {...p,startTime,endTime,termStart,termEnd,exceptions:old.exceptions||[],overrides:old.overrides||{}};
 });
}
export function changeClassOccurrence(classes,{seriesId,date,action,start,end,location}){
 if(!validDate(date))throw Error('Valid occurrence date required');
 const next=structuredClone(classes),series=next.find(s=>s.id===seriesId);
 if(!series||!series.termStart||date<series.termStart||date>series.termEnd||!series.weekdays.includes(new Date(date+'T00:00:00Z').getUTCDay()))throw Error('Class occurrence not found');
 if(action==='cancel')series.exceptions=[...new Set([...(series.exceptions||[]),date])];
 else if(action==='restore'){series.exceptions=(series.exceptions||[]).filter(d=>d!==date);if(series.overrides)delete series.overrides[date];}
 else if(action==='edit'){
  if(start?.slice(0,10)!==date||end?.slice(0,10)!==date||!validTime(start.slice(11))||!validTime(end.slice(11))||end<=start)throw Error('Occurrence times must be on the selected day, with end after start');
  series.exceptions=(series.exceptions||[]).filter(d=>d!==date);
  series.overrides={...series.overrides,[date]:{start,end,location:String(location||series.location)}};
 }else throw Error('Choose edit, cancel or restore');
 return next;
}
