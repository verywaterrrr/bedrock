const TOOLS=['workspace.search','workspace.read','workspace.open','workspace.create','workspace.replace','workspace.trash'];
const MAX_ANSWER=30000;

export const agentResponseSchema={
 type:'object',additionalProperties:false,required:['kind'],
 properties:{
  kind:{type:'string',enum:['answer','tool_request']},
  text:{type:'string',maxLength:MAX_ANSWER},
  tool:{type:'string',enum:TOOLS},
  reason:{type:'string',maxLength:300},
  arguments:{type:'object'}
 }
};

function validPath(value){
 return typeof value==='string'&&value.length>0&&value.length<=1024&&!value.includes('\0')&&!value.startsWith('/')&&!value.startsWith('\\')&&!/^[A-Za-z]:/.test(value)&&!value.split(/[\\/]/).includes('..');
}
function validCreatePath(value){
 if(!validPath(value)||value.includes('\\')||!['.md','.txt'].includes(value.slice(value.lastIndexOf('.')).toLowerCase()))return false;
 return value.split(/[\\/]/).every(part=>part&&!part.startsWith('.')&&!part.startsWith('~$')&&!/[<>:"|?*]/.test(part)&&!/[ .]$/.test(part)&&!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(part));
}
function validEditablePath(value){
 if(!validPath(value)||value.includes('\\')||!['.md','.txt','.py','.js','.css','.json','.csv'].includes(value.slice(value.lastIndexOf('.')).toLowerCase()))return false;
 return value.split('/').every(part=>part&&!part.startsWith('.')&&!part.startsWith('~$')&&!/[<>:"|?*]/.test(part)&&!/[ .]$/.test(part)&&!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(part));
}
function validOpenPath(value){
 if(!validPath(value)||value.includes('\\')||value.includes(':'))return false;
 return value.split('/').every(part=>part&&!part.startsWith('.')&&!part.startsWith('~$')&&!/[<>:"|?*]/.test(part)&&!/[ .]$/.test(part)&&!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(part));
}

function validateTool(kind,args){
 if(!args||typeof args!=='object'||Array.isArray(args))throw Error('AI returned invalid arguments for a workspace tool');
 if(kind==='workspace.search'){
  if(Object.keys(args).some(key=>key!=='query')||typeof args.query!=='string'||args.query.trim().length<2||args.query.length>200)throw Error('AI returned invalid arguments for a workspace tool');
  return {query:args.query.trim()};
 }
 if(kind==='workspace.read'){
  if(Object.keys(args).some(key=>key!=='path')||!validPath(args.path))throw Error('AI returned invalid arguments for a workspace tool');
  return {path:args.path};
 }
 if(kind==='workspace.open'){
  if(Object.keys(args).some(key=>key!=='path')||!validOpenPath(args.path))throw Error('AI returned invalid arguments for a workspace tool');
  return {path:args.path};
 }
 if(kind==='workspace.create'){
  if(Object.keys(args).some(key=>!['path','content'].includes(key))||!validCreatePath(args.path)||typeof args.content!=='string'||!args.content.trim()||args.content.length>12000||args.content.includes('\0'))throw Error('AI returned invalid arguments for a workspace tool');
  return {path:args.path,content:args.content};
 }
 if(kind==='workspace.replace'){
  if(Object.keys(args).some(key=>!['path','revision','content'].includes(key))||!validEditablePath(args.path)||typeof args.revision!=='string'||!/^[a-f0-9]{64}$/i.test(args.revision)||typeof args.content!=='string'||!args.content.trim()||args.content.length>12000||args.content.includes('\0'))throw Error('AI returned invalid arguments for a workspace tool');
  return {path:args.path,revision:args.revision,content:args.content};
 }
 if(kind==='workspace.trash'){
  if(Object.keys(args).some(key=>!['path','revision'].includes(key))||!validEditablePath(args.path)||typeof args.revision!=='string'||!/^[a-f0-9]{64}$/i.test(args.revision))throw Error('AI returned invalid arguments for a workspace tool');
  return {path:args.path,revision:args.revision};
 }
 throw Error('AI requested an unsupported tool');
}

export function parseAgentResponse(value){
 if(typeof value!=='string'||value.length>100000)throw Error('AI response exceeds the size limit');
 const original=value.trim();
 const candidate=original.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
 let result;
 try{result=JSON.parse(candidate);}catch{return {kind:'answer',text:original.slice(0,MAX_ANSWER)};}
 if(!result||typeof result!=='object'||Array.isArray(result))return {kind:'answer',text:original.slice(0,MAX_ANSWER)};
 if(result.kind==='answer'){
  if(typeof result.text!=='string'||!result.text.trim()||result.text.length>MAX_ANSWER)throw Error('AI returned an invalid answer');
  return {kind:'answer',text:result.text.trim()};
 }
 if(result.kind==='tool_request'){
  if(!TOOLS.includes(result.tool))throw Error('AI requested an unsupported tool');
  if(typeof result.reason!=='string'||!result.reason.trim()||result.reason.length>300)throw Error('AI returned an invalid tool reason');
  return {kind:'tool_request',tool:result.tool,reason:result.reason.trim(),arguments:validateTool(result.tool,result.arguments)};
 }
 return {kind:'answer',text:original.slice(0,MAX_ANSWER)};
}

export async function executeWorkspaceReadTool(workspace,tool,args){
 const validated=validateTool(tool,args);
 if(tool==='workspace.search'){
  const results=workspace.search({q:validated.query}).slice(0,8).map(row=>({path:row.path,name:row.name,ext:row.ext,course:row.course,snippet:typeof row.snippet==='string'?row.snippet.slice(0,240):'',...(Number.isSafeInteger(row.sourceNumber)?{sourceNumber:row.sourceNumber}:{})}));
  return {query:validated.query,results};
 }
 const source=await workspace.read(validated.path);
 const text=source.text??source.details?.text;
 if(typeof text!=='string'||!text.trim())throw Error('This file has no readable text.');
 return {path:source.path,revision:source.revision,ext:source.ext,text:text.slice(0,12000),truncated:text.length>12000};
}

export async function previewWorkspaceTool(workspace,tool,args,{pageOpening}={}){
 if(tool==='workspace.open'){
  const validated=validateTool(tool,args);if(!pageOpening)throw Error('Workspace page opening is unavailable in this build.');
  const pages=await pageOpening.resolve({paths:[validated.path]});if(pages.length!==1||pages[0].kind!=='file')throw Error('Choose one file inside the selected workspace.');
  return {path:pages[0].path,kind:pages[0].kind};
 }
 if(!['workspace.replace','workspace.trash'].includes(tool))throw Error('No local preview is available for this workspace action');
 const validated=validateTool(tool,args),source=await workspace.read(validated.path);
 if(source.revision!==validated.revision)throw Error('File changed since it was read. Read it again before proposing this operation.');
 if(tool==='workspace.trash')return {path:source.path,revision:source.revision,characters:(source.text??source.details?.text??'').length};
 if(typeof source.text!=='string'||source.text.length>12000)throw Error('This file is too large or unsupported for an inline edit preview.');
 return {path:source.path,revision:source.revision,currentContent:source.text,proposedContent:validated.content};
}

export async function executeWorkspaceTool(workspace,tool,args,{signal,openPage}={}){
 if(signal?.aborted)throw new DOMException('Request cancelled','AbortError');
 if(tool==='workspace.open'){const validated=validateTool(tool,args);if(typeof openPage!=='function')throw Error('Workspace page opening is unavailable in this build.');await openPage(validated.path);return {path:validated.path,opened:true};}
 if(tool==='workspace.create'){const validated=validateTool(tool,args),created=await workspace.createTextFile(validated.path,validated.content,{signal});return {path:created.path,created:true};}
 if(tool==='workspace.replace'){const validated=validateTool(tool,args),saved=await workspace.save({path:validated.path,text:validated.content,revision:validated.revision,signal});return {path:saved.path,updated:true};}
 if(tool==='workspace.trash'){const validated=validateTool(tool,args),trashed=await workspace.trash({path:validated.path,revision:validated.revision,signal});return {path:trashed.path,trashed:true,restoreId:trashed.id};}
 return executeWorkspaceReadTool(workspace,tool,args);
}
