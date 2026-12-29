import {test} from 'node:test';import assert from 'node:assert/strict';
let m;try{m=await import('../src/bookmarks.js');}catch{}
const folder=(id,parentId=null)=>({op:'add',item:{id,title:id,type:'folder',parentId}});
const bookmark=(id,parentId=null)=>({op:'add',item:{id,title:id,type:'bookmark',parentId,page:{kind:'view',view:'calendar'}}});
test('bookmarks add, rename and move into nested folders in display order',()=>{
 assert.equal(typeof m?.applyBookmarkChange,'function');let state=[];state=m.applyBookmarkChange(state,folder('Courses'));state=m.applyBookmarkChange(state,folder('Economics','Courses'));state=m.applyBookmarkChange(state,bookmark('Lecture'));state=m.applyBookmarkChange(state,{op:'edit',id:'Lecture',title:'Weekly schedule',parentId:'Economics'});
 assert.equal(state[2].title,'Weekly schedule');assert.equal(state[2].parentId,'Economics');assert.equal(state[2].page.view,'calendar');
 state=m.applyBookmarkChange(state,bookmark('Notes','Courses'));state=m.applyBookmarkChange(state,{op:'move',id:'Notes',parentId:null,beforeId:'Courses'});assert.equal(state[0].id,'Notes');
});
test('bookmarks reject folder cycles and remove descendants without changing other entries',()=>{
 assert.equal(typeof m?.applyBookmarkChange,'function');let state=[];for(const action of [folder('A'),folder('B','A'),bookmark('C','B'),bookmark('Keep')])state=m.applyBookmarkChange(state,action);
 assert.throws(()=>m.applyBookmarkChange(state,{op:'move',id:'A',parentId:'B'}),/itself|descendant|cycle/);
 assert.throws(()=>m.applyBookmarkChange(state,bookmark('bad','Keep')),/folder/);
 assert.deepEqual(m.applyBookmarkChange(state,{op:'remove',id:'A'}).map(x=>x.id),['Keep']);assert.equal(state.length,4);
});
