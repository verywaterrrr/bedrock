import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizePage} from '../web/workspace-pages.js';
import {trashHTML} from '../web/trash-view.js';

test('Trash is a supported workspace view',()=>{
  assert.deepEqual(normalizePage({kind:'view',view:'trash'}),{kind:'view',view:'trash',key:'view:trash',label:'Trash'});
});

test('Trash view lists escaped paths with a restore action and no permanent-delete action',()=>{
  const html=trashHTML([{id:'12345678-1234-1234-1234-123456789012',path:'STUDIES/ECON/<old>.md',folder:false,deleted:'2026-11-10T00:00:00.000Z'}]);
  assert.match(html,/data-restore-trash="12345678-1234-1234-1234-123456789012"/);
  assert.match(html,/STUDIES\/ECON\/&lt;old&gt;\.md/);
  assert.match(html,/Restore/);
  assert.doesNotMatch(html,/Delete permanently/);
});

test('Trash view gives an explicit empty state',()=>{
  assert.match(trashHTML([]),/Trash is empty/);
});
