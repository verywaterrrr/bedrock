import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {CanvasSync} from '../src/canvas.js';

test('a failed Canvas retry preserves the last successful calendar sync time',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'bedrock-canvas-status-'));
 const records=new Map([['sync:latest',{status:'succeeded',completed:'2026-10-12T01:00:00Z'}]]);
 const workspace={resolve:async relative=>path.join(root,relative),get:(kind,id)=>records.get(kind+':'+id),put:(kind,id,value)=>{records.set(kind+':'+id,value);return value;},scan:async()=>{}};
 const client=new CanvasSync(workspace,{token:'fixture'}),settings={courses:[{id:1,folder:'STUDIES/MATH1013',name:'MATH1013'}]};
 client.get=async()=>{assert.equal(workspace.get('sync','latest').lastSucceeded,'2026-10-12T01:00:00Z');throw Error('Fixture offline');};
 await assert.rejects(client.sync(settings),/Fixture offline/);
 assert.equal(workspace.get('sync','latest').status,'partial');
 assert.equal(workspace.get('sync','latest').lastSucceeded,'2026-10-12T01:00:00Z');
 client.get=async()=>[];
 const result=await client.sync(settings);
 assert.equal(result.status,'succeeded');assert.equal(result.lastSucceeded,result.completed);
});
