import {test} from 'node:test';import assert from 'node:assert/strict';
let m;try{m=await import('../src/lesson-groups.js');}catch{}
test('files and recordings group by course and explicit chapter or lesson names',()=>{
 assert.equal(typeof m?.groupLessons,'function');
 const groups=m.groupLessons([{path:'STUDIES/ACCT2010/Canvas/Chapter 7_class.pdf'},{path:'STUDIES/ACCT2010/Canvas/ch07_notes.docx'},{path:'STUDIES/MATH1013/ppt/lecture-02-release.pdf'},{course:'STUDIES/ACCT2010',lesson:'STUDIES/ACCT2010/lessons/chapter-7.html',id:'r'},{course:'STUDIES/ACCT2010',id:'unassigned'}]);
 assert.equal(groups[0].course,'ACCT2010');assert.equal(groups[0].lessons.find(g=>g.label==='Chapter 7').items.length,3);
 assert.equal(groups[1].lessons[0].label,'Lecture 2');assert.equal(groups[0].lessons.find(g=>g.label==='Other materials').items[0].id,'unassigned');
});
test('chapter matching keeps Chapter 7 distinct from Chapter 17 and supports chapter ranges',()=>{
 assert.equal(typeof m?.chapterNumbers,'function');assert.deepEqual(m.chapterNumbers('chapter 17 complete.pdf'),[17]);assert.deepEqual(m.chapterNumbers('chapters-1-3-notes.html'),[1,2,3]);assert.deepEqual(m.chapterNumbers('ch7 practice.pdf'),[7]);assert.deepEqual(m.chapterNumbers('meeting 2026-10-07.pdf'),[]);
});
test('recording transcripts inherit their lesson and numeric chapter metadata groups correctly',()=>{assert.equal(typeof m?.annotateLesson,'function');const item=m.annotateLesson({path:'STUDIES/ACCT2010/recordings/id/transcript.md'},[{folder:'STUDIES/ACCT2010/recordings/id',lesson:'STUDIES/ACCT2010/lessons/ch7.html'}]);assert.equal(m.lessonIdentity(item).label,'Chapter 7');assert.equal(m.lessonIdentity({path:'STUDIES/ACCT2010/notes.md',properties:{chapter:7}}).label,'Chapter 7');});
test('Inbox course names and generated lesson metadata share canonical course and chapter groups',()=>{
 const generated={path:'STUDIES/ACCT2010/Canvas/ch07_slides.pptx',lesson:{source:'STUDIES/ACCT2010/Canvas/ch07_slides.pptx',output:'STUDIES/ACCT2010/lessons/generated.html',created:'2026-10-13T00:00:00Z'}};
 const newest={path:'STUDIES/ACCT2010/Canvas/Chapter 7.pdf',course:'ACCT2010 Financial Accounting',added:'2026-10-13'};
 const older={...newest,path:'STUDIES/ACCT2010/Canvas/ch7 practice.docx',added:'2026-10-12'};
 const groups=m.groupLessons([newest,older,generated]);
 assert.equal(groups.length,1);assert.equal(groups[0].course,'ACCT2010');
 assert.equal(groups[0].lessons.length,1);assert.equal(groups[0].lessons[0].label,'Chapter 7');
 assert.deepEqual(groups[0].lessons[0].items,[newest,older,generated]);
 assert.equal(m.lessonIdentity({path:'STUDIES/ECON2103/Canvas/notes.pptx',lesson:{created:'2026-10-13'}}).label,'Other materials');
});
