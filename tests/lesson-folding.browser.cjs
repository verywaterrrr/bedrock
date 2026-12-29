async page => {
 await page.locator('.course-section').first().waitFor();
 const original=await page.evaluate(()=>localStorage.getItem('bedrock-lesson-sections'));
 const paint=()=>page.evaluate(async()=>{
  const m=await import('/lesson-groups.js');
  let root=document.getElementById('foldRegression');if(!root){root=document.createElement('section');root.id='foldRegression';document.body.append(root);}
  const file={path:'STUDIES/QA/Chapter 7.pdf'};
  root.innerHTML=m.lessonGroupsHTML([file],()=>'<p class="fold-file">Course chapter file</p>',{scope:'fold-regression'})+m.lessonBoxesHTML([{course:'QA',count:1,lessons:[{label:'Chapter 7',items:[file]}]}],()=>'<p class="fold-file">Latest chapter file</p>','fold-box-regression');
  m.setupLessonGroups();
 });
 try{
  await paint();const root=page.locator('#foldRegression');
  const course=root.locator('.course-section'),chapter=course.locator('.lesson-section');
  await chapter.locator(':scope > summary').click();if(await chapter.getAttribute('open')===null)throw Error('Chapter did not open exactly once');
  await chapter.locator(':scope > summary span').click();if(await chapter.getAttribute('open')!==null)throw Error('Chapter did not fold exactly once');
  await course.locator(':scope > summary span').click();if(await course.getAttribute('open')!==null)throw Error('Course did not fold');
  if(await course.locator('.lesson-section:visible').count())throw Error('Folded course still shows chapters');
  const syncCourse=root.locator('.sync-course');
  if(await syncCourse.evaluate(el=>el.tagName)!=='DETAILS')throw Error('New-in-sync course heading cannot fold');
  const syncChapter=syncCourse.locator('.sync-lesson-box');await syncChapter.locator(':scope > summary').click();
  if(await syncChapter.getAttribute('open')!==null)throw Error('Latest chapter did not fold');
  await syncCourse.locator(':scope > summary').click();if(await syncCourse.getAttribute('open')!==null)throw Error('Latest course did not fold');
  await paint();
  if(await course.getAttribute('open')!==null||await syncCourse.getAttribute('open')!==null||await chapter.getAttribute('open')!==null||await syncChapter.getAttribute('open')!==null)throw Error('Folding state lost on rerender');
  await course.locator(':scope > summary').focus();await page.keyboard.press('Enter');if(await course.getAttribute('open')===null)throw Error('Keyboard reopen failed');
  await page.keyboard.press('Space');if(await course.getAttribute('open')!==null)throw Error('Keyboard fold failed');
  return {courses:'fold and reopen',chapters:'fold independently',latestSync:'course and chapter both fold',persistence:'survives rerender',input:'header, count, Enter and Space',handlers:'repeated setup toggles once'};
 }finally{await page.evaluate(original=>{document.getElementById('foldRegression')?.remove();if(original===null)localStorage.removeItem('bedrock-lesson-sections');else localStorage.setItem('bedrock-lesson-sections',original);},original);}
}
