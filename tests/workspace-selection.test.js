import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import selection from '../src/workspace-selection.cjs';

test('first launch selects a folder and later launches reuse it',async()=>{
 const temp=await mkdtemp(path.join(tmpdir(),'bedrock-choice-'));const workspace=path.join(temp,'My study');await mkdir(workspace);
 let dialogs=0;const choose=async()=>{dialogs++;return workspace;};
 assert.equal(await selection.chooseWorkspace(path.join(temp,'data'),choose),workspace);
 assert.equal(await selection.chooseWorkspace(path.join(temp,'data'),choose),workspace);
 assert.equal(dialogs,1);
 await rm(workspace,{recursive:true});await mkdir(path.join(temp,'replacement'));
 assert.equal(await selection.chooseWorkspace(path.join(temp,'data'),async()=>path.join(temp,'replacement')),path.join(temp,'replacement'));
});

test('cancelled selection never saves a workspace',async()=>{
 const temp=await mkdtemp(path.join(tmpdir(),'bedrock-choice-'));
 await assert.rejects(selection.chooseWorkspace(temp,async()=>null),error=>/cancelled/i.test(error.message)&&selection.isWorkspaceSelectionCancelled(error));
 let calls=0;await assert.rejects(selection.chooseWorkspace(temp,async()=>{calls++;return null;}),error=>/cancelled/i.test(error.message)&&selection.isWorkspaceSelectionCancelled(error));assert.equal(calls,1);
});

test('application data and folders containing it cannot become the study workspace',async()=>{
 const temp=await mkdtemp(path.join(tmpdir(),'bedrock-choice-'));const data=path.join(temp,'data');await mkdir(data);const nested=path.join(data,'nested');await mkdir(nested);
 await assert.rejects(selection.chooseWorkspace(data,async()=>temp),/outside/i);
 await assert.rejects(selection.chooseWorkspace(data,async()=>nested),/outside/i);
});

test('Windows drive and share roots and the macOS filesystem root are invalid',()=>{
 assert.ok(selection.isFilesystemRoot('C:\\','win32'));
 assert.ok(selection.isFilesystemRoot('\\\\server\\share\\','win32'));
 assert.ok(selection.isFilesystemRoot('/','darwin'));
 assert.equal(selection.isFilesystemRoot('C:\\Studies','win32'),false);
 assert.equal(selection.isFilesystemRoot('/Users/example/Studies','darwin'),false);
});
