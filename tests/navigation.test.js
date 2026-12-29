import {test} from 'node:test';import assert from 'node:assert/strict';
import * as m from '../web/workspace-pages.js';

test('normal navigation replaces the active tab and Back and Forward update its page',()=>{
 const session=new m.TabSession();
 const id=session.active;
 session.visit({kind:'view',view:'inbox'});
 session.visit({kind:'view',view:'files',folder:'STUDIES'});
 session.visit({kind:'file',path:'STUDIES/a.md'});
 assert.equal(session.active,id);
 assert.equal(session.tabs.length,1);
 assert.equal(session.activeTab.history.step(-1).folder,'STUDIES');
 assert.equal(session.current.folder,'STUDIES');
 assert.equal(session.activeTab.history.step(-1).view,'inbox');
 assert.equal(session.activeTab.history.step(1).folder,'STUDIES');
 session.visit({kind:'view',view:'trash'});
 assert.equal(session.activeTab.history.peek(1),undefined);
 assert.equal(session.current.view,'trash');
});

test('each explicit tab keeps its own history across switching, reorder and restore',()=>{
 const session=new m.TabSession();
 const first=session.active;
 session.visit({kind:'file',path:'a.md'});
 const second=session.add({kind:'view',view:'calendar'}).id;
 session.visit({kind:'view',view:'library'});
 session.move(second,first);
 assert.deepEqual(session.tabs.map(tab=>tab.id),[second,first]);
 assert.equal(session.activate(first).path,'a.md');
 assert.equal(session.activeTab.history.peek(-1).view,'files');
 const restored=new m.TabSession(JSON.parse(JSON.stringify(session.snapshot())));
 assert.deepEqual(restored.snapshot(),session.snapshot());
 assert.equal(restored.activate(second).view,'library');
 assert.equal(restored.activeTab.history.step(-1).view,'calendar');
 restored.close(second);
 assert.equal(restored.active,first);
 restored.close(first);
 assert.equal(restored.tabs.length,1);
 assert.equal(restored.current.view,'files');
});

test('previously saved landing pages and files migrate into visible tabs',()=>{
 const session=new m.TabSession({pages:[{kind:'file',path:'a.md'}],landing:{kind:'view',view:'calendar'},active:null});
 assert.equal(session.tabs.length,2);
 assert.equal(session.current.view,'calendar');
 assert.equal(session.tabs[0].history.current.path,'a.md');
});

test('page payloads reject paths outside library and executable URLs, strip auth parameters',()=>{
 assert.equal(typeof m?.normalizePage,'function');
 for(const page of [{kind:'file',path:'../secret'},{kind:'file',path:'/etc/passwd'},{kind:'file',path:'a/../../b'},{kind:'portal',id:'x',url:'javascript:alert(1)'},{kind:'portal',id:'x',url:'https://name:pass@example.com/'},{kind:'view',view:'unknown'}])assert.throws(()=>m.normalizePage(page));
 const page=m.normalizePage({kind:'portal',id:'web',url:'https://example.com/page?q=hello&token=secret&code=123&ticket=456'});assert.equal(page.url,'https://example.com/page?q=hello');
 const t=new m.TabSession('corrupt');assert.equal(t.tabs.length,1);assert.equal(t.current.view,'files');
});

 test('workspace history revisits exact pages and discards the forward branch on a new visit',async()=>{
 const {PageHistory}=await import('../web/workspace-pages.js');
 const history=new PageHistory();
 history.visit({kind:'view',view:'files',folder:'STUDIES/A'});
 history.visit({kind:'file',path:'STUDIES/A/notes.md'});
 history.visit({kind:'view',view:'calendar'});
 assert.equal(history.step(-1).path,'STUDIES/A/notes.md');
 assert.equal(history.step(-1).folder,'STUDIES/A');
 assert.equal(history.step(1).path,'STUDIES/A/notes.md');
 history.visit({kind:'view',view:'library'});
 assert.equal(history.peek(1),undefined);
 assert.equal(history.peek(-1).path,'STUDIES/A/notes.md');
 });

test('recent pages are bounded, deduplicated, and retain distinct paths with the same name',()=>{
 const file=path=>({kind:'file',path});
 const visits=[file('A/note.md'),file('B/note.md'),file('A/note.md'),file('../outside.md')];
 const recents=m.recentPages(visits,{kind:'view',view:'calendar'});
 assert.deepEqual(recents.map(page=>page.key),['view:calendar','file:A/note.md','file:B/note.md']);
 assert.equal(m.recentPages(Array.from({length:20},(_,index)=>file(index+'.md'))).length,12);
});
