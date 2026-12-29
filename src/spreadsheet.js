import fs from 'node:fs/promises';import path from 'node:path';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';import {fileURLToPath} from 'node:url';
import {python} from './documents.js';import {externalAssetPath} from './python-runtime.js';
const exec=promisify(execFile);
export async function spreadsheetPreview(w,relative,sheet=''){
 const source=await w.resolve(relative);
 if(path.extname(source).toLowerCase()!=='.xlsx')throw Error('Grid preview supports XLSX. Use the document preview for legacy spreadsheets.');
 if((await fs.stat(source)).size>50*1024*1024)throw Error('This workbook is too large for the grid preview. Open in the default app.');
 const script=externalAssetPath(fileURLToPath(new URL('../scripts/spreadsheet.py',import.meta.url)));
 return new Promise((resolve,reject)=>{
  const child=execFile(python,[script],{timeout:60000,maxBuffer:32*1024*1024},(error,stdout,stderr)=>{if(error)return reject(Error(stderr.match(/(?:ValueError|Exception): (.*)/)?.[1]||'Spreadsheet preview failed'));try{resolve(JSON.parse(stdout));}catch{reject(Error('Invalid spreadsheet preview'));}});
  child.stdin.end(JSON.stringify({path:source,sheet}));
 });
}
