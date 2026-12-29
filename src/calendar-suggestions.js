import {createHash} from 'node:crypto';const hash=s=>createHash('sha256').update(s).digest('hex');
const normalize=s=>String(s||'').trim().replace(/\s+/g,' ').toLowerCase();
export function upsertSuggestion(w,input){
 if(!input.sourceKey||!input.title?.trim()||!input.evidence?.trim())throw Error('Suggestion source, title and evidence required');
 const fingerprint=hash(JSON.stringify([normalize(input.title),input.start,input.end||null,normalize(input.location)]));
 let id=hash(input.sourceKey),old=w.get('calendarSuggestion',id);
 if(!old&&input.start&&input.accountEmail)old=w.records('calendarSuggestion').find(s=>s.provider===input.provider&&s.accountEmail===input.accountEmail&&s.start===input.start&&normalize(s.title)===normalize(input.title)&&normalize(s.location)===normalize(input.location));
 if(old){id=old.id;const unchanged=normalize(old.title)===normalize(input.title)&&old.start===input.start&&(old.end||null)===(input.end||null)&&normalize(old.location)===normalize(input.location);
  if(unchanged)return old;
 }
 return w.put('calendarSuggestion',id,{...input,id,fingerprint,status:'pending',updated:new Date().toISOString(),previousEvent:old?.eventId||old?.previousEvent,sourceChanged:!!old});
}
export function decideSuggestion(w,id,decision,details={}){const s=w.get('calendarSuggestion',id);if(!s)throw Error('Suggestion not found');if(s.status==='added'||s.status==='denied')return {suggestion:s,event:s.eventId?w.get('event',s.eventId):undefined};if(decision==='deny')return {suggestion:w.put('calendarSuggestion',id,{...s,status:'denied'})};if(decision!=='add')throw Error('Choose Add or Deny');const e={...s,...details};if(!e.start)throw Error('Enter the event date before adding');const eventId=s.previousEvent||'mail:'+id;w.db.exec('BEGIN IMMEDIATE');try{const event=w.saveEvent({id:eventId,title:e.title,start:e.start,end:e.end||undefined,allDay:e.allDay??e.start.length===10,location:e.location,kind:'event',source:e.source,sourceType:'mail',evidence:e.evidence});const suggestion=w.put('calendarSuggestion',id,{...s,status:'added',eventId});w.db.exec('COMMIT');return {suggestion,event};}catch(error){w.db.exec('ROLLBACK');throw error;}}
