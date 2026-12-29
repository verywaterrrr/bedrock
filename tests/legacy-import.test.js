import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempPortable} from './temp-dir.js';
import {createLegacyMigrationPackage,importLegacyBedrock} from '../src/legacy-import.js';

function createDatabase(file,records=[]){
  const db=new DatabaseSync(file);
  db.exec(`CREATE TABLE files(path TEXT PRIMARY KEY,name TEXT,ext TEXT,course TEXT,size INTEGER,mtime REAL,added TEXT,revision TEXT,content TEXT DEFAULT '',extraction TEXT DEFAULT 'pending',details TEXT DEFAULT '{}',properties TEXT DEFAULT '{}');CREATE VIRTUAL TABLE filetext USING fts5(path UNINDEXED,content);CREATE TABLE records(kind TEXT,id TEXT,value TEXT,PRIMARY KEY(kind,id));`);
  const insert=db.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?)');
  for(const [kind,id,value] of records)insert.run(kind,id,JSON.stringify(value));
  db.close();
}

async function legacyFixture(prefix){
  const root=await mkdtempPortable(prefix),data=path.join(root,'legacy-data'),workspace=path.join(root,'legacy-workspace');
  await fs.mkdir(data);await fs.mkdir(path.join(workspace,'STUDIES','Example'),{recursive:true});
  await fs.writeFile(path.join(workspace,'STUDIES','Example','notes.md'),'private study notes');
  await fs.mkdir(path.join(data,'trash','old-entry'),{recursive:true});await fs.writeFile(path.join(data,'trash','old-entry','content'),'recoverable note');
  await fs.writeFile(path.join(data,'canvas-credentials.json'),'private token');
  createDatabase(path.join(data,'bedrock.sqlite'),[
    ['settings','canvas',{base:'https://canvas.example.edu',timezone:'America/Los_Angeles',enabled:true,token:'must-not-import',courses:[{id:7,name:'Example',folder:'STUDIES/Example'}]}],
    ['settings','general',{timezone:'America/Los_Angeles',onboardingVersion:99,theme:'dark'}],
    ['settings','mail',{accounts:['gmail'],enabled:true}],
    ['settings','googleCalendar',{enabled:true,token:'must-not-import'}],
    ['settings','aiConsent',{accepted:true,version:99}],
    ['event','event-1',{id:'event-1',title:'Study session',start:'2026-11-20T10:00'}],
    ['recording','recording-1',{id:'recording-1',folder:'STUDIES/Example/recordings/audio'}],
    ['message','codex-chat',{text:'Old AI conversation'}],
    ['codex','session',{token:'old token'}],
    ['dify','conversation:chat',{id:'remote conversation'}],
    ['backgroundJob','queued-job',{status:'queued'}],
    ['mailCursor','cursor',{cursor:'private sync state'}],
  ]);
  return {root,data,workspace};
}

test('legacy package imports study files and selected records while excluding AI history and credentials',async()=>{
  const fixture=await legacyFixture('bedrock-legacy-package-'),packageDir=path.join(await mkdtempPortable('bedrock-legacy-output-'),'migration');
  const sourceDatabase=await fs.readFile(path.join(fixture.data,'bedrock.sqlite'));
  const prepared=await createLegacyMigrationPackage({legacyDataDir:fixture.data,legacyWorkspaceDir:fixture.workspace,packageDir});
  assert.deepEqual(prepared.report.imported,{event:1,recording:1,settings:4});
  assert.deepEqual(prepared.report.excluded,{backgroundJob:1,codex:1,dify:1,mailCursor:1,message:1,settings:1});
  assert.equal(await fs.readFile(path.join(packageDir,'workspace','STUDIES','Example','notes.md'),'utf8'),'private study notes');
  assert.equal(await fs.readFile(path.join(packageDir,'trash','old-entry','content'),'utf8'),'recoverable note');
  await assert.rejects(fs.access(path.join(packageDir,'canvas-credentials.json')));
  const manifest=JSON.parse(await fs.readFile(path.join(packageDir,'manifest.json'),'utf8'));
  assert.equal(manifest.source,'legacy-bedrock');
  assert.ok(manifest.excludes.includes('AI chat and Dify conversations'));
  const db=new DatabaseSync(path.join(packageDir,'bedrock.sqlite'));
  const imported=Object.fromEntries(db.prepare('SELECT kind,id,value FROM records').all().map(row=>[`${row.kind}:${row.id}`,JSON.parse(row.value)]));
  assert.deepEqual(imported['settings:canvas'],{base:'https://canvas.example.edu',courses:[{id:7,name:'Example',folder:'STUDIES/Example'}],timezone:'America/Los_Angeles',enabled:false});
  assert.deepEqual(imported['settings:general'],{timezone:'America/Los_Angeles'});
  assert.deepEqual(imported['settings:mail'],{accounts:[],enabled:false});
  assert.deepEqual(imported['settings:googleCalendar'],{enabled:false});
  assert.equal(imported['settings:aiConsent'],undefined);
  assert.equal(imported['message:codex-chat'],undefined);
  assert.equal(db.prepare('SELECT count(*) AS count FROM files').get().count,0);
  db.close();
  assert.deepEqual(await fs.readFile(path.join(fixture.data,'bedrock.sqlite')),sourceDatabase);
  assert.equal(await fs.readFile(path.join(fixture.data,'canvas-credentials.json'),'utf8'),'private token');
});

test('legacy import restores into a separate workspace and keeps current workspace and device credentials',async()=>{
  const fixture=await legacyFixture('bedrock-legacy-restore-'),currentData=path.join(fixture.root,'current-data'),currentWorkspace=path.join(fixture.root,'current-workspace'),workspaceParent=path.join(fixture.root,'restored-parent'),workspaceDir=path.join(workspaceParent,'Bedrock Restored Workspace migration-test');
  await fs.mkdir(currentData);await fs.mkdir(currentWorkspace);await fs.mkdir(workspaceParent);
  await fs.writeFile(path.join(currentData,'gateway-session.bin'),'current device session');
  createDatabase(path.join(currentData,'bedrock.sqlite'),[['settings','googleCalendar',{enabled:false}]]);
  const result=await importLegacyBedrock({legacyDataDir:fixture.data,legacyWorkspaceDir:fixture.workspace,currentDataDir:currentData,currentWorkspaceDir:currentWorkspace,workspaceDir});
  assert.equal(result.workspaceDir,await fs.realpath(workspaceDir));
  assert.deepEqual(result.report.imported,{event:1,recording:1,settings:4});
  assert.equal(await fs.readFile(path.join(workspaceDir,'STUDIES','Example','notes.md'),'utf8'),'private study notes');
  assert.deepEqual(await fs.readdir(currentWorkspace),[]);
  assert.equal(await fs.readFile(path.join(currentData,'gateway-session.bin'),'utf8'),'current device session');
  const db=new DatabaseSync(path.join(currentData,'bedrock.sqlite'));
  assert.equal(db.prepare("SELECT 1 FROM records WHERE kind='dify'").get(),undefined);
  assert.equal(db.prepare("SELECT 1 FROM records WHERE kind='settings' AND id='aiConsent'").get(),undefined);
  assert.equal(db.prepare("SELECT 1 FROM records WHERE kind='event' AND id='event-1'").get()?.['1'],1);
  db.close();
  assert.equal(await fs.readFile(path.join(fixture.data,'canvas-credentials.json'),'utf8'),'private token');
});

test('legacy import rejects an unsupported database without changing its source',async()=>{
  const fixture=await legacyFixture('bedrock-legacy-version-'),packageDir=path.join(fixture.root,'migration');
  const db=new DatabaseSync(path.join(fixture.data,'bedrock.sqlite'));db.exec('PRAGMA user_version=2');db.close();
  const before=await fs.readFile(path.join(fixture.data,'bedrock.sqlite'));
  await assert.rejects(createLegacyMigrationPackage({legacyDataDir:fixture.data,legacyWorkspaceDir:fixture.workspace,packageDir}),/newer than this build supports/);
  assert.deepEqual(await fs.readFile(path.join(fixture.data,'bedrock.sqlite')),before);
  await assert.rejects(fs.access(packageDir));
});

test('legacy import refuses to replace data once the new workspace is in use',async()=>{
  const fixture=await legacyFixture('bedrock-legacy-nonempty-target-'),currentData=path.join(fixture.root,'current-data'),currentWorkspace=path.join(fixture.root,'current-workspace'),workspaceDir=path.join(fixture.root,'restored-parent','Bedrock Restored Workspace blocked');
  await fs.mkdir(currentData);await fs.mkdir(currentWorkspace);await fs.mkdir(path.dirname(workspaceDir),{recursive:true});
  createDatabase(path.join(currentData,'bedrock.sqlite'),[['settings','googleCalendar',{enabled:false}],['event','local-event',{title:'Keep me'}]]);
  await fs.writeFile(path.join(currentWorkspace,'current.md'),'current file');
  await assert.rejects(importLegacyBedrock({legacyDataDir:fixture.data,legacyWorkspaceDir:fixture.workspace,currentDataDir:currentData,currentWorkspaceDir:currentWorkspace,workspaceDir}),/only before you add data/);
  assert.equal(await fs.readFile(path.join(currentWorkspace,'current.md'),'utf8'),'current file');
  const db=new DatabaseSync(path.join(currentData,'bedrock.sqlite'));assert.ok(db.prepare("SELECT 1 FROM records WHERE kind='event' AND id='local-event'").get());db.close();
});
