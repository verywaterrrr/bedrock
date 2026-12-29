import {esc,hkt} from './dom.js';

const colors=['#e69898','#86bfad','#8dbbea','#d5ba79','#b5a2d9','#aecb89','#d5a68a'];
export function eventColor(event){
 const course=String(event.course||'Personal');
 const key=course.match(/[A-Z]{4}\d{4}/)?.[0]||course;
 let hash=0;for(const c of key)hash=(hash*31+c.charCodeAt(0))>>>0;
 return colors[hash%colors.length];
}
export function deadlineDayHTML(events){
 const sorted=[...events].sort((a,b)=>a.start.localeCompare(b.start));
 return sorted.map(event=>{
  const label=event.title+(event.start.length>10?' · '+event.start.slice(11,16):'');
  return `<button class="deadline-chip" data-event="${esc(event.id)}" style="--deadline-color:${eventColor(event)}" aria-label="${esc(label)}" title="${esc(label)}"><span class="deadline-label">${esc(label)}</span></button>`;
 }).join('')+(events.length>3?`<span class="deadline-overflow">+${events.length-3}</span>`:'');
}
export function isTimedCalendarEvent(event){
 return !event.allDay&&event.start.length>10&&(event.kind!=='deadline'||event.start.slice(11,16)!=='23:59');
}
export function syncStatusHTML(boot){
 const sources=[['Canvas',boot.sync],...(boot.mathEnabled===false?[]:[['WeBWorK',boot.webwork]]),['Google Calendar',boot.googleCalendar]];
 return `<div class="calendar-sync-status" aria-label="Calendar sync status">Last synced · ${sources.map(([name,record])=>{
  // WeBWorK retains the last completed success when a newer attempt fails.
  const success=record?.lastSucceeded||(record?.status==='succeeded'||name==='WeBWorK'?record?.completed:null);
  const timeZone=boot.canvas?.timezone||Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
  const time=success&&Number.isFinite(Date.parse(success))?hkt(success,timeZone)+' '+timeZone:'No successful sync yet';
  const status={running:'syncing…',partial:'latest sync incomplete',failed:'latest sync failed',cancelled:'latest sync cancelled'}[record?.status];
  return `<span>${name}: ${esc(time)}${status?' <span class="sync-warning">('+status+')</span>':''}</span>`;
 }).join(' · ')}</div>`;
}
