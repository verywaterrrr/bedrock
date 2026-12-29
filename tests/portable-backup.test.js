import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempPortable} from './temp-dir.js';
import * as portableBackup from '../src/portable-backup.js';
const {createPortableBackup,restorePortableBackup}=portableBackup;

test('portable backup restores workspace, database records and recoverable trash into empty targets',async()=>{
  const temp=await mkdtempPortable('bedrock-portable-backup-');
  const data=path.join(temp,'data'),workspace=path.join(temp,'workspace'),backup=path.join(data,'backups','snapshot');
  await fs.mkdir(workspace,{recursive:true});await fs.mkdir(path.join(data,'trash','trash-entry'),{recursive:true});
  await fs.writeFile(path.join(workspace,'study.md'),'local notes');
  await fs.writeFile(path.join(data,'trash','trash-entry','content'),'deleted notes');
  await fs.writeFile(path.join(data,'canvas-credentials.json'),'secret must not be backed up');
  const db=new DatabaseSync(path.join(data,'bedrock.sqlite'));db.exec('CREATE TABLE records(kind TEXT,value TEXT); INSERT INTO records VALUES (\'setting\',\'kept\')');db.close();

  const created=await createPortableBackup({dataDir:data,workspaceDir:workspace,backupDir:backup});
  assert.deepEqual(created.manifest.includes,['bedrock.sqlite','workspace/','trash/']);
  if(process.platform!=='win32'){for(const [target,mode] of [[backup,0o700],[path.join(backup,'bedrock.sqlite'),0o600],[path.join(backup,'workspace'),0o700],[path.join(backup,'workspace','study.md'),0o600]])assert.equal((await fs.stat(target)).mode&0o777,mode,target);}
  assert.equal(await fs.readFile(path.join(backup,'workspace','study.md'),'utf8'),'local notes');
  assert.equal(await fs.readFile(path.join(backup,'trash','trash-entry','content'),'utf8'),'deleted notes');
  await assert.rejects(fs.access(path.join(backup,'canvas-credentials.json')));

  const restoredData=path.join(temp,'restored-data'),restoredWorkspace=path.join(temp,'Bedrock Restored Workspace portable-test');
  const restored=await restorePortableBackup({backupDir:backup,dataDir:restoredData,workspaceDir:restoredWorkspace});
  assert.equal(await fs.readFile(path.join(restoredWorkspace,'study.md'),'utf8'),'local notes');
  assert.equal(await fs.readFile(path.join(restoredData,'trash','trash-entry','content'),'utf8'),'deleted notes');
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(restoredData,'workspace-location.json'),'utf8')),{root:restored.workspaceDir});
  const restoredDb=new DatabaseSync(path.join(restoredData,'bedrock.sqlite'));
  assert.equal(restoredDb.prepare('SELECT value FROM records WHERE kind=?').get('setting').value,'kept');
  restoredDb.close();
  await assert.rejects(fs.access(path.join(restoredData,'canvas-credentials.json')));
});

test('portable backup and restore refuse overlapping or nonempty destinations',async()=>{
  const temp=await mkdtempPortable('bedrock-portable-backup-guard-');
  const data=path.join(temp,'data'),workspace=path.join(temp,'workspace'),backup=path.join(temp,'backup');
  await fs.mkdir(data);await fs.mkdir(workspace);const db=new DatabaseSync(path.join(data,'bedrock.sqlite'));db.exec('CREATE TABLE records(value TEXT)');db.close();
  await assert.rejects(createPortableBackup({dataDir:data,workspaceDir:workspace,backupDir:path.join(workspace,'backup')}),/outside the workspace/);
  await createPortableBackup({dataDir:data,workspaceDir:workspace,backupDir:backup});
  const target=path.join(temp,'occupied');await fs.mkdir(target);await fs.writeFile(path.join(target,'keep.txt'),'unchanged');
  await assert.rejects(restorePortableBackup({backupDir:backup,dataDir:target,workspaceDir:path.join(temp,'restored-workspace')}),/must not already exist/);
  assert.equal(await fs.readFile(path.join(target,'keep.txt'),'utf8'),'unchanged');
});

test('portable restore replaces workspace data while preserving device credentials and clearing remote conversation identity',async()=>{
  const restoreIntoCurrentData=portableBackup.restorePortableBackupIntoCurrentData;
  assert.equal(typeof restoreIntoCurrentData,'function');
  const temp=await mkdtempPortable('bedrock-portable-restore-current-');
  const sourceData=path.join(temp,'source-data'),sourceWorkspace=path.join(temp,'source-workspace'),backup=path.join(temp,'backup'),currentData=path.join(temp,'current-data'),currentWorkspace=path.join(temp,'current-workspace'),restoredWorkspace=path.join(temp,'restored-workspace-parent','Bedrock Restored Workspace portable-test');
  await fs.mkdir(sourceData);await fs.mkdir(sourceWorkspace);await fs.mkdir(currentData);await fs.mkdir(currentWorkspace);await fs.mkdir(path.dirname(restoredWorkspace),{recursive:true});
  await fs.writeFile(path.join(sourceWorkspace,'new.md'),'restored file');await fs.writeFile(path.join(currentWorkspace,'old.md'),'old file stays');
  for(const [data,records] of [[sourceData,[['setting','theme',{value:'backup'}],['dify','conversation:chat',{id:'account-owned-conversation'}],['message','chat-one',{text:'restored local history'}],['backgroundJob','pending-job',{status:'queued',kind:'mail'}]]],[currentData,[['setting','theme',{value:'current'}]]]]){
    const db=new DatabaseSync(path.join(data,'bedrock.sqlite'));db.exec('CREATE TABLE records(kind TEXT,id TEXT,value TEXT,PRIMARY KEY(kind,id));');for(const [kind,id,value] of records)db.prepare('INSERT INTO records VALUES(?,?,?)').run(kind,id,JSON.stringify(value));db.close();
  }
  await fs.writeFile(path.join(currentData,'gateway-session.bin'),'device credential');await fs.writeFile(path.join(currentData,'canvas-credentials.json'),'provider credential');
  await fs.writeFile(path.join(currentData,'bedrock.sqlite-wal'),'stale current WAL');await fs.writeFile(path.join(currentData,'bedrock.sqlite-shm'),'stale current SHM');
  await createPortableBackup({dataDir:sourceData,workspaceDir:sourceWorkspace,backupDir:backup});
  const restored=await restoreIntoCurrentData({backupDir:backup,currentDataDir:currentData,currentWorkspaceDir:currentWorkspace,workspaceDir:restoredWorkspace});
  const canonicalWorkspace=await fs.realpath(restoredWorkspace);assert.equal(restored.workspaceDir,canonicalWorkspace);assert.equal(await fs.readFile(path.join(restoredWorkspace,'new.md'),'utf8'),'restored file');assert.equal(await fs.readFile(path.join(currentWorkspace,'old.md'),'utf8'),'old file stays');
  assert.equal(await fs.readFile(path.join(currentData,'gateway-session.bin'),'utf8'),'device credential');assert.equal(await fs.readFile(path.join(currentData,'canvas-credentials.json'),'utf8'),'provider credential');
  await assert.rejects(fs.access(path.join(currentData,'bedrock.sqlite-wal')));await assert.rejects(fs.access(path.join(currentData,'bedrock.sqlite-shm')));
  const db=new DatabaseSync(path.join(currentData,'bedrock.sqlite'));assert.equal(JSON.parse(db.prepare("SELECT value FROM records WHERE kind='setting' AND id='theme'").get().value).value,'backup');assert.equal(db.prepare("SELECT value FROM records WHERE kind='dify' AND id='conversation:chat'").get(),undefined);assert.equal(JSON.parse(db.prepare("SELECT value FROM records WHERE kind='message' AND id='chat-one'").get().value).text,'restored local history');assert.equal(JSON.parse(db.prepare("SELECT value FROM records WHERE kind='backgroundJob' AND id='pending-job'").get().value).status,'cancelled');db.close();
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(currentData,'workspace-location.json'),'utf8')),{root:canonicalWorkspace});
  await assert.rejects(fs.access(path.join(canonicalWorkspace,'.bedrock-restore-transaction')));assert.equal((await fs.readdir(currentData)).some(name=>name.startsWith('.bedrock-restore-')),false);
});

test('portable restore rolls back staged database changes when current app data contains a symlink',async()=>{
  const restoreIntoCurrentData=portableBackup.restorePortableBackupIntoCurrentData,temp=await mkdtempPortable('bedrock-portable-restore-rollback-');
  const sourceData=path.join(temp,'source-data'),sourceWorkspace=path.join(temp,'source-workspace'),backup=path.join(temp,'backup'),currentData=path.join(temp,'current-data'),currentWorkspace=path.join(temp,'current-workspace'),restoredWorkspace=path.join(temp,'Bedrock Restored Workspace symlink-test'),trashTarget=path.join(temp,'outside-trash');
  for(const dir of [sourceData,sourceWorkspace,currentData,currentWorkspace,trashTarget])await fs.mkdir(dir,{recursive:true});
  const sourceDb=new DatabaseSync(path.join(sourceData,'bedrock.sqlite'));sourceDb.exec('CREATE TABLE records(kind TEXT,id TEXT,value TEXT,PRIMARY KEY(kind,id));');sourceDb.close();
  const currentDb=new DatabaseSync(path.join(currentData,'bedrock.sqlite'));currentDb.exec('CREATE TABLE records(kind TEXT,id TEXT,value TEXT,PRIMARY KEY(kind,id));');currentDb.prepare('INSERT INTO records VALUES(?,?,?)').run('setting','theme',JSON.stringify('current'));currentDb.close();
  await fs.writeFile(path.join(trashTarget,'keep.txt'),'outside data');await fs.symlink(trashTarget,path.join(currentData,'trash'),process.platform==='win32'?'junction':undefined);
  await createPortableBackup({dataDir:sourceData,workspaceDir:sourceWorkspace,backupDir:backup});
  await assert.rejects(restoreIntoCurrentData({backupDir:backup,currentDataDir:currentData,workspaceDir:restoredWorkspace}),/unsafe symbolic link/i);
  const after=new DatabaseSync(path.join(currentData,'bedrock.sqlite'));assert.equal(JSON.parse(after.prepare("SELECT value FROM records WHERE id='theme'").get().value),'current');after.close();
  assert.equal(await fs.readFile(path.join(currentData,'trash','keep.txt'),'utf8'),'outside data');await assert.rejects(fs.access(restoredWorkspace));
});

test('portable restore rejects a corrupt database before changing the current app data',async()=>{
  const restoreIntoCurrentData=portableBackup.restorePortableBackupIntoCurrentData,temp=await mkdtempPortable('bedrock-portable-restore-corrupt-');
  const sourceData=path.join(temp,'source-data'),sourceWorkspace=path.join(temp,'source-workspace'),backup=path.join(temp,'backup'),currentData=path.join(temp,'current-data'),currentWorkspace=path.join(temp,'current-workspace'),restoredWorkspace=path.join(temp,'Bedrock Restored Workspace corrupt-test');
  for(const dir of [sourceData,sourceWorkspace,currentData,currentWorkspace])await fs.mkdir(dir,{recursive:true});
  const sourceDb=new DatabaseSync(path.join(sourceData,'bedrock.sqlite'));sourceDb.exec('CREATE TABLE records(kind TEXT,id TEXT,value TEXT,PRIMARY KEY(kind,id));');sourceDb.close();
  const currentDb=new DatabaseSync(path.join(currentData,'bedrock.sqlite'));currentDb.exec('CREATE TABLE records(kind TEXT,id TEXT,value TEXT,PRIMARY KEY(kind,id));');currentDb.prepare('INSERT INTO records VALUES(?,?,?)').run('setting','theme',JSON.stringify('current'));currentDb.close();
  await createPortableBackup({dataDir:sourceData,workspaceDir:sourceWorkspace,backupDir:backup});await fs.writeFile(path.join(backup,'bedrock.sqlite'),'corrupt database');
  await assert.rejects(restoreIntoCurrentData({backupDir:backup,currentDataDir:currentData,workspaceDir:restoredWorkspace}));
  const after=new DatabaseSync(path.join(currentData,'bedrock.sqlite'));assert.equal(JSON.parse(after.prepare("SELECT value FROM records WHERE id='theme'").get().value),'current');after.close();
  await assert.rejects(fs.access(restoredWorkspace));assert.deepEqual((await fs.readdir(currentData)).sort(),['bedrock.sqlite']);
});

test('desktop startup recovers an interrupted portable restore from its rollback journal',async()=>{
  const recoverInterruptedRestore=portableBackup.recoverInterruptedPortableRestore;assert.equal(typeof recoverInterruptedRestore,'function');
  const temp=await mkdtempPortable('bedrock-portable-restore-recovery-'),data=path.join(temp,'data'),rollback=path.join(data,'.bedrock-restore-rollback-interrupted'),candidate=path.join(data,'.bedrock-restore-stage-interrupted'),workspace=path.join(temp,'Bedrock Restored Workspace interrupted');
  for(const dir of [data,rollback,candidate,workspace])await fs.mkdir(dir,{recursive:true});
  const dbFile=async(file,value)=>{const db=new DatabaseSync(file);db.exec('CREATE TABLE records(kind TEXT,id TEXT,value TEXT,PRIMARY KEY(kind,id));');db.prepare('INSERT INTO records VALUES(?,?,?)').run('setting','theme',JSON.stringify(value));db.close();};
  await dbFile(path.join(rollback,'bedrock.sqlite'),'before');await dbFile(path.join(data,'bedrock.sqlite'),'partial');await fs.mkdir(path.join(rollback,'trash'));await fs.writeFile(path.join(rollback,'trash','old.txt'),'old trash');await fs.mkdir(path.join(data,'trash'));await fs.writeFile(path.join(data,'trash','new.txt'),'partial trash');
  await fs.writeFile(path.join(rollback,'workspace-location.json'),JSON.stringify({root:'/before'}));await fs.writeFile(path.join(data,'workspace-location.json'),JSON.stringify({root:workspace}));await fs.writeFile(path.join(candidate,'leftover'),'partial');await fs.writeFile(path.join(workspace,'restore.md'),'partial workspace');
  const transactionId='restore-test-transaction';await fs.writeFile(path.join(workspace,'.bedrock-restore-transaction'),transactionId);
  await fs.writeFile(path.join(data,'.bedrock-restore-transaction.json'),JSON.stringify({version:1,transactionId,rollback,candidateData:candidate,workspaceDir:workspace,names:['bedrock.sqlite','trash','workspace-location.json'],hadCurrent:{'bedrock.sqlite':true,trash:true,'workspace-location.json':true},movedNames:['bedrock.sqlite','trash','workspace-location.json'],committed:false}));
  assert.deepEqual(await recoverInterruptedRestore({currentDataDir:data}),{recovered:true,committed:false});
  const db=new DatabaseSync(path.join(data,'bedrock.sqlite'));assert.equal(JSON.parse(db.prepare("SELECT value FROM records WHERE id='theme'").get().value),'before');db.close();
  assert.equal(await fs.readFile(path.join(data,'trash','old.txt'),'utf8'),'old trash');assert.deepEqual(JSON.parse(await fs.readFile(path.join(data,'workspace-location.json'),'utf8')),{root:'/before'});
  for(const pathToCheck of [rollback,candidate,workspace,path.join(data,'.bedrock-restore-transaction.json')])await assert.rejects(fs.access(pathToCheck));
});

test('version two restore recovery rolls back database sidecars with the database',async()=>{
  const temp=await mkdtempPortable('bedrock-portable-restore-wal-recovery-'),data=path.join(temp,'data'),rollback=path.join(data,'.bedrock-restore-rollback-wal'),candidate=path.join(data,'.bedrock-restore-stage-wal'),workspace=path.join(temp,'Bedrock Restored Workspace wal'),transactionId='wal-restore-test';
  for(const dir of [data,rollback,candidate,workspace])await fs.mkdir(dir,{recursive:true});
  for(const name of ['bedrock.sqlite','bedrock.sqlite-wal','bedrock.sqlite-shm','workspace-location.json']){await fs.writeFile(path.join(rollback,name),`original ${name}`);await fs.writeFile(path.join(data,name),`partial ${name}`);}
  await fs.writeFile(path.join(workspace,'.bedrock-restore-transaction'),transactionId);
  const names=['bedrock.sqlite','bedrock.sqlite-wal','bedrock.sqlite-shm','trash','workspace-location.json'],hadCurrent={'bedrock.sqlite':true,'bedrock.sqlite-wal':true,'bedrock.sqlite-shm':true,trash:false,'workspace-location.json':true};
  await fs.writeFile(path.join(data,'.bedrock-restore-transaction.json'),JSON.stringify({version:2,transactionId,rollback,candidateData:candidate,workspaceDir:workspace,names,hadCurrent,movedNames:[...names],committed:false}));
  assert.deepEqual(await portableBackup.recoverInterruptedPortableRestore({currentDataDir:data}),{recovered:true,committed:false});
  for(const name of ['bedrock.sqlite','bedrock.sqlite-wal','bedrock.sqlite-shm','workspace-location.json'])assert.equal(await fs.readFile(path.join(data,name),'utf8'),`original ${name}`);
  for(const pathToCheck of [rollback,candidate,workspace,path.join(data,'.bedrock-restore-transaction.json')])await assert.rejects(fs.access(pathToCheck));
});

test('desktop startup keeps a committed restore and removes only its transaction marker',async()=>{
  const temp=await mkdtempPortable('bedrock-portable-restore-committed-'),data=path.join(temp,'data'),rollback=path.join(data,'.bedrock-restore-rollback-committed'),candidate=path.join(data,'.bedrock-restore-stage-committed'),workspace=path.join(temp,'Bedrock Restored Workspace committed'),transactionId='committed-restore-test';
  for(const dir of [data,rollback,candidate,workspace])await fs.mkdir(dir,{recursive:true});
  const db=new DatabaseSync(path.join(data,'bedrock.sqlite'));db.exec('CREATE TABLE records(kind TEXT,id TEXT,value TEXT,PRIMARY KEY(kind,id));');db.prepare('INSERT INTO records VALUES(?,?,?)').run('setting','theme',JSON.stringify('restored'));db.close();
  await fs.writeFile(path.join(workspace,'study.md'),'kept');await fs.writeFile(path.join(workspace,'.bedrock-restore-transaction'),transactionId);
  await fs.writeFile(path.join(data,'.bedrock-restore-transaction.json'),JSON.stringify({version:1,transactionId,rollback,candidateData:candidate,workspaceDir:workspace,names:['bedrock.sqlite','trash','workspace-location.json'],hadCurrent:{'bedrock.sqlite':true,trash:false,'workspace-location.json':true},movedNames:['bedrock.sqlite','workspace-location.json'],committed:true}));
  assert.deepEqual(await portableBackup.recoverInterruptedPortableRestore({currentDataDir:data}),{recovered:true,committed:true});
  const restoredDb=new DatabaseSync(path.join(data,'bedrock.sqlite'));assert.equal(JSON.parse(restoredDb.prepare("SELECT value FROM records WHERE id='theme'").get().value),'restored');restoredDb.close();
  assert.equal(await fs.readFile(path.join(workspace,'study.md'),'utf8'),'kept');await assert.rejects(fs.access(path.join(workspace,'.bedrock-restore-transaction')));
  for(const pathToCheck of [rollback,candidate,path.join(data,'.bedrock-restore-transaction.json')])await assert.rejects(fs.access(pathToCheck));
});
