import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {migrateLegacyCalendarTimes} from '../src/calendar-time-migration.js';
import {Workspace} from '../src/workspace.js';

function workspace(timezone){const rows=new Map();const w={db:{rows,exec(){}},get:(kind,id)=>rows.get(`${kind}:${id}`)||null,put:(kind,id,value)=>(rows.set(`${kind}:${id}`,value),value),records:kind=>[...rows].filter(([key])=>key.startsWith(kind+':')).map(([,value])=>value)};if(timezone)w.put('settings','canvas',{timezone});return w;}

test('one-time migration preserves legacy Hong Kong event instants in the configured zone',()=>{const w=workspace('America/Los_Angeles');w.put('event','manual',{id:'manual',start:'2026-11-04T09:00',end:'2026-11-04T10:00'});w.put('googleEvent','google',{id:'google',start:'2026-11-04T09:00',end:'2026-11-04T10:00'});w.put('calendarOverride','google',{id:'google',start:'2026-11-05T09:00'});w.put('revisionDraft','main',{sessions:[{start:'2026-11-05T09:00',end:'2026-11-05T09:30'}]});w.put('event','all-day',{id:'all-day',start:'2026-11-06',end:'2026-11-07',allDay:true});assert.equal(migrateLegacyCalendarTimes(w),true);assert.equal(w.get('event','manual').start,'2026-11-03T17:00');assert.equal(w.get('googleEvent','google').start,'2026-11-03T17:00');assert.equal(w.get('calendarOverride','google').start,'2026-11-04T17:00');assert.equal(w.get('revisionDraft','main').sessions[0].start,'2026-11-04T17:00');assert.equal(w.get('event','all-day').start,'2026-11-06');assert.equal(migrateLegacyCalendarTimes(w),false);});

test('migration persists through the real workspace SQLite database',async()=>{const folder=await mkdtemp(path.join(tmpdir(),'bedrock-zone-migration-'));await mkdir(path.join(folder,'root'));const w=new Workspace({root:path.join(folder,'root'),data:path.join(folder,'data')});try{w.put('settings','canvas',{timezone:'America/Los_Angeles'});w.put('calendarOverride','google',{title:'Changed',start:'2026-11-05T09:00'});assert.equal(migrateLegacyCalendarTimes(w),true);assert.equal(w.get('calendarOverride','google').start,'2026-11-04T17:00');assert.equal(migrateLegacyCalendarTimes(w),false);}finally{w.close();await rm(folder,{recursive:true,force:true});}});
