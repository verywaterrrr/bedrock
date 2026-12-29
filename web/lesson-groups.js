import {groupLessons} from '/vendor/lesson-groups.js';
import {esc} from './dom.js';
const storageKey='bedrock-lesson-sections';
function settings(){try{return JSON.parse(localStorage.getItem(storageKey)||'{}');}catch{return {};}}
export function lessonBoxesHTML(groups,renderItems,scope){const state=settings();return groups.map(group=>{const courseKey=scope+':'+group.course;return `<details class="sync-course" data-group-key="${esc(courseKey)}" ${state[courseKey]!==false?'open':''}><summary><span>${esc(group.course)}</span><span class="sync-course-count">${group.count} ${group.count===1?'file':'files'}</span></summary>${group.lessons.map(lesson=>{const key=courseKey+':'+lesson.label;return `<details class="sync-lesson-box" data-group-key="${esc(key)}" ${state[key]!==false?'open':''}><summary><span class="sync-box-title" title="${esc(lesson.label)}">${esc(lesson.label)}</span><span class="sync-box-count">${lesson.items.length}</span></summary>${renderItems(lesson.items)}</details>`;}).join('')}</details>`;}).join('');}
export function lessonGroupsHTML(items,renderItems,{scope,search=false}={}){const state=settings();return groupLessons(items).map(group=>{const key=scope+':'+group.course;return `<details class="course-section" data-group-key="${esc(key)}" ${search||state[key]!==false?'open':''}><summary>${esc(group.course)}<span>${group.count} items</span></summary>${group.lessons.map(lesson=>{const lessonKey=key+':'+lesson.label;return `<details class="lesson-section" data-group-key="${esc(lessonKey)}" ${search||state[lessonKey]===true?'open':''}><summary>${esc(lesson.label)}<span>${lesson.items.length}</span></summary>${renderItems(lesson.items)}</details>`;}).join('')}</details>`;}).join('');}
export function setupLessonGroups(){
 const setupKey=Symbol.for('bedrock.lesson-groups.setup');if(document[setupKey])return;document[setupKey]=true;
 const save=details=>{const key=details.dataset?.groupKey;if(!key||!details.isConnected)return;const state=settings();state[key]=details.open;try{localStorage.setItem(storageKey,JSON.stringify(state));}catch{}};
 // Save before a reload or live refresh can replace the native toggle event.
 document.addEventListener('click',e=>{const summary=e.target.closest('summary'),details=summary?.parentElement;if(!details?.matches('details[data-group-key]'))return;e.preventDefault();details.open=!details.open;save(details);});
 document.addEventListener('toggle',e=>save(e.target),true);
}
