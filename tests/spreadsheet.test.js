import {mkdtempPortable} from './temp-dir.js';
import {test} from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile} from 'node:fs/promises';import {Workspace} from '../src/workspace.js';
test('spreadsheet preview exposes real sheets and formulas without changing the workbook',async()=>{
 const {spreadsheetPreview}=await import('../src/spreadsheet.js');const d=await mkdtempPortable('bedrock-sheet-');await mkdir(d+'/root');const w=new Workspace({root:d+'/root',data:d+'/data'});
 try{await w.create({name:'Sheet',type:'xlsx'});const before=await readFile(d+'/root/Sheet.xlsx');const preview=await spreadsheetPreview(w,'Sheet.xlsx');assert.ok(preview.sheets.length);assert.equal(preview.sheet,preview.sheets[0]);assert.ok(preview.rows.length);assert.deepEqual(await readFile(d+'/root/Sheet.xlsx'),before);await assert.rejects(spreadsheetPreview(w,'Sheet.xlsx','missing'),/not found/);await assert.rejects(spreadsheetPreview(w,'../escape.xlsx'),/outside|escape|path/i);}finally{w.close();}
});
