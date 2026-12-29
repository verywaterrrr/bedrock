import {test} from 'node:test';
import assert from 'node:assert/strict';
import {externalAssetPath,pythonRuntime} from '../src/python-runtime.js';

test('finds an explicit or project-local Python runtime without a personal machine path',()=>{
 assert.equal(pythonRuntime({env:{BEDROCK_PYTHON:'/custom/python'},root:'/app',platform:'linux',exists:()=>false}),'/custom/python');
 assert.equal(pythonRuntime({env:{},root:'/app',platform:'linux',exists:p=>p==='/app/.venv/bin/python'}),'/app/.venv/bin/python');
 assert.equal(pythonRuntime({env:{},root:'/app',platform:'linux',exists:()=>false}),'python3');
 assert.equal(pythonRuntime({env:{},root:'/app',platform:'win32',exists:()=>false}),'python');
});

test('resolves external Python scripts from Electron asar unpacked resources',()=>{
 assert.equal(externalAssetPath('/app/Contents/Resources/app.asar/scripts/documents.py'),'/app/Contents/Resources/app.asar.unpacked/scripts/documents.py');
 assert.equal(externalAssetPath('C:\\Program Files\\Bedrock\\resources\\app.asar\\scripts\\spreadsheet.py'),'C:\\Program Files\\Bedrock\\resources\\app.asar.unpacked\\scripts\\spreadsheet.py');
 assert.equal(externalAssetPath('/app/scripts/documents.py'),'/app/scripts/documents.py');
});

test('Windows uses its bundled embeddable Python before any system installation',()=>{
 const root='C:\\Program Files\\Bedrock';
 const expected=root+'\\resources\\office-runtime\\python\\python.exe';
 assert.equal(pythonRuntime({platform:'win32',root,env:{BEDROCK_RESOURCES:root+'\\resources'},exists:value=>value===expected}),expected);
});
