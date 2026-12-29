import {test} from 'node:test';
import assert from 'node:assert/strict';
import {agentResponseSchema,executeWorkspaceReadTool,executeWorkspaceTool,parseAgentResponse,previewWorkspaceTool} from '../src/dify-agent.js';

test('agent response contract accepts answers and one allow-listed read proposal',()=>{
 assert.deepEqual(parseAgentResponse(JSON.stringify({kind:'answer',text:'Hello'})),{kind:'answer',text:'Hello'});
 assert.deepEqual(parseAgentResponse(JSON.stringify({kind:'tool_request',tool:'workspace.search',reason:'Find the source',arguments:{query:'demand curve'}})),{kind:'tool_request',tool:'workspace.search',reason:'Find the source',arguments:{query:'demand curve'}});
 assert.equal(agentResponseSchema.properties.tool.enum.includes('workspace.read'),true);
 assert.equal(agentResponseSchema.properties.tool.enum.includes('workspace.open'),true);
});

test('malformed or unapproved tools cannot become executable actions',()=>{
 assert.deepEqual(parseAgentResponse('Plain text answer'),{kind:'answer',text:'Plain text answer'});
 assert.throws(()=>parseAgentResponse(JSON.stringify({kind:'tool_request',tool:'workspace.delete',arguments:{path:'x'}})),/unsupported tool/i);
 assert.throws(()=>parseAgentResponse(JSON.stringify({kind:'tool_request',tool:'workspace.read',reason:'Read file',arguments:{path:'../private.txt'}})),/invalid arguments/i);
});

test('workspace search is bounded and read returns only capped text from the selected library',async()=>{
 let searchArgs,readPath;
 const w={search(args){searchArgs=args;return Array.from({length:20},(_,i)=>({path:`STUDIES/ECON/file-${i}.md`,name:`file-${i}.md`,ext:'md',course:'ECON',snippet:'short snippet',sourceNumber:i+1}));},async read(relative){readPath=relative;return {path:relative,revision:'rev-1',ext:'md',text:'x'.repeat(20000)};}};
 const matches=await executeWorkspaceReadTool(w,'workspace.search',{query:'demand curve'});
 assert.equal(searchArgs.q,'demand curve');assert.equal(matches.results.length,8);
 const content=await executeWorkspaceReadTool(w,'workspace.read',{path:'STUDIES/ECON/lecture.md'});
 assert.equal(readPath,'STUDIES/ECON/lecture.md');assert.equal(content.text.length,12000);assert.equal(content.revision,'rev-1');
 await assert.rejects(executeWorkspaceReadTool(w,'workspace.read',{path:'../outside.md'}),/invalid arguments/i);
});

test('create proposals are limited to new Markdown or text files and execute only when approved',async()=>{
 const w={created:null,async createTextFile(path,text){this.created={path,text};return {path,revision:'rev-1',text};}};
 const proposal=parseAgentResponse(JSON.stringify({kind:'tool_request',tool:'workspace.create',reason:'Save the requested study notes.',arguments:{path:'STUDIES/ECON/summary.md',content:'# Summary\nTwo causes.'}}));
 assert.equal(agentResponseSchema.properties.tool.enum.includes('workspace.create'),true);
 assert.deepEqual(proposal,{kind:'tool_request',tool:'workspace.create',reason:'Save the requested study notes.',arguments:{path:'STUDIES/ECON/summary.md',content:'# Summary\nTwo causes.'}});
 assert.deepEqual(await executeWorkspaceTool(w,proposal.tool,proposal.arguments),{path:'STUDIES/ECON/summary.md',created:true});
 assert.deepEqual(w.created,{path:'STUDIES/ECON/summary.md',text:'# Summary\nTwo causes.'});
 for(const path of ['../outside.md','STUDIES/ECON/summary.pdf','STUDIES/ECON/CON.txt','STUDIES/ECON/.hidden.md','STUDIES/ECON/trailing.md ','STUDIES\\ECON\\summary.md'])assert.throws(()=>parseAgentResponse(JSON.stringify({kind:'tool_request',tool:'workspace.create',reason:'Save a file.',arguments:{path,content:'text'}})),/invalid arguments/i);
 assert.throws(()=>parseAgentResponse(JSON.stringify({kind:'tool_request',tool:'workspace.create',reason:'Save a file.',arguments:{path:'summary.md',content:'x'.repeat(12001)}})),/invalid arguments/i);
});

test('replace proposals require the reviewed revision and return only a save receipt',async()=>{
 const revision='a'.repeat(64),content='# Updated notes';let saved;
 const w={async read(path){return {path,revision,text:'# Existing notes',ext:'md'};},async save(value){saved=value;return {path:value.path,revision:'b'.repeat(64),text:value.text};}};
 const proposal=parseAgentResponse(JSON.stringify({kind:'tool_request',tool:'workspace.replace',reason:'Apply the requested correction.',arguments:{path:'STUDIES/ECON/notes.md',revision,content}}));
 assert.equal(agentResponseSchema.properties.tool.enum.includes('workspace.replace'),true);
 assert.deepEqual(await previewWorkspaceTool(w,proposal.tool,proposal.arguments),{path:'STUDIES/ECON/notes.md',revision,currentContent:'# Existing notes',proposedContent:content});
 assert.deepEqual(await executeWorkspaceTool(w,proposal.tool,proposal.arguments),{path:'STUDIES/ECON/notes.md',updated:true});
 assert.deepEqual(saved,{path:'STUDIES/ECON/notes.md',text:content,revision,signal:undefined});
 await assert.rejects(previewWorkspaceTool({...w,read:async path=>({path,revision:'c'.repeat(64),text:'Changed elsewhere',ext:'md'})},proposal.tool,proposal.arguments),/changed/i);
 for(const bad of ['unknown','.txt','../outside.md'])assert.throws(()=>parseAgentResponse(JSON.stringify({kind:'tool_request',tool:'workspace.replace',reason:'Change a file.',arguments:{path:bad,revision,content}})),/invalid arguments/i);
 assert.throws(()=>parseAgentResponse(JSON.stringify({kind:'tool_request',tool:'workspace.replace',reason:'Change a file.',arguments:{path:'notes.md',revision:'stale',content}})),/invalid arguments/i);
});

test('trash proposals require a reviewed version and return a recoverable receipt',async()=>{
 const revision='c'.repeat(64);let trashed;
 const w={async read(path){return {path,revision,text:'Text to keep recoverable.',ext:'md'};},async trash(value){trashed=value;return {path:value.path,id:'restore-id',recoverable:true};}};
 const proposal=parseAgentResponse(JSON.stringify({kind:'tool_request',tool:'workspace.trash',reason:'Move the requested note to recoverable trash.',arguments:{path:'STUDIES/ECON/old.md',revision}}));
 assert.equal(agentResponseSchema.properties.tool.enum.includes('workspace.trash'),true);
 assert.deepEqual(await previewWorkspaceTool(w,proposal.tool,proposal.arguments),{path:'STUDIES/ECON/old.md',revision,characters:25});
 assert.deepEqual(await executeWorkspaceTool(w,proposal.tool,proposal.arguments),{path:'STUDIES/ECON/old.md',trashed:true,restoreId:'restore-id'});
 assert.deepEqual(trashed,{path:'STUDIES/ECON/old.md',revision,signal:undefined});
 for(const path of ['../outside.md','STUDIES/ECON/CON.txt','STUDIES/ECON/old.pdf'])assert.throws(()=>parseAgentResponse(JSON.stringify({kind:'tool_request',tool:'workspace.trash',reason:'Move this file to trash.',arguments:{path,revision}})),/invalid arguments/i);
});

test('open proposals resolve one workspace page and return only an opened receipt',async()=>{
 let opened;const w={async resolve(path){assert.equal(path,'STUDIES/ECON/notes.md');return '/workspace/STUDIES/ECON/notes.md';}};
 const pageOpening={async resolve(args){assert.deepEqual(args,{paths:['STUDIES/ECON/notes.md']});return [{kind:'file',path:'STUDIES/ECON/notes.md',key:'file:STUDIES/ECON/notes.md'}];}};
 const proposal=parseAgentResponse(JSON.stringify({kind:'tool_request',tool:'workspace.open',reason:'Open the note you asked to review.',arguments:{path:'STUDIES/ECON/notes.md'}}));
 assert.deepEqual(await previewWorkspaceTool(w,proposal.tool,proposal.arguments,{pageOpening}),{path:'STUDIES/ECON/notes.md',kind:'file'});
 assert.deepEqual(await executeWorkspaceTool(w,proposal.tool,proposal.arguments,{openPage:async path=>{opened=path;return {opened:true};}}),{path:'STUDIES/ECON/notes.md',opened:true});assert.equal(opened,'STUDIES/ECON/notes.md');
 for(const path of ['../secret.md','https://example.com','C:\\secret.md'])assert.throws(()=>parseAgentResponse(JSON.stringify({kind:'tool_request',tool:'workspace.open',reason:'Open a page.',arguments:{path}})),/invalid arguments/i);
});
