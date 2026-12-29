import path from 'node:path';
import {restorePortableBackup} from '../src/portable-backup.js';

const [backupDir,workspaceDir,dataDir]=process.argv.slice(2);
if(!backupDir||!workspaceDir||!dataDir){
  console.error('Usage: npm run restore -- <backup-folder> <new-workspace-folder> <new-app-data-folder>');
  process.exitCode=2;
}else{
  const result=await restorePortableBackup({backupDir:path.resolve(backupDir),workspaceDir:path.resolve(workspaceDir),dataDir:path.resolve(dataDir)});
  console.log(`Restored workspace: ${result.workspaceDir}`);
  console.log(`Restored app data: ${result.dataDir}`);
}
