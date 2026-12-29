import {deviceTimeZone,localDateTimeKey,localDateTimeToInstant,validateTimeZone} from './zoned-time.js';

const LEGACY_TIME_ZONE='Asia/Hong_Kong';
const MIGRATION_ID='calendar-wall-time-v1';

function entries(workspace,kind){
 if(typeof workspace.db.prepare==='function')return workspace.db.prepare('SELECT id,value FROM records WHERE kind=?').all(kind).map(row=>[row.id,JSON.parse(row.value)]);
 return [...workspace.db.rows].filter(([key])=>key.startsWith(kind+':')).map(([key,value])=>[key.slice(kind.length+1),value]);
}

function migrateRecord(value,timeZone){
 if(Array.isArray(value))return value.map(item=>migrateRecord(item,timeZone));
 if(!value||typeof value!=='object')return value;
 return Object.fromEntries(Object.entries(value).map(([key,child])=>{
  if(['start','end','sourceStart'].includes(key)&&typeof child==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(child))
   return [key,localDateTimeKey(localDateTimeToInstant(child,LEGACY_TIME_ZONE),timeZone)];
  return [key,migrateRecord(child,timeZone)];
 }));
}

/** Upgrade stored calendar wall times from the former fixed-Hong-Kong format once. */
export function migrateLegacyCalendarTimes(workspace,timeZone=workspace.get('settings','canvas')?.timezone||deviceTimeZone()){
 if(workspace.get('migration',MIGRATION_ID))return false;
 timeZone=validateTimeZone(timeZone);
 workspace.db.exec('BEGIN IMMEDIATE');
 try{
  if(timeZone!==LEGACY_TIME_ZONE){
   for(const kind of ['event','googleEvent','calendarOverride','calendar','revisionDraft','revisionChange'])for(const [id,record] of entries(workspace,kind))workspace.put(kind,id,migrateRecord(record,timeZone));
  }
  workspace.put('migration',MIGRATION_ID,{from:LEGACY_TIME_ZONE,to:timeZone,completed:new Date().toISOString()});
  workspace.db.exec('COMMIT');
  return true;
 }catch(error){workspace.db.exec('ROLLBACK');throw error;}
}
