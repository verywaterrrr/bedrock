import {test} from 'node:test';import assert from 'node:assert/strict';
import {weekGrid} from '../web/calendar-week.js';
test('deadlines retain actual due times in the top strip and do not occupy timed lanes',()=>{const html=weekGrid([{id:'hw',title:'Homework',kind:'deadline',start:'2026-10-13T23:59'},{id:'study',title:'Revision',kind:'study',start:'2026-10-13T19:00',end:'2026-10-13T19:30'}],'2026-10-12');assert.match(html,/>Deadlines</);assert.match(html,/23:59/);const lanes=html.slice(html.indexOf('<div class="week-body">'));assert.doesNotMatch(lanes,/data-event="hw"/);assert.match(lanes,/data-event="study"/);});
test('deadlines before 23:59 appear in both the compact strip and the correct timed lane',()=>{
 const html=weekGrid([{id:'quiz',title:'Quiz',kind:'deadline',start:'2026-10-13T10:20'},{id:'math',title:'Homework',kind:'deadline',start:'2026-10-16T23:00'},{id:'untimed',title:'Date only',kind:'deadline',start:'2026-10-13'},{id:'late',title:'End of day',kind:'deadline',start:'2026-10-13T23:59'}],'2026-10-12');
 const strip=html.slice(0,html.indexOf('<div class="week-body">')),lanes=html.slice(html.indexOf('<div class="week-body">'));
 for(const id of ['quiz','math']){assert.match(strip,new RegExp('data-event="'+id+'"'));assert.match(lanes,new RegExp('data-event="'+id+'"'));}
 assert.match(lanes,/data-event="quiz" style="[^"]*top:620px/);assert.match(lanes,/data-event="math" style="[^"]*top:1380px/);
 assert.doesNotMatch(lanes,/data-event="(?:untimed|late)"/);
});
test('compact deadlines retain accessible labels and an overflow count',async()=>{
 const {deadlineDayHTML,eventColor}=await import('../web/calendar-deadlines.js');
 const items=Array.from({length:7},(_,i)=>({id:'d'+i,title:'Homework <'+i+'>',course:'MATH1013',start:'2026-10-13T23:59',kind:'deadline'}));
 const html=deadlineDayHTML(items);
 assert.match(html,/\+4/);assert.equal((html.match(/class="deadline-chip/g)||[]).length,7);
 assert.match(html,/aria-label="Homework &lt;0&gt; · 23:59"/);assert.doesNotMatch(html,/Homework <0>/);
 assert.equal(eventColor(items[0]),eventColor({...items[0],title:'Different assignment'}));
});
test('sync status shows last success separately from a failed or partial attempt',async()=>{
 const {syncStatusHTML}=await import('../web/calendar-deadlines.js');
 const html=syncStatusHTML({canvas:{timezone:'Asia/Hong_Kong'},sync:{status:'partial',lastSucceeded:'2026-10-12T01:00:00Z',completed:'2026-10-13T01:00:00Z'},webwork:{status:'failed',completed:'2026-10-11T01:00:00Z'}});
 assert.ok(html.includes('Canvas: 12 Oct, 09:00 Asia/Hong_Kong'));assert.match(html,/latest sync incomplete/);
 assert.ok(html.includes('WeBWorK: 11 Oct, 09:00 Asia/Hong_Kong'));assert.match(html,/latest sync failed/);
 assert.match(syncStatusHTML({}),/No successful sync yet/);
});
let m;try{m=await import('../src/calendar.js');}catch{}
test('class occurrences retain HKT times, semester bounds and differing ECON durations',()=>{assert.equal(typeof m?.expandClassSeries,'function');const base={id:'econ',title:'ECON2103',termStart:'2026-10-06',termEnd:'2026-10-12',weekdays:[2],startTime:'13:30',endTime:'14:50'};const events=m.expandClassSeries([base,{...base,id:'econ-thu',weekdays:[4],endTime:'14:55'}],'2026-10-01','2026-10-20');assert.deepEqual(events.map(e=>[e.start,e.end]),[['2026-10-06T13:30','2026-10-06T14:50'],['2026-10-08T13:30','2026-10-08T14:55']]);assert.equal(new Set(events.map(e=>e.id)).size,2);});

test('class exceptions edit or cancel one occurrence and survive semester updates',()=>{
 const configured=m.configureClasses({patterns:[{id:'comp-lecture',title:'Lecture',weekdays:[2,4],startTime:'09:00',endTime:'10:20'}],termStart:'2026-10-01',termEnd:'2026-11-30'});
 const changed=m.changeClassOccurrence(configured,{seriesId:'comp-lecture',date:'2026-10-08',action:'edit',start:'2026-10-08T10:00',end:'2026-10-08T11:00',location:'Another room'});
 const events=m.expandClassSeries(changed,'2026-10-06','2026-10-09');assert.equal(events.find(e=>e.start.startsWith('2026-10-08')&&e.seriesId==='comp-lecture').location,'Another room');assert.equal(events.find(e=>e.start.startsWith('2026-10-06')&&e.seriesId==='comp-lecture').start,'2026-10-06T09:00');
 const updated=m.configureClasses({termStart:'2026-10-01',termEnd:'2026-11-30',previous:changed});assert.equal(updated.find(c=>c.id==='comp-lecture').overrides['2026-10-08'].location,'Another room');
 const cancelled=m.changeClassOccurrence(updated,{seriesId:'comp-lecture',date:'2026-10-08',action:'cancel'});assert.ok(!m.expandClassSeries(cancelled,'2026-10-08','2026-10-08').some(e=>e.seriesId==='comp-lecture'));
 assert.throws(()=>m.configureClasses({termStart:'2026-02-31',termEnd:'2026-11-30'}),/Valid/);
 assert.throws(()=>m.changeClassOccurrence(configured,{seriesId:'comp-lecture',date:'2026-10-09',action:'cancel'}),/occurrence/);
});

test('calendar range respects configurable week start over year boundaries',async()=>{const {weekStart}=await import('../web/calendar-range.js');assert.equal(weekStart('2027-01-01',1),'2026-12-28');assert.equal(weekStart('2027-01-01',0),'2026-12-27');assert.equal(weekStart('2027-01-01',5),'2027-01-01');assert.throws(()=>weekStart('2026-02-31',1),/Valid/);});
