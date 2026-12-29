import {test} from 'node:test';
import assert from 'node:assert/strict';
import {canvasLoginCommand} from '../src/native-platform.js';

test('Canvas sign-in opens only the current desktop application, never a personal installation',()=>{
 assert.throws(()=>canvasLoginCommand({}),/desktop app/i);
 assert.deepEqual(canvasLoginCommand({BEDROCK_DESKTOP_EXEC:'/Apps/Bedrock',BEDROCK_DESKTOP_ENTRY:'/app'}),{executable:'/Apps/Bedrock',args:['/app','--canvas-login']});
 assert.deepEqual(canvasLoginCommand({BEDROCK_DESKTOP_EXEC:'C:\\Bedrock.exe'}),{executable:'C:\\Bedrock.exe',args:['--canvas-login']});
});

test('native document opening selects an OS-specific program without invoking a shell',async()=>{
 const {nativeOpenCommand}=await import('../src/native-platform.js');
 assert.deepEqual(nativeOpenCommand('/tmp/notes file.pdf','darwin'),{executable:'/usr/bin/open',args:['/tmp/notes file.pdf']});
 assert.deepEqual(nativeOpenCommand('C:\\Study\\notes file.pdf','win32'),{executable:'explorer.exe',args:['C:\\Study\\notes file.pdf']});
 assert.deepEqual(nativeOpenCommand('/tmp/file','linux'),{executable:'xdg-open',args:['/tmp/file']});
});
