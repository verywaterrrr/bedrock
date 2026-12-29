const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');

function isFilesystemRoot(folder,platform=process.platform){
 const paths=platform==='win32'?path.win32:path.posix;
 if(typeof folder!=='string'||!paths.isAbsolute(folder))return false;
 return paths.relative(paths.parse(paths.normalize(folder)).root,folder)==='';
}

async function usable(folder,data) {
 if(typeof folder!=='string'||!path.isAbsolute(folder))return false;
 try {
  const root=await fs.realpath(folder),storage=await fs.realpath(data);
  if(isFilesystemRoot(root))return false;
  const inside=(parent,target)=>{const relative=path.relative(parent,target);return relative===''||(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep));};
  if(inside(root,storage)||inside(storage,root))return false;
  return (await fs.stat(root)).isDirectory();
 } catch{return false;}
}
async function chooseWorkspace(data,choose,{replace=false}={}) {
 await fs.mkdir(data,{recursive:true});
 const config=path.join(data,'workspace-location.json');
 try {const saved=JSON.parse(await fs.readFile(config,'utf8'));if(!replace&&await usable(saved.root,data))return saved.root;} catch(error) {if(error.code && error.code!=='ENOENT')throw error;}
 const selected=await choose();
 if(!selected){const error=new Error('Workspace selection cancelled');error.code='BEDROCK_WORKSPACE_SELECTION_CANCELLED';throw error;}
 if(!await usable(selected,data))throw new Error('Choose an accessible study folder outside Bedrock application data. Choose a folder inside the drive.');
 const temp=config+'.'+randomUUID()+'.tmp';
 try {await fs.writeFile(temp,JSON.stringify({root:selected}),{flag:'wx',mode:0o600});await fs.rename(temp,config);} finally {await fs.rm(temp,{force:true});}
 return selected;
}
function isWorkspaceSelectionCancelled(error){return error?.code==='BEDROCK_WORKSPACE_SELECTION_CANCELLED';}
module.exports={chooseWorkspace,isWorkspaceSelectionCancelled,isFilesystemRoot,usable};
