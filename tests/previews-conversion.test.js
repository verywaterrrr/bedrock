import {mkdtempPortable} from './temp-dir.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {convertOfficePreview} from '../src/previews.js';

test('Office conversion retries once after cleaning LibreOffice profile when output is empty',async()=>{
 const dir=await mkdtempPortable('bedrock-convert-retry-'),output=path.join(dir,'Deck.pdf'),source=path.join(dir,'Deck.pptx');let attempts=0,profiles=[],inputs=[];await fs.writeFile(source,'fixture source');
 const run=async(_command,args)=>{attempts++;const profile=fileURLToPath(args[0].slice('-env:UserInstallation='.length)),outDir=args[args.indexOf('--outdir')+1],input=args.at(-1);profiles.push(profile);inputs.push(input);if(attempts===1)await fs.writeFile(path.join(profile,'stale'),'x');else await assert.rejects(fs.access(profiles[0]),{code:'ENOENT'});if(attempts===2)await fs.writeFile(path.join(outDir,'Deck.pdf'),Buffer.concat([Buffer.from('%PDF-1.7\n'),Buffer.alloc(100),Buffer.from('\n%%EOF')]));return {stdout:'',stderr:''};};
 try{assert.equal(await convertOfficePreview('soffice',source,dir,output,run),output);assert.equal(attempts,2);assert.notEqual(profiles[0],profiles[1]);assert.notEqual(inputs[0],inputs[1]);assert.match((await fs.readFile(output)).toString(),/^%PDF/);}finally{await fs.rm(dir,{recursive:true,force:true});}
});
