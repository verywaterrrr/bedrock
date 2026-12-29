import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DifyBridge} from '../src/dify-bridge.js';
import {AI_CONSENT_VERSION} from '../src/ai-consent.js';

function workspace(root='/tmp/workspace'){const map=new Map([['settings:aiConsent',{version:AI_CONSENT_VERSION,acceptedAt:'2026-11-10T00:00:00.000Z'}]]);return {root,get:(kind,id)=>map.get(kind+':'+id),put:(kind,id,value)=>{map.set(kind+':'+id,value);return value;},remove:(kind,id)=>map.delete(kind+':'+id),read:async path=>({ext:'md',text:'Source for '+path,revision:'v1'})};}

test('Dify refuses every request until the current AI data-sharing policy is accepted',async()=>{
 const w=workspace();w.remove('settings','aiConsent');let calls=0;
 const bridge=new DifyBridge(w,{baseURL:'https://example.test/v1',apiKey:'x',clientFactory:()=>({chat:async()=>{calls++;return {text:'unexpected'};}})});
 await assert.rejects(bridge.ask('hello'),/AI data sharing consent is required/);
 assert.equal(calls,0);
});

test('chat persists a stable identity and conversation and streams selected source text',async()=>{
 const w=workspace(),sent=[],deltas=[];
 const factory=options=>({chat:async args=>{sent.push({options,...args});args.onDelta('answer');return {text:'answer',conversationId:'conversation-1'};}});
 const bridge=new DifyBridge(w,{baseURL:'https://example.test/v1',apiKey:'secret',clientFactory:factory});
 bridge.on('delta',v=>deltas.push(v.text));
 const reply=await bridge.ask('Explain',['notes.md']);
 await bridge.ask('Follow up');
 assert.equal(reply.text,'answer');assert.deepEqual(deltas,['answer','answer']);
 assert.match(sent[0].query,/Source for notes.md/);
 assert.equal(sent[1].conversationId,'conversation-1');
 assert.equal(sent[0].options.user,sent[1].options.user);
 assert.notEqual(sent[0].options.user,'secret');
 assert.equal(w.get('message',reply.id).status,'completed');
});

test('unconfigured AI fails clearly and concurrent requests do not overlap',async()=>{
 const w=workspace();const missing=new DifyBridge(w,{});
 await assert.rejects(missing.ask('hello'),/Choose an AI provider/i);
 let release;const bridge=new DifyBridge(w,{baseURL:'https://example.test/v1',apiKey:'x',clientFactory:()=>({chat:()=>new Promise(r=>{release=r;})})});
 const first=bridge.ask('first');
 await assert.rejects(bridge.ask('second'),/already working/i);
 release({text:'done',conversationId:'c'});await first;
});

test('source-only jobs use separate conversations and do not save sensitive prompts to chat history',async()=>{
 const w=workspace(),calls=[],writes=[];const put=w.put;w.put=(kind,id,value)=>{writes.push({kind,id,value});return put(kind,id,value);};
 const bridge=new DifyBridge(w,{baseURL:'https://example.test/v1',apiKey:'x',purpose:'revision-planning',clientFactory:()=>({chat:async args=>{calls.push(args);return {text:'{"paths":[]}',conversationId:'remote'};}})});
 await bridge.ask('Sensitive course content',[],{outputSchema:{type:'object',required:['paths']}});
 await bridge.ask('Another job');
 assert.match(calls[0].query,/"required":\["paths"\]/);
 assert.equal(calls[1].conversationId,undefined);
 assert.equal(writes.some(row=>row.kind==='message'),false);
 assert.equal(writes.some(row=>row.kind==='dify'&&row.id.startsWith('conversation:')),false);
});

test('stopping after a remote task id arrives requests remote cancellation and closes the local stream',async()=>{
 const w=workspace(),stopped=[];let started,streamSignal;
 const ready=new Promise(resolve=>{started=resolve;});
 const bridge=new DifyBridge(w,{baseURL:'https://example.test/v1',apiKey:'x',clientFactory:()=>({chat:({onTask,signal})=>new Promise((resolve,reject)=>{streamSignal=signal;onTask('task-1');started();signal.addEventListener('abort',()=>reject(Error('aborted')));}),stop:async id=>{assert.equal(streamSignal.aborted,false);stopped.push(id);}})});
 const pending=bridge.ask('hello');await ready;await bridge.stop();await assert.rejects(pending,/aborted/);assert.deepEqual(stopped,['task-1']);
});

test('a stream that ends while remote stop is pending still completes as cancelled',async()=>{
 const w=workspace();let ready,resolveStop,resolveChat,completed;
 const taskReady=new Promise(resolve=>{ready=resolve;});
 const stopPending=new Promise(resolve=>{resolveStop=resolve;});
 const bridge=new DifyBridge(w,{baseURL:'https://example.test/v1',apiKey:'x',clientFactory:()=>({chat:({onTask})=>{onTask('task-early-end');ready();return new Promise(resolve=>{resolveChat=resolve;});},stop:()=>stopPending})});
 bridge.on('completed',message=>{completed=message;});
 const pending=bridge.ask('hello');await taskReady;
 const stopping=bridge.stop();
 resolveChat({text:'answer',conversationId:'conversation-1'});
 await assert.rejects(pending,/cancel/i);
 assert.equal(completed.status,'cancelled');
 resolveStop();await stopping;
});

test('workspace bridge supports gateway-issued identity without a Dify key in the desktop process',async()=>{
 const w=workspace(),optionsSeen=[],token=async()=>'short-lived-user-token';
 const bridge=new DifyBridge(w,{gatewayURL:'https://gateway.example/v1',getAccessToken:token,gatewayClientFactory:options=>{optionsSeen.push(options);return {chat:async args=>{args.onDelta('gateway answer');return {text:'gateway answer',conversationId:'gateway-conversation'};},stop:async()=>{}};}});
 const result=await bridge.ask('hello');
 assert.equal(result.text,'gateway answer');
 assert.equal(optionsSeen[0].baseURL,'https://gateway.example/v1');
 assert.equal(optionsSeen[0].getAccessToken,token);
 assert.equal('apiKey' in optionsSeen[0],false);
});

test('gateway chat uses a stable opaque identity for each local workspace',async()=>{
 const optionsSeen=[];
 const gatewayClientFactory=options=>{optionsSeen.push(options);return {chat:async()=>({text:'answer',conversationId:'conversation-1'})};};
 const firstWorkspace=workspace('/private/course-a');
 const bridge=new DifyBridge(firstWorkspace,{gatewayURL:'https://gateway.example/v1',getAccessToken:async()=>'token',gatewayClientFactory});
 await bridge.ask('first');await bridge.ask('followup');
 const otherBridge=new DifyBridge(workspace('/private/course-b'),{gatewayURL:'https://gateway.example/v1',getAccessToken:async()=>'token',gatewayClientFactory});
 await otherBridge.ask('separate workspace');
 assert.match(optionsSeen[0].workspaceId,/^[0-9a-f-]{36}$/);
 assert.equal(optionsSeen[0].workspaceId,optionsSeen[1].workspaceId);
 assert.notEqual(optionsSeen[0].workspaceId,optionsSeen[2].workspaceId);
});

test('gateway model readiness depends on server configuration rather than account sign-in alone',async()=>{
 const bridge=new DifyBridge(workspace(),{gatewayURL:'https://gateway.example/v1',getAccessToken:async()=>'access',gatewayClientFactory:()=>({ready:async()=>false})});
 assert.equal(await bridge.ready(),false);
 assert.equal(bridge.status,'needs-configuration');
});

test('Dify bridge accepts bounded inline source batches for private workflows',async()=>{
 const w=workspace(),calls=[];
 const bridge=new DifyBridge(w,{baseURL:'https://example.test/v1',apiKey:'x',purpose:'teaching',clientFactory:()=>({chat:async args=>{calls.push(args.query);return {text:'{}'};}})});
 await bridge.ask('Teach these slides',[],{sourceMaterial:[{path:'Course/Lecture.pptx',revision:'v1',text:'Slide 1: supplied source content'}],outputSchema:{type:'object'}});
 assert.match(calls[0],/Slide 1: supplied source content/);
 await assert.rejects(bridge.ask('too large',[],{sourceMaterial:[{path:'x',text:'x'.repeat(40001)}]}),/request limit/i);
});

test('chat requires approval before sharing a proposed local read and returns only the final answer',async()=>{
 const w=workspace(),calls=[],executed=[],deltas=[];
 const proposal=JSON.stringify({kind:'tool_request',tool:'workspace.read',reason:'The course note contains the requested definition.',arguments:{path:'STUDIES/ECON/notes.md'}});
 const answer=JSON.stringify({kind:'answer',text:'The note defines demand as willingness and ability to buy.'});
 const bridge=new DifyBridge(w,{baseURL:'https://example.test/v1',apiKey:'x',toolExecutor:async(tool,args)=>{executed.push({tool,args});return {path:args.path,text:'Demand is willingness and ability to buy.'};},clientFactory:()=>({chat:async args=>{calls.push(args);if(calls.length===1){args.onDelta(proposal);return {text:proposal,conversationId:'tool-conversation'};}args.onDelta(answer);return {text:answer,conversationId:'tool-conversation'};}})});
 bridge.on('delta',event=>deltas.push(event.text));
 bridge.on('tool-proposal',event=>setTimeout(()=>bridge.approveToolRequest(event.requestId,true),5));
 const result=await bridge.ask('What definition is in my course note?');
 assert.equal(result.text,'The note defines demand as willingness and ability to buy.');
 assert.equal(calls.length,2);assert.equal(calls[1].conversationId,'tool-conversation');
 assert.deepEqual(executed,[{tool:'workspace.read',args:{path:'STUDIES/ECON/notes.md'}}]);
 assert.match(calls[1].query,/Demand is willingness and ability to buy/);
 assert.deepEqual(deltas,['The note defines demand as willingness and ability to buy.']);
});

test('denied read proposals are returned to Dify without opening the requested file',async()=>{
 const w=workspace(),executed=[],queries=[];let calls=0;
 const proposal=JSON.stringify({kind:'tool_request',tool:'workspace.read',reason:'Read the requested file.',arguments:{path:'notes.md'}});
 const answer=JSON.stringify({kind:'answer',text:'I did not open the file because access was declined.'});
 const bridge=new DifyBridge(w,{baseURL:'https://example.test/v1',apiKey:'x',toolExecutor:async(...args)=>{executed.push(args);},clientFactory:()=>({chat:async args=>{calls++;queries.push(args.query);return {text:calls===1?proposal:answer,conversationId:'c'};}})});
 bridge.on('tool-proposal',event=>setTimeout(()=>bridge.approveToolRequest(event.requestId,false),5));
 const result=await bridge.ask('Read my note');
 assert.equal(result.text,'I did not open the file because access was declined.');
 assert.equal(executed.length,0);assert.equal(calls,2);
 assert.match(queries[1],/declined by the user/i);
});

test('workspace file creation exposes its full preview and executes once after approval',async()=>{
 const w=workspace(),executed=[];let calls=0;
 const content='# Study summary\nDemand is willingness and ability to buy.';
 const proposal=JSON.stringify({kind:'tool_request',tool:'workspace.create',reason:'Save the requested summary.',arguments:{path:'STUDIES/ECON/summary.md',content}});
 const answer=JSON.stringify({kind:'answer',text:'I created STUDIES/ECON/summary.md.'});
 const bridge=new DifyBridge(w,{baseURL:'https://example.test/v1',apiKey:'x',toolExecutor:async(...args)=>{executed.push(args);return {path:args[1].path,revision:'rev-1'};},clientFactory:()=>({chat:async args=>({text:++calls===1?proposal:answer,conversationId:'create-conversation'})})});
 let approval;
 bridge.on('tool-proposal',event=>{approval=event;assert.equal(executed.length,0);assert.equal(event.arguments.content,content);assert.equal(bridge.approveToolRequest(event.requestId,true),true);assert.equal(bridge.approveToolRequest(event.requestId,true),false);});
 const result=await bridge.ask('Create a summary file');
 assert.equal(result.text,'I created STUDIES/ECON/summary.md.');assert.ok(approval.requestId);assert.equal(calls,2);
 assert.deepEqual(executed[0].slice(0,2),['workspace.create',{path:'STUDIES/ECON/summary.md',content}]);assert.ok(executed[0][2].signal instanceof AbortSignal);
});

test('workspace replacement shows a local before and after preview and returns a content-free receipt',async()=>{
 const w=workspace(),revision='a'.repeat(64),currentContent='# Existing notes',proposedContent='# Corrected notes',executed=[],queries=[];let calls=0;
 const readProposal=JSON.stringify({kind:'tool_request',tool:'workspace.read',reason:'Read this note before editing it.',arguments:{path:'STUDIES/ECON/notes.md'}});
 const proposal=JSON.stringify({kind:'tool_request',tool:'workspace.replace',reason:'Apply the requested correction.',arguments:{path:'STUDIES/ECON/notes.md',revision,content:proposedContent}});
 const answer=JSON.stringify({kind:'answer',text:'I updated the note.'});
 const bridge=new DifyBridge(w,{baseURL:'https://example.test/v1',apiKey:'x',toolPreviewExecutor:async(tool,args)=>({path:args.path,revision,currentContent,proposedContent:args.content}),toolExecutor:async(...args)=>{executed.push(args);return args[0]==='workspace.read'?{path:args[1].path,revision,text:currentContent,ext:'md'}:{path:args[1].path,updated:true};},clientFactory:()=>({chat:async args=>{queries.push(args.query);return {text:[readProposal,proposal,answer][calls++],conversationId:'replace-conversation'};}})});
 bridge.on('tool-proposal',event=>{if(event.tool==='workspace.replace'){assert.deepEqual(event.preview,{path:'STUDIES/ECON/notes.md',revision,currentContent,proposedContent});assert.equal(executed.length,1);}else assert.equal(event.tool,'workspace.read');bridge.approveToolRequest(event.requestId,true);});
 const result=await bridge.ask('Update the requested note');
 assert.equal(result.text,'I updated the note.');assert.deepEqual(executed.map(args=>args.slice(0,2)),[['workspace.read',{path:'STUDIES/ECON/notes.md'}],['workspace.replace',{path:'STUDIES/ECON/notes.md',revision,content:proposedContent}]]);
 assert.match(queries[1],/Existing notes/);assert.doesNotMatch(queries[2],/Existing notes|Corrected notes/);assert.match(queries[2],/"updated":true/);
});

test('workspace trash requires an approved same-version read and returns a recoverable receipt',async()=>{
 const w=workspace(),revision='d'.repeat(64),content='Old but useful note',executed=[],queries=[];let calls=0;
 const readProposal=JSON.stringify({kind:'tool_request',tool:'workspace.read',reason:'Review the note first.',arguments:{path:'STUDIES/ECON/old.md'}});
 const trashProposal=JSON.stringify({kind:'tool_request',tool:'workspace.trash',reason:'Move the requested note to Trash.',arguments:{path:'STUDIES/ECON/old.md',revision}});
 const answer=JSON.stringify({kind:'answer',text:'The note is in recoverable Trash.'});
 const bridge=new DifyBridge(w,{baseURL:'https://example.test/v1',apiKey:'x',toolPreviewExecutor:async(tool,args)=>({path:args.path,revision,characters:content.length}),toolExecutor:async(...args)=>{executed.push(args);return args[0]==='workspace.read'?{path:args[1].path,revision,text:content,ext:'md'}:{path:args[1].path,trashed:true,restoreId:'restore-id'};},clientFactory:()=>({chat:async args=>{queries.push(args.query);return {text:[readProposal,trashProposal,answer][calls++],conversationId:'trash-conversation'};}})});
 bridge.on('tool-proposal',event=>{if(event.tool==='workspace.trash'){assert.deepEqual(event.preview,{path:'STUDIES/ECON/old.md',revision,characters:content.length});assert.equal(executed.length,1);}bridge.approveToolRequest(event.requestId,true);});
 const result=await bridge.ask('Move this old note to Trash');
 assert.equal(result.text,'The note is in recoverable Trash.');assert.deepEqual(executed.map(args=>args.slice(0,2)),[['workspace.read',{path:'STUDIES/ECON/old.md'}],['workspace.trash',{path:'STUDIES/ECON/old.md',revision}]]);
 assert.match(queries[1],/Old but useful note/);assert.doesNotMatch(queries[2],/Old but useful note/);assert.match(queries[2],/"trashed":true/);assert.match(queries[2],/"restoreId":"restore-id"/);
});

test('workspace page opening requires explicit approval and returns only an opened receipt',async()=>{
 const w=workspace(),queries=[],opened=[];let calls=0;
 const proposal=JSON.stringify({kind:'tool_request',tool:'workspace.open',reason:'Open the note you asked to inspect.',arguments:{path:'STUDIES/ECON/notes.md'}});
 const answer=JSON.stringify({kind:'answer',text:'Opened the note in Bedrock.'});
 const bridge=new DifyBridge(w,{baseURL:'https://example.test/v1',apiKey:'x',toolPreviewExecutor:async(tool,args)=>({path:args.path,kind:'file'}),toolExecutor:async(tool,args)=>{opened.push({tool,args});return {path:args.path,opened:true};},clientFactory:()=>({chat:async args=>{queries.push(args.query);return {text:[proposal,answer][calls++],conversationId:'open-conversation'};}})});
 bridge.on('tool-proposal',event=>{assert.equal(event.tool,'workspace.open');assert.deepEqual(event.preview,{path:'STUDIES/ECON/notes.md',kind:'file'});assert.equal(opened.length,0);bridge.approveToolRequest(event.requestId,true);});
 const result=await bridge.ask('Open my ECON note');assert.equal(result.text,'Opened the note in Bedrock.');assert.deepEqual(opened,[{tool:'workspace.open',args:{path:'STUDIES/ECON/notes.md'}}]);assert.match(queries[1],/"opened":true/);assert.doesNotMatch(queries[1],/note body/);
});

test('trash proposals without an approved matching read are rejected before preview or write',async()=>{
 const w=workspace();let previews=0,writes=0;
 const proposal=JSON.stringify({kind:'tool_request',tool:'workspace.trash',reason:'Remove this file.',arguments:{path:'notes.md',revision:'a'.repeat(64)}});
 const bridge=new DifyBridge(w,{baseURL:'https://example.test/v1',apiKey:'x',toolPreviewExecutor:async()=>{previews++;return{};},toolExecutor:async()=>{writes++;},clientFactory:()=>({chat:async()=>({text:proposal,conversationId:'unread-trash'})})});
 await assert.rejects(bridge.ask('Move this note to Trash'),/read and approve this exact file revision/i);assert.equal(previews,0);assert.equal(writes,0);
});

test('replacement proposals without an approved matching read are rejected before preview or write',async()=>{
 const w=workspace();let previews=0,writes=0;
 const proposal=JSON.stringify({kind:'tool_request',tool:'workspace.replace',reason:'Change a file.',arguments:{path:'notes.md',revision:'a'.repeat(64),content:'New text'}});
 const bridge=new DifyBridge(w,{baseURL:'https://example.test/v1',apiKey:'x',toolPreviewExecutor:async()=>{previews++;return{};},toolExecutor:async()=>{writes++;},clientFactory:()=>({chat:async()=>({text:proposal,conversationId:'unread-conversation'})})});
 await assert.rejects(bridge.ask('Change the note'),/read and approve this exact file revision/i);assert.equal(previews,0);assert.equal(writes,0);
});

test('cancelling immediately after approval prevents the pending workspace write',async()=>{
 const w=workspace();let executed=0;
 const proposal=JSON.stringify({kind:'tool_request',tool:'workspace.create',reason:'Save the requested summary.',arguments:{path:'summary.md',content:'# Summary'}});
 const bridge=new DifyBridge(w,{baseURL:'https://example.test/v1',apiKey:'x',toolExecutor:async()=>{executed++;return {path:'summary.md',created:true};},clientFactory:()=>({chat:async args=>({text:proposal,conversationId:'cancel-create'})})});
 bridge.on('tool-proposal',event=>{assert.equal(bridge.approveToolRequest(event.requestId,true),true);void bridge.stop();});
 await assert.rejects(bridge.ask('Create a summary'),{name:'AbortError'});
 assert.equal(executed,0);
});

test('stopping after an approved write has committed reports the result without another Dify call',async()=>{
 const w=workspace();let calls=0,begin;const started=new Promise(resolve=>begin=resolve);let finish;const writing=new Promise(resolve=>finish=resolve);
 const proposal=JSON.stringify({kind:'tool_request',tool:'workspace.create',reason:'Save the requested summary.',arguments:{path:'summary.md',content:'# Summary'}});
 const bridge=new DifyBridge(w,{baseURL:'https://example.test/v1',apiKey:'x',toolExecutor:async()=>{begin();return writing;},clientFactory:()=>({chat:async()=>{calls++;return {text:proposal,conversationId:'write-stop'};}})});
 bridge.on('tool-proposal',event=>bridge.approveToolRequest(event.requestId,true));
 const pending=bridge.ask('Create a summary');await started;void bridge.stop();finish({path:'summary.md',created:true});
 const result=await pending;assert.equal(result.text,'Created summary.md.');assert.equal(result.status,'completed');assert.equal(calls,1);
});

test('stopping after an approved trash operation commits reports recoverable completion',async()=>{
 const w=workspace();let calls=0,begin;const started=new Promise(resolve=>begin=resolve);let finish;const moving=new Promise(resolve=>finish=resolve);
 const readProposal=JSON.stringify({kind:'tool_request',tool:'workspace.read',reason:'Review the old note.',arguments:{path:'old.md'}});
 const trashProposal=JSON.stringify({kind:'tool_request',tool:'workspace.trash',reason:'Move the reviewed note to Trash.',arguments:{path:'old.md',revision:'e'.repeat(64)}});
 const bridge=new DifyBridge(w,{baseURL:'https://example.test/v1',apiKey:'x',toolPreviewExecutor:async()=>({path:'old.md',revision:'e'.repeat(64),characters:4}),toolExecutor:async(tool)=>{if(tool==='workspace.read')return {path:'old.md',revision:'e'.repeat(64),text:'text'};begin();return moving;},clientFactory:()=>({chat:async()=>({text:[readProposal,trashProposal][calls++],conversationId:'trash-stop'})})});
 bridge.on('tool-proposal',event=>bridge.approveToolRequest(event.requestId,true));
 const pending=bridge.ask('Move old.md to Trash');await started;void bridge.stop();finish({path:'old.md',trashed:true,restoreId:'restore-id'});
 const result=await pending;assert.equal(result.text,'Moved old.md to recoverable Trash.');assert.equal(result.status,'completed');assert.equal(calls,2);
});
