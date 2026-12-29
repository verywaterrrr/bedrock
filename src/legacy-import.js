import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {restorePortableBackupIntoCurrentData} from './portable-backup.js';
import {validateTimeZone} from './zoned-time.js';
import canvasOrigin from './canvas-origin.cjs';

const CURRENT_SCHEMA_VERSION=1;
const IMPORTABLE_KINDS=new Set(['assignment','bookmarks','calendarOverride','classOccurrence','classSchedule','event','googleEvent','recording','revisionDraft','revisionSurvey','settings']);
const IMPORTABLE_SETTINGS=new Set(['canvas','general','googleCalendar','mail']);

function overlaps(a,b){return a===b||a.startsWith(b+path.sep)||b.startsWith(a+path.sep);}

async function canonical(value){
  const real=await fs.realpath(value);
  const stat=await fs.lstat(value);
  if(stat.isSymbolicLink())throw new Error('Choose a regular Bedrock data or workspace folder, not a symbolic link');
  return real;
}

async function copyTree(source,destination){
  await fs.mkdir(destination,{recursive:true,mode:process.platform==='win32'?0o777:0o700});
  for(const entry of await fs.readdir(source,{withFileTypes:true})){
    const from=path.join(source,entry.name),to=path.join(destination,entry.name),stat=await fs.lstat(from);
    if(stat.isSymbolicLink())throw new Error(`Legacy import stopped at a symbolic link: ${entry.name}`);
    if(stat.isDirectory())await copyTree(from,to);
    else if(stat.isFile()){await fs.copyFile(from,to);if(process.platform!=='win32')await fs.chmod(to,(stat.mode&0o700)|0o600);}
    else throw new Error(`Legacy import cannot copy a special file: ${entry.name}`);
  }
  if(process.platform!=='win32')await fs.chmod(destination,0o700);
}

async function stableCopy(source,destination){
  const before=await fs.lstat(source);
  if(!before.isFile()||before.isSymbolicLink())throw new Error('Legacy Bedrock database is not a regular file');
  await fs.copyFile(source,destination);
  if(process.platform!=='win32')await fs.chmod(destination,0o600);
  const after=await fs.lstat(source);
  if(before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ino!==after.ino)throw new Error('Legacy Bedrock data changed during import. Close the old app and try again.');
}

function columns(db,table){
  return db.prepare(`PRAGMA table_info("${table}")`).all().map(column=>column.name);
}

function sanitizeSettings(id,value){
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error(`Legacy setting ${id} is invalid`);
  if(id==='canvas'){
    let base,timezone;try{if(typeof value.base==='string')base=canvasOrigin.normalizeCanvasOrigin(value.base);}catch{}try{if(typeof value.timezone==='string')timezone=validateTimeZone(value.timezone);}catch{}
    const courses=Array.isArray(value.courses)?value.courses.filter(course=>Number.isSafeInteger(course?.id)&&typeof course.name==='string'&&course.name.length<=200&&/^STUDIES\/[^/]+$/.test(course.folder||'')).map(({id,name,folder})=>({id,name,folder})):[];
    return {...(base?{base}:{}),...(courses.length?{courses}:{}),...(timezone?{timezone}:{}),enabled:false};
  }
  if(id==='googleCalendar')return {enabled:false};
  if(id==='mail')return {accounts:[],enabled:false};
  if(id==='general')return typeof value.timezone==='string'?{timezone:value.timezone}:{};
  throw new Error(`Legacy setting ${id} is not supported for migration`);
}

function sanitizeDatabase(db){
  const check=db.prepare('PRAGMA integrity_check').get()?.integrity_check;
  if(check!=='ok')throw new Error('Legacy Bedrock database failed its integrity check');
  const version=db.prepare('PRAGMA user_version').get().user_version;
  if(version>CURRENT_SCHEMA_VERSION)throw new Error(`Legacy Bedrock database schema ${version} is newer than this build supports`);
  const tables=new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row=>row.name));
  if(!tables.has('records')||!tables.has('files')||!['kind','id','value'].every(column=>columns(db,'records').includes(column)))throw new Error('Selected database is not a supported Bedrock workspace');
  if(!['path','name','ext','course','size','mtime','added','revision','content','extraction','details','properties'].every(column=>columns(db,'files').includes(column)))throw new Error('Selected database has an unsupported Bedrock file index');

  const keep=[];
  const excluded={};
  for(const row of db.prepare('SELECT kind,id,value FROM records').all()){
    if(!IMPORTABLE_KINDS.has(row.kind)||(row.kind==='settings'&&!IMPORTABLE_SETTINGS.has(row.id))){excluded[row.kind]=(excluded[row.kind]||0)+1;continue;}
    let value;try{value=JSON.parse(row.value);}catch{throw new Error(`Legacy Bedrock record ${row.kind} is invalid`);}
    if(row.kind==='settings')value=sanitizeSettings(row.id,value);
    keep.push({...row,value});
  }
  db.exec('BEGIN IMMEDIATE;');
  try{
    db.exec('DELETE FROM records; DELETE FROM files;');
    if(tables.has('filetext'))db.exec('DELETE FROM filetext;');
    const insert=db.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?)');
    for(const row of keep)insert.run(row.kind,row.id,JSON.stringify(row.value));
    db.exec('COMMIT;');
  }catch(error){db.exec('ROLLBACK;');throw error;}
  return {imported:Object.fromEntries([...new Set(keep.map(row=>row.kind))].sort().map(kind=>[kind,keep.filter(row=>row.kind===kind).length])),excluded};
}

export async function createLegacyMigrationPackage({legacyDataDir,legacyWorkspaceDir,packageDir}){
  const data=await canonical(legacyDataDir),workspace=await canonical(legacyWorkspaceDir),destination=path.resolve(packageDir);
  const dataStat=await fs.stat(data),workspaceStat=await fs.stat(workspace);
  if(!dataStat.isDirectory()||!workspaceStat.isDirectory())throw new Error('Choose the previous Bedrock application data folder and workspace folder');
  if(overlaps(data,workspace))throw new Error('The legacy Bedrock data and workspace folders must be separate');
  if(overlaps(data,destination)||overlaps(workspace,destination))throw new Error('Temporary import storage must be outside the legacy folders');
  const sourceDatabase=path.join(data,'bedrock.sqlite');
  const databaseInfo=await fs.lstat(sourceDatabase).catch(error=>error.code==='ENOENT'?null:Promise.reject(error));
  if(!databaseInfo)throw new Error('The selected application data folder has no bedrock.sqlite database');
  if(databaseInfo.isSymbolicLink()||!databaseInfo.isFile())throw new Error('Legacy Bedrock database is not a regular file');
  const destinationExists=await fs.lstat(destination).then(()=>true,error=>error.code==='ENOENT'?false:Promise.reject(error));
  if(destinationExists)throw new Error('Temporary import folder already exists');

  await fs.mkdir(destination,{recursive:false,mode:process.platform==='win32'?0o777:0o700});
  try{
    const stagedDatabase=path.join(destination,'source.sqlite');
    await stableCopy(sourceDatabase,stagedDatabase);
    for(const suffix of ['-wal','-shm']){
      const sidecar=sourceDatabase+suffix,info=await fs.lstat(sidecar).catch(error=>error.code==='ENOENT'?null:Promise.reject(error));
      if(info){if(info.isSymbolicLink()||!info.isFile())throw new Error('Legacy Bedrock SQLite sidecar is unsafe');await stableCopy(sidecar,stagedDatabase+suffix);}
    }
    let report;
    const db=new DatabaseSync(stagedDatabase);
    try{report=sanitizeDatabase(db);}finally{db.close();}
    await fs.rename(stagedDatabase,path.join(destination,'bedrock.sqlite'));
    await fs.rm(stagedDatabase+'-wal',{force:true});await fs.rm(stagedDatabase+'-shm',{force:true});
    await copyTree(workspace,path.join(destination,'workspace'));
    const trash=path.join(data,'trash');
    const trashInfo=await fs.lstat(trash).catch(error=>error.code==='ENOENT'?null:Promise.reject(error));
    if(trashInfo){if(trashInfo.isSymbolicLink()||!trashInfo.isDirectory())throw new Error('Legacy Bedrock Trash folder is unsafe');await copyTree(trash,path.join(destination,'trash'));}
    const manifest={formatVersion:1,createdAt:new Date().toISOString(),source:'legacy-bedrock',includes:['bedrock.sqlite','workspace/','trash/'],excludes:['AI chat and Dify conversations','Canvas, email, Google and Microsoft sign-in credentials','account sessions and API keys','active background jobs and sync cursors']};
    await fs.writeFile(path.join(destination,'manifest.json'),JSON.stringify(manifest,null,2),{flag:'wx',mode:0o600});
    return {packageDir:destination,report};
  }catch(error){await fs.rm(destination,{recursive:true,force:true});throw error;}
}

export async function importLegacyBedrock({legacyDataDir,legacyWorkspaceDir,currentDataDir,currentWorkspaceDir,workspaceDir}){
  const legacyData=await canonical(legacyDataDir),legacyWorkspace=await canonical(legacyWorkspaceDir),currentData=await canonical(currentDataDir),currentWorkspace=await canonical(currentWorkspaceDir),destination=path.resolve(workspaceDir);
  const selected=[legacyData,legacyWorkspace,currentData,currentWorkspace,destination];
  for(let i=0;i<selected.length;i++)for(let j=i+1;j<selected.length;j++)if(overlaps(selected[i],selected[j]))throw new Error('Legacy data, existing folders, and the new workspace must stay in separate locations');
  const currentDb=new DatabaseSync(path.join(currentData,'bedrock.sqlite'),{readOnly:true});
  try{
    const rows=currentDb.prepare('SELECT kind,id,value FROM records').all();
    const active=rows.filter(row=>!(row.kind==='settings'&&row.id==='googleCalendar'&&JSON.parse(row.value)?.enabled===false));
    if(active.length||currentDb.prepare('SELECT count(*) AS count FROM files').get().count)throw new Error('Import is available only before you add data to this local workspace. Create a portable backup before replacing its records.');
  }finally{currentDb.close();}
  if((await fs.readdir(currentWorkspace)).length)throw new Error('Import is available only before you add files to this local workspace. Your existing workspace was left untouched.');
  const currentTrash=path.join(currentData,'trash'),trashEntries=await fs.readdir(currentTrash).catch(error=>error.code==='ENOENT'?[]:Promise.reject(error));
  if(trashEntries.length)throw new Error('Import is available only before this workspace has Trash items. Your existing data was left untouched.');
  const temporaryRoot=await fs.mkdtemp(path.join(os.tmpdir(),'bedrock-legacy-import-'));
  if(process.platform!=='win32')await fs.chmod(temporaryRoot,0o700);
  try{
    const packageDir=path.join(temporaryRoot,'migration');
    const prepared=await createLegacyMigrationPackage({legacyDataDir,legacyWorkspaceDir,packageDir});
    const restored=await restorePortableBackupIntoCurrentData({backupDir:packageDir,currentDataDir,currentWorkspaceDir,workspaceDir});
    return {...restored,report:prepared.report};
  }finally{await fs.rm(temporaryRoot,{recursive:true,force:true});}
}
