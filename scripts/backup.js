import runtime from '../src/runtime.cjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createPortableBackup} from '../src/portable-backup.js';
const {probeService,serviceURL}=runtime;

if(await probeService(serviceURL()))throw new Error('Close Bedrock before starting a backup');

const {root,data}=runtime.portablePaths();
let workspace=root;
try{
  const location=JSON.parse(await fs.readFile(path.join(data,'workspace-location.json'),'utf8'));
  if(typeof location.root==='string'&&path.isAbsolute(location.root))workspace=location.root;
}catch(error){if(error.code!=='ENOENT')throw error;}
const stamp=new Date().toISOString().replace(/[:.]/g,'-');
const destination=process.argv[2]?path.resolve(process.argv[2]):path.join(data,'backups',stamp);
const result=await createPortableBackup({dataDir:data,workspaceDir:workspace,backupDir:destination});
console.log(`Backup created: ${result.backupDir}`);
