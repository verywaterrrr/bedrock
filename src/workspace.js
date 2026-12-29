import fs from 'node:fs/promises';import {mkdirSync,realpathSync,createReadStream} from 'node:fs';import path from 'node:path';import {createHash,randomUUID} from 'node:crypto';import {DatabaseSync} from 'node:sqlite';import {EventEmitter} from 'node:events';import {documentTask} from './documents.js';
import {isPathInside} from './path-containment.js';
import {deviceTimeZone,localDateTimeKey,localDateTimeToInstant} from './zoned-time.js';
export const fingerprint=b=>createHash('sha256').update(b).digest('hex');
export async function fingerprintFile(file){const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);return hash.digest('hex');}
const hidden=name=>name.startsWith('.')||name.startsWith('~$')||(process.platform==='win32'&&['$recycle.bin','system volume information','config.msi'].includes(name.toLowerCase()));
const inaccessible=error=>['EACCES','EPERM','EBUSY'].includes(error.code);
const missing=error=>['ENOENT','ENOTDIR'].includes(error.code);
const safeName=n=>{if(!n||n==='.'||n==='..'||/[\x00-\x1f/\\]/.test(n))throw new Error('Invalid filename');return n;};
const WORKSPACE_SCHEMA_VERSION=1;
const INITIAL_SCHEMA=`CREATE TABLE IF NOT EXISTS files(path TEXT PRIMARY KEY,name TEXT,ext TEXT,course TEXT,size INTEGER,mtime REAL,added TEXT,revision TEXT,content TEXT DEFAULT '',extraction TEXT DEFAULT 'pending',details TEXT DEFAULT '{}',properties TEXT DEFAULT '{}'); CREATE TABLE IF NOT EXISTS records(kind TEXT,id TEXT,value TEXT,PRIMARY KEY(kind,id)); CREATE VIRTUAL TABLE IF NOT EXISTS filetext USING fts5(path UNINDEXED,content);`;
function migrateWorkspaceDatabase(db){
 db.exec('PRAGMA journal_mode=WAL;');
 const current=db.prepare('PRAGMA user_version').get().user_version;
 if(current>WORKSPACE_SCHEMA_VERSION)throw new Error(`Workspace database schema ${current} is newer than this Bedrock build supports (${WORKSPACE_SCHEMA_VERSION})`);
 db.exec('BEGIN IMMEDIATE;');
 try{
  if(current<1)db.exec(INITIAL_SCHEMA);
  db.exec(`PRAGMA user_version=${WORKSPACE_SCHEMA_VERSION}; COMMIT;`);
 }catch(error){db.exec('ROLLBACK;');throw error;}
}
export class Workspace extends EventEmitter{
 constructor({root,data,beforeWriteCommit=async()=>{}}){super();this.root=realpathSync(root);this.data=data;this.beforeWriteCommit=beforeWriteCommit;this.pathLocks=new Map();mkdirSync(data,{recursive:true});this.db=new DatabaseSync(path.join(data,'bedrock.sqlite'));try{migrateWorkspaceDatabase(this.db);}catch(error){this.db.close();throw error;}this.scanning=null;this.progress={running:false,current:0,total:0};}
 async withPathLock(target,operation){let canonical=target;try{canonical=await fs.realpath(target);}catch{}let key=path.relative(this.root,canonical);if(process.platform==='win32')key=key.toLowerCase();const previous=this.pathLocks.get(key)||Promise.resolve();let release;const current=new Promise(resolve=>release=resolve);this.pathLocks.set(key,current);await previous;try{return await operation();}finally{release();if(this.pathLocks.get(key)===current)this.pathLocks.delete(key);}}
 records(kind){return this.db.prepare('SELECT value FROM records WHERE kind=?').all(kind).map(x=>JSON.parse(x.value));}get(kind,id){const r=this.db.prepare('SELECT value FROM records WHERE kind=? AND id=?').get(kind,id);return r?JSON.parse(r.value):null;}put(kind,id,value){this.db.prepare('INSERT OR REPLACE INTO records VALUES(?,?,?)').run(kind,id,JSON.stringify(value));this.emit('change',{kind,id});return value;}remove(kind,id){this.db.prepare('DELETE FROM records WHERE kind=? AND id=?').run(kind,id);this.emit('change',{kind,id});}
 async assertAvailable(){
  try{if((await fs.stat(this.root)).isDirectory())return;}
  catch(error){if(!missing(error)&&!inaccessible(error))throw error;}
  throw Object.assign(Error('The workspace folder is unavailable. Restore it or choose a workspace folder.'),{status:409,code:'BEDROCK_WORKSPACE_UNAVAILABLE'});
 }
 async reindex(){
  while(this.scanning)await this.scanning.catch(()=>{});
  await this.assertAvailable();
  while(this.scanning)await this.scanning.catch(()=>{});
  this.db.prepare('UPDATE files SET mtime=0').run();
  await this.scan();
  return {skipped:this.progress.skipped||0};
 }
 async resolve(relative=''){if(typeof relative!=='string'||path.isAbsolute(relative)||relative.split(/[\\/]/).includes('..')||relative.includes('\0'))throw new Error('Path outside library');await this.assertAvailable();const target=path.resolve(this.root,relative),realRoot=await fs.realpath(this.root);let probe=target;while(true){try{const real=await fs.realpath(probe);if(!isPathInside(realRoot,real))throw new Error('Symlink outside library');break;}catch(e){if(e.code!=='ENOENT')throw e;const parent=path.dirname(probe);if(parent===probe)throw e;probe=parent;}}return target;}
 async tree(relative=''){const folder=await this.resolve(relative);const entries=await fs.readdir(folder,{withFileTypes:true});return entries.filter(e=>!hidden(e.name)&&!e.isSymbolicLink()).map(e=>({name:e.name,path:path.posix.join(relative,e.name),folder:e.isDirectory()})).sort((a,b)=>Number(b.folder)-Number(a.folder)||a.name.localeCompare(b.name));}
 async scan(){if(this.scanning){this.rescan=true;return this.scanning;}this.scanning=this.#scan().finally(()=>{this.scanning=null;this.progress.running=false;this.emit('change',{kind:'index'});if(this.rescan){this.rescan=false;queueMicrotask(()=>this.scan().catch(e=>this.emit('change',{kind:'index-error',error:e.message})));}});return this.scanning;}
 async #scan(){this.progress={running:true,current:0,total:0};const found=new Set(),pending=[],skipped=[];
 const walk=async relative=>{
  let entries;
  try{entries=await this.tree(relative);}
  catch(error){
   if(relative&&inaccessible(error)){skipped.push(relative);return;}
   if(relative&&missing(error))return;
   throw error;
  }
  for(const entry of entries){
   if(entry.folder){await walk(entry.path);continue;}
   try{
    const absolute=await this.resolve(entry.path),st=await fs.stat(absolute);
    if(!st.isFile())continue;
    found.add(entry.path);const old=this.db.prepare('SELECT * FROM files WHERE path=?').get(entry.path);const ext=path.extname(entry.name).slice(1).toLowerCase(),course=entry.path.match(/STUDIES\/([^/]+)/)?.[1]||'Personal',recoverOffice=(old?.extraction==='error'&&['docx','pptx','xlsx','odt','odp','ods'].includes(ext))||(ext==='pdf'&&old&&JSON.parse(old.details||'{}').extractor!=='pdfjs-v1')||(ext==='pptx'&&old&&JSON.parse(old.details||'{}').extractor!=='office-v2');if(!old||old.mtime!==st.mtimeMs||old.size!==st.size||recoverOffice){const rev=await fingerprintFile(absolute);this.db.prepare(`INSERT INTO files(path,name,ext,course,size,mtime,added,revision) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(path) DO UPDATE SET name=excluded.name,ext=excluded.ext,course=excluded.course,size=excluded.size,mtime=excluded.mtime,revision=excluded.revision,extraction='pending'`).run(entry.path,entry.name,ext,course,st.size,st.mtimeMs,old?.added||new Date().toISOString(),rev);pending.push({path:entry.path,absolute});}
   }catch(error){if(inaccessible(error)){skipped.push(entry.path);continue;}if(missing(error))continue;throw error;}
  }
 };await walk('');await this.assertAvailable();this.progress.skipped=skipped.length;for(const row of this.db.prepare('SELECT path FROM files').all())if(!found.has(row.path)&&!skipped.some(prefix=>row.path===prefix||row.path.startsWith(prefix+'/'))){this.db.prepare('DELETE FROM files WHERE path=?').run(row.path);this.db.prepare('DELETE FROM filetext WHERE path=?').run(row.path);}this.progress.total=pending.length;if(pending.length)await documentTask({action:'index',files:pending},({path:p,result})=>{this.db.prepare('UPDATE files SET content=?,extraction=?,details=? WHERE path=?').run(result.text||'',result.status,JSON.stringify(result),p);this.db.prepare('DELETE FROM filetext WHERE path=?').run(p);this.db.prepare('INSERT INTO filetext VALUES(?,?)').run(p,result.text||'');this.progress.current++;if(this.progress.current%10===0)this.emit('change',{kind:'progress',...this.progress});});return this.list();}
 list(){return this.db.prepare('SELECT * FROM files ORDER BY name COLLATE NOCASE').all().map(f=>({...f,properties:JSON.parse(f.properties),details:undefined,content:undefined}));}
 search({q='',course='',ext='',folder='',sort='name'}={}){let rows=this.list().filter(f=>(!course||f.course===course)&&(!ext||f.ext===ext)&&(!folder||f.path.startsWith(folder+'/')));if(q){const all=this.db.prepare('SELECT path,content,details FROM files').all();const byPath=new Map(all.map(f=>[f.path,f]));const low=q.toLowerCase();rows=rows.filter(f=>(f.path+' '+JSON.stringify(f.properties)+' '+byPath.get(f.path)?.content).toLowerCase().includes(low)).map(f=>{const text=byPath.get(f.path)?.content||'',i=text.toLowerCase().indexOf(low);const details=JSON.parse(byPath.get(f.path)?.details||'{}');return {...f,snippet:i>=0?text.slice(Math.max(0,i-60),i+140):'',sourceNumber:[...(details.slides||[]),...(details.pages||[])].find(p=>p.text.toLowerCase().includes(low))?.number};});}if(sort==='added')rows.sort((a,b)=>b.added.localeCompare(a.added));if(sort==='modified')rows.sort((a,b)=>b.mtime-a.mtime);return rows;}
 async read(relative){const p=await this.resolve(relative),ext=path.extname(p).slice(1).toLowerCase(),revision=await fingerprintFile(p),text=['md','txt','py','js','ts','css','json','csv'].includes(ext)?await fs.readFile(p,'utf8'):null;const row=this.db.prepare('SELECT details,extraction,revision FROM files WHERE path=?').get(relative),cached=row&&row.extraction!=='pending'&&row.revision===revision?JSON.parse(row.details):null,officeRecovery=(cached?.status==='error'&&['docx','pptx','xlsx','odt','odp','ods'].includes(ext))||(ext==='pdf'&&cached?.extractor!=='pdfjs-v1')||(ext==='pptx'&&cached?.extractor!=='office-v2');let details=cached&&!officeRecovery?cached:null;if(!details){try{details=await documentTask({action:'extract',path:p});}catch(error){if(!['doc','docx','ppt','pptx','xls','xlsx','odt','odp','ods'].includes(ext))throw error;details={status:'error',error:error.message};}}return {path:relative,revision,text,details,ext};}
 async create({folder='',name,type='md'}){safeName(name);const suffix={md:'.md',docx:'.docx',xlsx:'.xlsx',pptx:'.pptx',folder:''}[type];if(suffix===undefined)throw new Error('Unsupported type');if(type!=='folder'&&!name.toLowerCase().endsWith(suffix))name+=suffix;const relative=path.posix.join(folder,name),p=await this.resolve(relative);if(type==='folder'){await fs.mkdir(p);return {path:relative,folder:true};}let temp;try{await fs.writeFile(p,'',{flag:'wx'});temp=p+'.'+randomUUID()+'.tmp';if(type==='md')await fs.writeFile(temp,'# '+name.replace(/\.md$/,'')+'\n');else await documentTask({action:'create',path:temp,type,title:name.slice(0,-suffix.length)});await fs.rename(temp,p);}catch(e){if(temp){await fs.rm(temp,{force:true});await fs.rm(p,{force:true});}throw e;}await this.scan();return {path:relative};}
 async createTextFile(relative,text,{signal}={}){const segments=typeof relative==='string'?relative.split('/'):[];if(typeof relative!=='string'||!relative||relative.startsWith('/')||relative.startsWith('\\\\')||/^[A-Za-z]:/.test(relative)||relative.includes('\\')||segments.some(part=>!part||part==='.'||part==='..'||part.startsWith('.')||part.startsWith('~$')||/[<>:"|?*]/.test(part)||/[ .]$/.test(part)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(part))||!['.md','.txt'].includes(path.posix.extname(relative).toLowerCase()))throw new Error('Choose a valid Markdown or text file path');if(typeof text!=='string'||!text.trim()||text.length>12000||text.includes('\0'))throw new Error('Text file content must be between 1 and 12,000 characters');const target=await this.resolve(relative);if(signal?.aborted)throw new DOMException('Request cancelled','AbortError');await fs.writeFile(target,text,{flag:'wx',mode:0o600});await this.scan();return {path:relative};}
 async save({path:relative,text,revision,signal}){const p=await this.resolve(relative);if(!['.md','.txt','.py','.js','.css','.json','.csv'].includes(path.extname(p).toLowerCase()))throw new Error('Use native app to edit this format');const cancelled=()=>{if(signal?.aborted)throw new DOMException('Request cancelled','AbortError');},conflict=()=>{const e=new Error('File changed outside Bedrock. Save your edits as a copy.');e.status=409;return e;};await this.withPathLock(p,async()=>{cancelled();if(!revision||fingerprint(await fs.readFile(p))!==revision)throw conflict();const temp=p+'.'+randomUUID()+'.tmp';try{await fs.writeFile(temp,text);await this.beforeWriteCommit({path:p,signal});cancelled();if(fingerprint(await fs.readFile(p))!==revision)throw conflict();cancelled();await fs.rename(temp,p);}finally{await fs.rm(temp,{force:true});}});await this.scan();return this.read(relative);}
 async importFile({folder='',name,bytes}){safeName(name);const relative=path.posix.join(folder,name),p=await this.resolve(relative);await fs.writeFile(p,bytes,{flag:'wx'});await this.scan();return {path:relative};}
 async trash({path:relative,revision,signal}){
  const source=await this.resolve(relative);
  if(source===this.root)throw Error('Cannot delete the library root');
  const storage=path.resolve(this.data);if(storage===source||storage.startsWith(source+path.sep))throw Error('Cannot delete Bedrock storage');
  const result=await this.withPathLock(source,async()=>{
   const cancelled=()=>{if(signal?.aborted)throw new DOMException('Request cancelled','AbortError');},conflict=()=>{const e=new Error('File changed outside Bedrock. Read it again before moving it to trash.');e.status=409;return e;};cancelled();
   const st=await fs.lstat(source);if(st.isSymbolicLink())throw Error('Cannot trash a symlink');
   if(revision&&(!st.isFile()||fingerprint(await fs.readFile(source))!==revision))throw conflict();
   const original=path.relative(this.root,source).split(path.sep).join('/'),id=randomUUID(),directory=path.join(this.data,'trash',id);
   const metadata=this.db.prepare('SELECT path,added,properties FROM files').all().filter(f=>f.path===original||f.path.startsWith(original+'/'));
   await fs.mkdir(directory,{recursive:true});
   const record={id,path:original,folder:st.isDirectory(),deleted:new Date().toISOString(),metadata};this.put('trash',id,{...record,pending:true});
   try{await this.beforeWriteCommit({path:source,signal,operation:'trash'});cancelled();if(revision&&fingerprint(await fs.readFile(source))!==revision)throw conflict();cancelled();await fs.rename(source,path.join(directory,'content'));}catch(e){this.remove('trash',id);await fs.rm(directory,{recursive:true,force:true});throw e;}
   this.put('trash',id,record);return {id,path:original,recoverable:true};
  });
  await this.scan();return result;
 }
 async restore({id}){
  if(typeof id!=='string'||!/^[0-9a-f-]{36}$/.test(id))throw Error('Invalid trash entry');
  const record=this.get('trash',id);if(!record||record.pending)throw Error('Trash entry is not available');
  const target=await this.resolve(record.path),source=path.join(this.data,'trash',id,'content');
  const exists=await fs.lstat(target).then(()=>true,e=>{if(e.code==='ENOENT')return false;throw e;});if(exists)throw Error('A file or folder already exists at the original path');
  await fs.mkdir(path.dirname(target),{recursive:true});
  if(record.folder)await fs.rename(source,target);else{await fs.link(source,target);await fs.unlink(source);}
  await this.scan();for(const f of record.metadata||[])this.db.prepare('UPDATE files SET added=?,properties=? WHERE path=?').run(f.added,f.properties,f.path);
  this.remove('trash',id);await fs.rm(path.join(this.data,'trash',id),{recursive:true,force:true});return {id,path:record.path,restored:true};
 }
 setProperties(relative,properties){this.db.prepare('UPDATE files SET properties=? WHERE path=?').run(JSON.stringify(properties),relative);this.emit('change',{kind:'properties'});}
 backlinks(relative){const target=path.basename(relative).replace(/\.md$/,'');return this.db.prepare('SELECT path,content FROM files WHERE ext=?').all('md').filter(f=>Array.from(f.content.matchAll(/\[\[([^\]|#]+)(?:[^\]]*)\]\]/g)).some(m=>m[1]===target||m[1]===relative));}
 events(){return this.records('event').sort((a,b)=>a.start.localeCompare(b.start));}saveEvent(e){const timezone=this.get('settings','canvas')?.timezone||deviceTimeZone();if(!e.title?.trim()||!e.start)throw new Error('Title and valid start date required');const instant=value=>/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value||'')?localDateTimeToInstant(value,timezone):Date.parse(value);const startMs=e.allDay?Date.parse(e.start.slice(0,10)+'T00:00:00Z'):instant(e.start);if(!Number.isFinite(startMs))throw new Error('Title and valid start date required');const endMs=e.end?(e.allDay?Date.parse(e.end.slice(0,10)+'T00:00:00Z'):instant(e.end)):null;if(e.end&&(!Number.isFinite(endMs)||endMs<=startMs))throw new Error('End must follow start');const local=value=>localDateTimeKey(instant(value),timezone);const id=e.id||randomUUID();return this.put('event',id,{...e,start:e.allDay?e.start.slice(0,10):local(e.start),...(e.end?{end:e.allDay?e.end.slice(0,10):local(e.end)}:{}),id});}
 close(){this.db.close();}
}
