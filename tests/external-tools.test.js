import {test} from 'node:test';
import assert from 'node:assert/strict';
import {externalTools} from '../src/external-tools.js';

test('external tools use configurable paths and otherwise resolve from PATH',()=>{
 assert.deepEqual(externalTools({},{exists:()=>false}),{soffice:'soffice',pdftoppm:'pdftoppm',ffmpeg:'ffmpeg',whisper:'whisper-cli'});
 assert.equal(externalTools({BEDROCK_SOFFICE:'/custom/office'}).soffice,'/custom/office');
 assert.equal(externalTools({BEDROCK_WHISPER:'C:\\tools\\whisper.exe'}).whisper,'C:\\tools\\whisper.exe');
});

 test('the macOS build prefers its bundled Office converter',()=>{
 const bundled='/Bedrock/Contents/Resources/office-runtime/LibreOffice.app/Contents/MacOS/soffice';
 assert.equal(externalTools({BEDROCK_RESOURCES:'/Bedrock/Contents/Resources'},{platform:'darwin',exists:p=>p===bundled}).soffice,bundled);
 });

test('Windows prefers the bundled Office converter over Program Files',()=>{
 const resources='C:\\Program Files\\Bedrock\\resources';
 const expected=resources+'\\office-runtime\\LibreOffice\\program\\soffice.exe';
 assert.equal(externalTools({BEDROCK_RESOURCES:resources,ProgramFiles:'C:\\Program Files'},{platform:'win32',exists:()=>true}).soffice,expected);
});
