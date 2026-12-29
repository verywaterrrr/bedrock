import fs from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';

const FORMAT_VERSION=1;
const RESTORE_JOURNAL='.bedrock-restore-transaction.json';

async function writeRestoreJournal(filePath,journal){
  const temporary=filePath+'.'+randomUUID()+'.tmp';
  try{await fs.writeFile(temporary,JSON.stringify(journal),{flag:'wx',mode:0o600});if(process.platform!=='win32')await fs.chmod(temporary,0o600);await fs.rename(temporary,filePath);}
  catch(error){await fs.rm(temporary,{force:true});throw error;}
}

function overlaps(a,b){return a===b||a.startsWith(b+path.sep)||b.startsWith(a+path.sep);}

async function canonicalFuturePath(value){
  let candidate=path.resolve(value),tail=[];
  for(;;){
    try{return path.join(await fs.realpath(candidate),...tail);}
    catch(error){if(error.code!=='ENOENT')throw error;const parent=path.dirname(candidate);if(parent===candidate)throw error;tail.unshift(path.basename(candidate));candidate=parent;}
  }
}

async function copyTree(source,destination,{privateFiles=false}={}){
  await fs.mkdir(destination,{recursive:true,mode:privateFiles&&process.platform!=='win32'?0o700:0o777});
  for(const entry of await fs.readdir(source,{withFileTypes:true})){
    const from=path.join(source,entry.name),to=path.join(destination,entry.name),stat=await fs.lstat(from);
    if(stat.isSymbolicLink())throw new Error(`Backup stopped at symbolic link: ${entry.name}`);
    if(stat.isDirectory())await copyTree(from,to,{privateFiles});
    else if(stat.isFile()){await fs.copyFile(from,to);if(privateFiles&&process.platform!=='win32')await fs.chmod(to,(stat.mode&0o700)|0o600);}
    else throw new Error(`Backup cannot copy special file: ${entry.name}`);
  }
  if(privateFiles&&process.platform!=='win32')await fs.chmod(destination,0o700);
}

async function copyDirectoryIfPresent(source,destination,{privateFiles=false}={}){
  try{const stat=await fs.lstat(source);if(stat.isSymbolicLink()||!stat.isDirectory())throw new Error('Backup data directory is not a regular directory');await copyTree(source,destination,{privateFiles});}
  catch(error){if(error.code!=='ENOENT')throw error;}
}

export async function createPortableBackup({dataDir,workspaceDir,backupDir}){
  const data=await fs.realpath(dataDir),workspace=await fs.realpath(workspaceDir),destination=await canonicalFuturePath(backupDir);
  if(overlaps(data,workspace))throw new Error('Workspace and app data must be separate folders');
  if(overlaps(destination,workspace)||destination===data||data.startsWith(destination+path.sep))throw new Error('Backup destination must be outside the workspace and cannot contain app data');
  const stat=await fs.lstat(destination).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;});
  if(stat)throw new Error('Backup destination already exists');
  const parent=path.dirname(destination),temporary=path.join(parent,'.bedrock-backup-'+randomUUID());
  await fs.mkdir(parent,{recursive:true});
  try{
    await fs.mkdir(temporary,{mode:process.platform==='win32'?0o777:0o700});
    const db=new DatabaseSync(path.join(data,'bedrock.sqlite'));
    try{db.prepare('VACUUM INTO ?').run(path.join(temporary,'bedrock.sqlite'));}finally{db.close();}
    if(process.platform!=='win32')await fs.chmod(path.join(temporary,'bedrock.sqlite'),0o600);
    await copyTree(workspace,path.join(temporary,'workspace'),{privateFiles:true});
    await copyDirectoryIfPresent(path.join(data,'trash'),path.join(temporary,'trash'),{privateFiles:true});
    const manifest={formatVersion:FORMAT_VERSION,createdAt:new Date().toISOString(),includes:['bedrock.sqlite','workspace/','trash/'],excludes:['credentials and OAuth sessions','downloaded speech models','rebuildable caches','gateway service data']};
    await fs.writeFile(path.join(temporary,'manifest.json'),JSON.stringify(manifest,null,2),{flag:'wx',mode:0o600});
    await fs.rename(temporary,destination);
    return {backupDir:destination,manifest};
  }catch(error){await fs.rm(temporary,{recursive:true,force:true});throw error;}
}

async function assertNewDestination(folder){
  const stat=await fs.lstat(folder).then(value=>value,error=>{if(error.code==='ENOENT')return null;throw error;});
  if(stat)throw new Error('Restore destinations must not already exist');
}

export async function restorePortableBackup({backupDir,dataDir,workspaceDir}){
  const backup=await fs.realpath(backupDir),data=await canonicalFuturePath(dataDir),workspace=await canonicalFuturePath(workspaceDir);
  if(overlaps(data,workspace)||overlaps(data,backup)||overlaps(workspace,backup))throw new Error('Backup and restore folders must be separate');
  const manifest=JSON.parse(await fs.readFile(path.join(backup,'manifest.json'),'utf8'));
  if(manifest.formatVersion!==FORMAT_VERSION||!['bedrock.sqlite','workspace/','trash/'].every(item=>manifest.includes?.includes(item)))throw new Error('This backup format is not supported');
  const dbStat=await fs.lstat(path.join(backup,'bedrock.sqlite'));
  if(!dbStat.isFile()||dbStat.isSymbolicLink())throw new Error('Backup database is invalid');
  const workspaceStat=await fs.lstat(path.join(backup,'workspace'));
  if(!workspaceStat.isDirectory()||workspaceStat.isSymbolicLink())throw new Error('Backup workspace is invalid');
  await assertNewDestination(data);await assertNewDestination(workspace);
  const dataParent=path.dirname(data),workspaceParent=path.dirname(workspace),dataTemp=path.join(dataParent,'.bedrock-restore-data-'+randomUUID()),workspaceTemp=path.join(workspaceParent,'.bedrock-restore-workspace-'+randomUUID());
  await fs.mkdir(dataParent,{recursive:true});await fs.mkdir(workspaceParent,{recursive:true});
  let dataInstalled=false,workspaceInstalled=false;
  try{
    await fs.mkdir(dataTemp);await fs.mkdir(workspaceTemp);
    await fs.copyFile(path.join(backup,'bedrock.sqlite'),path.join(dataTemp,'bedrock.sqlite'));
    await copyDirectoryIfPresent(path.join(backup,'trash'),path.join(dataTemp,'trash'),{privateFiles:true});
    await copyTree(path.join(backup,'workspace'),workspaceTemp,{privateFiles:true});
    await fs.writeFile(path.join(dataTemp,'workspace-location.json'),JSON.stringify({root:workspace}),{flag:'wx',mode:0o600});
    await fs.rename(dataTemp,data);dataInstalled=true;
    await fs.rename(workspaceTemp,workspace);workspaceInstalled=true;
    return {dataDir:data,workspaceDir:workspace};
  }catch(error){
    await fs.rm(dataTemp,{recursive:true,force:true});await fs.rm(workspaceTemp,{recursive:true,force:true});
    if(dataInstalled&&!workspaceInstalled)await fs.rm(data,{recursive:true,force:true});
    throw error;
  }
}

export async function recoverInterruptedPortableRestore({currentDataDir}){
  await fs.mkdir(currentDataDir,{recursive:true});const currentData=await fs.realpath(currentDataDir),journalPath=path.join(currentData,RESTORE_JOURNAL);
  const journalInfo=await fs.lstat(journalPath).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
  if(!journalInfo)return {recovered:false};
  if(journalInfo.isSymbolicLink()||!journalInfo.isFile())throw new Error('Portable restore journal is not a regular file');
  const journal=JSON.parse(await fs.readFile(journalPath,'utf8'));
  const allowed=journal.version===1?['bedrock.sqlite','trash','workspace-location.json']:journal.version===2?['bedrock.sqlite','bedrock.sqlite-wal','bedrock.sqlite-shm','trash','workspace-location.json']:null;
  const safeInternal=async(value,prefix)=>typeof value==='string'&&path.isAbsolute(value)&&path.basename(value).startsWith(prefix)&&await fs.realpath(path.dirname(value))===currentData;
  const workspaceCanonical=typeof journal.workspaceDir==='string'&&path.isAbsolute(journal.workspaceDir)?await canonicalFuturePath(journal.workspaceDir):null;
  if(!allowed||typeof journal.transactionId!=='string'||!await safeInternal(journal.rollback,'.bedrock-restore-rollback-')||!await safeInternal(journal.candidateData,'.bedrock-restore-stage-')||journal.rollback===journal.candidateData||!Array.isArray(journal.names)||journal.names.length!==allowed.length||allowed.some(name=>!journal.names.includes(name))||!journal.hadCurrent||typeof journal.hadCurrent!=='object'||allowed.some(name=>typeof journal.hadCurrent[name]!=='boolean')||!workspaceCanonical||overlaps(workspaceCanonical,currentData)||!path.basename(workspaceCanonical).startsWith('Bedrock Restored Workspace ')||typeof journal.committed!=='boolean')throw new Error('Portable restore journal is invalid; app data was left untouched');
  for(const value of [journal.rollback,journal.candidateData]){const stat=await fs.lstat(value).catch(error=>{if(error.code==='ENOENT')return null;throw error;});if(stat?.isSymbolicLink()||stat&&!stat.isDirectory())throw new Error('Portable restore staging path is unsafe; app data was left untouched');}
  if(!journal.committed){
    for(const name of [...allowed].reverse()){
      const current=path.join(currentData,name),old=path.join(journal.rollback,name),hadCurrent=journal.hadCurrent[name]===true;
      const oldInfo=await fs.lstat(old).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
      const currentInfo=await fs.lstat(current).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
      if(hadCurrent&&oldInfo){if(oldInfo.isSymbolicLink())throw new Error(`Previous app data is unsafe: ${name}`);await fs.rm(current,{recursive:true,force:true});await fs.rename(old,current);}
      else if(hadCurrent&&!currentInfo)throw new Error(`Previous app data could not be recovered: ${name}`);
      else if(!hadCurrent)await fs.rm(current,{recursive:true,force:true});
    }
    const workspaceMarker=path.join(workspaceCanonical,'.bedrock-restore-transaction'),markerInfo=await fs.lstat(workspaceMarker).catch(error=>error.code==='ENOENT'?null:Promise.reject(error));
    if(markerInfo?.isSymbolicLink()||markerInfo&&!markerInfo.isFile())throw new Error('Restored workspace marker is unsafe; workspace was left untouched');
    const marker=markerInfo?await fs.readFile(workspaceMarker,'utf8'):null;
    if(marker===journal.transactionId)await fs.rm(workspaceCanonical,{recursive:true,force:true});
    else if(marker!==null)throw new Error('Restored workspace marker is invalid; workspace was left untouched');
  }
  else await fs.rm(path.join(workspaceCanonical,'.bedrock-restore-transaction'),{force:true});
  await fs.rm(journal.candidateData,{recursive:true,force:true});await fs.rm(journal.rollback,{recursive:true,force:true});await fs.rm(journalPath,{force:true});
  return {recovered:true,committed:journal.committed===true};
}

export async function restorePortableBackupIntoCurrentData({backupDir,currentDataDir,currentWorkspaceDir,workspaceDir}){
  const currentData=await fs.realpath(currentDataDir),workspace=await canonicalFuturePath(workspaceDir),transactionId=randomUUID(),candidateData=path.join(currentData,'.bedrock-restore-stage-'+transactionId),rollback=path.join(currentData,'.bedrock-restore-rollback-'+transactionId),journalPath=path.join(currentData,RESTORE_JOURNAL),names=['bedrock.sqlite','bedrock.sqlite-wal','bedrock.sqlite-shm','trash','workspace-location.json'];
  if(currentWorkspaceDir&&overlaps(await canonicalFuturePath(currentWorkspaceDir),workspace))throw new Error('Restored workspace must be separate from the current workspace');
  if(await fs.lstat(journalPath).then(()=>true,error=>error.code==='ENOENT'?false:Promise.reject(error)))throw new Error('A previous restore needs recovery before another restore can start');
  const hadCurrent={};for(const name of names){const info=await fs.lstat(path.join(currentData,name)).catch(error=>error.code==='ENOENT'?null:Promise.reject(error));if(info?.isSymbolicLink())throw new Error(`Current app data contains an unsafe symbolic link: ${name}`);hadCurrent[name]=!!info;}
  let journal={version:2,transactionId,rollback,candidateData,workspaceDir:workspace,names,hadCurrent,movedNames:[],committed:false};
  await fs.mkdir(rollback,{recursive:false});await writeRestoreJournal(journalPath,journal);
  try{await restorePortableBackup({backupDir,dataDir:candidateData,workspaceDir:workspace});await fs.writeFile(path.join(workspace,'.bedrock-restore-transaction'),transactionId,{flag:'wx',mode:0o600});}
  catch(error){await recoverInterruptedPortableRestore({currentDataDir:currentData});throw error;}
  let db;
  try{
    db=new DatabaseSync(path.join(candidateData,'bedrock.sqlite'));
    if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw new Error('Backup database failed its integrity check');
    if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='records'").get())throw new Error('Backup database is missing the Bedrock records table');
    db.prepare("DELETE FROM records WHERE kind='dify' AND id='conversation:chat'").run();
    for(const row of db.prepare("SELECT id,value FROM records WHERE kind='backgroundJob'").all()){
      const job=JSON.parse(row.value);
      if(['queued','running','cancelling'].includes(job.status))db.prepare("UPDATE records SET value=? WHERE kind='backgroundJob' AND id=?").run(JSON.stringify({...job,status:'cancelled',stage:'Cancelled during restore; review before retry',completed:new Date().toISOString(),updated:new Date().toISOString()}),row.id);
    }
  }catch(error){
    db?.close();db=null;await recoverInterruptedPortableRestore({currentDataDir:currentData});throw error;
  }finally{db?.close();}
  const backedUp=[],installed=[];
  try{
    for(const name of names){
      const current=path.join(currentData,name),staged=path.join(candidateData,name),old=path.join(rollback,name);
      const currentInfo=await fs.lstat(current).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
      if(currentInfo){if(currentInfo.isSymbolicLink())throw new Error(`Current app data contains an unsafe symbolic link: ${name}`);await fs.rename(current,old);backedUp.push(name);journal.movedNames.push(name);await writeRestoreJournal(journalPath,journal);}
      const stagedInfo=await fs.lstat(staged).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
      if(stagedInfo){if(stagedInfo.isSymbolicLink())throw new Error(`Backup contains an unsafe symbolic link: ${name}`);await fs.rename(staged,path.join(currentData,name));installed.push(name);}
    }
  }catch(error){
    try{await recoverInterruptedPortableRestore({currentDataDir:currentData});}catch(rollbackFailure){throw new AggregateError([error,rollbackFailure],`Restore failed and recovery data remains in ${rollback}`);}
    throw error;
  }
  journal.committed=true;await writeRestoreJournal(journalPath,journal);await recoverInterruptedPortableRestore({currentDataDir:currentData});
  return {workspaceDir:await fs.realpath(workspace),dataDir:currentData};
}
